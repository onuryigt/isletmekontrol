/** Hangi malzemeyi saymalı: eksi stok, sayımdan beri çıkan, önceki farklar, süren sayım, izin (docs/sozlesme/sayim-onerisi.md). */
import { signup, type SignedUp } from './helpers';
import { istDay, pos5Setup, type Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

type Row = Record<string, any>;

describe('sayım önerisi', () => {
  let k: Pos5;
  let kg: string, category: string, depot: string, et: string, un: string, tuz: string;
  const api = () => k.kit.api(k.A as SignedUp);
  const make = async (path: string, body: object) => (await api().post(path).send({ businessId: k.A.businessId, ...body }).expect(201)).body.id as string;
  const suggest = async (q: object = {}) => (await api().get('/stock/counts/suggestions').query(q).expect(200)).body.warehouses as Row[];
  const move = async (productId: string, type: string, quantity: number, back: number) => {
    await k.db.query(
      `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, created_by_name, created_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6::"StockMovementType", $7, 0, abs($7::numeric), $8, $9::date, 'DENEME', 'Deneme', now() - make_interval(days => $10))`,
      [k.A.accountId, k.A.businessId, k.A.branchId, depot, productId, type, quantity, kg, istDay(back), back],
    );
  };
  const stock = (productId: string, quantity: number) =>
    k.db.query('INSERT INTO stock_levels (id, account_id, warehouse_id, product_id, quantity, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, now()) ON CONFLICT (warehouse_id, product_id) DO UPDATE SET quantity = $4', [k.A.accountId, depot, productId, quantity]);
  /** Onaylı sayım; anı `back` gün öncesine taşınır. */
  const counted = async (productId: string, quantity: number, back: number) => {
    const id = (await api().post('/stock/counts').send({ warehouseIds: [depot], productIds: [productId] }).expect(201)).body.results[0].countId as string;
    await api().post(`/stock/counts/${id}/entries`).send({ entries: [{ productId, quantity, unitId: kg }] }).expect(200);
    await api().post(`/stock/counts/${id}/submit`).expect(200);
    await api().post(`/stock/counts/${id}/approve`).send({ approveAll: true }).expect(200);
    await k.db.query("UPDATE stock_counts SET snapshot_at = now() - make_interval(days => $2), approved_at = now() - make_interval(days => $2), count_date = $3::date WHERE id = $1", [id, back, istDay(back)]);
    await k.db.query("UPDATE stock_movements SET created_at = now() - make_interval(days => $2) WHERE product_id = $1 AND type = 'COUNT_CORRECTION' AND created_at > now() - interval '1 hour'", [productId, back]);
  };

  beforeAll(async () => {
    k = await pos5Setup('Sayım Mutfağı', ['SALES', 'STOCK'], false);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: Row) => u.abbreviation === 'kg').id;
    category = await make('/stock/categories', { name: 'Gıda' });
    depot = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: Row) => w.isSales).id;
    const card = async (name: string, cost: number | null) => {
      const id = await make('/stock/products', { categoryId: category, name, unitId: kg, type: 'RAW' });
      await k.db.query('UPDATE stock_products SET last_cost = $2 WHERE id = $1', [id, cost]);
      return id;
    };
    et = await card('Kıyma', 40_000);
    un = await card('Un', 2_000);
    tuz = await card('Tuz', null);
  });
  afterAll(async () => k?.close());

  it('hareket yoksa öneri yok; çıkan tutarı büyük olan önce, alış fiyatı olmayan sayıyla', async () => {
    expect(await suggest()).toEqual([]);
    for (const [id, q] of [[et, 20], [un, 100], [tuz, 5]] as const) await stock(id, q);
    await move(et, 'SALE', -12, 20);
    await move(et, 'SALE_REVERSAL', 2, 19);
    await move(et, 'PURCHASE', 30, 18);
    await move(et, 'SALE', -50, 120);
    await move(un, 'SALE', -30, 10);
    // Geri alınan üretim ve iptal edilen gönderim depoya döndü: çıkmış sayılmaz.
    await move(un, 'PRODUCTION_CONSUME', -500, 9);
    await move(un, 'PRODUCTION_REVERSAL', 500, 8);
    await move(un, 'TRANSFER_OUT', -500, 7);
    await move(un, 'TRANSFER_REVERSAL', 500, 6);
    await move(tuz, 'SALE', -3, 10);
    expect(await suggest()).toEqual([
      {
        warehouse: { id: depot, name: expect.any(String) }, branch: { id: k.A.branchId, name: expect.any(String) }, unpriced: 1, share: 87,
        items: [{ product: { id: et, name: 'Kıyma', unit: 'kg' }, negative: false, stock: 20, lastCountAt: null, days: null, used: 10, usedValue: 400_000, past: { counts: 0, short: 0, over: 0, net: 0, value: 0 } }],
      },
    ]);
  });

  it('eksi stok başa gelir; sayım yalnız sonrasındaki çıkışı bırakır ve farkı yazılır', async () => {
    await stock(tuz, -2);
    await counted(et, 17, 15);
    await move(et, 'SALE', -4, 9);
    const [w] = await suggest({ warehouseId: depot });
    expect(w.unpriced).toBe(0);
    expect(w.items[0]).toMatchObject({ product: { id: tuz }, negative: true, stock: -2, past: { value: null } });
    expect(w.items.find((i: Row) => i.product.id === et)).toMatchObject({ days: 15, used: 4, usedValue: 160_000, past: { counts: 1, short: 1, over: 0, net: -3, value: -120_000 } });
  });

  it('süren sayımdaki malzeme düşer; öneriyle açılan sayım yalnız o malzemeleri içerir', async () => {
    const [before] = await suggest();
    const productIds = before.items.map((i: Row) => i.product.id);
    const opened = (await api().post('/stock/counts').send({ warehouseIds: [depot], productIds }).expect(201)).body.results[0];
    const card = (await api().get(`/stock/counts/${opened.countId}`).expect(200)).body;
    expect(card.lines.map((l: Row) => l.productId).sort()).toEqual([...productIds].sort());
    const left = (await suggest()).flatMap((w) => w.items.map((i: Row) => i.product.id));
    expect(left.filter((id) => productIds.includes(id))).toEqual([]);
  });

  it('başka hesap göremez', async () => {
    const B = await signup(k.app, 'Başka Sayım');
    expect([403, 404]).toContain((await k.kit.api(B).get('/stock/counts/suggestions').query({ branchId: k.A.branchId })).status);
  });
});
