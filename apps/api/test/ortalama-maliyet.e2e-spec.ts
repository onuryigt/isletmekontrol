/**
 * Ağırlıklı ortalama ve şubeye göre maliyet: satış raporu, işletme ayarı,
 * Birim Maliyetler sayfası, ürün kartı ve günlük stok toplamları.
 */
import request from 'supertest';

import { signup, SignedUp } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);
type Q = Record<string, string>;

describe('ağırlıklı ortalama ve şube maliyeti', () => {
  let k: Pos5;
  let A: SignedUp;
  let kadikoy: string;
  let otherBusiness: string;
  let otherBranch: string;
  let kg: string;
  const depot: Record<string, string> = {};
  const push: Record<string, string> = {};
  const who: Record<'seller' | 'one' | 'branchManager', { token: string }> = {} as never;
  const api = (p: { token: string } = A) => k.kit.api(p as SignedUp);
  const make = async (path: string, body: object, businessId = A.businessId) => (await api().post(path).send({ businessId, ...body }).expect(201)).body.id as string;
  const categories = new Map<string, string>();
  const card = async (name: string, businessId = A.businessId) => {
    if (!categories.has(businessId)) categories.set(businessId, await make('/stock/categories', { name: 'Hammadde' }, businessId));
    return make('/stock/products', { categoryId: categories.get(businessId), name, code: name, unitId: kg, type: 'RAW' }, businessId);
  };
  const buy = async (branchId: string, productId: string, entryDate: string, quantity: number, unitPrice: number | null) =>
    (await api().post('/stock/entries').send({ warehouseId: depot[branchId], entryDate, confirmPriceDeviation: true, lines: [{ productId, quantity, unitId: kg, unitPrice }] }).expect(201)).body.id as string;
  let n = 0;
  async function sell(branchId: string, name: string, day: string, quantity = 1, businessId = A.businessId) {
    if (!push[branchId]) {
      const src = await make('/sales-sources', { name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }, businessId);
      push[branchId] = (await api().post(`/sales-sources/${src}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key;
    }
    const sales = [{ externalId: `o${++n}`, soldAt: `${day}T12:00:00+03:00`, total: 550 * quantity, items: [{ name, quantity, unitPrice: 550, taxRate: 10, category: 'Izgara' }] }];
    const r = await request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${push[branchId]}`).send({ sales }).expect(200);
    expect(r.body.rejected ?? r.body.errors ?? []).toHaveLength(0);
  }
  const keyOf = async (name: string, businessId = A.businessId) =>
    (await k.db.query(`SELECT DISTINCT i.product_key FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.business_id = $1 AND i.name = $2`, [businessId, name])).rows[0].product_key as string;
  /** Bir kilosu bir porsiyon: raporun maliyeti doğrudan malzemenin kilo fiyatıdır. */
  const recipe = async (name: string, productId: string, businessId = A.businessId) =>
    make('/stock/recipes', { kind: 'MENU', productKey: await keyOf(name, businessId), name, lines: [{ productId, quantity: 1, unitId: kg }] }, businessId);
  const report = async (q: Q = {}, p?: { token: string }) => (await api(p).get('/sales-reports/sell-counts').query({ cost: 'yes', from: istDay(30), to: istDay(0), ...(q.businessId === 'ALL' ? {} : { businessId: A.businessId }), ...Object.fromEntries(Object.entries(q).filter(([, v]) => v !== 'ALL')) }).expect(200)).body;
  const cost = async (name: string, day: string, q: Q = {}) => (await report({ from: day, to: day, ...q })).rows.find((r: any) => r.label === name)?.unitCost;
  const settings = (body: object, p?: { token: string }) => api(p).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: false, allowNegative: true, restockReturns: false, ...body });
  /** Yalnız bu hesabın farkı: aynı veritabanındaki başka testler hareket tarihini yönetici olarak değiştirebilir. */
  const diff = async () => {
    await k.db.query('BEGIN');
    await k.db.query('SET LOCAL ROLE isletme_app_test');
    await k.db.query(`SELECT set_config('app.account_id', $1, true)`, [A.accountId]);
    const n = Number((await k.db.query('SELECT stock_daily_totals_diff() AS n')).rows[0].n);
    await k.db.query('ROLLBACK');
    return n;
  };
  const AVG = { costMethod: 'AVERAGE' };
  const OWN = { costScope: 'BRANCH' };

  beforeAll(async () => {
    k = await pos5Setup('Ortalama Izgara', ['SALES', 'STOCK']);
    A = k.A;
    kadikoy = await make('/branches', { name: 'Kadıköy' });
    otherBusiness = (await api().post('/businesses').send({ name: 'Toptan' }).expect(201)).body.id;
    otherBranch = await make('/branches', { name: 'Toptan şube' }, otherBusiness);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    for (const w of (await api().get('/stock/warehouses').expect(200)).body.items) if (w.isSales) depot[w.branchId] = w.id;
    await api().post('/roles').send({ name: 'Satışçı', permissions: [{ permission: 'SALES_VIEW', scope: 'BUSINESS' }] }).expect(201);
    await api().post('/roles').send({ name: 'Tek şube', permissions: [{ permission: 'SALES_VIEW', scope: 'BRANCH' }, { permission: 'STOCK_VIEW', scope: 'BRANCH' }] }).expect(201);
    await api().post('/roles').send({ name: 'Şube stoğu', permissions: [{ permission: 'STOCK_MANAGE', scope: 'BRANCH' }] }).expect(201);
    who.seller = await k.kit.invite('Satışçı', [{ businessId: A.businessId }], 'Sena Satış');
    who.one = await k.kit.invite('Tek şube', [{ branchId: A.branchId }], 'Tuna Tek');
    who.branchManager = await k.kit.invite('Şube stoğu', [{ branchId: A.branchId }], 'Şule Şube');
  });
  afterAll(async () => k?.close());

  it('10 kg 100 TL + 10 kg 200 TL = 150 TL/kg; varsayılan yöntem son alış fiyatıdır; iptal edilen alış ortalamadan çıkar', async () => {
    const et = await card('Et');
    await buy(A.branchId, et, istDay(6), 10, 10_000);
    const second = await buy(A.branchId, et, istDay(4), 10, 20_000);
    for (const d of [7, 5, 4, 3]) await sell(A.branchId, 'Bonfile', istDay(d));
    await recipe('Bonfile', et);

    const plain = await report();
    expect(plain.costInfo).toMatchObject({ method: 'LAST', fallbackIngredients: 0, text: 'Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem 4/4.' });
    expect(plain.costInfo).not.toHaveProperty('byBranch');
    // İlk alıştan önceki satış (7 gün önce) fiyat geçmişi başlamadığı için bugünkü fiyatla.
    expect([await cost('Bonfile', istDay(5)), await cost('Bonfile', istDay(4)), await cost('Bonfile', istDay(3))]).toEqual([10_000, 20_000, 20_000]);

    const average = await report(AVG);
    expect([await cost('Bonfile', istDay(7), AVG), await cost('Bonfile', istDay(5), AVG), await cost('Bonfile', istDay(4), AVG), await cost('Bonfile', istDay(3), AVG)]).toEqual([10_000, 10_000, 15_000, 15_000]);
    expect(average.totals.cost).toBe(50_000);
    expect(average.costInfo).toMatchObject({ method: 'AVERAGE', fallbackIngredients: 0, text: 'Tahmini maliyet: satış günündeki ağırlıklı ortalama ve bugünkü reçete. Ortalaması olmayan malzeme: 0. Maliyeti bilinen kalem 4/4.' });

    const insights = (await api().get(`/stock/products/${et}/insights`).expect(200)).body;
    expect(insights).toMatchObject({ lastCost: 20_000, movingAverageCost: 15_000, costMethod: 'LAST' });

    await api().post(`/stock/entries/${second}/cancel`).send({ reason: 'Yanlış giriş' }).expect(200);
    expect(await cost('Bonfile', istDay(3), AVG)).toBe(10_000);
    expect(await report()).toMatchObject({ totals: { cost: 40_000 } });
    expect(await diff()).toBe(0);
  });

  it('eksi stok ortalamaya katılmaz; fiyatsız giriş yalnız miktarı değiştirir; geriye tarihli alış sonraki günleri düzeltir', async () => {
    const yag = await card('Yağ');
    await buy(A.branchId, yag, istDay(8), 2, 10_000);
    const level = async (quantity: number) => k.db.query(`INSERT INTO stock_movements(id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, created_by_name)
      VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'SALE', $6, 0, 1, $7, $8, 'SALE', 'Satış')`, [A.accountId, A.businessId, A.branchId, depot[A.branchId], yag, quantity, kg, istDay(7)]);
    await level(-5);
    await buy(A.branchId, yag, istDay(6), 10, 20_000);
    await sell(A.branchId, 'Kızartma', istDay(6));
    await recipe('Kızartma', yag);
    // Gün başı stok 2 − 5 = −3: yalnız yeni alış.
    expect(await cost('Kızartma', istDay(6), AVG)).toBe(20_000);
    // 7 kg kaldı; fiyatsız 3 kg eklendi: gün başı 10 kg × 200, 10 kg × 100 → 150.
    await buy(A.branchId, yag, istDay(5), 3, null);
    await buy(A.branchId, yag, istDay(4), 10, 10_000);
    await sell(A.branchId, 'Kızartma', istDay(4));
    expect(await cost('Kızartma', istDay(4), AVG)).toBe(15_000);
    // Unutulan alış geriye tarihli yazılınca gün başı stok artıya döner: 1 kg × 100 + 10 kg × 200.
    await buy(A.branchId, yag, istDay(7), 4, 10_000);
    expect(await cost('Kızartma', istDay(6), AVG)).toBe(Math.round((1 * 10_000 + 10 * 20_000) / 11));
    expect(await diff()).toBe(0);
  });

  it('işletme içi transfer ortalamayı değiştirmez; başka işletmeden gelen transfer değiştirir, iptali geri alır', async () => {
    const un = await card('Un');
    const toptanUn = await card('Un', otherBusiness);
    await buy(A.branchId, un, istDay(6), 10, 10_000);
    await buy(otherBranch, toptanUn, istDay(6), 50, 30_000);
    await sell(kadikoy, 'Ekmek', istDay(0));
    await sell(otherBranch, 'Ekmek', istDay(0), 1, otherBusiness);
    await recipe('Ekmek', un);
    await recipe('Ekmek', toptanUn, otherBusiness);
    const move = async (source: string, target: string, productId: string, extra: object = {}) =>
      (await api().post('/stock/transfers').send({ sourceWarehouseId: depot[source], targetWarehouseId: depot[target], receiveNow: true, lines: [{ productId, quantity: 4, unitId: kg, ...extra }] }).expect(201)).body.id as string;
    await move(A.branchId, kadikoy, un, { unitPrice: 90_000 });
    expect(await cost('Ekmek', istDay(0), AVG)).toBe(10_000);
    // Kadıköy hiç almadı: şube fiyatı istense de işletmenin fiyatı geçerlidir.
    expect(await cost('Ekmek', istDay(0), { ...AVG, ...OWN })).toBe(10_000);

    const sent = (await api().post('/stock/transfers').send({ sourceWarehouseId: depot[otherBranch], targetWarehouseId: depot[A.branchId], transferDate: istDay(2), receiveNow: false, lines: [{ productId: toptanUn, quantity: 10, unitId: kg, unitPrice: 30_000 }] }).expect(201)).body.id as string;
    await api().post(`/stock/transfers/${sent}/receive`).send({}).expect(200);
    expect(await cost('Ekmek', istDay(0), AVG)).toBe(20_000);
    // Gönderilen gün değil girdiği gün geri çıkar; ortalama ilk hâline döner.
    await api().post(`/stock/transfers/${sent}/cancel`).send({ reason: 'Yanlış mal' }).expect(200);
    expect(await cost('Ekmek', istDay(0), AVG)).toBe(10_000);
    const days = (await k.db.query(`SELECT day::text, net_quantity::float8 AS net, priced_quantity::float8 AS priced, priced_value::float8 AS value FROM stock_daily_totals WHERE branch_id = $1 AND product_id = $2 ORDER BY day`, [A.branchId, un])).rows;
    expect(days).toEqual([{ day: istDay(6), net: 10, priced: 10, value: 100_000 }, { day: istDay(0), net: -4, priced: 0, value: 0 }]);
    expect(await cost('Ekmek', istDay(0), { ...AVG, businessId: otherBusiness })).toBe(30_000);
    expect(await diff()).toBe(0);
  });

  it('aynı malzemeyi 100 ve 150 TL alan iki şube raporda ve Birim Maliyetler sayfasında kendi maliyetini görür', async () => {
    const kofte = await card('Köfte');
    await buy(A.branchId, kofte, istDay(5), 10, 10_000);
    await buy(kadikoy, kofte, istDay(4), 10, 15_000);
    await sell(A.branchId, 'Köfte ekmek', istDay(3));
    await sell(kadikoy, 'Köfte ekmek', istDay(3));
    const id = await recipe('Köfte ekmek', kofte);
    const both = async (q: Q) => [await cost('Köfte ekmek', istDay(3), { ...q, branchId: A.branchId }), await cost('Köfte ekmek', istDay(3), { ...q, branchId: kadikoy })];
    expect(await both({})).toEqual([15_000, 15_000]);
    expect(await both(AVG)).toEqual([12_500, 12_500]);
    expect(await both(OWN)).toEqual([10_000, 15_000]);
    expect(await both({ ...AVG, ...OWN })).toEqual([10_000, 15_000]);
    const all = await report({ from: istDay(3), to: istDay(3), q: 'Köfte', ...OWN });
    expect(all.totals.cost).toBe(25_000);
    expect(all.costInfo).toMatchObject({ method: 'LAST', byBranch: true });

    const list = async (q: Q, p?: { token: string }) => (await api(p).get('/stock/costs').query({ businessId: A.businessId, ...q }).expect(200)).body.items.find((x: any) => x.id === id);
    expect(await list({})).toMatchObject({ cost: 15_000 });
    expect(await list({})).not.toHaveProperty('branchCost');
    expect(await list({ branchId: A.branchId })).toMatchObject({ cost: 15_000, branchCost: 10_000, branchDifference: -5_000, branchPricedIngredients: '1/1' });
    expect(await list({ branchId: kadikoy })).toMatchObject({ branchCost: 15_000, branchDifference: 0 });
    // Şubenin almadığı malzemede işletmenin fiyatı.
    expect((await api().get('/stock/costs').query({ businessId: A.businessId, branchId: kadikoy, q: 'Kızartma' }).expect(200)).body.items[0]).toMatchObject({ branchPricedIngredients: '0/1', branchDifference: 0 });
    const csv = (await api().get('/stock/costs/export').query({ businessId: A.businessId, branchId: A.branchId, format: 'csv' }).expect(200)).text;
    expect(csv).toMatch(/Şube maliyeti \(TL\)/);
    // Ayrıntı penceresi: satır satır şubenin fiyatı; şube verilmeden bu alanlar gelmez.
    const detail = async (q: Q, status = 200, p?: { token: string }) => (await api(p).get(`/stock/costs/${id}`).query(q).expect(status)).body;
    expect(await detail({ branchId: A.branchId })).toMatchObject({ cost: 15_000, branchCost: 10_000, branchDifference: -5_000, lines: [{ unitCost: 15_000, cost: 15_000, branchUnitCost: 10_000, branchCost: 10_000, branchPriced: true }] });
    const plain = await detail({});
    expect(plain).not.toHaveProperty('branchCost');
    expect(plain.lines[0]).not.toHaveProperty('branchCost');
    await detail({ branchId: kadikoy }, 403, who.one);
    await detail({ branchId: otherBranch }, 404);
    // Yetki: kendi şubesini görür, ötekini ve başka işletmenin şubesini göremez.
    expect(await list({ branchId: A.branchId }, who.one)).toMatchObject({ branchCost: 10_000 });
    await api(who.one).get('/stock/costs').query({ businessId: A.businessId, branchId: kadikoy }).expect(403);
    await api().get('/stock/costs').query({ businessId: A.businessId, branchId: otherBranch }).expect(404);
    await api(who.seller).get('/stock/costs').query({ businessId: A.businessId, branchId: A.branchId }).expect(403);
  });

  it('işletme ayarı raporu, ikramı ve ana sayfayı değiştirir; eski istek ayarı sıfırlamaz; yetkisiz kişi değiştiremez', async () => {
    const before = await report();
    expect((await api().get('/stock/sale-deduction/settings').query({ businessId: A.businessId }).expect(200)).body).toMatchObject({ costMethod: 'LAST', costByBranch: false });
    await settings(AVG, who.branchManager).expect(403);
    await settings({ costMethod: 'FIFO' }).expect(400);
    expect((await settings({ ...AVG, costByBranch: true }).expect(200)).body).toMatchObject({ costMethod: 'AVERAGE', costByBranch: true });
    expect((await settings({}).expect(200)).body).toMatchObject({ costMethod: 'AVERAGE', costByBranch: true });
    const now = await report();
    expect(now.costInfo).toMatchObject({ method: 'AVERAGE', byBranch: true });
    expect(now.totals).toEqual((await report({ ...AVG, ...OWN })).totals);
    // Rapor, ayara dokunmadan öteki yöntemle de açılır ve eski tutarlar birebir aynıdır.
    const { generatedAt: _a, ...last } = await report({ costMethod: 'LAST', costScope: 'BUSINESS' });
    const { generatedAt: _b, ...old } = before;
    expect(last).toEqual(old);
    const treats = (await api().get('/sales-reports/treats').query({ from: istDay(30), to: istDay(0), businessId: A.businessId }).expect(200)).body;
    expect(treats.notes.join(' ')).toMatch(/ağırlıklı ortalama/);
    const mixed = await report({ businessId: 'ALL' });
    expect(mixed.costInfo).toMatchObject({ method: 'MIXED', byBranch: null });
    const { rows } = await k.db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'stock.sale_settings_saved' ORDER BY created_at LIMIT 1`, [A.accountId]);
    expect(rows[0].meta).toMatchObject({ costMethod: 'AVERAGE', costByBranch: true });
    await settings({ costMethod: 'LAST', costByBranch: false }).expect(200);
    const { generatedAt: _c, ...back } = await report();
    expect(back).toEqual(old);
  });

  it('ortalaması olmayan malzeme sayılır ve son alış fiyatıyla hesaplanır', async () => {
    const tuz = await card('Tuz');
    await api().post(`/stock/products/${tuz}/costs`).send({ unitId: kg, unitCost: 700, effectiveDate: istDay(5) }).expect(201);
    await sell(A.branchId, 'Tuzlu', istDay(1));
    await recipe('Tuzlu', tuz);
    const r = await report({ from: istDay(1), to: istDay(1), ...AVG });
    expect(r.rows.find((x: any) => x.label === 'Tuzlu').unitCost).toBe(700);
    expect(r.costInfo).toMatchObject({ fallbackIngredients: 1 });
    expect(r.costInfo.text).toContain('Ortalaması olmayan malzeme: 1.');
    expect((await api().get(`/stock/products/${tuz}/insights`).expect(200)).body.movingAverageCost).toBeNull();
  });

  it('maliyet yetkisi olmayan kişi hiçbir uçta ortalamayı ya da şube maliyetini görmez', async () => {
    for (const q of [AVG, OWN, { ...AVG, ...OWN }] as Q[]) {
      const r = await report(q, who.seller);
      expect(r.costInfo).toMatchObject({ state: 'NO_PERMISSION', method: null });
      expect(JSON.stringify(r)).not.toMatch(/"unitCost"|"grossProfit"|byBranch/);
    }
    const product = (await k.db.query(`SELECT id FROM stock_products WHERE business_id = $1 AND name = 'Et'`, [A.businessId])).rows[0].id;
    await api(who.seller).get(`/stock/products/${product}/insights`).expect(403);
    await api(who.seller).get('/stock/sale-deduction/settings').query({ businessId: A.businessId }).expect(403);
  });

  it('aynı üründe eş zamanlı girişler günlük toplamı kaybetmez; başka hesap toplamları göremez', async () => {
    const pirinc = await card('Pirinç');
    await Promise.all(Array.from({ length: 6 }, (_, i) => buy(i % 2 ? A.branchId : kadikoy, pirinc, istDay(1), 5, 10_000 + i * 1_000)));
    expect((await k.db.query(`SELECT sum(net_quantity)::float8 AS net, sum(priced_value)::float8 AS value FROM stock_daily_totals WHERE product_id = $1`, [pirinc])).rows[0]).toEqual({ net: 30, value: 5 * (6 * 10_000 + 15_000) });
    expect(await diff()).toBe(0);
    await k.db.query('BEGIN');
    await k.db.query('SET LOCAL ROLE isletme_app_test');
    const B = await signup(k.app, 'Komşu');
    await k.db.query(`SELECT set_config('app.account_id', $1, true)`, [B.accountId]);
    expect((await k.db.query('SELECT count(*)::int AS n FROM stock_daily_totals')).rows[0].n).toBe(0);
    await expect(k.db.query(`INSERT INTO stock_daily_totals(account_id, business_id, branch_id, product_id, day) VALUES ($1, $2, $3, $4, now())`, [A.accountId, A.businessId, A.branchId, pirinc])).rejects.toThrow(/row-level security/);
    await k.db.query('ROLLBACK');
  });
});
