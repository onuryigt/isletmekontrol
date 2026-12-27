/**
 * Kardo üstünlük turu (ikinci tur, üretim): merkez mutfak üretimi.
 *
 * Reçete sürümü dört gözle onaylanır ve reçeteye yazılır; sürümle yönetilen
 * reçete doğrudan değiştirilemez. İş emri kaydı malzemeyi hareket defterinden
 * düşer (parti takipli malzemede ilk biten ilk çıkar), ürünü partiyle sokar,
 * maliyeti yazar; geri alma her şeyi aynı partilere geri koyar. Plan hat ×
 * gün kapasitesini ve malzeme eksiğini hesaplar; kilitlenince iş emri açar.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));

describe('üretim: reçete sürümü, iş emri ve plan', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let manager: { token: string };
  let merkez: string;
  let soguk: string;
  let un: string;
  let seker: string;
  let hamur: string;
  let recipeId: string;
  let unit: Record<string, string>;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const level = async (warehouseId: string, productId: string) => {
    const r = await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId]);
    return r.rows[0]?.q ?? 0;
  };
  const lotRemaining = async (warehouseId: string, productId: string) => {
    const r = await db.query(`SELECT lot_no, remaining::float8 AS r FROM stock_lots WHERE warehouse_id = $1 AND product_id = $2 ORDER BY lot_no`, [warehouseId, productId]);
    return Object.fromEntries(r.rows.map((x) => [x.lot_no, x.r]));
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Merkez Mutfak');
    B = await signup(app, 'Başka Mutfak');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === 'İşletme Yöneticisi').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('uretim'), roleId, units: [{ businessId: A.businessId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Üretim Şefi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    manager = { token: acc.body.accessToken };

    const units = await api(A).get('/stock/units').expect(200);
    unit = Object.fromEntries(units.body.items.map((u: any) => [u.abbreviation, u.id]));
    const whs = await api(A).get('/stock/warehouses').expect(200);
    merkez = whs.body.items.find((w: any) => w.isSales).id;
    soguk = (await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Soğuk Oda' }).expect(201)).body.id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Mutfak' }).expect(201)).body.id;
    const product = async (name: string, unitAbbr: string, extra: object = {}) =>
      (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit[unitAbbr], type: 'RAW', ...extra }).expect(201)).body.id as string;
    un = await product('Un', 'kg');
    seker = await product('Şeker', 'kg', { trackLots: true });
    hamur = await product('Kek hamuru', 'kg', { type: 'SEMI', trackLots: true });
    await api(A)
      .post('/stock/entries')
      .send({
        warehouseId: merkez,
        lines: [
          { productId: un, quantity: 10, unitId: unit.kg, unitPrice: 2_000 },
          { productId: seker, quantity: 2, unitId: unit.kg, unitPrice: 4_000, lotNo: 'S-GEC', expiryDate: istDay(-60) },
          { productId: seker, quantity: 3, unitId: unit.kg, unitPrice: 4_000, lotNo: 'S-ERKEN', expiryDate: istDay(-10) },
        ],
      })
      .expect(201);
    const res = await api(A)
      .post('/stock/recipes')
      .send({ businessId: A.businessId, kind: 'SEMI', stockProductId: hamur, yieldQuantity: 2, explodeOnSale: false, lines: [{ productId: un, quantity: 1, unitId: unit.kg }, { productId: seker, quantity: 200, unitId: unit.g }] })
      .expect(201);
    recipeId = res.body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('reçete sürümü: öneren onaylayamaz, ikinci yetkili onaylar; sürümlü reçete doğrudan değişmez; ret gerekçeli', async () => {
    const proposed = await api(A)
      .post(`/production/recipes/${recipeId}/versions`)
      .send({ yieldQuantity: 2, batchMinutes: 30, lines: [{ productId: un, quantity: 1, unitId: unit.kg }, { productId: seker, quantity: 250, unitId: unit.g }], note: 'Şeker artırıldı' })
      .expect(201);
    expect(proposed.body.items.map((v: any) => [v.versionNo, v.status])).toEqual([
      [2, 'PENDING'],
      [1, 'APPROVED'],
    ]);
    const v2 = proposed.body.items[0];
    expect(v2).toMatchObject({ submittedByMe: true, canDecide: false });
    // Bekleyen öneri varken ikincisi açılmaz.
    const again = await api(manager).post(`/production/recipes/${recipeId}/versions`).send({ yieldQuantity: 2, lines: [{ productId: un, quantity: 1, unitId: unit.kg }], note: 'Deneme' }).expect(409);
    expect(again.body.code).toBe('VERSION_PENDING');
    const own = await api(A).post(`/production/versions/${v2.id}/approve`).send({}).expect(409);
    expect(own.body.code).toBe('FOUR_EYES');
    const pending = await api(manager).get('/production/versions/pending').query({ businessId: A.businessId }).expect(200);
    expect(pending.body.items).toEqual([expect.objectContaining({ id: v2.id, canDecide: true })]);
    const approved = await api(manager).post(`/production/versions/${v2.id}/approve`).send({ note: 'Uygun' }).expect(201);
    expect(approved.body.items.map((v: any) => v.status)).toEqual(['APPROVED', 'SUPERSEDED']);
    const line = await db.query(`SELECT base_quantity::float8 AS b FROM stock_recipe_lines WHERE recipe_id = $1 AND product_id = $2`, [recipeId, seker]);
    expect(line.rows[0].b).toBe(0.25);
    const r = await db.query(`SELECT batch_minutes FROM stock_recipes WHERE id = $1`, [recipeId]);
    expect(r.rows[0].batch_minutes).toBe(30);

    const direct = await api(A).put(`/stock/recipes/${recipeId}`).send({ lines: [{ productId: un, quantity: 5, unitId: unit.kg }] }).expect(409);
    expect(direct.body.code).toBe('RECIPE_VERSIONED');

    const v3 = (await api(manager).post(`/production/recipes/${recipeId}/versions`).send({ yieldQuantity: 3, lines: [{ productId: un, quantity: 2, unitId: unit.kg }], note: 'Verim denemesi' }).expect(201)).body.items[0];
    await api(A).post(`/production/versions/${v3.id}/reject`).send({}).expect(400);
    const rejected = await api(A).post(`/production/versions/${v3.id}/reject`).send({ note: 'Maliyet tutmuyor' }).expect(201);
    expect(rejected.body.items[0]).toMatchObject({ versionNo: 3, status: 'REJECTED', decisionNote: 'Maliyet tutmuyor' });
    // Reçete hâlâ 2. sürümde.
    const y = await db.query(`SELECT yield_quantity::float8 AS y FROM stock_recipes WHERE id = $1`, [recipeId]);
    expect(y.rows[0].y).toBe(2);
  });

  it('reçete kategorisi ve üretim reçeteleri listesi', async () => {
    const c = await api(A).post('/production/categories').send({ businessId: A.businessId, name: 'Hamurlar' }).expect(201);
    await api(A).post('/production/categories').send({ businessId: A.businessId, name: 'hamurlar' }).expect(409);
    await api(A).patch(`/production/recipes/${recipeId}`).send({ categoryId: c.body.id }).expect(200);
    const list = await api(A).get('/production/recipes').query({ businessId: A.businessId }).expect(200);
    expect(list.body.items).toEqual([expect.objectContaining({ id: recipeId, category: { id: c.body.id, name: 'Hamurlar' }, versionNo: 2, pendingVersionNo: null, batchMinutes: 30, unit: 'kg' })]);
    const cats = await api(A).get('/production/categories').query({ businessId: A.businessId }).expect(200);
    expect(cats.body.items[0]).toMatchObject({ name: 'Hamurlar', recipeCount: 1 });
  });

  it('iş emri: başlat, kaydet (malzeme düşer, ürün partiyle girer, maliyet yazılır), tamamla, geri al', async () => {
    const created = await api(A)
      .post('/production/work-orders')
      .send({ recipeId, sourceWarehouseId: merkez, outputWarehouseId: soguk, plannedDate: istDay(0), quantity: 4, expiryDate: istDay(-5) })
      .expect(201);
    const wo = created.body.order;
    expect(wo).toMatchObject({ no: 1, status: 'PLANNED', recipeVersionNo: 2, plannedQuantity: 4, actions: ['start', 'cancel'] });
    const preview = await api(A).get(`/production/work-orders/${wo.id}/preview`).expect(200);
    expect(preview.body).toMatchObject({ quantity: 4, batches: 2, short: false, totalCost: 6_000, unitCost: 1_500 });
    expect(preview.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ productId: un, required: 2, available: 10 }), expect.objectContaining({ productId: seker, required: 0.5 })]));

    // Başlamadan kayıt yapılamaz.
    await api(A).post(`/production/work-orders/${wo.id}/record`).send({ quantity: 1 }).expect(409);
    await api(A).post(`/production/work-orders/${wo.id}/start`).send({}).expect(201);
    await api(A).post(`/production/work-orders/${wo.id}/stop`).send({ note: 'Fırın arızası' }).expect(201);
    await api(A).post(`/production/work-orders/${wo.id}/start`).send({}).expect(201);
    const rec = await api(A).post(`/production/work-orders/${wo.id}/record`).send({ quantity: 3 }).expect(201);
    expect(rec.body.order).toMatchObject({ status: 'IN_PROGRESS', producedQuantity: 3, totalCost: 4_500, unitCost: 1_500 });
    expect(rec.body.order.actions).not.toContain('cancel');
    expect(await level(merkez, un)).toBe(8.5);
    expect(await level(merkez, seker)).toBe(4.625);
    expect(await level(soguk, hamur)).toBe(3);
    // Şeker en yakın son kullanma tarihli partiden düştü.
    expect(await lotRemaining(merkez, seker)).toEqual({ 'S-ERKEN': 2.625, 'S-GEC': 2 });
    const lotNo = `U${istDay(0).replace(/-/g, '')}-1`;
    expect(await lotRemaining(soguk, hamur)).toEqual({ [lotNo]: 3 });
    const consume = rec.body.movements.find((m: any) => m.product.id === seker);
    expect(consume).toMatchObject({ type: 'PRODUCTION_CONSUME', quantity: -0.375, lots: [expect.objectContaining({ lotNo: 'S-ERKEN', quantity: -0.375 })] });

    const done = await api(A).post(`/production/work-orders/${wo.id}/complete`).send({ quantity: 1 }).expect(201);
    expect(done.body.order).toMatchObject({ status: 'COMPLETED', producedQuantity: 4, totalCost: 6_000, lotNo, actions: ['reverse'] });
    expect(done.body.events.map((e: any) => e.type)).toEqual(['CREATE', 'START', 'STOP', 'START', 'RECORD', 'RECORD', 'COMPLETE']);
    const cost = await db.query(`SELECT last_cost::float8 AS c FROM stock_products WHERE id = $1`, [hamur]);
    expect(cost.rows[0].c).toBe(1500);
    const exp = await db.query(`SELECT expiry_date::text AS e FROM stock_lots WHERE product_id = $1`, [hamur]);
    expect(exp.rows[0].e).toBe(istDay(-5));

    const cancel = await api(A).post(`/production/work-orders/${wo.id}/cancel`).send({ reason: 'Yanlış' }).expect(409);
    expect(cancel.body.code).toBe('WORK_ORDER_STATE');
    await api(A).post(`/production/work-orders/${wo.id}/reverse`).send({ reason: 'Ka' }).expect(400);
    const rev = await api(A).post(`/production/work-orders/${wo.id}/reverse`).send({ reason: 'Hamur tutmadı' }).expect(201);
    expect(rev.body.order).toMatchObject({ status: 'REVERSED', actions: [] });
    expect(await level(merkez, un)).toBe(10);
    expect(await level(merkez, seker)).toBe(5);
    expect(await level(soguk, hamur)).toBe(0);
    expect(await lotRemaining(merkez, seker)).toEqual({ 'S-ERKEN': 3, 'S-GEC': 2 });
    const types = await db.query(`SELECT type::text AS t, count(*)::int AS n FROM stock_movements WHERE source_type = 'PRODUCTION' AND source_id = $1 GROUP BY type ORDER BY type`, [wo.id]);
    expect(types.rows).toEqual([
      { t: 'PRODUCTION_CONSUME', n: 4 },
      { t: 'PRODUCTION_OUTPUT', n: 2 },
      { t: 'PRODUCTION_REVERSAL', n: 3 },
    ]);
    const audit = await db.query(`SELECT action FROM audit_logs WHERE entity_id = $1 ORDER BY created_at`, [wo.id]);
    expect(audit.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['production.order_created', 'production.order_recorded', 'production.order_completed', 'production.order_reversed']));
  });

  it('malzeme yetmezse kayıt 409 döner ve hiçbir şey yazılmaz; kayıtsız iş emri iptal edilir', async () => {
    const wo = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, plannedDate: istDay(0), quantity: 100 }).expect(201)).body.order;
    await api(A).post(`/production/work-orders/${wo.id}/start`).send({}).expect(201);
    const short = await api(A).post(`/production/work-orders/${wo.id}/record`).send({ quantity: 100 }).expect(409);
    expect(short.body.code).toBe('INSUFFICIENT_STOCK');
    expect(await level(merkez, un)).toBe(10);
    expect(await level(merkez, hamur)).toBe(0);
    await api(A).post(`/production/work-orders/${wo.id}/complete`).send({}).expect(400);
    const c = await api(A).post(`/production/work-orders/${wo.id}/cancel`).send({ reason: 'Malzeme yok' }).expect(201);
    expect(c.body.order).toMatchObject({ status: 'CANCELLED', closedReason: 'Malzeme yok' });
  });

  it('malzeme yetmezse yalnız stok düzeltme yetkisi olan "yine de kaydet" diyebilir; bakiye eksiye iner', async () => {
    // Üretim yapan ama stok düzeltemeyen görevli.
    const roleId = (await api(A).post('/roles').send({ name: 'Üretim görevlisi', permissions: ['STOCK_VIEW', 'PRODUCTION_MANAGE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('uretimci'), roleId, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Üretim Görevlisi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const worker = { token: acc.body.accessToken as string };
    const wo = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, plannedDate: istDay(0), quantity: 40 }).expect(201)).body.order;
    await api(A).post(`/production/work-orders/${wo.id}/start`).send({}).expect(201);
    const record = (p: { token: string }, body: object) => api(p).post(`/production/work-orders/${wo.id}/record`).send({ quantity: 40, ...body });
    expect((await record(worker, {}).expect(409)).body.code).toBe('INSUFFICIENT_STOCK');
    await record(worker, { force: true }).expect(403);
    expect(await level(merkez, un)).toBe(10);
    // 40 kg hamur: 20 kg un (10 kg var) ve 5 kg şeker (5 kg var).
    const done = await record(A, { force: true }).expect(201);
    expect(done.body.order.producedQuantity).toBe(40);
    expect(await level(merkez, un)).toBe(-10);
    expect(await level(merkez, seker)).toBe(0);
    expect(await level(merkez, hamur)).toBe(40);
    const log = await db.query(`SELECT meta->>'forced' AS forced FROM audit_logs WHERE entity_id = $1 AND action = 'production.order_recorded'`, [wo.id]);
    expect(log.rows).toEqual([{ forced: 'true' }]);
    // Sonraki testlerin bakiyesi eski haline döner.
    await api(A).post(`/production/work-orders/${wo.id}/reverse`).send({ reason: 'Deneme geri alındı' }).expect(201);
    expect([await level(merkez, un), await level(merkez, seker), await level(merkez, hamur)]).toEqual([10, 5, 0]);
  });

  it('geri çağrılan malzeme üretimde kullanılmaz; bir kısmı kullanılan ürün geri alınırken başka üretimin malı düşmez', async () => {
    const make = async () => {
      const wo = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, plannedDate: istDay(0), quantity: 2 }).expect(201)).body.order;
      await api(A).post(`/production/work-orders/${wo.id}/start`).send({}).expect(201);
      return wo.id as string;
    };
    const finish = (id: string, body: object = {}) => api(A).post(`/production/work-orders/${id}/complete`).send({ quantity: 2, ...body });
    const [x, y] = [await make(), await make()];
    await db.query(`UPDATE stock_lots SET quarantined_at = now() WHERE product_id = $1`, [seker]);
    expect((await finish(x).expect(409)).body.code).toBe('LOT_BLOCKED');
    expect((await finish(x, { force: true }).expect(409)).body.code).toBe('LOT_BLOCKED');
    // Partisiz satış depoyu eksiye indirmiş olsa da temiz parti yeter.
    await db.query(`UPDATE stock_levels SET quantity = 0 WHERE warehouse_id = $1 AND product_id = $2`, [merkez, seker]);
    // Temiz parti yetiyorsa üretim sürer ve yalnız ondan düşer.
    await db.query(`UPDATE stock_lots SET quarantined_at = NULL WHERE product_id = $1 AND lot_no = 'S-GEC'`, [seker]);
    const lotX = (await finish(x, { force: true }).expect(201)).body.order.lotNo;
    await db.query(`UPDATE stock_levels SET quantity = quantity + 5 WHERE warehouse_id = $1 AND product_id = $2`, [merkez, seker]);
    expect(await lotRemaining(merkez, seker)).toEqual({ 'S-ERKEN': 3, 'S-GEC': 1.75 });
    await db.query(`UPDATE stock_lots SET quarantined_at = NULL WHERE product_id = $1`, [seker]);
    const lotY = (await finish(y).expect(201)).body.order.lotNo;

    await db.query(`UPDATE stock_lots SET remaining = remaining - 1 WHERE product_id = $1 AND lot_no = $2`, [hamur, lotX]);
    const no = await api(A).post(`/production/work-orders/${x}/reverse`).send({ reason: 'Olmaz' }).expect(409);
    expect(no.body.code).toBe('PRODUCED_LOT_USED');
    expect(await lotRemaining(merkez, hamur)).toMatchObject({ [lotX]: 1, [lotY]: 2 });
    await db.query(`UPDATE stock_lots SET remaining = remaining + 1 WHERE product_id = $1 AND lot_no = $2`, [hamur, lotX]);
    for (const id of [x, y]) await api(A).post(`/production/work-orders/${id}/reverse`).send({ reason: 'Deneme' }).expect(201);
    expect([await level(merkez, un), await level(merkez, seker), await level(merkez, hamur)]).toEqual([10, 5, 0]);
  });

  it('parti takibi üretimden sonra açılmış ürün, depoda başka parti varken geri alınmaz', async () => {
    const make = async () => {
      const id = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, plannedDate: istDay(0), quantity: 2 }).expect(201)).body.order.id as string;
      await api(A).post(`/production/work-orders/${id}/start`).send({}).expect(201);
      await api(A).post(`/production/work-orders/${id}/complete`).send({ quantity: 2 }).expect(201);
      return id;
    };
    const reverse = (id: string, status: number) => api(A).post(`/production/work-orders/${id}/reverse`).send({ reason: 'Deneme' }).expect(status);
    const track = (on: boolean) => db.query(`UPDATE stock_products SET track_lots = $2 WHERE id = $1`, [hamur, on]);
    await track(false);
    const old = await make();
    await track(true);
    const next = await make();
    expect((await reverse(old, 409)).body.code).toBe('PRODUCED_LOT_UNKNOWN');
    await reverse(next, 201);
    // Başka parti kalmadı: düşülecek yanlış mal yok.
    await reverse(old, 201);
    expect([await level(merkez, un), await level(merkez, seker), await level(merkez, hamur)]).toEqual([10, 5, 0]);
  });

  it('ürün başka şubeye girmişse geri almak o şubede de yetki ister; arşivdeki depoya geri alınmaz', async () => {
    const branchId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci Şube' }).expect(201)).body.id;
    const out = (await api(A).post('/stock/warehouses').send({ branchId, name: 'İkinci Depo' }).expect(201)).body.id;
    const wo = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, outputWarehouseId: out, plannedDate: istDay(0), quantity: 2 }).expect(201)).body.order.id;
    await api(A).post(`/production/work-orders/${wo}/start`).send({}).expect(201);
    await api(A).post(`/production/work-orders/${wo}/complete`).send({ quantity: 2 }).expect(201);
    const roleId = (await api(A).post('/roles').send({ name: 'Şube onaycısı', permissions: ['STOCK_VIEW', 'PRODUCTION_MANAGE', 'PRODUCTION_APPROVE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('onayci'), roleId, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Şube Onaycısı', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    const reverse = (p: { token: string }) => api(p).post(`/production/work-orders/${wo}/reverse`).send({ reason: 'Deneme' });
    expect([403, 404]).toContain((await reverse({ token: acc.body.accessToken })).status);
    expect(await level(out, hamur)).toBe(2);
    await db.query(`UPDATE stock_warehouses SET archived_at = now() WHERE id = $1`, [out]);
    expect((await reverse(A).expect(409)).body.code).toBe('WAREHOUSE_ARCHIVED');
    await db.query(`UPDATE stock_warehouses SET archived_at = NULL WHERE id = $1`, [out]);
    await reverse(A).expect(201);
    expect([await level(merkez, un), await level(merkez, seker), await level(out, hamur)]).toEqual([10, 5, 0]);
  });

  it('plan: hat kapasitesi aşımı, malzeme eksiği; kilit iş emri açar, kilit açma iptal eder, başlamış iş emri varsa açılmaz', async () => {
    const line = (await api(A).post('/production/lines').send({ branchId: A.branchId, warehouseId: merkez, name: 'Hamur hattı', dailyMinutes: 480 }).expect(201)).body.id;
    await api(A).post('/production/lines').send({ branchId: A.branchId, warehouseId: merkez, name: 'hamur hattı', dailyMinutes: 60 }).expect(409);
    const plan = (await api(A).post('/production/plans').send({ warehouseId: merkez, name: 'Hafta planı', startDate: istDay(0), endDate: istDay(-2) }).expect(201)).body.plan;
    await api(A).put(`/production/plans/${plan.id}/items`).send({ items: [{ recipeId, lineId: line, plannedDate: istDay(-5), quantity: 2 }] }).expect(400);
    const detail = await api(A)
      .put(`/production/plans/${plan.id}/items`)
      .send({ items: [{ recipeId, lineId: line, plannedDate: istDay(0), quantity: 34 }, { recipeId, lineId: line, plannedDate: istDay(-1), quantity: 4 }] })
      .expect(200);
    // 34 kg / 2 kg verim = 17 sefer × 30 dk = 510 dk > 480 dk.
    expect(detail.body.capacity).toEqual([
      expect.objectContaining({ lineName: 'Hamur hattı', day: istDay(0), required: 510, available: 480, over: true }),
      expect.objectContaining({ day: istDay(-1), required: 60, over: false }),
    ]);
    expect(detail.body.overloaded).toBe(1);
    // 38 kg hamur: 19 kg un gerekir, 10 kg var.
    expect(detail.body.materials[0]).toMatchObject({ productId: un, required: 19, available: 10, shortage: 9 });
    expect(detail.body.canLock).toBe(true);

    const locked = await api(A).post(`/production/plans/${plan.id}/lock`).send({}).expect(201);
    expect(locked.body.plan.status).toBe('LOCKED');
    expect(locked.body.items.map((i: any) => i.workOrder?.status)).toEqual(['PLANNED', 'PLANNED']);
    const edit = await api(A).put(`/production/plans/${plan.id}/items`).send({ items: [] }).expect(409);
    expect(edit.body.code).toBe('PLAN_LOCKED');
    const fromPlan = await api(A).get('/production/work-orders').query({ planId: plan.id }).expect(200);
    expect(fromPlan.body.items).toHaveLength(2);
    expect(fromPlan.body.items[0]).toMatchObject({ line: { id: line, name: 'Hamur hattı' }, planId: plan.id });

    const unlocked = await api(A).post(`/production/plans/${plan.id}/unlock`).send({ reason: 'Miktar değişti' }).expect(201);
    expect(unlocked.body.plan.status).toBe('DRAFT');
    expect(unlocked.body.items.map((i: any) => i.workOrder?.status)).toEqual(['CANCELLED', 'CANCELLED']);

    const relocked = await api(A).post(`/production/plans/${plan.id}/lock`).send({}).expect(201);
    await api(A).post(`/production/work-orders/${relocked.body.items[1].workOrder.id}/start`).send({}).expect(201);
    const blocked = await api(A).post(`/production/plans/${plan.id}/unlock`).send({ reason: 'Tekrar' }).expect(409);
    expect(blocked.body.code).toBe('PLAN_STARTED');
    // Açık iş emri olan hat arşivlenemez.
    await api(A).post(`/production/lines/${line}/archive`).send({ archived: true }).expect(409);
  });

  it('iş emirleri Excel olarak dışa aktarılır; başka hesap göremez', async () => {
    const res = await api(A).get('/production/work-orders/export').query({ format: 'xlsx' }).expect(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    const list = await api(A).get('/production/work-orders').query({ status: 'ALL' }).expect(200);
    const id = list.body.items[0].id;
    await api(B, B).get(`/production/work-orders/${id}`).expect(404);
    const other = await api(B, B).get('/production/work-orders').expect(200);
    expect(other.body.items).toHaveLength(0);
    await api(B, B).get('/production/recipes').query({ businessId: A.businessId }).expect(404);
  });
});
