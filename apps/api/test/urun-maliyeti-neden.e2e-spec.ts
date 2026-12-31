/** Ürün maliyeti neden değişti (docs/sozlesme/urun-maliyeti-neden-degisti.md). */
import { signup, SignedUp } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

type Row = Record<string, any>;

describe('ürün maliyeti neden değişti', () => {
  let k: Pos5;
  let kg: string, g: string, category: string, depot: string;
  let et: string, un: string, recipe: string;
  const api = (p?: { token: string }) => k.kit.api((p ?? k.A) as SignedUp);
  const make = async (path: string, body: object) => (await api().post(path).send({ businessId: k.A.businessId, ...body }).expect(201)).body.id as string;
  const card = (name: string) => make('/stock/products', { categoryId: category, name, unitId: kg, type: 'RAW' });
  const buy = (productId: string, unitPrice: number, back: number) => api().post('/stock/entries').send({ warehouseId: depot, entryDate: istDay(back), confirmPriceDeviation: true, lines: [{ productId, quantity: 100, unitId: kg, unitPrice }] }).expect(201);
  const why = async (id = recipe, days = 30) => (await api().get(`/stock/costs/${id}/why`).query({ days }).expect(200)).body as Row;
  const age = (id: string, back: number) => k.db.query("UPDATE stock_recipe_costs SET created_at = created_at - make_interval(days => $2) WHERE recipe_id = $1", [id, back]);
  const line = (productId: string, quantity: number) => ({ productId, quantity, unitId: g });

  beforeAll(async () => {
    k = await pos5Setup('Neden Mutfak', ['SALES', 'STOCK'], false);
    const units = (await api().get('/stock/units').expect(200)).body.items;
    kg = units.find((u: Row) => u.abbreviation === 'kg').id;
    g = units.find((u: Row) => u.abbreviation === 'g').id;
    category = await make('/stock/categories', { name: 'Hammadde' });
    depot = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: Row) => w.isSales).id;
    et = await card('Kıyma');
    un = await card('Un');
    await buy(et, 20_000, 60);
    await buy(un, 2_000, 60);
    recipe = await make('/stock/recipes', { kind: 'MENU', name: 'Köfte', productKey: 'köfte', lines: [line(et, 200), line(un, 100)] });
    await age(recipe, 50);
  });
  afterAll(async () => k?.close());

  it('fiyat payları malzeme malzeme yazılır, toplamları farka eşittir', async () => {
    await buy(et, 30_000, 5);
    await buy(un, 1_500, 4);
    // 42,00 → 61,50: kıyma +20,00, un −0,50
    expect(await why()).toMatchObject({
      status: 'OK', from: istDay(30), short: false, before: 4_200, now: 6_150, change: 1_950, recipe: 0, recipeChanges: [],
      ingredients: [
        { name: 'Kıyma', unit: 'kg', before: 20_000, after: 30_000, effect: 2_000 },
        { name: 'Un', before: 2_000, after: 1_500, effect: -50 },
      ],
    });
  });

  it('reçete değişikliğinin payı fiyatlardan ayrılır ve ne değiştiği yazılır', async () => {
    await api().put(`/stock/recipes/${recipe}`).send({ name: 'Köfte', lines: [line(et, 250), line(un, 100)] }).expect(200);
    const r = await why();
    // Reçete bugünkü hâliyle eski fiyattan 52,00 olurdu.
    expect(r).toMatchObject({ before: 4_200, now: 7_650, change: 3_450, recipe: 1_000 });
    expect(r.ingredients.reduce((a: number, i: Row) => a + i.effect, r.recipe)).toBe(r.change);
    expect(r.recipeChanges).toHaveLength(1);
    expect(r.recipeChanges[0].text).toBe('Kıyma 200 g → 250 g');
  });

  it('geçmiş kısaysa ilk kayıttan başlar; fiyatı eksik malzemede sayı uydurmaz', async () => {
    expect(await why(recipe, 365)).toMatchObject({ status: 'OK', from: istDay(50), short: true, before: 4_200 });
    const tuz = await card('Tuz');
    const eksik = await make('/stock/recipes', { kind: 'MENU', name: 'Çorba', productKey: 'çorba', lines: [line(tuz, 5)] });
    expect(await why(eksik)).toMatchObject({ status: 'INCOMPLETE', now: null, change: null, missing: ['Tuz'], ingredients: [] });
  });

  it('parçalamadan ya da üretimden gelen malzemenin zammı kendi adına ve kendi dönemine yazılır', async () => {
    const but = await card('Kuzu but');
    const made = async (unitCost: number, back: number) => {
      await k.db.query(
        `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, unit_cost, business_date, source_type, created_by_name)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'PRODUCTION_OUTPUT', 10, 10, 10, $6, $7, $8::date, 'PRODUCTION', 'Deneme')`,
        [k.A.accountId, k.A.businessId, k.A.branchId, depot, but, kg, unitCost, istDay(back)],
      );
      await k.db.query('UPDATE stock_products SET last_cost = $2, last_cost_at = $3::date WHERE id = $1', [but, unitCost, istDay(back)]);
    };
    await made(10_000, 60);
    const tandir = await make('/stock/recipes', { kind: 'MENU', name: 'Tandır', productKey: 'tandır', lines: [line(but, 200)] });
    await age(tandir, 50);
    await made(14_000, 10);
    expect(await why(tandir)).toMatchObject({ before: 2_000, now: 2_800, change: 800, recipe: 0, ingredients: [{ name: 'Kuzu but', before: 10_000, after: 14_000, effect: 800 }] });
  });

  it('kıyas gününden önceki parçalama fiyatı "öteki" sayılmaz; yeni parçalama maliyet geçmişine de yazılır', async () => {
    const but = await card('Dana but');
    await k.db.query('UPDATE stock_products SET last_cost = 10000, last_cost_at = $2::date WHERE id = $1', [but, istDay(60)]);
    const kavurma = await make('/stock/recipes', { kind: 'MENU', name: 'Kavurma', productKey: 'kavurma', lines: [line(but, 200)] });
    await age(kavurma, 50);
    const made = (unitCost: number, back: number) =>
      k.db.query(
        `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, unit_cost, business_date, source_type, created_by_name)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'PRODUCTION_OUTPUT', 10, 10, 10, $6, $7, $8::date, 'PRODUCTION', 'Deneme')`,
        [k.A.accountId, k.A.businessId, k.A.branchId, depot, but, kg, unitCost, istDay(back)],
      );
    await made(10_000, 60);
    await made(12_000, 40);
    await made(14_000, 10);
    await k.db.query('UPDATE stock_products SET last_cost = 14000, last_cost_at = $2::date WHERE id = $1', [but, istDay(10)]);
    expect(await why(kavurma)).toMatchObject({ before: 2_400, now: 2_800, change: 400, recipe: 0, ingredients: [{ name: 'Dana but', before: 12_000, after: 14_000, effect: 400 }] });

    const govde = await card('Dana gövde');
    await buy(govde, 16_000, 2);
    await api().post('/production/cuttings').send({ sourceWarehouseId: depot, productId: govde, quantity: 10, unitId: kg, lines: [{ productId: but, quantity: 10, unitId: kg }] }).expect(201);
    const last = (await k.db.query('SELECT cost, reason FROM stock_recipe_costs WHERE recipe_id = $1 ORDER BY created_at DESC LIMIT 1', [kavurma])).rows[0];
    expect(last).toMatchObject({ cost: 3_200, reason: expect.stringContaining('Dana but maliyeti') });
  });

  it('yetki ve kapsam: başka hesap göremez, dönem listeden seçilir', async () => {
    await api().get(`/stock/costs/${recipe}/why`).query({ days: 12 }).expect(400);
    const B = await signup(k.app, 'Başka Mutfak');
    await k.kit.api(B).get(`/stock/costs/${recipe}/why`).expect((r) => { if (![403, 404].includes(r.status)) throw new Error(`beklenmedik ${r.status}`); });
  });
});
