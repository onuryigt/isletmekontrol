/**
 * Açık sipariş varken elle ya da faturayla mal girişi (isletme-146): aynı mal
 * iki kez alınmasın diye uyarı ve sipariş önerilir; kişi bilerek devam eder.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(180_000);

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('açık sipariş uyarısı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let depo: string;
  let kg: string;
  const card: Record<string, string> = {};
  const party: Record<string, string> = {};
  let no = 0;
  const api = () => as(app, A.token, A.accountId);
  const level = async (p: string) => Number((await db.query(`SELECT COALESCE(sum(quantity), 0) AS q FROM stock_levels WHERE product_id = $1`, [card[p]])).rows[0].q);

  async function order(supplier: string, products: string[], approve = true, quantity = 10) {
    const o = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId: party[supplier], lines: products.map((p) => ({ productId: card[p], unitId: kg, quantity, unitPrice: 1_000 })) }).expect(201)).body;
    if (approve) await api().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    return o;
  }
  const entry = (products: string[], extra: object = {}) => api().post('/stock/entries').send({ warehouseId: depo, lines: products.map((p) => ({ productId: card[p], unitId: kg, quantity: 10, unitPrice: 1_000 })), ...extra });
  async function invoice(supplier: string, products: string[]) {
    no += 1;
    return (await api().post('/finance/invoices').send({
      branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: party[supplier], documentNo: `ACK${no}`, documentDate: today(), stockWarehouseId: depo,
      lines: products.map((p) => ({ productName: p, quantity: 10, unit: 'kg', unitPrice: 1_000, vatRate: 1, stockProductId: card[p], stockUnitId: kg })),
    }).expect(201)).body;
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Açık Sipariş');
    for (const m of ['STOCK', 'FINANCE']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    depo = (await api().get('/stock/warehouses').expect(200)).body.items[0].id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Gıda' }).expect(201)).body.id;
    for (const name of ['un', 'tuz', 'yağ', 'çay', 'bal', 'nar']) card[name] = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name, unitId: kg }).expect(201)).body.id;
    for (const name of ['Değirmen', 'Hal', 'Çiftlik']) party[name] = (await api().post('/finance/parties').send({ businessId: A.businessId, name, isSupplier: true }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('elle girişte ürün eşleşirse sorar, sipariş sunar; bilerek devam edilir', async () => {
    const o = await order('Değirmen', ['un', 'tuz']);
    const ask = await entry(['un'], { confirmOpenOrder: false }).expect(409);
    expect(ask.body.code).toBe('OPEN_ORDER_EXISTS');
    expect(ask.body.orders).toEqual([
      expect.objectContaining({
        id: o.id, no: o.no, status: 'APPROVED', supplier: { id: party['Değirmen'], name: 'Değirmen' }, matchedBy: ['PRODUCT'],
        lines: [expect.objectContaining({ product: { id: card.un, name: 'un' }, remaining: 10, unit: 'kg', entering: true }), expect.objectContaining({ product: { id: card.tuz, name: 'tuz' }, entering: false })],
      }),
    ]);
    expect(await level('un')).toBe(0);
    const done = (await entry(['un'], { confirmOpenOrder: true }).expect(201)).body;
    expect(done.openOrderWarning.orders[0].id).toBe(o.id);
    expect(await level('un')).toBe(10);
    const log = (await db.query(`SELECT meta FROM audit_logs WHERE entity_id = $1 AND action = 'stock.entry_created'`, [done.id])).rows[0].meta;
    expect(log.openOrders).toEqual([o.no]);
  });

  it('bilgiyi göndermeyen eski ekran bugünkü gibi kaydeder, yanıt uyarır', async () => {
    const r = (await entry(['tuz']).expect(201)).body;
    expect(r.openOrderWarning).toMatchObject({ code: 'OPEN_ORDER_EXISTS', orders: [{ matchedBy: ['PRODUCT'] }] });
    expect(await level('tuz')).toBe(10);
  });

  it('tedarikçi adı eşleşirse de sorar; taslak, kapanmış ve bitmiş sipariş sormaz', async () => {
    const o = await order('Hal', ['yağ']);
    const ask = await entry(['çay'], { supplierName: '  hal ', confirmOpenOrder: false }).expect(409);
    expect(ask.body.orders).toEqual([expect.objectContaining({ id: o.id, matchedBy: ['SUPPLIER'] })]);
    await api().post(`/purchasing/orders/${o.id}/receipts`).send({ lines: [{ orderLineId: o.lines[0].id, quantity: 10 }] }).expect(201);
    const closed = await order('Hal', ['yağ']);
    await api().post(`/purchasing/orders/${closed.id}/close`).send({ reason: 'Gelmeyecek' }).expect(201);
    await order('Hal', ['yağ'], false);
    const free = (await entry(['yağ'], { supplierName: 'Hal', confirmOpenOrder: false }).expect(201)).body;
    expect(free.openOrderWarning).toBeNull();
  });

  it('fatura stoğa mal sokacaksa onayda sorar; siparişle eşli fatura sormaz', async () => {
    const o = await order('Çiftlik', ['bal']);
    const inv = await invoice('Çiftlik', ['bal']);
    expect((await api().get(`/finance/invoices/${inv.id}`).expect(200)).body.openOrderWarning.orders[0]).toMatchObject({ id: o.id, matchedBy: ['SUPPLIER', 'PRODUCT'] });
    const ask = await api().post(`/finance/invoices/${inv.id}/approve`).send({ confirmOpenOrder: false }).expect(409);
    expect(ask.body).toMatchObject({ code: 'OPEN_ORDER_EXISTS', orders: [{ id: o.id }] });
    expect(await level('bal')).toBe(0);
    await api().post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: inv.id, note: 'Aynı mal' }).expect(201);
    const done = (await api().post(`/finance/invoices/${inv.id}/approve`).send({ confirmOpenOrder: false }).expect(200)).body;
    expect(done.openOrderWarning).toBeNull();
    expect(await level('bal')).toBe(10);
  });

  it('faturada eski ekran onaylar ve uyarı döner; stok kalemi olmayan fatura sormaz', async () => {
    const o = await order('Çiftlik', ['nar']);
    const inv = await invoice('Çiftlik', ['nar']);
    const done = (await api().post(`/finance/invoices/${inv.id}/approve`).send({}).expect(200)).body;
    expect(done.openOrderWarning.orders.map((x: any) => x.id)).toContain(o.id);
    const service = (await api().post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: party['Çiftlik'], documentNo: 'HZM1', documentDate: today(), lines: [{ productName: 'Nakliye', quantity: 1, unit: 'adet', unitPrice: 100, vatRate: 20 }] }).expect(201)).body;
    expect((await api().post(`/finance/invoices/${service.id}/approve`).send({ confirmOpenOrder: false }).expect(200)).body.openOrderWarning).toBeNull();
  });
});
