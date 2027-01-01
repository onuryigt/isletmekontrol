/** Stok neden eksiye düştü: sipariş, sevkiyat, başka depo, üretim, reçete birimi, izin (docs/sozlesme/eksi-stok-nedeni.md). */
import { merkezKit, type MerkezKit } from './merkez-kit';
import { istDay } from './pos5-kit';

jest.setTimeout(120_000);

type Row = Record<string, any>;

describe('stok neden eksiye düştü', () => {
  let k: MerkezKit;
  let kg: string, category: string, depo: string, ana: string, uzak: string, party: string;
  const a = () => k.api(k.A);
  const make = async (path: string, body: object) => (await a().post(path).send(body).expect(201)).body.id as string;
  const card = (name: string, extra: object = {}) => make('/stock/products', { businessId: k.A.businessId, categoryId: category, name, unitId: kg, ...extra });
  const enter = (warehouseId: string, productId: string, quantity: number, back = 5) =>
    a().post('/stock/entries').send({ warehouseId, entryDate: istDay(back), confirmPriceDeviation: true, confirmOpenOrder: true, lines: [{ productId, quantity, unitId: kg, unitPrice: 1000 }] }).expect(201);
  const waste = (warehouseId: string, productId: string, quantity: number) =>
    a().post('/stock/wastes').send({ warehouseId, force: true, lines: [{ productId, quantity, unitId: kg, reasonId: reason }] }).expect(201);
  let reason: string;
  const list = async (q: object = {}, who: { token: string } = k.A): Promise<Row> => (await k.api(who).get('/stock/levels/negative').query(q).expect(200)).body;
  const of = async (id: string) => (await list()).items.find((i: Row) => i.product.id === id);

  beforeAll(async () => {
    k = await merkezKit('Eksi Stok');
    for (const m of ['STOCK', 'FINANCE']) await a().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kg = (await a().get('/stock/units').expect(200)).body.items.find((u: Row) => u.abbreviation === 'kg').id;
    category = await make('/stock/categories', { businessId: k.A.businessId, name: 'Deneme grubu' });
    const whs = (await a().get('/stock/warehouses').expect(200)).body.items as Row[];
    depo = whs.find((w) => w.branchId === k.A.branchId)!.id;
    uzak = whs.find((w) => w.branchId === k.sube2)!.id;
    ana = await make('/stock/warehouses', { branchId: k.A.branchId, name: 'Soğuk oda' });
    party = await make('/finance/parties', { businessId: k.A.businessId, name: 'Toptan', isSupplier: true });
    reason = (await a().get('/stock/waste-reasons').query({ businessId: k.A.businessId }).expect(200)).body.items[0].id;
  });
  afterAll(() => k?.kapat());

  it('eksi yoksa boştur; giriş yazılınca listeden çıkar', async () => {
    expect(await list()).toEqual({ count: 0, items: [] });
    const tuz = await card('Tuz');
    await waste(depo, tuz, 3);
    expect(await of(tuz)).toMatchObject({ quantity: -3, value: null, since: istDay(0), lastIn: null, lastCount: null, countId: null, warehouse: { id: depo }, reasons: [{ kind: 'neverIn' }] });
    await enter(depo, tuz, 5, 0);
    expect(await of(tuz)).toBeUndefined();
  });

  it('günü gelmiş siparişi ve yoldaki sevkiyatı söyler; günü gelmeyen sipariş açıklama sayılmaz', async () => {
    const sut = await card('Süt');
    await enter(depo, sut, 10);
    await waste(depo, sut, 14);
    const o = (await a().post('/purchasing/orders').send({ warehouseId: depo, supplierId: party, expectedDate: istDay(-2), lines: [{ productId: sut, quantity: 20, unitId: kg, unitPrice: 1000 }] }).expect(201)).body;
    await a().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    expect(await of(sut)).toMatchObject({ quantity: -4, value: 4000, lastIn: { day: istDay(5), quantity: 10 }, reasons: [] });
    await k.db.query('UPDATE purchase_orders SET order_date = $2::date, expected_date = $3::date WHERE id = $1', [o.id, istDay(4), istDay(1)]);
    expect((await of(sut)).reasons).toEqual([{ kind: 'order', id: o.id, no: expect.any(String), supplierName: 'Toptan', quantity: 20, expectedDate: istDay(1), covers: true, more: 0 }]);
    await enter(uzak, sut, 10);
    const t = (await a().post('/stock/transfers').send({ sourceWarehouseId: uzak, targetWarehouseId: depo, lines: [{ productId: sut, quantity: 3, unitId: kg }] }).expect(201)).body;
    expect((await of(sut)).reasons).toEqual([expect.objectContaining({ kind: 'order' }), { kind: 'transfer', id: t.id, no: t.documentNo, from: expect.stringContaining(' · '), quantity: 3, day: expect.any(String), covers: false, more: 0 }]);
    // Teslim alınınca iki neden de kalkar.
    await a().post(`/purchasing/orders/${o.id}/receipts`).send({ lines: [{ orderLineId: o.lines[0].id, quantity: 20 }] }).expect(201);
    expect(await of(sut)).toBeUndefined();
  });

  it('eksiden sonra verilen, bugün verilip günü yazılmayan ve malı faturayla girmiş sipariş neden sayılmaz', async () => {
    const sirke = await card('Sirke');
    await enter(depo, sirke, 1);
    await waste(depo, sirke, 30);
    const order = async (quantity: number, back: number, expected: number | null) => {
      const o = (await a().post('/purchasing/orders').send({ warehouseId: depo, supplierId: party, lines: [{ productId: sirke, quantity, unitId: kg, unitPrice: 1000 }] }).expect(201)).body;
      await a().post(`/purchasing/orders/${o.id}/approve`).expect(201);
      await k.db.query('UPDATE purchase_orders SET order_date = $2::date, expected_date = $3::date WHERE id = $1', [o.id, istDay(back), expected === null ? null : istDay(expected)]);
      return o.id as string;
    };
    const late = await order(20, 0, 0);
    expect((await of(sirke)).reasons).toEqual([]);
    await k.db.query('UPDATE purchase_orders SET expected_date = NULL WHERE id = $1', [late]);
    expect((await of(sirke)).reasons).toEqual([]);
    const first = await order(20, 3, 1);
    expect((await of(sirke)).reasons).toEqual([expect.objectContaining({ kind: 'order', id: first, quantity: 20 })]);
    // Aynı tedarikçiden 12 kg doğrudan girildi: 8 kg bekliyor; 20 kg girince sipariş kapanmış sayılır.
    const direct = (quantity: number) => a().post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(0), confirmPriceDeviation: true, confirmOpenOrder: true, lines: [{ productId: sirke, quantity, unitId: kg, unitPrice: 1000 }] }).expect(201);
    // Onaylı faturadan oluşan girişte tedarikçi yazılıdır.
    const invoiced = async (quantity: number) => k.db.query('UPDATE stock_entries SET supplier_id = $2 WHERE id = $1', [(await direct(quantity)).body.id, party]);
    await invoiced(12);
    expect((await of(sirke)).reasons).toEqual([expect.objectContaining({ id: first, quantity: 8 })]);
    await invoiced(8);
    expect((await of(sirke)).reasons).toEqual([]);
  });

  it('ikinci siparişin malı da faturayla geldiyse ikisi de kapanır: eski siparişin kullandığı giriş bir daha düşülmez', async () => {
    const yag = await card('Yağ');
    await enter(depo, yag, 1);
    await waste(depo, yag, 90);
    const buy = async (back: number) => {
      const o = (await a().post('/purchasing/orders').send({ warehouseId: depo, supplierId: party, lines: [{ productId: yag, quantity: 20, unitId: kg, unitPrice: 1000 }] }).expect(201)).body;
      await a().post(`/purchasing/orders/${o.id}/approve`).expect(201);
      await k.db.query('UPDATE purchase_orders SET order_date = $2::date, expected_date = $2::date WHERE id = $1', [o.id, istDay(back)]);
      return o.id as string;
    };
    const came = async () => {
      const e = (await a().post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(0), confirmPriceDeviation: true, confirmOpenOrder: true, lines: [{ productId: yag, quantity: 20, unitId: kg, unitPrice: 1000 }] }).expect(201)).body.id as string;
      await k.db.query('UPDATE stock_entries SET supplier_id = $2 WHERE id = $1', [e, party]);
      return e;
    };
    await buy(4);
    await came();
    const second = await buy(3);
    expect((await of(yag)).reasons).toEqual([expect.objectContaining({ kind: 'order', id: second, quantity: 20, more: 0 })]);
    const e = await came();
    expect((await of(yag)).reasons).toEqual([]);
    // İptal edilen giriş gelmemiş sayılır.
    await a().post(`/stock/entries/${e}/cancel`).send({ reason: 'Yanlış' }).expect(200);
    expect((await of(yag)).reasons).toEqual([expect.objectContaining({ id: second, quantity: 20 })]);
  });

  it('siparişe bağlı faturayla girip teslim alınan mal bir kez düşülür: kalan sipariş yine neden olarak yazılır', async () => {
    const tuz = await card('Kaya tuzu');
    await enter(depo, tuz, 1);
    await waste(depo, tuz, 90);
    const o = (await a().post('/purchasing/orders').send({ warehouseId: depo, supplierId: party, lines: [{ productId: tuz, quantity: 40, unitId: kg, unitPrice: 1000 }] }).expect(201)).body;
    await a().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    await k.db.query('UPDATE purchase_orders SET order_date = $2::date, expected_date = $2::date WHERE id = $1', [o.id, istDay(3)]);
    const inv = (await a().post('/finance/invoices').send({ branchId: k.A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: party, documentNo: 'TUZ2027000000001', documentDate: istDay(0), stockWarehouseId: depo, lines: [{ productName: 'Tuz', quantity: 20, unit: 'Kg', unitPrice: 1000, vatRate: 1, stockProductId: tuz, stockUnitId: kg }] }).expect(201)).body;
    await a().put(`/purchasing/invoices/${inv.id}/links`).send({ links: [{ invoiceLineId: inv.lines[0].id, orderLineId: o.lines[0].id, quantity: 20 }] }).expect(200);
    await a().post(`/finance/invoices/${inv.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    const waiting = [expect.objectContaining({ kind: 'order', id: o.id, quantity: 20 })];
    expect((await of(tuz)).reasons).toEqual(waiting);
    await a().post(`/purchasing/orders/${o.id}/receipts`).send({ lines: [{ orderLineId: o.lines[0].id, quantity: 20 }] }).expect(201);
    expect((await k.db.query('SELECT stock_skipped::float8 AS n FROM purchase_receipt_lines WHERE order_line_id = $1', [o.lines[0].id])).rows).toEqual([{ n: 20 }]);
    expect((await of(tuz)).reasons).toEqual(waiting);
  });

  it('kapanmış eski siparişin teslimi, yeni siparişin faturasını kullanmış sayılmaz', async () => {
    const seker = await card('Pudra şekeri');
    await enter(depo, seker, 1);
    await waste(depo, seker, 120);
    const order = async (no: string) => {
      const o = (await a().post('/purchasing/orders').send({ warehouseId: depo, supplierId: party, lines: [{ productId: seker, quantity: 20, unitId: kg, unitPrice: 1000 }] }).expect(201)).body;
      await a().post(`/purchasing/orders/${o.id}/approve`).expect(201);
      await k.db.query('UPDATE purchase_orders SET order_date = $2::date, expected_date = $2::date WHERE id = $1', [o.id, istDay(3)]);
      const inv = (await a().post('/finance/invoices').send({ branchId: k.A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: party, documentNo: no, documentDate: istDay(0), stockWarehouseId: depo, lines: [{ productName: 'Pudra', quantity: 20, unit: 'Kg', unitPrice: 1000, vatRate: 1, stockProductId: seker, stockUnitId: kg }] }).expect(201)).body;
      await a().put(`/purchasing/invoices/${inv.id}/links`).send({ links: [{ invoiceLineId: inv.lines[0].id, orderLineId: o.lines[0].id, quantity: 20 }] }).expect(200);
      await a().post(`/finance/invoices/${inv.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
      return o;
    };
    const first = await order('PUD2027000000001');
    await a().post(`/purchasing/orders/${first.id}/receipts`).send({ lines: [{ orderLineId: first.lines[0].id, quantity: 20 }] }).expect(201);
    const second = await order('PUD2027000000002');
    expect((await of(seker)).reasons.filter((r: { kind: string }) => r.kind === 'order')).toEqual([]);
    // İkinci siparişin teslimi, üçüncünün faturasından sonra yazıldı.
    await order('PUD2027000000003');
    await a().post(`/purchasing/orders/${second.id}/receipts`).send({ lines: [{ orderLineId: second.lines[0].id, quantity: 20 }] }).expect(201);
    expect((await of(seker)).reasons.filter((r: { kind: string }) => r.kind === 'order')).toEqual([]);
  });

  it('merkezde yapılıp gönderilen üründe yoldaki sevkiyat söylenir, üretim beklenmez; iptal edilen giriş son giriş sayılmaz', async () => {
    const un = await card('Merkez unu');
    const sos = await card('Merkez sosu', { type: 'SEMI' });
    await make('/stock/recipes', { businessId: k.A.businessId, kind: 'SEMI', stockProductId: sos, name: 'Merkez sosu', yieldQuantity: 10, lines: [{ productId: un, quantity: 6, unitId: kg }], groups: [] });
    await waste(depo, sos, 2);
    expect((await of(sos)).reasons).toEqual([{ kind: 'production' }]);
    await k.db.query(`INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, created_by_name) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'PRODUCTION_OUTPUT', 5, 5, 5, $6, $7::date, 'PRODUCTION', 'Deneme')`, [k.A.accountId, k.A.businessId, k.sube2, uzak, sos, kg, istDay(1)]);
    await enter(uzak, sos, 9);
    await a().post('/stock/transfers').send({ sourceWarehouseId: uzak, targetWarehouseId: depo, lines: [{ productId: sos, quantity: 3, unitId: kg }] }).expect(201);
    expect((await of(sos)).reasons).toEqual([expect.objectContaining({ kind: 'transfer', covers: true })]);

    const e = (await enter(depo, un, 4)).body;
    await waste(depo, un, 9);
    await a().post(`/stock/entries/${e.id}/cancel`).send({ reason: 'Yanlış depo' }).expect((r) => expect(r.body.message ?? r.status).toBe(200));
    expect(await of(un)).toMatchObject({ quantity: -9, lastIn: null });
  });

  it('mal aynı şubenin öteki deposundaysa onu, yazılmamış üretimi ve birimi yanlış reçeteyi söyler', async () => {
    const un = await card('Un');
    await enter(ana, un, 25);
    await enter(uzak, un, 90);
    await waste(depo, un, 6);
    expect((await of(un)).reasons).toEqual([{ kind: 'warehouse', id: ana, name: 'Soğuk oda', quantity: 25, covers: true }]);
    // 200 g yerine 200 kg.
    const r = await make('/stock/recipes', { businessId: k.A.businessId, kind: 'MENU', productKey: 'pogaca', name: 'Poğaça', lines: [{ productId: un, quantity: 200, unitId: kg }], groups: [] });
    expect((await of(un)).reasons[0]).toEqual({ kind: 'recipe', id: r, name: 'Poğaça', perPortion: 200, usualEntry: 25 });
    const hamur = await card('Hamur', { type: 'SEMI' });
    await make('/stock/recipes', { businessId: k.A.businessId, kind: 'SEMI', stockProductId: hamur, name: 'Hamur', yieldQuantity: 10, lines: [{ productId: un, quantity: 6, unitId: kg }], groups: [] });
    await waste(depo, hamur, 2);
    expect((await of(hamur)).reasons).toEqual([{ kind: 'production' }]);
  });

  it('süren sayım yazılır; öteki şubenin müdürü satır görmez, stoğu göremeyen giremez', async () => {
    const { items } = await list({ warehouseId: depo });
    expect(items.length).toBeGreaterThan(1);
    const un = items.find((i: Row) => i.product.name === 'Un');
    const c = (await a().post('/stock/counts').send({ warehouseIds: [depo], productIds: [un.product.id] }).expect(201)).body.results[0].countId;
    expect((await of(un.product.id)).countId).toBe(c);
    expect(un.value).toBe(6000);
    const mudur = await k.davet('Şube Müdürü', 'Öteki Müdür', [{ branchId: k.sube2 }]);
    expect(await list({}, mudur)).toEqual({ count: 0, items: [] });
    await k.api(mudur).get('/stock/levels/negative').query({ branchId: k.A.branchId }).expect(403);
    expect((await list({ warehouseId: uzak })).count).toBe(0);
    const personel = await k.davet('Personel', 'Garson', [{ branchId: k.A.branchId }]);
    await k.api(personel).get('/stock/levels/negative').expect(403);
  });
});
