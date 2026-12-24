/**
 * Dış olay bildiriminde alıcının defteri kayıtla tutar mı (docs/sozlesme/dis-olay-bildirimi.md):
 * yeniden açılan fiş, ödeme düzeltmesi, aynı ürünün art arda hareketi, birikmiş kuyruk ve sonradan kapatılan şube.
 */
import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from 'pg';
import request from 'supertest';

import { ApiUsageRecorder } from '../src/api-access/api-key.guard';
import { WebhookDispatcher } from '../src/api-access/webhook-dispatcher';
import { enqueueStockEvents } from '../src/api-access/webhook-events';
import { WebhookTransport } from '../src/api-access/webhook-transport';
import { PrismaService } from '../src/db/prisma.service';
import { StockLedger } from '../src/stock/stock-ledger';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

const SALE_EVENTS = ['sale.completed', 'sale.updated', 'sale.cancelled', 'sale.refunded'];

describe('dış olay: alıcının defteri kayıtla tutar', () => {
  let app: INestApplication;
  let A: SignedUp;
  let other: string;
  let writeKey: string;
  let receiver: http.Server;
  let hits: any[] = [];
  let t: ReturnType<ReturnType<typeof posKit>['terminal']>;
  let item: string;
  let cash: string;
  let card: string;
  const kit = posKit(() => app, () => A);
  const api = () => as(app, A.token, A.accountId);
  const add = async (body: object = {}) => (await api().post('/api-access/webhooks').send({ name: 'Defter', url: 'https://kanca.ornek.com/roof', events: SALE_EVENTS, ...body }).expect(201)).body.id as string;
  const queue = async (id: string) => (await api().get(`/api-access/webhooks/${id}/deliveries?limit=200`).expect(200)).body.items as any[];
  const payload = async (id: string, d: any) => (await api().get(`/api-access/webhooks/${id}/deliveries/${d.id}`).expect(200)).body.payload.data.sale;
  const events = async (id: string) => (await queue(id)).map((d) => d.event).reverse();
  const push = (sales: object[], branchId = A.branchId) =>
    request(app.getHttpServer()).post(`/v1/sales?branchId=${branchId}`).set('Authorization', `Bearer ${writeKey}`)
      .send({ sales: sales.map((s) => ({ soldAt: '2027-02-01T10:00:00Z', total: 80, items: [{ name: 'Latte', quantity: 1, unitPrice: 80 }], payments: [{ method: 'Kart', amount: 80 }], ...s })) }).expect(200);
  const sold = async () => {
    const opened = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const full = (await kit.cmd(t, opened, { type: 'ADD_ITEM', menuItemId: item })).ticket;
    return (await kit.cmd(t, full, { type: 'PAY', paymentMethodId: cash, tendered: 3000 })).ticket;
  };

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Defter Kafe');
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    other = (await api().post('/branches').send({ businessId: A.businessId, name: 'İkinci' }).expect(201)).body.id;
    for (const m of ['API_ACCESS', 'SALES', 'POS', 'STOCK']) await api().put('/modules/' + m).send({ enabled: true }).expect(200);
    writeKey = (await api().post('/api-access/keys').send({ name: 'Yazan', scope: 'READ_WRITE' }).expect(201)).body.key;
    const staff = await kit.invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür');
    item = (await api().post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 3000, taxRateBp: 1000 }).expect(201)).body.id;
    await api().put('/pos/staff/' + staff.membershipId + '/pin').send({ pin: '2580' }).expect(200);
    const { deviceToken } = await kit.pairedTerminal(A, A.branchId);
    t = kit.terminal(deviceToken, await kit.login(deviceToken, staff.membershipId, '2580'));
    cash = (await api().get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;
    card = (await api().post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'CARD', name: 'Defter kartı' }).expect(201)).body.id;
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await db.query("UPDATE pos_payment_methods SET terminal_type = 'NONE', allow_close_without_integration = true WHERE id = $1", [card]);
    await db.end();
    receiver = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => { hits.push(JSON.parse(body)); res.writeHead(200).end(); });
    });
    await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
    jest.spyOn(app.get(WebhookTransport) as any, 'target').mockImplementation(async () => ({ address: '127.0.0.1', family: 4, port: (receiver.address() as AddressInfo).port, secure: false }));
  });
  beforeEach(() => { hits = []; });
  afterEach(async () => {
    for (const e of (await api().get('/api-access/webhooks').expect(200)).body.endpoints) await api().delete(`/api-access/webhooks/${e.id}`).expect(200);
  });
  afterAll(async () => {
    await app.get(ApiUsageRecorder).flush();
    await app.close();
    receiver.closeAllConnections();
    await new Promise((r) => receiver.close(r));
  });

  it('duyurulmuş satış yeniden açılıp iptal edilirse ya da başka adisyona birleşirse iptali de duyurulur', async () => {
    const all = await add();
    // Yalnız iptali izleyen alıcı da duymalı; tamamlanmayı hiç almamıştır.
    const cancels = await add({ name: 'İptaller', events: ['sale.cancelled'] });
    const voided = await sold();
    const open = (await kit.cmd(t, voided, { type: 'REOPEN', reason: 'Yanlış kapatıldı' })).ticket;
    const unpaid = (await kit.cmd(t, open, { type: 'PAYMENT_VOID', paymentId: open.payments[0].id, reason: 'Yanlış yöntem' })).ticket;
    await kit.cmd(t, unpaid, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });
    expect(await events(all)).toEqual(['sale.completed', 'sale.updated', 'sale.cancelled']);
    expect(await events(cancels)).toEqual(['sale.cancelled']);
    expect(await payload(all, (await queue(all))[0])).toMatchObject({ externalId: voided.id, status: 'CANCELLED' });

    const merged = await sold();
    const again = (await kit.cmd(t, merged, { type: 'REOPEN', reason: 'Yanlış kapatıldı' })).ticket;
    const free = (await kit.cmd(t, again, { type: 'PAYMENT_VOID', paymentId: again.payments[0].id, reason: 'Yanlış yöntem' })).ticket;
    const opened = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const target = (await kit.cmd(t, opened, { type: 'ADD_ITEM', menuItemId: item })).ticket;
    await kit.cmd(t, free, { type: 'MERGE', targetTicketId: target.id });
    expect((await events(all)).slice(3)).toEqual(['sale.completed', 'sale.updated', 'sale.cancelled']);
    expect(await payload(all, (await queue(all))[0])).toMatchObject({ externalId: merged.id, status: 'CANCELLED' });
    expect(await events(cancels)).toHaveLength(2);

    // Hiç duyurulmamış adisyonun iptali haber değildir.
    const never = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const line = (await kit.cmd(t, never, { type: 'ADD_ITEM', menuItemId: item })).ticket;
    await kit.cmd(t, line, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });
    expect(await events(all)).toHaveLength(6);
    expect(await events(cancels)).toHaveLength(2);

    // Dış kasa: tamamlandı, yeniden açıldı, iptal edildi.
    for (const status of ['OPEN', 'COMPLETED', 'OPEN', 'CANCELLED', 'CANCELLED']) await push([{ externalId: 'dis-1', status }]);
    await push([{ externalId: 'dis-2', status: 'OPEN' }]);
    await push([{ externalId: 'dis-2', status: 'CANCELLED' }]);
    expect((await events(all)).slice(6)).toEqual(['sale.completed', 'sale.updated', 'sale.cancelled']);
  });

  it('kapanmış fişte tutar aynı kalsa da ödeme yöntemi ya da kalem değişirse duyurulur; aynısı yeniden gelirse duyurulmaz', async () => {
    const id = await add();
    const paid = await sold();
    await kit.cmd(t, paid, { type: 'PAYMENT_EDIT', paymentId: paid.payments[0].id, paymentMethodId: card, externalCardConfirmed: true });
    expect(await events(id)).toEqual(['sale.completed', 'sale.updated']);
    expect((await payload(id, (await queue(id))[0])).payments).toEqual([{ method: 'CARD', label: 'Defter kartı', amount: 30 }]);

    const two = [{ name: 'Su', quantity: 1, unitPrice: 30 }, { name: 'Çay', quantity: 1, unitPrice: 50 }];
    const split = [{ method: 'Kart', amount: 50 }, { method: 'Nakit', amount: 30 }];
    await push([{ externalId: 'ayni', items: two, payments: split }]);
    for (let i = 0; i < 3; i++) await push([{ externalId: 'ayni', items: two, payments: i % 2 ? split : [...split].reverse() }]);
    expect((await events(id)).slice(2)).toEqual(['sale.completed']);
    await push([{ externalId: 'ayni', items: [{ ...two[0], name: 'Soda' }, two[1]], payments: split }]);
    expect((await events(id)).slice(2)).toEqual(['sale.completed', 'sale.updated']);
  });

  it('aynı ürünün art arda hareketleri yazıldığı sırayla gider: son bakiye en sondadır', async () => {
    await add({ events: ['stock.changed'] });
    const kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Defter' }).expect(201)).body.id;
    const productId = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Defter unu', unitId: kg }).expect(201)).body.id;
    const warehouseId = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    const actor = { accountId: A.accountId, userId: A.userId, name: 'Deneme' };
    await app.get(PrismaService).run({ accountId: A.accountId }, async (tx) => {
      const one = { warehouseId, productId, type: 'PURCHASE' as const, quantity: new Prisma.Decimal(1), businessDate: new Date('2027-02-01T00:00:00Z'), sourceType: 'ENTRY' };
      const { movements } = await app.get(StockLedger).post(tx, actor, [one, one, one]);
      // Hareketlerin anı aynı olabilir; sırayı an değil, defterin verdiği sıra belirler.
      await enqueueStockEvents(tx, A.accountId, [2, 0, 1].map((i) => movements[i]!.id));
    });
    await Promise.all(await app.get(WebhookDispatcher).start({ accountId: A.accountId }));
    expect(hits.map((h) => h.data.movements.map((m: any) => m.balanceAfter)).sort()).toEqual([['1', '2', '3'], ['3', '1', '2']]);
  });

  it('hızlı alıcının birikmiş kuyruğu bir turda boşalır', async () => {
    await add();
    await push(Array.from({ length: 70 }, (_, i) => ({ externalId: `yigin-${i}` })));
    await Promise.all(await app.get(WebhookDispatcher).start({ accountId: A.accountId }));
    expect(hits).toHaveLength(70);
    expect(new Set(hits.map((h) => h.id)).size).toBe(70);
  });

  it('olay sırada beklerken şubede veri API\'si kapatılırsa o şubenin verisi gitmez, açılınca gider', async () => {
    const id = await add();
    await push([{ externalId: 'kapali-1' }]);
    await push([{ externalId: 'acik-1' }], other);
    const path = `/modules/branches/${A.branchId}/policy`;
    const rev = (await api().get(path).expect(200)).body.revision;
    const done = await api().put(path).send({ revision: rev, blocked: ['API_ACCESS'] }).expect(200);
    const turn = async (now = new Date()) => { await Promise.all(await app.get(WebhookDispatcher).start({ accountId: A.accountId, now })); };
    await turn();
    expect(hits.map((h) => h.branchId)).toEqual([other]);
    await api().put(path).send({ revision: done.body.revision, blocked: [] }).expect(200);
    await turn(new Date(Date.now() + 16 * 60_000));
    expect(hits.map((h) => h.branchId)).toEqual([other, A.branchId]);
    expect((await queue(id)).every((d) => d.status === 'DELIVERED' && d.attempts === 1)).toBe(true);
  });
});
