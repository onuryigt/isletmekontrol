/**
 * Henüz satılmamış menü ürünleri: reçete listesinde ve ürün seçicide kendi
 * anahtarıyla görünür, satılınca ikinci kez yazılmaz, fiyatı menüden gelir.
 */
import { signup } from './helpers';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180_000);

describe('reçetede menü ürünleri', () => {
  let k: Pos5;
  let et: string;
  let kg: string;
  const api = () => k.kit.api(k.A);
  const recipes = async (q: object = {}) => (await api().get('/stock/recipes').query({ businessId: k.A.businessId, kind: 'MENU', ...q }).expect(200)).body;
  const picker = async (q: object = {}) => (await api().get('/stock/recipes/sale-products').query({ businessId: k.A.businessId, ...q }).expect(200)).body.items;
  const named = (rows: { name: string }[], name: string): any[] => rows.filter((r) => r.name === name);
  const menuItem = async (body: object) => (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, price: 5_000, taxRateBp: 1000, ...body }).expect(201)).body;
  const recipe = (body: object) => api().post('/stock/recipes').send({ businessId: k.A.businessId, kind: 'MENU', lines: [{ productId: et, quantity: 1, unitId: kg }], ...body });

  beforeAll(async () => {
    k = await pos5Setup('Menüden Reçete Kafe', ['SALES', 'STOCK']);
    const make = async (path: string, body: object) => (await api().post(path).send({ businessId: k.A.businessId, ...body }).expect(201)).body.id as string;
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    et = await make('/stock/products', { categoryId: await make('/stock/categories', { name: 'Hammadde' }), name: 'Et', unitId: kg, type: 'RAW' });
    const depot = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    await api().post('/stock/entries').send({ warehouseId: depot, entryDate: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), lines: [{ productId: et, quantity: 100, unitId: kg, unitPrice: 10_000 }] }).expect(201);
    await api().put('/stock/sale-deduction/settings').send({ businessId: k.A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
  });
  afterAll(async () => k?.close());

  it('hiç satış yokken etkin menü ürünleri reçetesiz olarak listelenir', async () => {
    const icecek = (await api().post('/pos/menu/categories').send({ businessId: k.A.businessId, name: 'İçecekler' }).expect(201)).body.id;
    await menuItem({ name: 'Ayran', code: 'AY1', price: 4_500, menuCategoryId: icecek });
    const off = await menuItem({ name: 'Satışta olmayan' });
    await api().patch(`/pos/menu/items/${off.id}`).send({ active: false }).expect(200);
    const old = await menuItem({ name: 'Arşivdeki' });
    await api().patch(`/pos/menu/items/${old.id}`).send({ archived: true }).expect(200);

    const list = await recipes();
    expect(named(list.items, 'Ayran')).toEqual([expect.objectContaining({ key: 'c:ay1', productKey: 'c:ay1', recipeId: null, status: 'MISSING', category: 'İçecekler', salePrice: 4_500, soldQuantity: 0, lastSoldAt: null, onMenu: true })]);
    expect(named(list.items, 'Kebap')).toHaveLength(1);
    expect(list.items.some((r: any) => ['Satışta olmayan', 'Arşivdeki'].includes(r.name))).toBe(false);
    expect(list.total.missing).toBe(list.items.length);
    expect((await recipes({ archived: true })).items).toEqual([]);

    expect(named(await picker(), 'Ayran')).toEqual([{ key: 'c:ay1', name: 'Ayran', category: 'İçecekler', price: 4_500, quantity: 0, onMenu: true }]);
    expect((await picker({ q: 'AYRAN' })).map((r: any) => r.name)).toEqual(['Ayran']);
  });

  it('menüden seçilen ürünün reçetesi aynı anahtara yazılır; ad verilmezse menüden gelir, kâr menü fiyatıyla hesaplanır', async () => {
    const made = (await recipe({ productKey: 'n:kebap' }).expect(201)).body;
    expect(made).toMatchObject({ name: 'Kebap', productKey: 'n:kebap', salePrice: null, effectiveSalePrice: 30_000 });
    const [row, ...more] = named((await recipes()).items, 'Kebap');
    expect(more).toEqual([]);
    expect(row).toMatchObject({ recipeId: made.id, status: 'RECIPE', salePrice: 30_000, soldQuantity: 0, onMenu: true });
    expect(row.margin).not.toBeNull();
    const cost = (await api().get('/stock/costs').query({ businessId: k.A.businessId }).expect(200)).body.items.find((c: any) => c.id === made.id);
    expect(cost.salePrice).toBe(30_000);
  });

  it('satılan ürün ikinci kez yazılmaz ve satış stoktan düşer', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.kebap, 2], [k.items.cay, 1]]);
    await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    const { items } = await recipes();
    expect(named(items, 'Kebap')).toEqual([expect.objectContaining({ status: 'RECIPE', soldQuantity: 2, onMenu: true })]);
    expect(named(items, 'Çay')).toEqual([expect.objectContaining({ status: 'MISSING', soldQuantity: 1, onMenu: true })]);
    const sale = await k.saleOf(t.id);
    expect((await k.db.query('SELECT sum(quantity)::float8 AS q FROM stock_movements WHERE source_id = $1', [sale.id])).rows[0].q).toBe(-2);
  });

  it('seçicide menüdeki ürünler öndedir: çok sayıda eski satış henüz satılmamış ürünü listeden düşürmez', async () => {
    await k.db.query(
      `INSERT INTO sale_items SELECT (jsonb_populate_record(NULL::sale_items, to_jsonb(si) || jsonb_build_object('id', gen_random_uuid(), 'name', 'Eski ürün ' || g, 'product_key', 'n:eski ürün ' || g, 'quantity', 50))).*
         FROM (SELECT i.* FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.business_id = $1 LIMIT 1) si, generate_series(1, 200) g`,
      [k.A.businessId],
    );
    await menuItem({ name: 'Ürün yeni' });
    for (const q of [{}, { q: 'ürün' }]) {
      const res = (await api().get('/stock/recipes/sale-products').query({ businessId: k.A.businessId, ...q }).expect(200)).body;
      expect(res.items).toHaveLength(200);
      expect(res.more).toBe(true);
      expect(named(res.items, 'Ürün yeni')).toEqual([expect.objectContaining({ onMenu: true, quantity: 0 })]);
      const menu = res.items.map((r: any) => r.onMenu);
      expect(menu).toEqual([...menu].sort((x, y) => Number(y) - Number(x)));
    }
    expect((await api().get('/stock/recipes/sale-products').query({ businessId: k.A.businessId, q: 'ayran' }).expect(200)).body.more).toBe(false);
  });

  it('yok sayılan ürün yok sayılı kalır; menüde olmayan reçete işaretlenmez', async () => {
    await api().post('/stock/recipes/ignore').send({ businessId: k.A.businessId, productKey: 'n:tatlı', name: 'Tatlı', ignored: true }).expect((r) => expect(r.status).toBeLessThan(300));
    expect(named((await recipes()).items, 'Tatlı')).toEqual([expect.objectContaining({ status: 'IGNORED', salePrice: 10_000 })]);
    await recipe({ name: 'Kaldırılmış' }).expect(201);
    expect(named((await recipes()).items, 'Kaldırılmış')).toEqual([expect.objectContaining({ status: 'RECIPE', salePrice: null, onMenu: false })]);
  });

  it('başka işletmenin menüsü karışmaz; satış ekranı modülü kapalıyken menü okunmaz', async () => {
    const other = await signup(k.app, 'Öbür Kafe');
    for (const m of ['POS', 'STOCK']) await k.kit.api(other, other).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await k.kit.api(other, other).post('/pos/menu/items').send({ businessId: other.businessId, name: 'Yabancı ürün', price: 100, taxRateBp: 1000 }).expect(201);
    expect(named((await recipes()).items, 'Yabancı ürün')).toEqual([]);
    const second = (await api().post('/businesses').send({ name: 'İkinci işletme' }).expect(201)).body.id;
    await menuItem({ businessId: second, name: 'İkincinin ürünü' });
    expect(named((await recipes()).items, 'İkincinin ürünü')).toEqual([]);

    // Kasa oturumu açıkken modül uçtan kapatılamaz; süresi biten hakta olduğu gibi kapanır.
    await k.db.query(`UPDATE account_modules SET enabled = false WHERE account_id = $1 AND module = 'POS'`, [k.A.accountId]);
    expect(named((await recipes()).items, 'Ayran')).toEqual([]);
    expect(named(await picker(), 'Ayran')).toEqual([]);
    expect(named((await recipes()).items, 'Kebap')).toEqual([expect.objectContaining({ onMenu: false })]);
  });
});
