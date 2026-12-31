/** Sipariş önerisi: tedarikçinin gerçek gecikmesiyle mal gelmeden biter mi, ne yapılır (docs/sozlesme/teslimden-once-biten.md). */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';
import { istDay } from './pos5-kit';

type Row = Record<string, any>;

describe('teslimden önce biten ürün', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let depot: string, modaDepo: string, moda: string, kg: string, category: string, gec: string, hizli: string, sut: string;
  const api = () => as(app, A.token, A.accountId);
  const make = async (path: string, body: object) => (await api().post(path).send(body).expect(201)).body.id as string;
  const buy = (warehouseId: string, productId: string, quantity: number, daysAgo: number) =>
    api().post('/stock/entries').send({ warehouseId, entryDate: istDay(daysAgo), confirmPriceDeviation: true, lines: [{ productId, quantity, unitId: kg, unitPrice: 3_000 }] }).expect(201);
  const sold = (productId: string, perDay: number) =>
    db.query(
      `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, created_by_name)
       SELECT gen_random_uuid(), account_id, business_id, branch_id, id, $2, 'SALE', $3, 0, $3, $4, $5::date, 'SALE', 'Deneme' FROM stock_warehouses WHERE id = $1`,
      [depot, productId, -28 * perDay, kg, istDay(3)],
    );
  const order = async (supplierId: string, productId: string, quantity: number, expectedDate = istDay(0)): Promise<Row> => {
    const o = (await api().post('/purchasing/orders').send({ warehouseId: depot, supplierId, expectedDate, lines: [{ productId, quantity, unitId: kg, unitPrice: 3_000 }] }).expect(201)).body;
    return (await api().post(`/purchasing/orders/${o.id}/approve`).expect(201)).body;
  };
  /** Geçmişte verilmiş, teslim alınmış sipariş: günleri sonradan geriye alınır. */
  const delivered = async (supplierId: string, productId: string, ordered: number, expected: number, received: number) => {
    const o = await order(supplierId, productId, 1);
    await api().post(`/purchasing/orders/${o.id}/receipts`).send({ lines: [{ orderLineId: o.lines[0].id, quantity: 1 }] }).expect(201);
    await db.query('UPDATE purchase_orders SET order_date = $2::date, expected_date = $3::date WHERE id = $1', [o.id, istDay(ordered), istDay(expected)]);
    await db.query('UPDATE purchase_receipts SET receipt_date = $2::date WHERE order_id = $1', [o.id, istDay(received)]);
  };
  const item = async (productId = sut): Promise<Row> => (await api().get('/purchasing/suggestions').query({ warehouseId: depot, coverDays: 7 }).expect(200)).body.items.find((i: Row) => i.product.id === productId);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Geciken Kafe');
    for (const m of ['STOCK', 'FINANCE']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: Row) => u.abbreviation === 'kg').id;
    moda = await make('/branches', { businessId: A.businessId, name: 'Moda' });
    const whs = (await api().get('/stock/warehouses').expect(200)).body.items as Row[];
    depot = whs.find((w) => w.branchId === A.branchId && w.isSales)!.id;
    modaDepo = whs.find((w) => w.branchId === moda && w.isSales)!.id;
    category = await make('/stock/categories', { businessId: A.businessId, name: 'Süt' });
    const card = (name: string) => make('/stock/products', { businessId: A.businessId, categoryId: category, name, unitId: kg });
    sut = await card('Süt');
    const baska = await card('Başka');
    gec = await make('/finance/parties', { businessId: A.businessId, name: 'Geç Toptan', isSupplier: true });
    hizli = await make('/finance/parties', { businessId: A.businessId, name: 'Hızlı Gıda', isSupplier: true });
    for (const s of [gec, hizli]) await api().put(`/purchasing/schedules/${s}`).send({ businessId: A.businessId, weekdays: [1, 2, 3, 4, 5, 6, 7], leadDays: 1 }).expect(200);
    await buy(depot, sut, 1, 40);
    await sold(sut, 2);
    // Üç teslimin ikisi geç: ortanca üç gün.
    await delivered(gec, baska, 20, 19, 19);
    await delivered(gec, baska, 15, 14, 11);
    await delivered(gec, baska, 10, 9, 5);
    await buy(depot, sut, 4, 1);
    // Ürün en son Geç Toptan'dan alındı.
    await db.query('UPDATE stock_entries e SET supplier_id = $1 FROM stock_entry_lines l WHERE l.entry_id = e.id AND l.product_id = $2', [gec, sut]);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('takvim yarın der, tedarikçi üç gün geciktirir: ürün aradaki gün biter', async () => {
    const i = await item();
    expect(i).toMatchObject({ stock: 5, dailyUse: 2, supplier: { id: gec }, deliveryDate: istDay(-1), expectedArrival: istDay(-4), habit: { timed: 3, late: 2, delayDays: 3 } });
    // 5 kg, günde 2 kg: üçüncü gün yetmez; mal dördüncü gün sonra gelir, iki gün boş kalır.
    expect(i.risk).toEqual({ day: istDay(-2), gapDays: 2, quantity: 4, uncounted: [], faster: null, warehouse: null, transfer: null, requested: null });
  });

  it('daha erken getiren tedarikçiyi ve fazlası olan şubeyi önerir; öneriden o tedarikçiye sipariş açılır', async () => {
    await api().post('/purchasing/prices').send({ businessId: A.businessId, supplierId: hizli, lines: [{ productId: sut, unitId: kg, unitPrice: 3_400 }] }).expect((r) => expect(r.status).toBeLessThan(300));
    await buy(modaDepo, sut, 20, 1);
    await api().put(`/stock/products/${sut}/branch-levels`).send({ levels: [{ branchId: moda, criticalLevel: 17 }] }).expect(200);
    const { risk } = await item();
    expect(risk.faster).toEqual({ supplier: { id: hizli, name: 'Hızlı Gıda' }, arrival: istDay(-1), unitPrice: 3_400 });
    expect(risk.warehouse).toMatchObject({ id: modaDepo, branchName: 'Moda', quantity: 3 });
    // Moda'dan onaylanmış, gitmemiş talep: o mal ikinci kez söz verilmez.
    await db.query('UPDATE stock_products SET requestable = true WHERE id = $1', [sut]);
    const ask = (await api().post('/stock/product-requests').send({ warehouseId: depot, supplyWarehouseId: modaDepo, lines: [{ productId: sut, quantity: 2, unitId: kg }] }).expect(201)).body;
    await api().post(`/stock/product-requests/${ask.id}/approve`).send({}).expect(200);
    expect((await item()).risk.warehouse).toMatchObject({ id: modaDepo, quantity: 1 });
    // Kendi onaylı talebi gelecek mal olarak yazılır.
    expect((await item()).risk.requested).toEqual({ quantity: 2, nos: [ask.documentNo] });
    const made = (await api().post('/purchasing/suggestions/order').send({ warehouseId: depot, lines: [{ productId: sut, supplierId: hizli, quantity: 4 }] }).expect(201)).body;
    expect(made.orders[0]).toMatchObject({ supplier: { id: hizli }, lines: [{ unitPrice: 3_400 }] });
    await db.query('DELETE FROM purchase_orders WHERE id = $1', [made.orders[0].id]);
  });

  it('zamanında gelecek açık sipariş boşluğu kapatır; günü geçmiş olan sayılmaz, adı söylenir', async () => {
    // Hızlı Gıda'nın geçmişi yok: yazdığı gün gelir.
    const o = await order(hizli, sut, 4, istDay(-1));
    await db.query('UPDATE purchase_orders SET order_date = $2::date WHERE id = $1', [o.id, istDay(6)]);
    expect((await item()).supplier.id).toBe(gec);
    expect((await item()).risk).toBeNull();
    await db.query('UPDATE purchase_orders SET expected_date = $2::date WHERE id = $1', [o.id, istDay(2)]);
    expect((await item()).risk).toMatchObject({ day: istDay(-2), uncounted: [{ id: o.id, no: o.no, quantity: 4, expectedDate: istDay(2) }] });
  });

  it('günü geçmiş sipariş ihtiyacı kapatıyor görünürse adıyla söylenir; sayılmayınca ürün önerilir', async () => {
    const list = async (extra: object = {}): Promise<Row> => (await api().get('/purchasing/suggestions').query({ warehouseId: depot, coverDays: 7, ...extra }).expect(200)).body;
    const [{ id, no }] = (await list()).overdue;
    await db.query('UPDATE purchase_order_lines SET quantity = 60 WHERE order_id = $1', [id]);
    const r = await list();
    expect(r.items.find((i: Row) => i.product.id === sut)).toBeUndefined();
    expect(r.overdue).toEqual([{ id, no, supplier: { id: hizli, name: 'Hızlı Gıda' }, orderDate: istDay(6), expectedDate: istDay(2), days: 2, sent: false, delayDays: 0, ignored: false, items: [{ product: { id: sut, name: 'Süt' }, unit: 'kg', quantity: 60, runsOut: istDay(-2), needed: expect.any(Number), suggested: 0, alsoLate: [], listed: false }] }]);
    const w = await list({ withoutOrders: id });
    const item = w.items.find((i: Row) => i.product.id === sut);
    expect(item).toMatchObject({ incoming: 0, quantity: r.overdue[0].items[0].needed, withoutOrders: [{ id, no, quantity: 60 }], risk: { faster: null } });
    expect(w.overdue[0]).toMatchObject({ id, ignored: true });
    expect(item.alternative).toBeNull();
    expect(w.overdue[0].items[0]).toMatchObject({ listed: true });
    // Gecikmiş sipariş önerilen tedarikçinin kendisindeyse fiyatı olan öteki gösterilir.
    await db.query('UPDATE purchase_orders SET supplier_id = $2 WHERE id = $1', [id, gec]);
    const own = (await list({ withoutOrders: id })).items.find((i: Row) => i.product.id === sut);
    expect(own.risk?.faster ?? own.alternative).toEqual({ supplier: { id: hizli, name: 'Hızlı Gıda' }, arrival: istDay(-1), unitPrice: 3_400 });
    await db.query('UPDATE supplier_delivery_schedules SET lead_days = 9 WHERE supplier_id = $1', [hizli]);
    const slow = (await list({ withoutOrders: id })).items.find((i: Row) => i.product.id === sut);
    expect(slow.risk?.faster ?? null).toBeNull();
    expect(slow.alternative).toEqual({ supplier: { id: hizli, name: 'Hızlı Gıda' }, arrival: istDay(-9), unitPrice: 3_400 });
    // Günü gelmemiş sipariş yok sayılamaz; geçersiz kimlik reddedilir.
    await db.query('UPDATE purchase_orders SET expected_date = $2::date WHERE id = $1', [id, istDay(-1)]);
    const f = await list({ withoutOrders: id });
    expect(f.overdue).toEqual([]);
    expect(f.items.find((i: Row) => i.product.id === sut)).toBeUndefined();
    await api().get('/purchasing/suggestions').query({ warehouseId: depot, withoutOrders: 'x' }).expect(400);
  });

  it('aynı ürünü iki geciken sipariş getirecekse birbirini söyler; biri sayılmayınca ürün listede değilse öyle yazılır', async () => {
    const list = async (extra: object = {}): Promise<Row> => (await api().get('/purchasing/suggestions').query({ warehouseId: depot, coverDays: 7, ...extra }).expect(200)).body;
    const seker = await make('/stock/products', { businessId: A.businessId, categoryId: category, name: 'Şeker', unitId: kg });
    await buy(depot, seker, 1, 40);
    await sold(seker, 2);
    const [a, b] = [await order(hizli, seker, 60), await order(gec, seker, 60)];
    await db.query('UPDATE purchase_orders SET order_date = $2::date, expected_date = $3::date WHERE id = ANY($1)', [[a.id, b.id], istDay(9), istDay(5)]);
    // Aynı ürünün ikinci satırı tek bekleyen sayılır.
    await db.query('INSERT INTO purchase_order_lines SELECT (jsonb_populate_record(l, jsonb_build_object(\'id\', gen_random_uuid(), \'quantity\', 5))).* FROM purchase_order_lines l WHERE order_id = $1', [a.id]);
    const of = (r: Row, id: string) => r.overdue.find((o: Row) => o.id === id)?.items.filter((i: Row) => i.product.id === seker);
    const r = await list();
    expect(of(r, a.id)).toEqual([expect.objectContaining({ quantity: 65, alsoLate: [b.no], listed: false })]);
    expect(of(r, b.id)).toEqual([expect.objectContaining({ quantity: 60, alsoLate: [a.no], needed: of(r, a.id)[0].needed })]);
    expect(of(await list({ withoutOrders: a.id }), a.id)[0]).toMatchObject({ listed: false });
    expect(of(await list({ withoutOrders: `${a.id},${b.id}` }), a.id)[0]).toMatchObject({ listed: true });
    // Biri gelmeyecek sayılınca öteki onu bir daha saymaz: kalan 3, ihtiyacın bir kısmını kapatır.
    await db.query('UPDATE purchase_order_lines SET quantity = 3 WHERE order_id = $1', [b.id]);
    const half = await list({ withoutOrders: a.id });
    const listed = half.items.find((i: Row) => i.product.id === seker).quantity;
    expect(of(half, b.id)).toEqual([expect.objectContaining({ alsoLate: [], suggested: listed })]);
    expect(of(half, b.id)[0].needed).toBeGreaterThan(listed);
    await db.query('UPDATE purchase_order_lines SET quantity = 60 WHERE order_id = $1', [b.id]);
    // Günü yazılmamış, taslakta beklemiş sipariş onaylandığı günden sayılır.
    await db.query('UPDATE purchase_orders SET order_date = $2::date, expected_date = NULL WHERE id = ANY($1)', [[a.id, b.id], istDay(40)]);
    expect(of(await list(), a.id)).toBeUndefined();
    await db.query("UPDATE purchase_orders SET approved_at = now() - interval '30 days' WHERE id = ANY($1)", [[a.id, b.id]]);
    expect((await list()).overdue.find((o: Row) => o.id === a.id)).toMatchObject({ expectedDate: null, orderDate: istDay(30) });
  });
});
