/**
 * Hareketi olmayan stok kartının birimi değişince reçetenin düşülen miktarı
 * yeni birime çevrilir: 250 g'lık satır kg'a dönen karttan 250 kg düşmez.
 */
import { Client } from 'pg';
import request from 'supertest';

import { SignedUp, testEnv } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('stok biriminin değişmesi ve reçeteler', () => {
  let k: Pos5;
  let A: SignedUp;
  let unit: Record<string, string>;
  let category: string;
  let depot: string;
  let approver: { token: string };
  const api = (p: { token: string } = A) => k.kit.api(p as SignedUp);
  const make = async (path: string, body: object) => (await api().post(path).send({ businessId: A.businessId, ...body }).expect(201)).body.id as string;
  const card = (name: string, u: string, type = 'RAW') => make('/stock/products', { categoryId: category, name, unitId: unit[u], type });
  const toUnit = (id: string, u: string, status = 200) => api().patch(`/stock/products/${id}`).send({ unitId: unit[u] }).expect(status);
  const recipe = (name: string, lines: object[], extra: object = {}) => make('/stock/recipes', { kind: 'MENU', productKey: `c:${name}`, name, lines, ...extra });
  const base = async (recipeId: string, productId: string) => (await k.db.query('SELECT base_quantity::float8 AS q FROM stock_recipe_lines WHERE recipe_id = $1 AND product_id = $2 ORDER BY option_id NULLS FIRST', [recipeId, productId])).rows.map((r) => r.q);
  const cardUnit = async (id: string) => (await k.db.query('SELECT unit_id FROM stock_products WHERE id = $1', [id])).rows[0].unit_id;

  beforeAll(async () => {
    k = await pos5Setup('Birim Lokantası', ['SALES', 'STOCK']);
    A = k.A;
    unit = Object.fromEntries((await api().get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    category = await make('/stock/categories', { name: 'Hammadde' });
    depot = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    await api().post('/roles').send({ name: 'Onaycı', permissions: ['PRODUCTION_MANAGE', 'PRODUCTION_APPROVE', 'STOCK_VIEW'].map((permission) => ({ permission, scope: 'BUSINESS' })) }).expect(201);
    approver = await k.kit.invite('Onaycı', [{ businessId: A.businessId }], 'Onur Onay');
  });
  afterAll(async () => k?.close());

  it('kartın ekranından: ana satır, seçenek satırı ve fire yeni birime çevrilir; satış doğru düşer', async () => {
    const un = await card('Un', 'g');
    const id = await recipe('Börek', [{ productId: un, quantity: 250, unitId: unit.g, wastePercent: 20 }], { groups: [{ name: 'Boy', required: false, options: [{ name: 'Büyük', lines: [{ productId: un, quantity: 0.1, unitId: unit.kg }] }] }] });
    expect(await base(id, un)).toEqual([312.5, 100]);
    await toUnit(un, 'kg');
    expect(await base(id, un)).toEqual([0.3125, 0.1]);
    // Girilen miktar ve birim değişmez.
    expect((await api().get(`/stock/recipes/${id}`).expect(200)).body.lines[0]).toMatchObject({ quantity: 250, wastePercent: 20, baseQuantity: 0.3125, baseUnit: 'kg' });
    const [row] = (await k.db.query(`SELECT meta FROM audit_logs WHERE action = 'stock.product_updated' AND entity_id = $1`, [un])).rows;
    expect(row.meta.changed.recipeLines).toBe(2);

    await api().post('/stock/entries').send({ warehouseId: depot, entryDate: istDay(1), lines: [{ productId: un, quantity: 10, unitId: unit.kg, unitPrice: 4_000 }] }).expect(201);
    await api().put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
    const src = await make('/sales-sources', { name: 'Kasa', kind: 'API' });
    const { key } = (await api().post(`/sales-sources/${src}/keys`).send({ branchId: A.branchId, name: 'Kasa' }).expect(201)).body;
    const sale = { externalId: 'b1', soldAt: new Date(Date.now() - 60_000).toISOString(), total: 100, items: [{ name: 'Börek', quantity: 2, unitPrice: 50 }] };
    await k.db.query('UPDATE stock_recipes SET product_key = $2 WHERE id = $1', [id, 'n:börek']);
    await request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales: [sale] }).expect(200);
    const left = (await k.db.query('SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [depot, un])).rows[0].q;
    expect(left).toBe(9.375);
  });

  it('dosyadan aktarmada da çevrilir; denemede hiçbir şey değişmez', async () => {
    const seker = await card('Şeker', 'g');
    const id = await recipe('Kek', [{ productId: seker, quantity: 40, unitId: unit.g }]);
    const send = (dryRun: boolean) => api().post('/stock/products/import').send({ businessId: A.businessId, dryRun, rows: [{ name: 'Şeker', unit: 'kg' }] }).expect(200);
    expect((await send(true)).body.summary).toMatchObject({ update: 1, error: 0 });
    expect(await base(id, seker)).toEqual([40]);
    expect((await send(false)).body.summary).toMatchObject({ update: 1, error: 0 });
    expect(await base(id, seker)).toEqual([0.04]);
    expect(await cardUnit(seker)).toBe(unit.kg);
  });

  it('miktarı 0 kalan birime geçilmez; reçete ve kart aynı kalır', async () => {
    const safran = await card('Safran', 'g');
    const id = await recipe('Pilav', [{ productId: safran, quantity: 0.02, unitId: unit.g }]);
    const r = await toUnit(safran, 'kg', 409);
    expect(r.body.message).toBe('Safran bu birime geçirilemez: Pilav reçetesindeki miktar 0 kalır. Daha küçük bir birim seçin.');
    const file = (await api().post('/stock/products/import').send({ businessId: A.businessId, dryRun: false, rows: [{ name: 'Safran', unit: 'kg' }] }).expect(200)).body;
    expect(file.rows[0]).toMatchObject({ action: 'ERROR', messages: [r.body.message] });
    expect([await base(id, safran), await cardUnit(safran)]).toEqual([[0.02], unit.g]);
  });

  it('gelmeyen seviye, koli ve fiyat yeni birime çevrilir; şube seviyesi de; gelen değer olduğu gibi yazılır', async () => {
    const levels = { criticalLevel: 5_000, maxLevel: 20_000, listPrice: 30, branchPrice: 45 };
    const seed = async (name: string) => {
      const id = await card(name, 'g');
      await api().patch(`/stock/products/${id}`).send({ ...levels, requestPackQuantity: 2_500 }).expect(200);
      await k.db.query(`INSERT INTO stock_branch_levels (id, account_id, business_id, branch_id, product_id, critical_level, max_level, updated_by_name, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 1500, NULL, 'Test', now())`, [A.accountId, A.businessId, A.branchId, id]);
      return id;
    };
    const read = async (id: string) => {
      const { rows } = await k.db.query(`SELECT p.critical_level::float8 AS critical, p.max_level::float8 AS max, p.list_price AS price, p.branch_price::float8 AS "ownPrice", p.request_pack_quantity::float8 AS pack, b.critical_level::float8 AS "branchCritical", b.max_level::float8 AS "branchMax"
        FROM stock_products p JOIN stock_branch_levels b ON b.product_id = p.id WHERE p.id = $1`, [id]);
      return rows[0];
    };
    const inKg = { critical: 5, max: 20, price: 30_000, ownPrice: 45_000, pack: 2.5, branchCritical: 1.5, branchMax: null };
    const pirinc = await seed('Pirinç');
    await toUnit(pirinc, 'kg');
    expect(await read(pirinc)).toEqual(inKg);
    // Geri dönünce aynı sayılar.
    await toUnit(pirinc, 'g');
    expect(await read(pirinc)).toEqual({ critical: 5_000, max: 20_000, price: 30, ownPrice: 45, pack: 2_500, branchCritical: 1_500, branchMax: null });

    const bulgur = await seed('Bulgur');
    expect((await api().post('/stock/products/import').send({ businessId: A.businessId, dryRun: false, rows: [{ name: 'Bulgur', unit: 'kg', maxLevel: 25 }] }).expect(200)).body.summary).toMatchObject({ update: 1, error: 0 });
    expect(await read(bulgur)).toEqual({ ...inKg, max: 25 });

    // Kart formu üç alanı da gönderir: yazılan sayı yeni birimindir. Çevrilen azami, gelen kritikle denetlenir.
    const nohut = await seed('Nohut');
    await api().patch(`/stock/products/${nohut}`).send({ unitId: unit.kg, criticalLevel: 21 }).expect(400);
    await api().patch(`/stock/products/${nohut}`).send({ unitId: unit.kg, criticalLevel: 4, maxLevel: 8, listPrice: 45_000 }).expect(200);
    expect(await read(nohut)).toEqual({ ...inKg, critical: 4, max: 8, price: 45_000 });
    await api().patch(`/stock/products/${nohut}`).send({ unitId: unit.g, branchPrice: 60 }).expect(200);
    expect(await read(nohut)).toMatchObject({ price: 45, ownPrice: 60, critical: 4_000 });

    // Kuruşa oturmayan liste fiyatı yanlış yazılmaz, boşalır; kesirli tutulan şube fiyatı korunur. 0'a yuvarlanan seviye izlemeyi kapatmaz.
    const kimyon = await card('Kimyon', 'kg');
    await api().patch(`/stock/products/${kimyon}`).send({ listPrice: 250, branchPrice: 260 }).expect(200);
    await toUnit(kimyon, 'g');
    await api().patch(`/stock/products/${kimyon}`).send({ criticalLevel: 0.03 }).expect(200);
    await toUnit(kimyon, 'kg');
    expect((await api().get('/stock/products').query({ businessId: A.businessId, q: 'Kimyon' }).expect(200)).body.items[0]).toMatchObject({ listPrice: null, branchPrice: 260, criticalLevel: 0.0001 });
  });

  it('başka aileye geçen birimde satır olduğu gibi kalır', async () => {
    const sut = await card('Süt', 'lt');
    const id = await recipe('Sütlaç', [{ productId: sut, quantity: 200, unitId: unit.ml }]);
    await toUnit(sut, 'kg');
    expect(await base(id, sut)).toEqual([0.2]);
  });

  it('yarı mamulün verimi, bekleyen sürümü ve malzemesi yeni birime geçer; açık üretim emri birimi kilitler', async () => {
    const maya = await card('Maya', 'g');
    const hamur = await card('Hamur', 'g', 'SEMI');
    const id = await make('/stock/recipes', { kind: 'SEMI', stockProductId: hamur, yieldQuantity: 5_000, explodeOnSale: true, lines: [{ productId: maya, quantity: 100, unitId: unit.g }] });
    await api().post(`/production/recipes/${id}/versions`).send({ yieldQuantity: 6_000, lines: [{ productId: maya, quantity: 150, unitId: unit.g }], note: 'Daha çok maya' }).expect(201);
    await toUnit(maya, 'kg');
    await toUnit(hamur, 'kg');
    expect(await base(id, maya)).toEqual([0.1]);
    expect((await api().get(`/stock/recipes/${id}`).expect(200)).body.yieldQuantity).toBe(5);
    const v = (await k.db.query(`SELECT id, yield_quantity::float8 AS y, lines FROM stock_recipe_versions WHERE recipe_id = $1 AND status = 'PENDING'`, [id])).rows[0];
    expect([v.y, v.lines[0].baseQuantity]).toEqual([6, '0.15']);
    await api(approver).post(`/production/versions/${v.id}/approve`).send({ note: 'Uygun' }).expect(201);
    expect([await base(id, maya), (await api().get(`/stock/recipes/${id}`).expect(200)).body.yieldQuantity]).toEqual([[0.15], 6]);

    const wo = (await api().post('/production/work-orders').send({ recipeId: id, sourceWarehouseId: depot, plannedDate: istDay(0), quantity: 6 }).expect(201)).body.order;
    for (const c of [maya, hamur]) expect((await toUnit(c, 'g', 409)).body.message).toContain('açık bir üretim emrinde');
    await api().post(`/production/work-orders/${wo.id}/cancel`).send({ reason: 'Vazgeçildi' }).expect(201);
    await toUnit(maya, 'g');
    expect(await base(id, maya)).toEqual([150]);
  });

  it('reçete kaydı ile birim değişikliği aynı anda gelince miktar kartın son birimiyle tutar', async () => {
    const tuz = await card('Tuz', 'g');
    const id = await recipe('Çorba', [{ productId: tuz, quantity: 10, unitId: unit.g }]);
    for (let i = 0; i < 6; i++) {
      const to = i % 2 ? 'g' : 'kg';
      await Promise.all([
        toUnit(tuz, to),
        api().put(`/stock/recipes/${id}`).send({ lines: [{ productId: tuz, quantity: 20 + i, unitId: unit.g }] }).expect(200),
      ]);
      expect(await base(id, tuz)).toEqual([to === 'kg' ? (20 + i) / 1000 : 20 + i]);
    }
  });

  it('birim değişirken açılan üretim emri eski birimin miktarıyla donmaz', async () => {
    const irmik = await card('İrmik', 'g');
    const helva = await card('Helva', 'g', 'SEMI');
    const id = await make('/stock/recipes', { kind: 'SEMI', stockProductId: helva, yieldQuantity: 1_000, explodeOnSale: true, lines: [{ productId: irmik, quantity: 250, unitId: unit.g }] });
    const holder = new Client({ connectionString: testEnv().ownerUrl });
    await holder.connect();
    try {
      // Emir işletme kilidinde bekler; birim o arada değişir.
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM businesses WHERE id = $1 FOR UPDATE', [A.businessId]);
      const order = api().post('/production/work-orders').send({ recipeId: id, sourceWarehouseId: depot, plannedDate: istDay(0), quantity: 1 }).then((r) => r);
      for (let n = 0; n < 100 && !Number((await k.db.query(`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows[0].n); n++) await new Promise((r) => setTimeout(r, 20));
      const changed = (await api().patch(`/stock/products/${irmik}`).send({ unitId: unit.kg })).status;
      await holder.query('COMMIT');
      const wo = await order;
      expect([changed, wo.status]).toEqual([200, 201]);
      const [saved] = (await k.db.query('SELECT recipe_snapshot FROM production_work_orders WHERE id = $1', [wo.body.order.id])).rows;
      expect(Number(saved.recipe_snapshot.lines[0].baseQuantity)).toBe(0.25);
      // Satış düşümü malzemeyi tutarken reçete kaydı beklemez.
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM stock_products WHERE id = $1 FOR NO KEY UPDATE', [irmik]);
      const saved2 = await Promise.race([
        api().put(`/stock/recipes/${id}`).send({ yieldQuantity: 1_000, lines: [{ productId: irmik, quantity: 300, unitId: unit.g }] }).then((r) => r.status),
        new Promise((r) => setTimeout(() => r('bekledi'), 3_000)),
      ]);
      await holder.query('COMMIT');
      expect(saved2).toBe(200);
    } finally {
      await holder.end();
    }
  });

  it('yetkisiz rol ve başka işletme birimi değiştiremez', async () => {
    const nane = await card('Nane', 'g');
    await api(approver).patch(`/stock/products/${nane}`).send({ unitId: unit.kg }).expect(403);
    const { signup } = await import('./helpers');
    const other = await signup(k.app);
    await k.kit.api(other).patch(`/stock/products/${nane}`).send({ unitId: unit.kg }).expect((r) => expect([403, 404]).toContain(r.status));
    expect(await cardUnit(nane)).toBe(unit.g);
  });
});
