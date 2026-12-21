/**
 * Kardo üstünlük turu (son tur, üretim): operasyon rotası.
 *
 * Reçeteye sıralı adımlar (hat, sefer başına süre, hazırlık) yazılır; plan
 * kapasitesi adımların hatlarına dağılır; iş emri açılırken adımlar kopyalanır
 * ve sırayla ilerletilir (bitmeyen adımla iş emri tamamlanmaz). Sürümlü
 * reçetede adımlar da dört gözle değişir. Ayrıca: ürün başka şubenin deposuna
 * doğrudan girer; menü reçetesinden üretim reçetesi çıkarılır; iş emri olay
 * günlüğü veritabanında değiştirilemez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('üretim: rota, adım ilerletme, başka şubeye üretim, menüden reçete', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let manager: { token: string };
  let merkez: string;
  let un: string;
  let hamur: string;
  let recipeId: string;
  let hamurHatti: string;
  let firin: string;
  let unit: Record<string, string>;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const level = async (warehouseId: string, productId: string) => {
    const r = await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId]);
    return r.rows[0]?.q ?? 0;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Rota Mutfak');
    B = await signup(app, 'Başka Rota');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === 'İşletme Yöneticisi').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('rota'), roleId, units: [{ businessId: A.businessId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Rota Şefi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    manager = { token: acc.body.accessToken };

    const units = await api(A).get('/stock/units').expect(200);
    unit = Object.fromEntries(units.body.items.map((u: any) => [u.abbreviation, u.id]));
    const whs = await api(A).get('/stock/warehouses').expect(200);
    merkez = whs.body.items.find((w: any) => w.isSales).id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Mutfak' }).expect(201)).body.id;
    const product = async (name: string, extra: object = {}) =>
      (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit.kg, type: 'RAW', ...extra }).expect(201)).body.id as string;
    un = await product('Un');
    hamur = await product('Ekmek hamuru', { type: 'SEMI' });
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: un, quantity: 50, unitId: unit.kg, unitPrice: 2_000 }] }).expect(201);
    recipeId = (
      await api(A)
        .post('/stock/recipes')
        .send({ businessId: A.businessId, kind: 'SEMI', stockProductId: hamur, yieldQuantity: 2, explodeOnSale: false, lines: [{ productId: un, quantity: 1, unitId: unit.kg }] })
        .expect(201)
    ).body.id;
    hamurHatti = (await api(A).post('/production/lines').send({ branchId: A.branchId, warehouseId: merkez, name: 'Hamur hattı', dailyMinutes: 100 }).expect(201)).body.id;
    firin = (await api(A).post('/production/lines').send({ branchId: A.branchId, warehouseId: merkez, name: 'Fırın', dailyMinutes: 480 }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('rota yazılır; liste adım sayısı ve sefer süresini gösterir; başka hesabın hattı reddedilir', async () => {
    const otherWh = (await api(B, B).get('/stock/warehouses').expect(200)).body.items[0].id;
    const otherLine = (await api(B, B).post('/production/lines').send({ branchId: B.branchId, warehouseId: otherWh, name: 'Yabancı', dailyMinutes: 60 }).expect(201)).body.id;
    await api(A)
      .put(`/production/recipes/${recipeId}/steps`)
      .send({ steps: [{ name: 'Yoğurma', lineId: otherLine, minutes: 30 }] })
      .expect(400);
    await api(A).put(`/production/recipes/${recipeId}/steps`).send({ steps: [{ name: 'Yoğurma', minutes: 0 }] }).expect(400);
    const saved = await api(A)
      .put(`/production/recipes/${recipeId}/steps`)
      .send({
        steps: [
          { name: 'Yoğurma', lineId: hamurHatti, minutes: 30, setupMinutes: 10 },
          { name: 'Pişirme', lineId: firin, minutes: 40 },
          { name: 'Soğutma', minutes: 20, note: 'Raf arabasında' },
        ],
      })
      .expect(200);
    expect(saved.body.recipe.steps.map((s: any) => [s.stepNo, s.name, s.lineName, s.minutes, s.setupMinutes])).toEqual([
      [1, 'Yoğurma', 'Hamur hattı', 30, 10],
      [2, 'Pişirme', 'Fırın', 40, 0],
      [3, 'Soğutma', null, 20, 0],
    ]);
    const list = await api(A).get('/production/recipes').query({ businessId: A.businessId }).expect(200);
    expect(list.body.items.find((r: any) => r.id === recipeId)).toMatchObject({ stepCount: 3, routeMinutes: 100 });
    const logged = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = $1 AND action = 'production.steps_saved'`, [recipeId]);
    expect(logged.rows[0].n).toBe(1);
  });

  it('plan kapasitesi adımların hatlarına dağılır', async () => {
    const day = today();
    const plan = (await api(A).post('/production/plans').send({ warehouseId: merkez, name: 'Rota planı', startDate: day, endDate: day }).expect(201)).body.plan;
    // 4 kg / verim 2 → 2 sefer. Yoğurma: 2×30+10 = 70 (hamur hattı); Pişirme 80 + Soğutma 40 kalemin hattına (fırın).
    const res = await api(A)
      .put(`/production/plans/${plan.id}/items`)
      .send({ items: [{ recipeId, lineId: firin, plannedDate: day, quantity: 4 }] })
      .expect(200);
    expect(res.body.items[0]).toMatchObject({ minutes: 190, stepCount: 3, batches: 2 });
    const cap = Object.fromEntries(res.body.capacity.map((c: any) => [c.lineName, [c.required, c.over]]));
    expect(cap).toEqual({ 'Hamur hattı': [70, false], Fırın: [120, false] });
  });

  it('iş emri adımları sırayla ilerler; bitmeyen adımla tamamlanmaz; olaylar değiştirilemez', async () => {
    const wo = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, lineId: firin, plannedDate: today(), quantity: 4 }).expect(201)).body;
    const id = wo.order.id;
    expect(wo.order.steps).toMatchObject({ total: 3, closed: 0, current: 'Yoğurma', diffMinutes: null });
    expect(wo.steps.map((s: any) => [s.stepNo, s.line?.name ?? null, s.plannedMinutes, s.status, s.actions])).toEqual([
      [1, 'Hamur hattı', 70, 'PENDING', []],
      [2, 'Fırın', 80, 'PENDING', []],
      [3, 'Fırın', 40, 'PENDING', []],
    ]);
    // İş emri başlamadan adım başlamaz.
    const early = await api(A).post(`/production/work-orders/${id}/steps/1/start`).send({}).expect(409);
    expect(early.body.code).toBe('STEP_STATE');
    await api(A).post(`/production/work-orders/${id}/start`).send({}).expect(201);
    await api(A).post(`/production/work-orders/${id}/steps/2/start`).send({}).expect(409);
    await api(A).post(`/production/work-orders/${id}/steps/9/start`).send({}).expect(404);
    const s1 = await api(A).post(`/production/work-orders/${id}/steps/1/start`).send({}).expect(201);
    expect(s1.body.steps[0]).toMatchObject({ status: 'IN_PROGRESS', actions: ['done', 'skip'] });
    expect(s1.body.steps[1].actions).toEqual([]);
    await api(A).post(`/production/work-orders/${id}/record`).send({ quantity: 4 }).expect(201);
    const open = await api(A).post(`/production/work-orders/${id}/complete`).send({}).expect(409);
    expect(open.body.code).toBe('STEPS_OPEN');
    await api(A).post(`/production/work-orders/${id}/steps/1/done`).send({}).expect(201);
    await api(A).post(`/production/work-orders/${id}/steps/2/skip`).send({}).expect(400);
    await api(A).post(`/production/work-orders/${id}/steps/2/skip`).send({ note: 'Fırın arızalı, dışarıda pişti' }).expect(201);
    await api(A).post(`/production/work-orders/${id}/steps/3/start`).send({}).expect(201);
    // Durdurulan iş emrinde adım bitirilemez.
    await api(A).post(`/production/work-orders/${id}/stop`).send({}).expect(201);
    await api(A).post(`/production/work-orders/${id}/steps/3/done`).send({}).expect(409);
    await api(A).post(`/production/work-orders/${id}/start`).send({}).expect(201);
    const last = await api(A).post(`/production/work-orders/${id}/steps/3/done`).send({ note: 'Tamam' }).expect(201);
    expect(last.body.steps.map((s: any) => s.status)).toEqual(['DONE', 'SKIPPED', 'DONE']);
    expect(last.body.steps[0].actualMinutes).toBe(0);
    expect(last.body.order.steps).toMatchObject({ total: 3, closed: 3, current: null });
    const done = await api(A).post(`/production/work-orders/${id}/complete`).send({}).expect(201);
    expect(done.body.order.status).toBe('COMPLETED');
    expect(done.body.events.map((e: any) => e.type)).toEqual(['CREATE', 'START', 'STEP_START', 'RECORD', 'STEP_DONE', 'STEP_SKIP', 'STEP_START', 'STOP', 'START', 'STEP_DONE', 'COMPLETE']);
    expect(done.body.events.find((e: any) => e.type === 'STEP_SKIP').note).toBe('2. adım (Pişirme): Fırın arızalı, dışarıda pişti');

    await expect(db.query(`UPDATE production_work_order_events SET note = 'değişti' WHERE work_order_id = $1`, [id])).rejects.toThrow(/değiştirilemez/);

    // Sonradan rota değişse de açık iş emrinin adımları değişmez (kopya).
    const wo2 = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, plannedDate: today(), quantity: 2 }).expect(201)).body;
    await api(A).put(`/production/recipes/${recipeId}/steps`).send({ steps: [{ name: 'Tek adım', minutes: 5 }] }).expect(200);
    const again = await api(A).get(`/production/work-orders/${wo2.order.id}`).expect(200);
    expect(again.body.steps.map((s: any) => s.name)).toEqual(['Yoğurma', 'Pişirme', 'Soğutma']);
    // Hatsız iş emrinde hatsız adımın hattı boş kalır.
    expect(again.body.steps[2].line).toBeNull();
  });

  it('sürümlü reçetede adımlar yalnız onaylı sürümle değişir', async () => {
    const v = await api(A)
      .post(`/production/recipes/${recipeId}/versions`)
      .send({ yieldQuantity: 2, lines: [{ productId: un, quantity: 1, unitId: unit.kg }], steps: [{ name: 'Yoğurma', lineId: hamurHatti, minutes: 25 }, { name: 'Pişirme', lineId: firin, minutes: 35 }], note: 'Rota kısaldı' })
      .expect(201);
    const pending = v.body.items[0];
    expect(pending.steps.map((s: any) => s.name)).toEqual(['Yoğurma', 'Pişirme']);
    // İlk sürüm (eski içerik) adımlarıyla saklandı.
    expect(v.body.items[1].steps.map((s: any) => s.name)).toEqual(['Tek adım']);
    const direct = await api(A).put(`/production/recipes/${recipeId}/steps`).send({ steps: [] }).expect(409);
    expect(direct.body.code).toBe('RECIPE_VERSIONED');
    const approved = await api(manager).post(`/production/versions/${pending.id}/approve`).send({}).expect(201);
    expect(approved.body.recipe.steps.map((s: any) => [s.name, s.minutes])).toEqual([
      ['Yoğurma', 25],
      ['Pişirme', 35],
    ]);
    // Adım içermeyen sürüm adımlara dokunmaz.
    const v2 = (await api(manager).post(`/production/recipes/${recipeId}/versions`).send({ yieldQuantity: 2, lines: [{ productId: un, quantity: 2, unitId: unit.kg }], note: 'Un arttı' }).expect(201)).body.items[0];
    expect(v2.steps).toBeNull();
    // Un iki katı: birim maliyet %100 artıyor, karar notu zorunlu.
    await api(A).post(`/production/versions/${v2.id}/approve`).send({}).expect(400);
    const ok = await api(A).post(`/production/versions/${v2.id}/approve`).send({ note: 'Un artışı onaylandı' }).expect(201);
    expect(ok.body.recipe.steps).toHaveLength(2);
  });

  it('adımın gerçek süresinden duraklama düşülür; plan–gerçek farkı ve rota farkı', async () => {
    const wo = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, lineId: firin, plannedDate: today(), quantity: 2 }).expect(201)).body.order;
    await api(A).post(`/production/work-orders/${wo.id}/start`).send({}).expect(201);
    await api(A).post(`/production/work-orders/${wo.id}/steps/1/start`).send({}).expect(201);
    // Adım 60 dk önce başlamış; arada 30 dk iş emri durmuş gibi (olay günlüğüne yalnız eklenir).
    const acc = await db.query(`SELECT account_id FROM production_work_orders WHERE id = $1`, [wo.id]);
    await db.query(`UPDATE production_work_order_steps SET started_at = now() - interval '60 minutes' WHERE work_order_id = $1 AND step_no = 1`, [wo.id]);
    for (const [type, back] of [
      ['STOP', 50],
      ['START', 20],
    ] as const) {
      await db.query(`INSERT INTO production_work_order_events (id, account_id, work_order_id, type, by_name, at) VALUES (gen_random_uuid(), $1, $2, $3, 'Deneme', now() - ($4 || ' minutes')::interval)`, [acc.rows[0].account_id, wo.id, type, String(back)]);
    }
    const live = await api(A).get(`/production/work-orders/${wo.id}`).expect(200);
    expect(live.body.steps[0]).toMatchObject({ live: true, actualMinutes: 30, pausedMinutes: 30 });
    const done = await api(A).post(`/production/work-orders/${wo.id}/steps/1/done`).send({}).expect(201);
    const s1 = done.body.steps[0];
    expect(s1).toMatchObject({ status: 'DONE', actualMinutes: 30, pausedMinutes: 30, live: false });
    expect(s1.diffMinutes).toBe(30 - s1.plannedMinutes);
    expect(done.body.order.steps).toMatchObject({ plannedMinutes: s1.plannedMinutes, actualMinutes: 30, diffMinutes: 30 - s1.plannedMinutes });
    const xlsx = await api(A).get('/production/work-orders/export').query({ format: 'csv' }).expect(200);
    expect(xlsx.text).toContain('Süre farkı (dk)');

    // Sürüm geçmişinde rota farkı satır satır.
    const v = (await api(A).get(`/production/recipes/${recipeId}/versions`).expect(200)).body.items;
    const withSteps = v.filter((x: any) => x.steps);
    const ilk = withSteps[withSteps.length - 1];
    expect(ilk.stepChanges.map((c: any) => [c.kind, c.name])).toEqual([['added', 'Tek adım']]);
    const ikinci = withSteps[withSteps.length - 2];
    expect(ikinci.stepChanges).toEqual([
      { kind: 'added', name: 'Yoğurma', details: ['1. sıra', '25 dk', 'hat Hamur hattı'] },
      { kind: 'added', name: 'Pişirme', details: ['2. sıra', '35 dk', 'hat Fırın'] },
      { kind: 'removed', name: 'Tek adım', details: ['1. sıradaydı'] },
    ]);
    const pending = (
      await api(A)
        .post(`/production/recipes/${recipeId}/versions`)
        .send({ yieldQuantity: 2, lines: [{ productId: un, quantity: 2, unitId: unit.kg }], steps: [{ name: 'Yoğurma', lineId: hamurHatti, minutes: 20 }, { name: 'Pişirme', lineId: firin, minutes: 35 }], note: 'Yoğurma kısaldı' })
        .expect(201)
    ).body.items[0];
    expect(pending.stepChanges).toEqual([{ kind: 'changed', name: 'Yoğurma', details: ['süre 25 → 20 dk'] }]);
    await api(manager).post(`/production/versions/${pending.id}/reject`).send({ note: 'Gerek yok' }).expect(201);
  });

  it('ürün başka şubenin deposuna doğrudan girer; geri alma oradan çıkarır', async () => {
    const kadikoy = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const kWh = (await api(A).post('/stock/warehouses').send({ branchId: kadikoy, name: 'Kadıköy depo' }).expect(201)).body.id;
    const unBefore = await level(merkez, un);
    const hamurBefore = await level(merkez, hamur);
    const wo = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, outputWarehouseId: kWh, plannedDate: today(), quantity: 2 }).expect(201)).body;
    expect(wo.order.outputBranch).toEqual({ id: kadikoy, name: 'Kadıköy' });
    expect(wo.order.branch.id).toBe(A.branchId);
    const id = wo.order.id;
    await api(A).post(`/production/work-orders/${id}/start`).send({}).expect(201);
    // Yeni rota: 2 adım. Bitmeden tamamlanmaz; atlanarak kapanır.
    await api(A).post(`/production/work-orders/${id}/record`).send({ quantity: 2 }).expect(201);
    expect(await level(kWh, hamur)).toBe(2);
    expect(await level(merkez, hamur)).toBe(hamurBefore);
    expect(await level(merkez, un)).toBeCloseTo(unBefore - 2);
    await api(A).post(`/production/work-orders/${id}/reverse`).send({ reason: 'Yanlış depo' }).expect(201);
    expect(await level(kWh, hamur)).toBe(0);
    expect(await level(merkez, un)).toBeCloseTo(unBefore);
    // Başka hesabın deposu olmaz.
    const otherWh = (await api(B, B).get('/stock/warehouses').expect(200)).body.items[0].id;
    await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, outputWarehouseId: otherWh, plannedDate: today(), quantity: 2 }).expect(404);
  });

  it('menü reçetesinden üretim reçetesi; bağlanınca menü hazır ürünü düşer', async () => {
    const menu = (await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', name: 'Kek dilimi', lines: [{ productId: un, quantity: 100, unitId: unit.g }] }).expect(201)).body.id;
    const cat = (await api(A).get('/stock/categories').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
    const dilim = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Hazır kek dilimi', unitId: unit.kg, type: 'SEMI' }).expect(201)).body.id;
    const raw = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Ham', unitId: unit.kg, type: 'RAW' }).expect(201)).body.id;
    await api(A).post('/production/recipes/from-menu').send({ menuRecipeId: menu, stockProductId: raw, portionsPerBatch: 10 }).expect(400);
    await api(A).post('/production/recipes/from-menu').send({ menuRecipeId: recipeId, stockProductId: dilim, portionsPerBatch: 10 }).expect(400);
    const opts = await api(A).get('/production/recipes/from-menu/options').query({ businessId: A.businessId }).expect(200);
    expect(opts.body).toMatchObject({ canCreate: true, canLink: true });
    expect(opts.body.menus.map((m: any) => m.name)).toContain('Kek dilimi');
    expect(opts.body.menus.find((m: any) => m.name === 'Kek dilimi').lines).toEqual([expect.objectContaining({ productName: 'Un', quantity: 100, unit: 'g' })]);
    expect(opts.body.cards.map((c: any) => c.name)).toEqual(['Hazır kek dilimi']);
    const made = await api(A).post('/production/recipes/from-menu').send({ menuRecipeId: menu, stockProductId: dilim, portionsPerBatch: 10, linkMenu: true }).expect(201);
    expect(made.body).toMatchObject({ yieldQuantity: 10, linked: true });
    const semi = await db.query(`SELECT r.kind, r.yield_quantity::float8 AS y, r.explode_on_sale AS e, l.base_quantity::float8 AS b FROM stock_recipes r JOIN stock_recipe_lines l ON l.recipe_id = r.id WHERE r.id = $1`, [made.body.id]);
    expect(semi.rows).toEqual([{ kind: 'SEMI', y: 10, e: false, b: 1 }]);
    const menuLines = await db.query(`SELECT product_id, base_quantity::float8 AS b FROM stock_recipe_lines WHERE recipe_id = $1 AND option_id IS NULL`, [menu]);
    expect(menuLines.rows).toEqual([{ product_id: dilim, b: 1 }]);
    await api(A).post('/production/recipes/from-menu').send({ menuRecipeId: menu, stockProductId: dilim, portionsPerBatch: 10 }).expect(400);
    const after = await api(A).get('/production/recipes/from-menu/options').query({ businessId: A.businessId }).expect(200);
    expect(after.body.cards).toEqual([]);
    // Yeni reçeteden iş emri açılır ve üretilir.
    const wo = (await api(A).post('/production/work-orders').send({ recipeId: made.body.id, sourceWarehouseId: merkez, plannedDate: today(), quantity: 20 }).expect(201)).body.order;
    await api(A).post(`/production/work-orders/${wo.id}/start`).send({}).expect(201);
    await api(A).post(`/production/work-orders/${wo.id}/record`).send({ quantity: 20 }).expect(201);
    expect(await level(merkez, dilim)).toBe(20);
    // Başka hesap dönüştüremez.
    await api(B, B).post('/production/recipes/from-menu').send({ menuRecipeId: menu, stockProductId: dilim, portionsPerBatch: 1 }).expect(400);
  });
});
