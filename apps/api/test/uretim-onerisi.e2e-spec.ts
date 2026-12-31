/**
 * Bugün ne kadar üretmeli: yarı mamulün haftanın aynı günlerindeki kullanımı,
 * eldeki stok ve açık iş emirleri; kullanılamayan parti, izin ve kapsam.
 */
import { randomUUID } from 'node:crypto';

import { signup, SignedUp } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

type Row = Record<string, any>;

describe('üretim önerisi', () => {
  let k: Pos5;
  let kg: string, category: string, depot: string, un: string, hamur: string, recipe: string;
  const api = (p?: { token: string }) => k.kit.api((p ?? k.A) as SignedUp);
  const make = async (path: string, body: object) => (await api().post(path).send({ businessId: k.A.businessId, ...body }).expect(201)).body.id as string;
  const suggest = async (q: object = {}) => (await api().get('/production/suggestions').query({ businessId: k.A.businessId, ...q }).expect(200)).body as Row;
  const move = (productId: string, type: string, quantity: number, back: number, source: string | null = null) =>
    k.db.query(
      `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, created_by_name, created_at, source_id)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6::"StockMovementType", $7, 0, abs($7::numeric), $8, $9::date, 'DENEME', 'Deneme', now() - make_interval(days => $10), $11::uuid)`,
      [k.A.accountId, k.A.businessId, k.A.branchId, depot, productId, type, quantity, kg, istDay(back), back, source],
    );
  const stock = (productId: string, quantity: number) =>
    k.db.query('INSERT INTO stock_levels (id, account_id, warehouse_id, product_id, quantity, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, now()) ON CONFLICT (warehouse_id, product_id) DO UPDATE SET quantity = $4', [k.A.accountId, depot, productId, quantity]);

  beforeAll(async () => {
    k = await pos5Setup('Üretim Mutfağı', ['SALES', 'STOCK'], false);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: Row) => u.abbreviation === 'kg').id;
    category = await make('/stock/categories', { name: 'Hamur' });
    depot = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: Row) => w.isSales).id;
    const card = (name: string, extra: object = {}) => make('/stock/products', { categoryId: category, name, unitId: kg, type: 'RAW', ...extra });
    un = await card('Un');
    hamur = await card('Pide hamuru', { type: 'SEMI', trackLots: true, shelfLifeDays: 1 });
    recipe = await make('/stock/recipes', { kind: 'SEMI', stockProductId: hamur, yieldQuantity: 5, explodeOnSale: false, lines: [{ productId: un, quantity: 3, unitId: kg }] });
  });
  afterAll(async () => k?.close());

  it('hiç kullanılmamış yarı mamul önerilmez, az geçmişte sayı uydurulmaz', async () => {
    expect(await suggest()).toEqual({ days: 2, items: [], unknown: 0 });
    await move(hamur, 'SALE', -4, 1);
    expect(await suggest()).toMatchObject({ items: [], unknown: 1 });
  });

  it('beklenen kullanımdan stok ve açık iş emri düşülür; zayi kullanım sayılmaz', async () => {
    for (let back = 2; back <= 28; back++) await move(hamur, 'SALE', -4, back);
    await move(hamur, 'WASTE', -50, 7);
    // Başka gün geri alınan üretim, kullanıldığı günün beklentisini şişirmez.
    const undone = randomUUID();
    await move(hamur, 'PRODUCTION_CONSUME', -40, 7, undone);
    await move(hamur, 'PRODUCTION_REVERSAL', 40, 5, undone);
    await move(hamur, 'SALE', -1, 0);
    await stock(hamur, 2);
    const s = await suggest();
    // Bugün 4 − 1, yarın 4: 7 gerekir, 2 var; eksik 5 tek sefer.
    expect(s).toMatchObject({ unknown: 0, items: [{ recipe: { id: recipe, name: 'Pide hamuru' }, product: { unit: 'kg' }, need: 7, missing: 5, batches: 1, quantity: 5, usedToday: 1, stock: 2, open: 0, today: true, short: ['Un'], last: null }] });
    expect(s.items[0].expected).toEqual([{ day: istDay(0), quantity: 4, basis: 4, sameWeekday: true }, { day: istDay(-1), quantity: 4, basis: 4, sameWeekday: true }]);
    // Raf ömrü bir gün: üç gün istense de yarından ötesi için üretilmez.
    expect((await suggest({ days: 3 })).items[0]).toMatchObject({ need: 7, expected: { length: 2 } });
    expect((await suggest({ days: 1 })).items).toMatchObject([{ need: 3, missing: 1 }]);

    await stock(un, 10);
    expect((await suggest()).items[0].short).toEqual([]);
    const order = (await api().post('/production/work-orders').send({ recipeId: recipe, sourceWarehouseId: depot, plannedDate: istDay(0), quantity: 3 }).expect(201)).body.order.id;
    expect((await suggest()).items[0]).toMatchObject({ open: 3, missing: 2, today: false, last: { sourceWarehouseId: depot, outputWarehouseId: depot, lineId: null } });
    // Günü geçmiş, başlatılmamış emir gelecek sayılmaz; başlatılınca yeniden sayılır.
    await k.db.query('UPDATE production_work_orders SET planned_date = $2::date WHERE id = $1', [order, istDay(3)]);
    expect((await suggest()).items[0]).toMatchObject({ open: 0, late: 3, missing: 5 });
    await k.db.query("UPDATE production_work_orders SET status = 'IN_PROGRESS' WHERE id = $1", [order]);
    expect((await suggest()).items[0]).toMatchObject({ open: 3, late: 0, missing: 2 });
    await k.db.query("UPDATE production_work_orders SET status = 'PLANNED' WHERE id = $1", [order]);
    await api().post(`/production/work-orders/${order}/cancel`).send({ reason: 'Deneme' }).expect((r: Row) => { if (r.status >= 300) throw new Error(String(r.status)); });
  });

  it('karantinadaki ve süresi geçmiş parti eldeki sayılmaz; yetiyorsa öneri kalkar', async () => {
    await stock(hamur, 20);
    expect((await suggest()).items).toEqual([]);
    await k.db.query(
      `INSERT INTO stock_lots (id, account_id, business_id, branch_id, warehouse_id, product_id, lot_no, received_quantity, remaining, expiry_date, source_type, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'ESKI', 18, 18, $6::date, 'DENEME', now())`,
      [k.A.accountId, k.A.businessId, k.A.branchId, depot, hamur, istDay(1)],
    );
    expect((await suggest()).items).toMatchObject([{ stock: 2, missing: 5 }]);
    // Son günü bugün: 20 kg'ın 3'ü bugün gider, 15'i yarına kalmadan biter; yarına 2 kg vardır.
    await k.db.query("UPDATE stock_lots SET expiry_date = $2::date WHERE product_id = $1 AND lot_no = 'ESKI'", [hamur, istDay(0)]);
    expect((await suggest()).items).toMatchObject([{ stock: 20, expiring: 15, missing: 2, today: false }]);
  });

  it('izin ve kapsam', async () => {
    const B = await signup(k.app, 'Başka Üretim');
    const other = await k.kit.api(B).get('/production/suggestions').query({ branchId: k.A.branchId });
    expect([403, 404]).toContain(other.status);
    await api().get('/production/suggestions').query({ days: 9 }).expect(400);
  });
});
