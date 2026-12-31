/**
 * Hedef marjdan fiyat önerisi, elle girilen maliyetin iptali, malzeme
 * tüketiminin ürünlere dağılımı ve dönem sütunlu kullanım dosyası.
 */
import request from 'supertest';
import { Client } from 'pg';

import { as, signup, SignedUp, testEnv } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(240_000);

type Row = Record<string, any>;

describe('stok: fiyat önerisi, maliyet düzeltme ve tüketim', () => {
  let k: Pos5;
  let A: SignedUp;
  let B: SignedUp;
  let kg: string;
  let g: string;
  let category: string;
  let depot: string;
  let branch2: string;
  let pushKey: string;
  let push2: string;
  let holder: Client;
  const who: Record<'viewer' | 'branchManager' | 'nobody', { token: string }> = {} as never;
  const api = (p: { token: string } = A) => k.kit.api(p as SignedUp);
  const get = async (path: string, q: object = {}, p?: { token: string }) => (await api(p).get(path).query(q).expect(200)).body as Row;
  const make = async (path: string, body: object) => (await api().post(path).send({ businessId: A.businessId, ...body }).expect(201)).body.id as string;
  const entry = (productId: string, unitPrice: number | null, day = istDay(3), warehouseId = depot) => api().post('/stock/entries').send({ warehouseId, entryDate: day, lines: [{ productId, quantity: 100, unitId: kg, unitPrice }] }).expect(201);
  const card = (name: string) => make('/stock/products', { categoryId: category, name, unitId: kg, type: 'RAW' });
  const line = (productId: string, quantity: number) => ({ productId, quantity, unitId: g });
  const recipe = async (name: string, lines: object[], extra: object = {}) => (await api().post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', name, lines, ...extra }).expect(201)).body;
  /** Başka hesabın kişisi, kendi hesabında. */
  const foreign = () => as(k.app, B.token, B.accountId);
  let n = 0;
  const sell = async (items: [string, number][], o: { key?: string; daysAgo?: number; type?: string; status?: string; id?: string } = {}) => {
    const externalId = o.id ?? `t${++n}`;
    const sales = [{ externalId, type: o.type, status: o.status, soldAt: new Date(Date.now() - 60_000 - (o.daysAgo ?? 0) * 86_400_000).toISOString(), total: 1100 * items.length, items: items.map(([name, quantity]) => ({ name, quantity, unitPrice: 1100, taxRate: 10, category: 'Yemek' })) }];
    await request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${o.key ?? pushKey}`).send({ sales }).expect(200);
    return externalId;
  };
  const cost = async (id: string) => (await k.db.query(`SELECT last_cost::float8 AS cost, to_char(last_cost_at, 'YYYY-MM-DD') AS day FROM stock_products WHERE id = $1`, [id])).rows[0] as Row;
  const manual = async (id: string, unitCost: number, effectiveDate?: string) => {
    const r = (await api().post(`/stock/products/${id}/costs`).send({ unitId: kg, unitCost, effectiveDate }).expect(201)).body;
    const items = (await get(`/stock/products/${id}/costs`)).items as Row[];
    return { ...r, id: items.filter((i) => i.source === 'MANUAL' && i.unitCost === unitCost).at(0)!.id as string };
  };
  const cancel = (id: string, reason = 'Yanlış girildi', p?: { token: string }) => api(p).post(`/stock/cost-records/${id}/cancel`).send({ reason });

  beforeAll(async () => {
    k = await pos5Setup('Öneri Mutfak', ['SALES', 'STOCK']);
    A = k.A;
    B = await signup(k.app);
    await foreign().put('/modules/STOCK').send({ enabled: true }).expect(200);
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await holder.connect();
    const units = (await get('/stock/units')).items;
    kg = units.find((u: Row) => u.abbreviation === 'kg').id;
    g = units.find((u: Row) => u.abbreviation === 'g').id;
    category = await make('/stock/categories', { name: 'Hammadde' });
    depot = (await get('/stock/warehouses')).items.find((w: Row) => w.isSales && w.branchId === A.branchId).id;
    branch2 = await make('/branches', { name: 'Kadıköy' });
    await api().put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: true }).expect(200);
    await k.db.query('UPDATE stock_settings SET deduct_since = NULL WHERE business_id = $1', [A.businessId]);
    const src = await make('/sales-sources', { name: 'Kasa', kind: 'API' });
    const key = async (branchId: string) => (await api().post(`/sales-sources/${src}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key;
    pushKey = await key(A.branchId!);
    push2 = await key(branch2);
    const role = (name: string, permissions: string[], scope: string) => api().post('/roles').send({ name, permissions: permissions.map((permission) => ({ permission, scope })) }).expect(201);
    await role('Stok gören', ['STOCK_VIEW'], 'BUSINESS');
    await role('Şube stoğu', ['STOCK_VIEW', 'STOCK_MANAGE'], 'BRANCH');
    await role('Katalogcu', ['POS_MANAGE'], 'BUSINESS');
    who.viewer = await k.kit.invite('Stok gören', [{ businessId: A.businessId }], 'Suna Stok');
    who.branchManager = await k.kit.invite('Şube stoğu', [{ branchId: branch2 }], 'Kadir Kadıköy');
    who.nobody = await k.kit.invite('Katalogcu', [{ businessId: A.businessId }], 'Kaan Katalog');
  });
  afterAll(async () => { await holder?.end(); await k?.close(); });

  it('hedef marj: KDV dahil öneri, eksik maliyette boş; hiçbir fiyat değişmez, marj katalogla aynıdır', async () => {
    const et = await card('Dana eti');
    const sos = await card('Fiyatsız sos');
    await entry(et, 25_000);
    const item = (await api().post('/pos/menu/items').send({ businessId: A.businessId, name: 'Dana ızgara', price: 11_000, taxRateBp: 1000 }).expect(201)).body;
    const productKey = (await k.db.query('SELECT product_key FROM pos_menu_items WHERE id = $1', [item.id])).rows[0].product_key;
    const r = await recipe('Dana ızgara', [line(et, 100)], { productKey, salePrice: 11_000 });
    const missing = await recipe('Soslu tabak', [line(et, 100), line(sos, 10)], { salePrice: 9_000 });
    expect(r.cost).toMatchObject({ cost: 2_500, netPrice: 10_000, grossProfit: 7_500, margin: 75 });
    const q = { businessId: A.businessId, targetMargin: 80 };
    const list = await get('/stock/costs', q);
    expect(list).toMatchObject({ priceSuggestion: true, profitBase: 'NET' });
    const of = (l: Row, id: string) => l.items.find((i: Row) => i.id === id);
    expect(of(list, r.id)).toMatchObject({ taxRateBp: 1000, margin: 75, suggestedPrice: 13_750, suggestedDifference: 2_750, suggestionBlocked: null });
    expect(of(list, missing.id)).toMatchObject({ incomplete: true, suggestedPrice: null, suggestedDifference: null, suggestionBlocked: 'COST' });
    expect((await get(`/stock/costs/${r.id}`, { targetMargin: 80, roundTo: 500 })).suggestedPrice).toBe(14_000);
    // Hedefsiz eski istekte öneri alanı yoktur.
    expect(of(await get('/stock/costs', { businessId: A.businessId }), r.id)).not.toHaveProperty('suggestedPrice');
    expect((await get('/stock/recipes', { businessId: A.businessId, kind: 'MENU' })).items.find((i: Row) => i.recipeId === r.id).margin).toBe(75);
    const menu = (await get('/pos/menu', { businessId: A.businessId })).items.find((i: Row) => i.id === item.id);
    expect(menu).toMatchObject({ price: 11_000, marginBp: 7_500 });
    const preview = await api().post('/stock/recipes/preview').send({ businessId: A.businessId, kind: 'MENU', name: 'Dana ızgara', productKey, lines: [line(et, 200)], targetMargin: 50, roundTo: 100 }).expect(200);
    expect(preview.body).toMatchObject({ cost: 5_000, taxRateBp: 1000, suggestedPrice: 11_000, suggestionBlocked: null });
    const csv = (await api().get('/stock/costs/export').query({ ...q, format: 'csv' }).expect(200)).text.replace(/^\uFEFF/, '').split('\r\n').map((l) => l.split(';'));
    expect(csv.find((l) => l[1] === 'Dana ızgara')![csv[0].indexOf('Önerilen fiyat (KDV dahil, TL)')]).toBe('137,50');
    expect((await k.db.query('SELECT sale_price FROM stock_recipes WHERE id = $1', [r.id])).rows[0].sale_price).toBe(11_000);
    for (const targetMargin of [0, 96, 'çok', 50.55]) await api().get('/stock/costs').query({ ...q, targetMargin }).expect(400);
    await api().get('/stock/costs').query({ ...q, roundTo: 7 }).expect(400);
    await api(who.nobody).get('/stock/costs').query(q).expect(403);
    await foreign().get('/stock/costs').query(q).expect((x) => expect([403, 404]).toContain(x.status));
  });

  it('art arda yanlış girilen maliyetler hangi sırayla iptal edilirse edilsin kart yanlıştan önceki maliyete döner', async () => {
    // Açılış ve üretim maliyeti geçmişe yazılmaz: yalnız karttadır.
    const base = async (name: string) => {
      const id = await card(name);
      await k.db.query('UPDATE stock_products SET last_cost = 1000, last_cost_at = $2::date WHERE id = $1', [id, istDay(9)]);
      return id;
    };
    const nohut = await base('Nohut');
    const first = await manual(nohut, 90_000, istDay(4));
    const second = await manual(nohut, 80_000, istDay(3));
    expect((await cancel(first.id).expect(200)).body).toMatchObject({ reverted: false, lastCost: 80_000 });
    expect((await cancel(second.id).expect(200)).body).toMatchObject({ reverted: true, lastCost: 1_000, lastCostAt: istDay(9) });

    // Yanlış maliyetten sonra gelen giriş iptal edilince kart iptal edilmiş maliyete dönmez.
    const mercimek = await base('Mercimek');
    const wrong = await manual(mercimek, 1_300, istDay(4));
    const doc = (await entry(mercimek, 1_200, istDay(3))).body;
    expect((await cancel(wrong.id).expect(200)).body).toMatchObject({ reverted: false, lastCost: 1_200 });
    const entryId = (await k.db.query('SELECT entry_id FROM stock_entry_lines WHERE product_id = $1', [mercimek])).rows[0].entry_id;
    expect(doc).toBeDefined();
    await api().post(`/stock/entries/${entryId}/cancel`).send({ reason: 'Yanlış belge' }).expect((r) => expect([200, 201]).toContain(r.status));
    expect((await cost(mercimek)).cost).toBe(1_000);
  });

  it('başka güne yazılan geri alma tüketimi ve satılan adedi birlikte eksiltir', async () => {
    const kakao = await card('Toz kakao');
    await entry(kakao, 2_000, istDay(9));
    await recipe('Tozlu', [line(kakao, 100)], { productKey: 'n:tozlu' });
    await sell([['Tozlu', 3]], { daysAgo: 5, id: 'gun-degisen' });
    await sell([['Tozlu', 3]], { daysAgo: 2, id: 'gun-degisen', status: 'CANCELLED' });
    const r = await get(`/stock/products/${kakao}/consumption-breakdown`, { from: istDay(3), to: istDay(0) });
    expect(r.total.quantity).toBe(-0.3);
    expect(r.items).toMatchObject([{ name: 'Tozlu', quantity: -0.3, soldQuantity: -3 }]);
  });

  it('kullanım neden değişti: satılan adet, bir adetteki miktar, zayi ve sayım farkı; toplam kullanım raporuyla aynı', async () => {
    const krema = await card('Krema');
    await entry(krema, 2_000, istDay(12));
    const pasta = await recipe('Kremalı', [line(krema, 100)], { productKey: 'n:kremalı' });
    await recipe('Ekler', [line(krema, 50)], { productKey: 'n:ekler' });
    await sell([['Kremalı', 2]], { daysAgo: 5 });
    await api().put(`/stock/recipes/${pasta.id}`).send({ lines: [line(krema, 150)] }).expect(200);
    await sell([['Kremalı', 3]], { daysAgo: 1 });
    await sell([['Ekler', 4]], { daysAgo: 1 });
    const move = (type: string, quantity: number, day: string) => k.db.query(`INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, entered_quantity, entered_unit_id, unit_cost, balance_after, business_date, source_type, created_by_name)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, warehouse_id, product_id, $3::"StockMovementType", $4, abs($4::numeric), entered_unit_id, 2000, 100, $2::date, 'COUNT', 'Deneme' FROM stock_movements WHERE product_id = $1 LIMIT 1`, [krema, day, type, quantity]);
    await move('WASTE', -0.3, istDay(1));
    await move('COUNT_CORRECTION', 0.1, istDay(4));
    const range = { from: istDay(2), to: istDay(0) };
    const path = `/stock/products/${krema}/usage-why`;
    const r = await get(path, range);
    expect(r).toMatchObject({ product: { name: 'Krema', unit: 'kg' }, ...range, previous: { from: istDay(5), to: istDay(3) }, seesCost: true, deductSince: null });
    // Önce: 2 × 100 g satış − 100 g sayım fazlası. Şimdi: 3 × 150 g + 4 × 50 g + 300 g zayi.
    expect(r.before).toEqual({ recipe: 0.2, waste: 0, count: -0.1, actual: 0.1, value: 200 });
    expect(r.after).toEqual({ recipe: 0.65, waste: 0.3, count: 0, actual: 0.95, value: 1_900 });
    expect(r.diff).toBe(0.85);
    expect(r.effects).toEqual({ sold: 0.3, perItem: 0.15, unmatched: 0, waste: 0.3, count: 0.1 });
    expect(r.items).toEqual([
      { key: 'n:kremalı', name: 'Kremalı', before: { soldQuantity: 2, quantity: 0.2 }, after: { soldQuantity: 3, quantity: 0.45 }, diff: 0.25, soldEffect: 0.1, perItemEffect: 0.15 },
      { key: 'n:ekler', name: 'Ekler', before: { soldQuantity: 0, quantity: 0 }, after: { soldQuantity: 4, quantity: 0.2 }, diff: 0.2, soldEffect: 0.2, perItemEffect: 0 },
    ]);
    const usage = await get('/stock/usage', { businessId: A.businessId, ...range });
    expect(usage.why).toBe(true);
    expect(usage.items.find((i: Row) => i.productId === krema)).toMatchObject({ recipe: r.after.recipe, waste: r.after.waste, count: r.after.count, actual: r.after.actual, actualValue: r.after.value });
    // Satıştan düşüm yeni açıldıysa önceki dönem eksiktir; bu yazar.
    await k.db.query('UPDATE stock_settings SET deduct_since = $2::date WHERE business_id = $1', [A.businessId, istDay(4)]);
    expect((await get(path, range)).deductSince).toBe(istDay(4));
    await k.db.query('UPDATE stock_settings SET deduct_since = NULL WHERE business_id = $1', [A.businessId]);
    // Şube kapsamı ve yetki.
    expect((await get(path, range, who.branchManager)).after.actual).toBe(0);
    await api(who.branchManager).get(path).query({ ...range, branchId: A.branchId }).expect(403);
    await api(who.nobody).get(path).query(range).expect(403);
    await foreign().get(path).query(range).expect(404);
    await api().get(path).query({ from: range.to, to: range.from }).expect(400);
  });

  it('malzeme reçeteye sonradan eklenir ya da çıkarılırsa neden satılan adet değil, reçetedir', async () => {
    const sos = await card('Burger sosu');
    const et = await card('Burger eti');
    for (const id of [sos, et]) await entry(id, 2_000, istDay(12));
    const burger = await recipe('Sosburger', [line(et, 100)], { productKey: 'n:sosburger' });
    await recipe('Sade tost', [line(et, 10)], { productKey: 'n:sade tost' });
    await sell([['Sosburger', 3]], { daysAgo: 5 });
    await sell([['Sosburger', 1], ['Sade tost', 2]], { daysAgo: 4 });
    await api().put(`/stock/recipes/${burger.id}`).send({ lines: [line(et, 100), line(sos, 50)] }).expect(200);
    await sell([['Sosburger', 5]], { daysAgo: 1 });
    const range = { from: istDay(2), to: istDay(0) };
    const added = await get(`/stock/products/${sos}/usage-why`, range);
    expect(added.effects).toEqual({ sold: 0, perItem: 0.25, unmatched: 0, waste: 0, count: 0 });
    expect(added.items).toEqual([{ key: 'n:sosburger', name: 'Sosburger', before: { soldQuantity: 4, quantity: 0 }, after: { soldQuantity: 5, quantity: 0.25 }, diff: 0.25, soldEffect: 0, perItemEffect: 0.25 }]);
    // Etin reçeteden çıkarılması: önceki 4 adet 400 g, şimdi 5 adet 0 g.
    await api().put(`/stock/recipes/${burger.id}`).send({ lines: [line(sos, 50)] }).expect(200);
    await sell([['Sosburger', 5]], { daysAgo: 0 });
    const today = { from: istDay(0), to: istDay(0) };
    const gone = await get(`/stock/products/${et}/usage-why`, today);
    expect(gone.items).toEqual([{ key: 'n:sosburger', name: 'Sosburger', before: { soldQuantity: 5, quantity: 0.5 }, after: { soldQuantity: 5, quantity: 0 }, diff: -0.5, soldEffect: 0, perItemEffect: -0.5 }]);
  });

  it('reçeteden çıkarılan malzeme: yanında başka ürün satılan fişte adet de miktar da o ürüne yazılır', async () => {
    const pul = await card('Pul biber');
    await entry(pul, 2_000, istDay(25));
    const lahmacun = await recipe('Lahmacun', [line(pul, 100)], { productKey: 'n:lahmacun' });
    // İki dönemde de 3 adet, 300 g; önceki gün hep şalgamla, ertesi gün çoğu tek başına satıldı.
    await sell([['Lahmacun', 3], ['Şalgam', 3]], { daysAgo: 23 });
    await sell([['Lahmacun', 2]], { daysAgo: 22 });
    await sell([['Lahmacun', 1], ['Şalgam', 1]], { daysAgo: 22 });
    await api().put(`/stock/recipes/${lahmacun.id}`).send({ lines: [line(await card('Nane'), 5)] }).expect(200);
    const why = await get(`/stock/products/${pul}/usage-why`, { from: istDay(22), to: istDay(22) });
    expect(why.before).toMatchObject({ recipe: 0.3 });
    expect(why.effects).toEqual({ sold: 0, perItem: 0, unmatched: 0, waste: 0, count: 0 });
    expect(why.items).toEqual([]);
  });

  it('sayım fazlası dosyada sayı olarak yazılır, metne dönmez', async () => {
    const susam = await card('Susam');
    await entry(susam, 2_000, istDay(4));
    await k.db.query(`INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, entered_quantity, entered_unit_id, unit_cost, balance_after, business_date, source_type, created_by_name)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, warehouse_id, product_id, 'COUNT_CORRECTION', 0.5, 0.5, entered_unit_id, 2000, 100.5, $2::date, 'COUNT', 'Sayım' FROM stock_movements WHERE product_id = $1 LIMIT 1`, [susam, istDay(2)]);
    const csv = (await api().get('/stock/usage/export').query({ businessId: A.businessId, from: istDay(3), to: istDay(0), period: 'month' }).set('Accept-Language', 'tr').expect(200)).text;
    const cells = csv.split('\r\n').find((l) => l.includes(';Susam;'))!.split(';');
    expect(cells.filter((c) => c.includes('0,5'))).toEqual(expect.arrayContaining(['-0,5']));
    expect(csv).not.toContain("'-");
  });

  it('elle maliyetin iptali: önceki geçerli maliyete döner, izi kalır, tekrarı değiştirmez; belgeden gelen iptal edilmez', async () => {
    const un = await card('Un');
    await entry(un, 3_000, istDay(5));
    const wrong = await manual(un, 30_000, istDay(2));
    const r = await recipe('Ekmek', [line(un, 1000)], { salePrice: 50_000 });
    expect(r.cost.cost).toBe(30_000);
    const first = (await cancel(wrong.id).expect(200)).body;
    expect(first).toEqual({ id: wrong.id, status: 'CANCELLED', alreadyCancelled: false, reverted: true, lastCost: 3_000, lastCostAt: istDay(5) });
    expect(await cost(un)).toEqual({ cost: 3_000, day: istDay(5) });
    expect((await get(`/stock/recipes/${r.id}`)).cost.cost).toBe(3_000);
    expect((await cancel(wrong.id).expect(200)).body).toMatchObject({ alreadyCancelled: true, lastCost: 3_000 });
    const history = await get(`/stock/products/${un}/costs`);
    expect(history).toMatchObject({ manualCancel: true, canManage: true });
    expect(history.items.find((i: Row) => i.id === wrong.id)).toMatchObject({ status: 'CANCELLED', cancellable: false, cancelReason: 'Yanlış girildi', cancelledByName: expect.any(String), cancelledAt: expect.any(String) });
    const doc = history.items.find((i: Row) => i.source === 'ENTRY');
    expect(doc.cancellable).toBe(false);
    expect((await cancel(doc.id).expect(409)).body.code).toBe('COST_RECORD_FROM_DOCUMENT');
    expect(await cost(un)).toEqual({ cost: 3_000, day: istDay(5) });
    const log = (await k.db.query(`SELECT meta FROM audit_logs WHERE action = 'stock.cost_cancelled' AND entity_id = $1`, [un])).rows;
    expect(log).toHaveLength(1);
    expect(log[0].meta).toMatchObject({ reason: 'Yanlış girildi', reverted: true, unitCost: 30_000, unitCostAfter: 3_000 });
  });

  it('daha yeni maliyet varken kart değişmez; ara kayıtlar iptal edilince kalan en yeni geçerli kayda döner', async () => {
    const id = await card('Şeker');
    await entry(id, 1_000, istDay(6));
    const older = await manual(id, 2_000, istDay(4));
    const newer = await manual(id, 5_000, istDay(1));
    expect((await cancel(older.id).expect(200)).body).toMatchObject({ reverted: false, lastCost: 5_000 });
    // Önceki maliyeti (2.000) iptal edilmiş bir kayıttandı: ona değil, girişe döner.
    expect((await cancel(newer.id).expect(200)).body).toMatchObject({ reverted: true, lastCost: 1_000, lastCostAt: istDay(6) });
    // Geçmişe yazılmamış (üretim, açılış) maliyetten sonra girilen elle maliyet, iptalde ona ve onun gününe döner.
    await k.db.query('UPDATE stock_products SET last_cost = 1500, last_cost_at = $2 WHERE id = $1', [id, istDay(3)]);
    const over = await manual(id, 9_000, istDay(0));
    expect((await cancel(over.id).expect(200)).body).toMatchObject({ reverted: true, lastCost: 1_500, lastCostAt: istDay(3) });
    // Hiç maliyeti olmayan kart maliyetsize döner.
    const bare = await card('Maliyetsiz');
    const only = await manual(bare, 700);
    expect((await cancel(only.id).expect(200)).body).toMatchObject({ reverted: true, lastCost: null, lastCostAt: null });
  });

  it('iki kişi aynı anda iptal edince tek iptal yazılır; iptal ile yeni maliyet birbirini ezmez', async () => {
    const id = await card('Tuz');
    await entry(id, 1_000, istDay(6));
    const { race, row } = raceKit(() => k.db as unknown as Client, () => holder);
    const wrong = await manual(id, 8_000, istDay(2));
    const twice = await race(row('stock_products', id), () => cancel(wrong.id), () => cancel(wrong.id));
    expect(codes(twice)).toEqual([200, 200]);
    expect(twice.map((r) => r.body.alreadyCancelled).sort()).toEqual([false, true]);
    expect((await k.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'stock.cost_cancelled' AND entity_id = $1`, [id])).rows[0].n).toBe(1);
    const again = await manual(id, 6_000, istDay(2));
    const mixed = await race(row('stock_products', id), () => cancel(again.id), () => api().post(`/stock/products/${id}/costs`).send({ unitId: kg, unitCost: 4_000, effectiveDate: istDay(1) }));
    expect(codes(mixed)).toEqual([200, 201]);
    expect(await cost(id)).toEqual({ cost: 4_000, day: istDay(1) });
    const last = (await get(`/stock/products/${id}/costs`)).items.find((i: Row) => i.unitCost === 4_000);
    // İkinci istek birincinin sonucunu gördü.
    expect(last.previousCost).toBe(1_000);
  });

  it('iptal yetkisi: gören, başka şubenin yöneticisi, yetkisiz ve başka işletme yapamaz; gerekçe zorunlu', async () => {
    const id = await card('Yağ');
    const rec = await manual(id, 5_000);
    await cancel(rec.id, 'Yanlış girildi', who.viewer).expect(403);
    await cancel(rec.id, 'Yanlış girildi', who.branchManager).expect(403);
    await cancel(rec.id, 'Yanlış girildi', who.nobody).expect(403);
    await foreign().post(`/stock/cost-records/${rec.id}/cancel`).send({ reason: 'Yanlış girildi' }).expect(404);
    for (const reason of ['yok', '         ', undefined]) await api().post(`/stock/cost-records/${rec.id}/cancel`).send({ reason }).expect(400);
    expect(await cost(id)).toMatchObject({ cost: 5_000 });
    expect((await get(`/stock/products/${id}/costs`, {}, who.viewer)).items[0].cancellable).toBe(false);
  });

  it('tüketimin ürünlere dağılımı satış tüketimine eşittir; reçetesiz ürün ayrı yazılır', async () => {
    const sut = await card('Süt');
    const kakao = await card('Kakao');
    await entry(sut, 3_333, istDay(6));
    const latte = await recipe('Sütlü kahve', [line(sut, 200)], { salePrice: 9_000 });
    const mocha = await recipe('Mocha', [line(sut, 133.3333), line(kakao, 20)], { salePrice: 9_000 });
    const old = await recipe('Eski tatlı', [line(sut, 50)], { salePrice: 9_000 });
    await recipe('Kakaolu', [line(kakao, 5)], { salePrice: 9_000 });
    await sell([['Sütlü kahve', 2], ['Mocha', 1], ['Simit', 3]]);
    await sell([['Sütlü kahve', 1]], { daysAgo: 1 });
    await sell([['Mocha', 3], ['Kakaolu', 1]], { daysAgo: 1 });
    await sell([['Eski tatlı', 1], ['Kakaolu', 2]], { daysAgo: 1 });
    await sell([['Sütlü kahve', 1]], { type: 'RETURN' });
    const gone = await sell([['Mocha', 5]]);
    await sell([['Mocha', 5]], { id: gone, status: 'CANCELLED' });
    await sell([['Sütlü kahve', 4], ['Simit', 1]], { key: push2 });
    // Reçete sonradan değişti: tatlı artık süt kullanmıyor.
    await api().put(`/stock/recipes/${old.id}`).send({ lines: [line(kakao, 5)] }).expect(200);

    const path = `/stock/products/${sut}/consumption-breakdown`;
    const range = { from: istDay(4), to: istDay(0) };
    const timeline = async (q: object, p?: { token: string }) => (await get(`/stock/products/${sut}/timeline`, { granularity: 'day', ...range, ...q }, p)).totals.out.sale as number;
    const check = async (q: object, p?: { token: string }) => {
      const b = await get(path, { ...range, ...q }, p);
      const sum = b.items.reduce((a: number, i: Row) => a + Math.round(i.quantity * 10_000), Math.round(b.unmatched.quantity * 10_000)) / 10_000;
      expect(sum).toBe(b.total.quantity);
      expect(b.total.quantity).toBeCloseTo(await timeline(q, p), 4);
      if (b.seesCost) expect(b.items.reduce((a: number, i: Row) => a + i.value, b.unmatched.value)).toBe(b.total.value);
      return b;
    };
    const branch = await check({ branchId: A.branchId });
    // 2 + 1 - 1 latte (200 g), 1 + 3 mocha (133,3333 g), eşleşmeyen 50 g.
    expect(branch.items.map((i: Row) => [i.name, i.soldQuantity, i.recipeId, i.via])).toEqual([['Mocha', 4, mocha.id, 'RECIPE'], ['Sütlü kahve', 2, latte.id, 'RECIPE']]);
    expect(branch.items[1].quantity).toBeCloseTo(0.4, 3);
    expect(branch.unmatched).toMatchObject({ quantity: 0.05, receipts: 1 });
    expect(branch.product.unit).toBe('kg');
    expect(branch.withoutRecipe).toMatchObject({ count: 1, quantity: 3, items: [{ name: 'Simit', quantity: 3, receipts: 1 }] });
    const all = await check({});
    expect(all.items[0]).toMatchObject({ name: 'Sütlü kahve', soldQuantity: 6 });
    expect(all.withoutRecipe).toMatchObject({ quantity: 4 });
    const day = await check({ branchId: A.branchId, from: istDay(1), to: istDay(1) });
    expect(day.items.map((i: Row) => [i.name, i.soldQuantity])).toEqual([['Mocha', 3], ['Sütlü kahve', 1]]);
    const empty = await check({ from: istDay(20), to: istDay(10) });
    expect(empty).toMatchObject({ total: { quantity: 0 }, items: [], withoutRecipe: { count: 0 } });

    // Şube yetkisi: yalnız kendi şubesi; başka şube, yetkisiz rol ve başka işletme reddedilir.
    const own = await check({}, who.branchManager);
    expect(own.branches.map((b: Row) => b.id)).toEqual([branch2]);
    expect(own.items).toEqual([expect.objectContaining({ name: 'Sütlü kahve', soldQuantity: 4, quantity: 0.8 })]);
    await api(who.branchManager).get(path).query({ ...range, branchId: A.branchId }).expect(403);
    await api(who.nobody).get(path).query(range).expect(403);
    await foreign().get(path).query(range).expect(404);
    await api().get(path).query({ from: istDay(0), to: istDay(4) }).expect(400);
  });

  it('kullanım dosyasında dönem sütunlarının toplamı ekran tablosuyla tutar', async () => {
    const id = await card('Pirinç');
    await entry(id, 5_000, istDay(20));
    await recipe('Pilav', [line(id, 66.6667)], { salePrice: 9_000 });
    for (const daysAgo of [0, 1, 1, 9, 16]) await sell([['Pilav', 1]], { daysAgo });
    const reason = (await get('/stock/waste-reasons', { businessId: A.businessId })).items[0].id;
    await api().post('/stock/wastes').send({ warehouseId: depot, wasteDate: istDay(2), lines: [{ productId: id, quantity: 0.123, unitId: kg, reasonId: reason }] }).expect(201);
    const q = { businessId: A.businessId, from: istDay(18), to: istDay(0) };
    const num = (s: string) => Number(s.replace(',', '.'));
    for (const [period, count] of [['day', 19], ['week', null], ['month', null]] as const) {
      const screen = await get('/stock/usage', { ...q, period });
      expect(screen.periodExport).toBe(true);
      const item = screen.items.find((i: Row) => i.productId === id);
      for (const measure of ['actual', 'recipe', 'waste'] as const) {
        const res = await api().get('/stock/usage/export').set('Accept-Language', 'tr').query({ ...q, period, measure, format: 'csv' }).expect(200);
        const rows = res.text.replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(';'));
        const head = rows[0];
        const until = head.findIndex((h) => h.startsWith('Toplam:'));
        const mine = rows.find((r) => r[1] === 'Pirinç')!;
        if (count) expect(until - 3).toBe(count);
        else expect(until - 3).toBeGreaterThanOrEqual(1);
        const sum = Math.round(mine.slice(3, until).reduce((a, c) => a + num(c), 0) * 10_000) / 10_000;
        expect([period, measure, sum]).toEqual([period, measure, item[measure]]);
        expect(num(mine[until])).toBe(item[measure]);
        expect(num(mine.at(-1)!)).toBeCloseTo(item.actualValue / 100, 2);
        expect(num(rows.at(-1)!.at(-1)!)).toBeCloseTo(screen.total.actualValue / 100, 2);
      }
    }
    const xlsx = await api().get('/stock/usage/export').query({ ...q, period: 'week', format: 'xlsx' }).expect(200);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
    await api(who.nobody).get('/stock/usage/export').query(q).expect(403);
    await foreign().get('/stock/usage/export').query(q).expect((x) => { if (x.status === 200) expect(x.text).not.toContain('Pirinç'); else expect([403, 404]).toContain(x.status); });
    const own = (await api(who.branchManager).get('/stock/usage/export').query(q).expect(200)).text;
    expect(own).not.toContain('Pirinç');
    await api().get('/stock/usage/export').query({ ...q, period: 'hour' }).expect(400);
  });
});
