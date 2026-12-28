/** Dış programın satınalma siparişini okuması ve durumunu geri yazması (docs/sozlesme/dis-satinalma.md). */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, setBusinessModel, SignedUp, signup, testEnv } from './helpers';

jest.setTimeout(180_000);

describe('dış programın satınalma siparişleri', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp, B: SignedUp;
  let key: string, other: string, reader: string, foreign: string, old: string;
  let warehouse: string, supplier: string, product: string, unit: string;
  let order: string, draft: string;

  const api = (who = A) => as(app, who.token, who.accountId);
  const newKey = async (body: object, who = A) => (await api(who).post('/api-access/keys').send({ name: 'Muhasebe', scope: 'READ_WRITE', ...body }).expect(201)).body.key as string;
  const get = (path = '', by = key) => request(app.getHttpServer()).get('/v1/purchase-orders' + path).set('Authorization', `Bearer ${by}`);
  const report = (body: object, id = order, by = key) => request(app.getHttpServer()).post(`/v1/purchase-orders/${id}/status`).set('Authorization', `Bearer ${by}`).send(body);
  const create = async (quantity: number) =>
    (await api().post('/purchasing/orders').send({ warehouseId: warehouse, supplierId: supplier, note: 'Sabah gelsin', lines: [{ productId: product, unitId: unit, quantity, unitPrice: 1_250 }] }).expect(201)).body.id as string;
  const panel = async (id = order) => (await api().get('/purchasing/orders/' + id).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    [A, B] = [await signup(app, 'Alım Lokantası'), await signup(app, 'Komşu Lokanta')];
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    for (const who of [A, B]) for (const m of ['STOCK', 'FINANCE', 'API_ACCESS']) await api(who).put('/modules/' + m).send({ enabled: true }).expect(200);
    const second = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    unit = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    warehouse = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    product = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Un', unitId: unit }).expect(201)).body.id;
    supplier = (await api().post('/finance/parties').send({ businessId: A.businessId, name: 'Değirmen Toptan', isSupplier: true }).expect(201)).body.id;
    order = await create(10);
    draft = await create(4);
    await api().post(`/purchasing/orders/${order}/approve`).expect(201);
    key = await newKey({ dataGroups: ['PURCHASES'], branchIds: [A.branchId] });
    other = await newKey({ dataGroups: ['PURCHASES'], branchIds: [second] });
    reader = await newKey({ dataGroups: ['PURCHASES'], scope: 'READ' });
    foreign = await newKey({ dataGroups: ['PURCHASES'] }, B);
    old = await newKey({});
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('onaylanmış sipariş satırlarıyla okunur, taslak görünmez', async () => {
    expect((await api().get('/api-access/keys').expect(200)).body.acceptsPurchases).toBe(true);
    const { items, nextCursor } = (await get().expect(200)).body;
    expect(nextCursor).toBeNull();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: order, number: 'S-00001', status: 'APPROVED', branchId: A.branchId, supplierId: supplier, supplierName: 'Değirmen Toptan', note: 'Sabah gelsin', currency: 'TRY', total: 125, external: null,
      lines: [{ productId: product, productName: 'Un', quantity: '10', receivedQuantity: '0', unit: 'kg', unitPrice: '12.5' }],
    });
    expect((await get('/' + order, reader).expect(200)).body).toEqual(items[0]);
    await get('/' + draft).expect(404);
    await report({ status: 'ACCEPTED' }, draft).expect(404);
  });

  it('izin açıkça verilir; başka şube ve hesap göremez, okuma anahtarı yazamaz', async () => {
    expect((await get('', old).expect(403)).body.code).toBe('SCOPE');
    expect((await get('', other).expect(200)).body.items).toEqual([]);
    expect((await get('?branchId=' + A.branchId, other).expect(403)).body.code).toBe('BRANCH_SCOPE');
    for (const by of [other, foreign]) {
      await get('/' + order, by).expect(404);
      await report({ status: 'ACCEPTED' }, order, by).expect(404);
    }
    expect((await report({ status: 'ACCEPTED' }, order, reader).expect(403)).body.code).toBe('SCOPE');
    expect((await panel()).external).toBeNull();
  });

  it('dış durum panelde görünür; siparişin kendi durumu ve stok değişmez', async () => {
    const first = (await report({ status: 'ACCEPTED', reference: ' LG-778 ', occurredAt: '2026-01-05T09:30:00Z' }).expect(200)).body;
    expect(first).toMatchObject({ changed: true, status: 'APPROVED', external: { status: 'ACCEPTED', reference: 'LG-778', note: null, source: 'Muhasebe', at: '2026-01-05T09:30:00.000Z' } });
    expect((await report({ status: 'ACCEPTED', reference: 'LG-778' }).expect(200)).body.changed).toBe(false);
    // Numara gönderilmezse kalır; not o duruma aittir.
    expect((await report({ status: 'SHIPPED', note: 'Plaka 34 ABC 12', occurredAt: '2026-01-06T08:00:00+03:00' }).expect(200)).body.external).toMatchObject({ status: 'SHIPPED', reference: 'LG-778', note: 'Plaka 34 ABC 12' });
    // Geciken eski bildirim yenisini ezmez.
    expect((await report({ status: 'PREPARING', occurredAt: '2026-01-05T12:00:00Z' }).expect(200)).body).toMatchObject({ changed: false, external: { status: 'SHIPPED' } });
    expect(await panel()).toMatchObject({ status: 'APPROVED', external: { status: 'SHIPPED', statusLabel: 'Yola çıktı', reference: 'LG-778', source: 'Muhasebe' }, lines: [{ receivedQuantity: 0 }] });
    const logs = (await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'api.purchase_order_status' ORDER BY created_at`, [A.accountId])).rows.map((r) => [r.meta.before, r.meta.after]);
    expect(logs).toEqual([[null, 'ACCEPTED'], ['ACCEPTED', 'SHIPPED']]);
  });

  it('geçersiz durum, metin ve an reddedilir', async () => {
    for (const body of [{}, { status: 'PAID' }, { status: 'SHIPPED', note: 'a\nb' }, { status: 'SHIPPED', occurredAt: '2026-01-06T08:00:00' }, { status: 'SHIPPED', occurredAt: '2099-01-01T00:00:00Z' }]) {
      await report(body).expect(400);
    }
    await get('?updatedSince=2026-01-01').expect(400);
    await get('?status=DRAFT').expect(400);
    await report({ status: 'SHIPPED' }, randomUUID()).expect(404);
    await get('/bozuk').expect(400);
  });

  it('değişenler sırayla ve sayfa sayfa gelir; teslim alınan miktar görünür', async () => {
    await api().post(`/purchasing/orders/${draft}/approve`).expect(201);
    const since = new Date().toISOString();
    const lineId = (await panel()).lines[0].id;
    await api().post(`/purchasing/orders/${order}/receipts`).send({ lines: [{ orderLineId: lineId, quantity: 6 }] }).expect(201);
    const first = (await get('?limit=1').expect(200)).body;
    expect(first.items.map((o: any) => o.id)).toEqual([draft]);
    const next = (await get('?limit=1&cursor=' + first.nextCursor).expect(200)).body;
    expect(next.items).toMatchObject([{ id: order, status: 'PARTIAL', lines: [{ receivedQuantity: '6' }] }]);
    expect(next.nextCursor).toBeNull();
    expect((await get('?updatedSince=' + since).expect(200)).body.items.map((o: any) => o.id)).toEqual([order]);
    expect((await get('?status=PARTIAL').expect(200)).body.items.map((o: any) => o.id)).toEqual([order]);
    expect((await get('?status=OPEN').expect(200)).body.items).toHaveLength(2);
  });

  it('iptal edilen siparişe durum yazılmaz', async () => {
    await api().post(`/purchasing/orders/${draft}/close`).send({ reason: 'Vazgeçildi' }).expect(201);
    expect((await report({ status: 'ACCEPTED' }, draft).expect(409)).body.code).toBe('ORDER_CANCELLED');
    expect((await get('?status=CANCELLED').expect(200)).body.items.map((o: any) => o.id)).toEqual([draft]);
  });
});
