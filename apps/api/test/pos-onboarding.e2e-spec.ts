import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { MARKET_INTEGRATIONS } from '../src/modules/market';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';
import { PrismaService } from '../src/db/prisma.service';
import { settings } from '../src/pos/delivery/settings';

describe('İlk kurulum ve eski kasa aktarımı', () => {
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit;
  beforeAll(async () => {
    app = await createTestApp();
    a = await deliveryKit(app);
    b = await deliveryKit(app, 'Başka işletme');
  });
  afterAll(async () => app?.close());

  it('şube yalıtımı, onay ve bir kez ürün kaydı, QR açıklaması', async () => {
    const path = '/pos/onboarding/' + a.branchId;
    await b.api.get(path + '/ai').expect(404);
    const status = await a.api.get(path + '/ai').expect(200);
    expect(status.body).toEqual({
      enabled: false, demo: false, reason: 'Yapay zekâ asistanı modülü kapalı.', balance: 0, low: false,
      period: expect.stringMatching(/^\d{4}-\d{2}$/), memberRemaining: null, reserved: 0, models: [],
    });
    await a.api.post(path + '/ai/guide').send({
      consent: true, requestId: randomUUID(), model: 'gpt-4.1-mini', expectedCredits: 1,
    }).expect(403);
    const row = { name:'Kaşarlı pide', description:'Kaşar ve tereyağı', category:'Pideler', price:22050, taxRateBp:1000 };
    const body = { confirmed:true, items:[row] };
    await a.api.post(path+'/apply').send({...body,confirmed:false}).expect(400);
    await b.api.post(path+'/apply').send(body).expect(404);
    const results = await Promise.all([1,2].map(() => a.api.post(path+'/apply').send(body)));
    expect(results.map(r => r.status).sort()).toEqual([201,409]);
    const {id} = results.find(r=>r.status===201)!.body.items[0];
    const db = app.get(PrismaService);
    const cfg = await db.run(a.owner, tx => settings(tx,a));
    expect(cfg.qr.products).toContainEqual(expect.objectContaining({itemId:id,description:row.description}));
    const product = await db.run(a.owner, tx => tx.posMenuItem.findUniqueOrThrow({where:{id}}));
    expect(product).toMatchObject({name:row.name, price:row.price, taxRateBp:row.taxRateBp});
  });

  it('önizleme kayıt açmaz, adres doğru şubeye tek kez geçer', async () => {
    const data = { source:'GOPOS', rows:[{name:'Örnek',phone:a.customer.phone,address:'Örnek sokak 1'}] };
    const draft = (await a.save('/legacy/preview',data)).body;
    expect(draft).toMatchObject({newCustomers:1,newAddresses:1,committed:false});
    const query = {query:a.customer.phone};
    expect((await a.post('/customers',query)).body).toHaveLength(0);
    const commit = {...data, token:draft.token};
    await b.save('/legacy/commit',commit,409);
    await a.save('/legacy/commit',commit);
    await a.save('/legacy/commit',commit,409);
    expect((await a.post('/customers',query)).body).toHaveLength(1);
    expect((await b.post('/customers',query)).body).toHaveLength(0);
  });

  it('Market duraklaması şubeye özeldir, eski önizleme tekrar kullanılamaz ve çakışan dosya yazılmaz', async () => {
    const key = 'GOPOS_CUSTOMERS';
    const version = MARKET_INTEGRATIONS.find(m => m.key === key)!.version;
    const market = '/modules/branches/' + a.branchId + '/market/installations/' + key;
    await a.api.put(market).send({ action: 'install', revision: 0, version }).expect(200);
    const row = { name: 'Deneme', phone: '05000000012', address: 'Sınama Sokak 7', note: 'Kapı 1' };
    const data = { source: 'GOPOS', rows: [row, { ...row, phone: '+90 500 000 00 12' }] };
    const preview = '/legacy/preview', commit = '/legacy/commit';
    const draft = (await a.save(preview, data)).body;
    expect(draft).toMatchObject({ newCustomers: 1, newAddresses: 1, duplicates: 1, issues: [] });
    await a.api.put(market).send({ action: 'pause', revision: 1 }).expect(200);
    await a.save(preview, data, 403);
    await a.save(commit, { ...data, token: draft.token }, 403);
    await b.api.post(a.panel + preview).send(data).expect(404);
    const sibling = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Sınama şubesi' }).expect(201)).body;
    await a.api.post('/pos/delivery/' + sibling.id + preview).send(data).expect(201);
    await a.api.put(market).send({ action: 'resume', revision: 2 }).expect(200);
    await a.save(commit, { ...data, token: draft.token }, 409);
    const conflict = (await a.save(preview, { ...data, rows: [
      row, { ...row, note: 'Farklı' }, { ...row, name: 'Başka' },
    ] })).body;
    expect(conflict.token).toBeNull();
    expect(conflict.issues.map((x: { row: number }) => x.row)).toEqual([2, 3]);
    const query = { query: row.phone };
    expect((await a.post('/customers', query)).body).toHaveLength(0);
    const approval = (await a.save(preview, data)).body.token;
    const writes = await Promise.all([a.panel, '/pos/delivery/' + a.branchId.toUpperCase()].map(path =>
      a.api.post(path + commit).send({ ...data, token: approval })));
    expect(writes.map(r => r.status).sort()).toEqual([201, 409]);
    const customers = (await a.post('/customers', query)).body;
    expect(customers).toHaveLength(1);
    expect(customers[0].addresses).toHaveLength(1);
    expect((await a.save(preview, data)).body).toMatchObject({ duplicates: 2, newCustomers: 0, token: null });
  });
});
