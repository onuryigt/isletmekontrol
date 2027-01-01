/**
 * Tedarikçi karnesinin nedeni: önceki döneme göre ne kötüleşti, sorun hangi
 * üründen geliyor, aynı ürünü sorunsuz getiren başka tedarikçi var mı.
 */
import { as, signup } from './helpers';
import { merkezKit } from './merkez-kit';

const day = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));

describe('tedarikçi karnesinin nedeni', () => {
  let k: Awaited<ReturnType<typeof merkezKit>>, kg: string, g: string, cat: string, depo: string, hal: string, ege: string, sut: string, un: string;
  const supplier = async (name: string) => (await k.api(k.A).post('/finance/parties').send({ businessId: k.A.businessId, name, isSupplier: true }).expect(201)).body.id as string;
  const product = async (name: string) => (await k.api(k.A).post('/stock/products').send({ businessId: k.A.businessId, categoryId: cat, name, unitId: kg }).expect(201)).body.id as string;
  /** `back` gün önce verilen, iki gün sonra beklenen sipariş; `took` günde gelir (null: hiç gelmez). */
  const order = async (supplierId: string, productId: string, back: number, took: number | null, x: { got?: number; rejected?: number; price?: number; ordered?: number; unitId?: string; close?: boolean } = {}) => {
    const quantity = x.ordered ?? 10;
    const o = (await k.api(k.A).post('/purchasing/orders').send({ warehouseId: depo, supplierId, lines: [{ productId, unitId: x.unitId ?? kg, quantity, unitPrice: 1_000 }] }).expect(201)).body;
    await k.api(k.A).post(`/purchasing/orders/${o.id}/approve`).expect(201);
    if (took !== null) await k.api(k.A).post(`/purchasing/orders/${o.id}/receipts`).send({ receiptCount: 0, confirmPriceDeviation: true, lines: [{ orderLineId: o.lines[0].id, quantity: x.got ?? quantity, unitPrice: x.price ?? 1_000, ...(x.rejected ? { rejectedQuantity: x.rejected, rejectReason: 'DAMAGED' } : {}) }] }).expect(201);
    if (x.close) await k.api(k.A).post(`/purchasing/orders/${o.id}/close`).send({ reason: 'Eksik geldi' }).expect(201);
    await k.db.query('UPDATE purchase_orders SET order_date = $2, expected_date = $3 WHERE id = $1', [o.id, day(back), day(back - 2)]);
    if (took !== null) await k.db.query('UPDATE purchase_receipts SET receipt_date = $2 WHERE order_id = $1', [o.id, day(back - took)]);
    return o.id as string;
  };
  const card = async (id: string, p = k.A, query = {}) => (await k.api(p).get(`/purchasing/scorecard/${id}`).query(query).expect(200)).body;

  beforeAll(async () => {
    k = await merkezKit('Karne Kafe');
    for (const m of ['STOCK', 'FINANCE']) await k.api(k.A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const units = (await k.api(k.A).get('/stock/units').expect(200)).body.items;
    kg = units.find((u: any) => u.abbreviation === 'kg').id; g = units.find((u: any) => u.abbreviation === 'g').id;
    depo = (await k.api(k.A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales && w.branchId === k.A.branchId).id;
    cat = (await k.api(k.A).post('/stock/categories').send({ businessId: k.A.businessId, name: 'Gıda' }).expect(201)).body.id;
    [hal, ege] = [await supplier('Hal Toptan'), await supplier('Ege Süt')];
    [sut, un] = [await product('Süt'), await product('Un')];
  });
  afterAll(() => k.kapat());

  it('geçmişi olmayan tedarikçide kıyas ve sorunlu ürün çıkmaz', async () => {
    expect(await card(hal)).toMatchObject({ card: null, change: { compared: 0, items: [] }, problems: { total: 0, items: [] } });
  });

  it('önceki döneme göre kötüleşen teslim ve sorunun geldiği ürün görünür; sorunsuz getiren tedarikçi fiyat farkıyla yazılır', async () => {
    for (const back of [150, 140, 130]) await order(hal, sut, back, 2);
    const late = await order(hal, sut, 40, 5);
    await order(hal, sut, 30, 6, { got: 8, price: 1_200, close: true });
    await order(hal, sut, 20, 5);
    await order(hal, un, 15, 2);
    // Gram yazılan sipariş aynı fiyatla kıyaslanır: 1.050 kuruş/kg.
    for (const back of [25, 12]) await order(ege, sut, back, 2, { price: 1_050 });
    for (const back of [25, 12]) await k.db.query(`UPDATE purchase_order_lines SET unit_price = 1050 WHERE order_id IN (SELECT id FROM purchase_orders WHERE supplier_id = $1 AND order_date = $2)`, [ege, day(back)]);

    const c = await card(hal);
    expect(c.change).toMatchObject({ previous: { from: day(179), to: day(90) } });
    expect(c.change.items.find((i: any) => i.measure === 'ON_TIME')).toEqual({ measure: 'ON_TIME', before: 1, now: 0.25, worse: true });
    expect(c.problems.total).toBe(1);
    expect(c.problems.items[0]).toMatchObject({
      product: { id: sut, name: 'Süt' }, orders: 3, bad: 3, counts: { LATE: 3, SHORT: 1, DEARER: 1, WAITING: 0, REJECTED: 0 }, extraPaid: 1_600,
      alternative: { supplier: { id: ege, name: 'Ege Süt' }, orders: 2, pricePct: 5 },
    });
    expect(c.problems.items[0].cases.map((x: any) => x.daysLate)).toEqual([3, 4, 3]);
    expect(c.problems.items[0].cases[2]).toMatchObject({ orderId: late, problems: ['LATE'] });
  });

  it('arşivlenen tedarikçi seçenek olmaz; seçilen dönem dışındaki sorun sayılmaz', async () => {
    await k.db.query('UPDATE ledger_parties SET archived_at = now() WHERE id = $1', [ege]);
    expect((await card(hal)).problems.items[0].alternative).toBeNull();
    await k.db.query('UPDATE ledger_parties SET archived_at = NULL WHERE id = $1', [ege]);
    expect((await card(hal, k.A, { from: day(25), to: day(0) })).problems.total).toBe(0);
  });

  it('gramla verilen siparişin fiyat ve miktarı kilogramla aynı ölçüde okunur', async () => {
    const [s, p] = [await supplier('Gramcı'), await product('Biber')];
    for (const back of [20, 10]) {
      const id = await order(s, p, back, 2, { ordered: 5_000, unitId: g });
      await k.db.query('UPDATE purchase_order_lines SET unit_price = 1, exact_unit_price = 1.05 WHERE order_id = $1', [id]);
      await k.db.query('UPDATE purchase_receipt_lines SET unit_price = 1, exact_unit_price = 1.25 WHERE order_line_id IN (SELECT id FROM purchase_order_lines WHERE order_id = $1)', [id]);
    }
    expect((await card(s)).problems.items[0]).toMatchObject({ counts: { DEARER: 2, LATE: 0 }, extraPaid: 2_000 });
  });

  it('yalnız kendi şubesini gören kişi başka şubenin siparişinden çıkan seçeneği görmez; başka hesap karneyi açamaz', async () => {
    const other = (await k.api(k.A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales && w.branchId !== k.A.branchId);
    await k.db.query('UPDATE purchase_orders SET branch_id = $1, warehouse_id = $2 WHERE supplier_id = $3', [other.branchId, other.id, ege]);
    expect((await card(hal)).problems.items[0].alternative).toMatchObject({ supplier: { id: ege } });
    expect((await card(hal, k.A, { branchId: k.A.branchId })).problems.items[0].alternative).toBeNull();
    const neighbour = await signup(k.app, 'Komşu Karne');
    await as(k.app, neighbour.token, neighbour.accountId).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await as(k.app, neighbour.token, neighbour.accountId).get(`/purchasing/scorecard/${hal}`).expect(404);
  });
});
