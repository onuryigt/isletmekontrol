/**
 * Teslimde geri çevrilen mal: stoğa girmez, sipariş açık kalır, yinelenen istek
 * ikinci kayıt açmaz; tamamı geri çevrilen malın faturası stoğa sokmaz ve
 * tedarikçi karnesi oranı, tutarı, nedenleri ve son teslimatları gösterir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('teslimde geri çevrilen mal', () => {
  let app: INestApplication, db: Client, A: SignedUp, B: SignedUp, depo: string, kg: string, cat: string, supplier: string, no = 0;
  const api = (p = A) => as(app, p.token, p.accountId);
  const level = async (productId: string) => (await db.query('SELECT COALESCE(sum(quantity),0)::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [depo, productId])).rows[0].q as number;
  const product = async (name: string) => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: kg }).expect(201)).body.id as string;
  const order = async (productId: string, quantity = 10, supplierId = supplier) => {
    const o = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId, lines: [{ productId, unitId: kg, quantity, unitPrice: 1_000 }] }).expect(201)).body;
    await api().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    return { id: o.id as string, line: o.lines[0].id as string };
  };
  const receive = (id: string, line: object, receiptCount?: number) => api().post(`/purchasing/orders/${id}/receipts`).send({ ...(receiptCount !== undefined && { receiptCount }), lines: [line] });
  const invoice = async (productId: string, quantity: number) =>
    (await api().post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplier, documentNo: `RET2027${String(++no).padStart(9, '0')}`, documentDate: today(), stockWarehouseId: depo,
      lines: [{ productName: 'Kalem', quantity, unit: 'Kg', unitPrice: 1_000, vatRate: 1, stockProductId: productId, stockUnitId: kg }] }).expect(201)).body.id as string;
  const newSupplier = async (name: string) => (await api().post('/finance/parties').send({ businessId: A.businessId, name, isSupplier: true }).expect(201)).body.id as string;
  const card = async (id = supplier) => (await api().get(`/purchasing/scorecard/${id}`).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ret Kafe'); B = await signup(app, 'Komşu Ret');
    await api(B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    for (const m of ['STOCK', 'FINANCE']) await api().put('/modules/' + m).send({ enabled: true }).expect(200);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Sebze' }).expect(201)).body.id;
    supplier = await newSupplier('Hal Toptan');
  });
  afterAll(async () => { await db.end(); await app.close(); });

  it('bozuk miktar stoğa girmez, sipariş eksik kalır; neden ve teslim sayısı zorunlu', async () => {
    const p = await product('Domates'), o = await order(p);
    await receive(o.id, { orderLineId: o.line, quantity: 8, rejectedQuantity: 2 }, 0).expect(400);
    await receive(o.id, { orderLineId: o.line, quantity: 8, rejectReason: 'DAMAGED' }, 0).expect(400);
    await receive(o.id, { orderLineId: o.line, quantity: 8, rejectedQuantity: 2, rejectReason: 'DAMAGED' }).expect(400);
    await receive(o.id, { orderLineId: o.line, quantity: 8, rejectedQuantity: 2, rejectReason: 'BASKA' }, 0).expect(400);
    const r = (await receive(o.id, { orderLineId: o.line, quantity: 8, rejectedQuantity: 2, rejectReason: 'DAMAGED' }, 0).expect(201)).body;
    expect(r).toMatchObject({ status: 'PARTIAL', receivedAmount: 8_000, lines: [{ receivedQuantity: 8, remaining: 2 }], receipts: [{ lines: [{ quantity: 8, rejectedQuantity: 2, rejectReason: 'DAMAGED' }] }], receipt: { stockSkipped: false, rejectedInStock: [] } });
    expect(await level(p)).toBe(8);
    await receive(o.id, { orderLineId: o.line, quantity: 0, rejectedQuantity: 2, rejectReason: 'DAMAGED' }, 0).expect(409);
    expect((await api().get('/purchasing/meta').expect(200)).body.acceptsRejected).toBe(true);
  });

  it('tamamı geri çevrilen mal: çift istek tek kayıt; faturası onaylanınca stoğa girmez; yenisi teslim alınınca girer', async () => {
    const p = await product('Biber'), o = await order(p);
    const all = { orderLineId: o.line, quantity: 0, rejectedQuantity: 10, rejectReason: 'EXPIRED' };
    const both = await Promise.all([receive(o.id, all, 0), receive(o.id, all, 0)]);
    expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
    const ok = both.find((x) => x.status === 201)!.body;
    expect(ok).toMatchObject({ status: 'APPROVED', receipt: { stockEntryId: null, stockSkipped: false, rejectedInStock: [] } });
    const inv = await invoice(p, 10);
    await api().post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: inv, note: 'Mal geri çevrildi' }).expect(201);
    await api().post(`/finance/invoices/${inv}/approve`).expect(200);
    expect(await level(p)).toBe(0);
    const again = (await receive(o.id, { orderLineId: o.line, quantity: 10 }, 1).expect(201)).body;
    expect(again).toMatchObject({ status: 'RECEIVED', receipt: { stockSkipped: false } });
    expect(await level(p)).toBe(10);
  });

  it('satıra bağlı fatura da geri çevrilen malı stoğa sokmaz', async () => {
    const p = await product('Patlıcan'), o = await order(p);
    await receive(o.id, { orderLineId: o.line, quantity: 0, rejectedQuantity: 10, rejectReason: 'QUALITY' }, 0).expect(201);
    const inv = await invoice(p, 10);
    const line = (await db.query('SELECT id FROM ledger_invoice_lines WHERE invoice_id = $1', [inv])).rows[0].id;
    await api().put(`/purchasing/invoices/${inv}/links`).send({ links: [{ invoiceLineId: line, orderLineId: o.line, quantity: 10 }], note: 'Mal geri çevrildi' }).expect(200);
    await api().post(`/finance/invoices/${inv}/approve`).expect(200);
    expect(await level(p)).toBe(0);
  });

  it('mal faturayla stoğa girmişse geri çevrilen miktar yanıtta bildirilir', async () => {
    const p = await product('Kabak'), o = await order(p), inv = await invoice(p, 10);
    await api().post(`/finance/invoices/${inv}/approve`).expect(200);
    await api().post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: inv }).expect(201);
    expect(await level(p)).toBe(10);
    const r = (await receive(o.id, { orderLineId: o.line, quantity: 7, rejectedQuantity: 3, rejectReason: 'WRONG_ITEM' }, 0).expect(201)).body;
    expect(r.receipt).toMatchObject({ stockEntryId: null, stockSkipped: true, rejectedInStock: [{ orderLineId: o.line, quantity: 3 }] });
    expect(await level(p)).toBe(10);
  });

  it('karne: oran, tutar, nedenler ve son teslimatlar; geri alınan teslim sayılmaz; başkası göremez', async () => {
    const s = await newSupplier('Karne Toptan'), p = await product('Soğan'), o = await order(p, 10, s);
    await receive(o.id, { orderLineId: o.line, quantity: 6, rejectedQuantity: 4, rejectReason: 'DAMAGED' }, 0).expect(201);
    const x = await order(p, 5, s);
    const wrong = (await receive(x.id, { orderLineId: x.line, quantity: 0, rejectedQuantity: 5, rejectReason: 'OTHER' }, 0).expect(201)).body;
    await api().post(`/purchasing/receipts/${wrong.receipt.id}/cancel`).send({ reason: 'Yanlış giriş' }).expect(201);
    const c = await card(s);
    expect(c).toMatchObject({
      supplier: { id: s, name: 'Karne Toptan' },
      card: { orders: 2, receivedOrders: 1, rejectRate: 0.4, rejectedLines: 1, rejectedAmount: 4_000, receivedAmount: 6_000 },
      rejectReasons: [{ reason: 'DAMAGED', lines: 1, amount: 4_000 }],
      deliveries: [{ order: { id: o.id }, late: null, acceptedLines: 1, acceptedAmount: 6_000, rejectedAmount: 4_000, rejected: [{ product: { id: p, name: 'Soğan' }, quantity: 4, unit: 'kg', reason: 'DAMAGED' }] }],
    });
    expect(c.deliveries).toHaveLength(1);
    // Hiç teslim kabul edilmeden kapanan sipariş karnede kalır, faturası beklenmez.
    await receive(x.id, { orderLineId: x.line, quantity: 0, rejectedQuantity: 5, rejectReason: 'OTHER' }, 1).expect(201);
    expect((await api().post(`/purchasing/orders/${x.id}/close`).send({ reason: 'Mal kötüydü' }).expect(201)).body.status).toBe('CLOSED');
    expect((await card(s)).card).toMatchObject({ orders: 2, receivedOrders: 1, shortOrders: 1, unmatchedOrders: 1, rejectRate: 0.6 });
    expect((await api().get('/purchasing/orders').query({ status: 'UNMATCHED', supplierId: s }).expect(200)).body.items.map((i: any) => i.id)).toEqual([o.id]);
    const csv = await api().get('/purchasing/scorecard/export').query({ format: 'csv' }).buffer(true).parse((res, cb) => { let d = ''; res.on('data', (z) => (d += z)); res.on('end', () => cb(null, d)); });
    expect(String(csv.body)).toContain('Geri çevrilen (%)');
    await as(app, B.token, B.accountId).get(`/purchasing/scorecard/${s}`).expect(404);
    expect((await card(await newSupplier('Siparişsiz'))).card).toBeNull();
  });
});
