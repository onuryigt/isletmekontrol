/** Dış programın depo transferini okuması, teslim alması ve e-irsaliye numarasını yazması (docs/sozlesme/dis-transfer.md). */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, setBusinessModel, SignedUp, signup, testEnv } from './helpers';

jest.setTimeout(180_000);

describe('dış programın depo transferleri', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp, B: SignedUp;
  let key: string, sender: string, receiver: string, reader: string, foreign: string, old: string;
  let from: string, to: string, product: string, unit: string, second: string;

  const api = (who = A) => as(app, who.token, who.accountId);
  const newKey = async (body: object, who = A) => (await api(who).post('/api-access/keys').send({ name: 'Lojistik', scope: 'READ_WRITE', ...body }).expect(201)).body.key as string;
  const get = (path = '', by = key) => request(app.getHttpServer()).get('/v1/stock-transfers' + path).set('Authorization', `Bearer ${by}`);
  const post = (path: string, body: object = {}, by = key) => request(app.getHttpServer()).post(`/v1/stock-transfers/${path}`).set('Authorization', `Bearer ${by}`).send(body);
  const create = async (quantity: number) => (await api().post('/stock/transfers').send({ sourceWarehouseId: from, targetWarehouseId: to, lines: [{ productId: product, unitId: unit, quantity }] }).expect(201)).body.id as string;
  const level = async (warehouse: string) => Number((await db.query('SELECT quantity FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [warehouse, product])).rows[0]?.quantity ?? 0);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    [A, B] = [await signup(app, 'Sevk Lokantası'), await signup(app, 'Komşu Sevk')];
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    for (const who of [A, B]) for (const m of ['STOCK', 'API_ACCESS']) await api(who).put('/modules/' + m).send({ enabled: true }).expect(200);
    second = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    unit = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const houses = (await api().get('/stock/warehouses').expect(200)).body.items as any[];
    [from, to] = [A.branchId, second].map((b) => houses.find((w) => w.branchId === b && w.isSales).id);
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    product = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Un', unitId: unit }).expect(201)).body.id;
    await db.query('INSERT INTO stock_levels (id, account_id, warehouse_id, product_id, quantity, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 100, now())', [A.accountId, from, product]);
    key = await newKey({ dataGroups: ['TRANSFERS'] });
    sender = await newKey({ dataGroups: ['TRANSFERS'], branchIds: [A.branchId] });
    receiver = await newKey({ dataGroups: ['TRANSFERS'], branchIds: [second] });
    reader = await newKey({ dataGroups: ['TRANSFERS'], scope: 'READ' });
    foreign = await newKey({ dataGroups: ['TRANSFERS'] }, B);
    old = await newKey({});
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('yoldaki transfer satırlarıyla okunur; fiyat ve maliyet verilmez', async () => {
    expect((await api().get('/api-access/keys').expect(200)).body.acceptsTransfers).toBe(true);
    const id = await create(10);
    const { items } = (await get('?status=IN_TRANSIT').expect(200)).body;
    expect(items).toEqual([expect.objectContaining({ id, status: 'IN_TRANSIT', sourceBranchId: A.branchId, targetBranchId: second, despatch: null, receivedAt: null, lines: [expect.objectContaining({ productId: product, productName: 'Un', quantity: '10', receivedQuantity: null, unit: 'kg' })] })]);
    expect(JSON.stringify(items)).not.toMatch(/price|cost|amount/i);
    expect((await get('/' + id, reader).expect(200)).body).toEqual(items[0]);
    for (const by of [sender, receiver]) expect((await get('', by).expect(200)).body.items).toHaveLength(1);
  });

  it('izin açıkça verilir; okuma anahtarı yazamaz, başka hesap göremez, alıcı olmayan şube teslim alamaz', async () => {
    const id = await create(1);
    expect((await get('', old).expect(403)).body.code).toBe('SCOPE');
    expect((await post(id + '/receive', {}, reader).expect(403)).body.code).toBe('SCOPE');
    await get('/' + id, foreign).expect(404);
    await post(id + '/receive', {}, foreign).expect(404);
    expect((await post(id + '/receive', {}, sender).expect(403)).body.code).toBe('BRANCH_SCOPE');
    expect((await post(id + '/despatch', { number: 'IRS2027000000001' }, receiver).expect(403)).body.code).toBe('BRANCH_SCOPE');
    await post(randomUUID() + '/receive').expect(404);
    await get('/bozuk').expect(400);
    await get('?status=YOK').expect(400);
  });

  it('teslim alınca stok bir kez girer; tekrar istek bir şey değiştirmez', async () => {
    const id = await create(8);
    const before = await level(to);
    const done = (await post(id + '/receive', { note: 'Rampa 2' }, receiver).expect(200)).body;
    expect(done).toMatchObject({ changed: true, status: 'RECEIVED', hasDifference: false });
    expect(await level(to)).toBe(before + 8);
    expect((await post(id + '/receive', {}, receiver).expect(200)).body).toMatchObject({ changed: false, status: 'RECEIVED' });
    expect(await level(to)).toBe(before + 8);
    expect((await api().get('/stock/transfers/' + id).expect(200)).body).toMatchObject({ receivedByName: 'Dış program: Lojistik', receiveNote: 'Rampa 2' });
    const log = (await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'stock.transfer_received' AND entity_id = $2`, [A.accountId, id])).rows;
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log[0].meta)).toContain('Lojistik');
  });

  it('eksik gelen satır panelin kurallarıyla işlenir', async () => {
    const id = await create(6);
    const line = (await get('/' + id).expect(200)).body.lines[0].id;
    const [source, target] = [await level(from), await level(to)];
    await post(id + '/receive', { lines: [{ lineId: line, receivedQuantity: 5, reason: 'SHORT' }] }).expect(400);
    const r = (await post(id + '/receive', { lines: [{ lineId: line, receivedQuantity: 5, reason: 'SHORT' }], shortageAction: 'RETURN_TO_SOURCE' }).expect(200)).body;
    expect(r).toMatchObject({ hasDifference: true, lines: [{ quantity: '6', receivedQuantity: '5' }] });
    expect([await level(from), await level(to)]).toEqual([source + 1, target + 5]);
  });

  it('e-irsaliye numarası yazılır, değişir ve panelde görünür; iptalde yazılmaz', async () => {
    const id = await create(2);
    const r = (await post(id + '/despatch', { number: ' irs2027000000001 ', issuedAt: '2027-01-05T09:30:00+03:00' }, sender).expect(200)).body;
    expect(r).toMatchObject({ changed: true, despatch: { number: 'IRS2027000000001', source: 'Lojistik', at: '2027-01-05T06:30:00.000Z' } });
    expect((await post(id + '/despatch', { number: 'IRS2027000000001', issuedAt: '2027-01-05T09:30:00+03:00' }).expect(200)).body.changed).toBe(false);
    expect((await api().get('/stock/transfers/' + id).expect(200)).body.despatch).toMatchObject({ number: 'IRS2027000000001', source: 'Lojistik' });
    expect((await api().get('/stock/transfers?q=IRS2027000000001').expect(200)).body.items.map((t: any) => t.id)).toEqual([id]);
    for (const body of [{}, { number: 'IRS-1' }, { number: 'IRS2027000000001', issuedAt: '2027-01-05' }]) await post(id + '/despatch', body).expect(400);
    await api().post(`/stock/transfers/${id}/cancel`).send({ reason: 'Vazgeçildi' }).expect((x) => expect(x.status).toBeLessThan(300));
    expect((await post(id + '/despatch', { number: 'IRS2027000000002' }).expect(409)).body.code).toBe('TRANSFER_CANCELLED');
    expect((await post(id + '/receive').expect(409)).body.code).toBe('TRANSFER_CANCELLED');
  });

  it('anahtarı açanın yetkisi alınınca teslim alma durur', async () => {
    const id = await create(1);
    await db.query(`UPDATE api_keys SET created_by_id = NULL WHERE account_id = $1 AND data_groups = ARRAY['TRANSFERS'] AND branch_ids = '{}' AND scope = 'READ_WRITE'`, [A.accountId]);
    expect((await post(id + '/receive').expect(403)).body.code).toBe('KEY_OWNER_RIGHTS');
  });
});
