/**
 * Raf ömrü, sevkte parti seçimi ve geri çağırma zinciri.
 *
 * Raf ömrü olan malın son günü girişte hesaplanır; uyarı günü, sevk sınırı ve fiyat
 * sapma sınırı ürüne göre çalışır. Sevkte seçilen parti düşer ve hedefte aynı parti
 * açılır. Geri çağrılan malzemenin girdiği üretim partileri zincir halinde görünür;
 * kalan miktar imha ve iade arasında bölünür. Alanlar boşken eski sıra geçerlidir.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(120_000);
const TZ = 'Europe/Istanbul';
/** Bugünden `n` gün sonrası (eksi: öncesi). */
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86_400_000));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

type Person = { token: string };

describe('raf ömrü, parti seçimi ve geri çağırma zinciri', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  /** İşletme yetkilisi (dört gözün ikinci kişisi). */
  let second: Person;
  /** Yalnız Kadıköy'ün müdürü ve personeli. */
  let kmgr: Person;
  let staff: Person;
  let kadikoy: string;
  let merkez: string;
  let soguk: string;
  let kdepo: string;
  let cat: string;
  let unit: Record<string, string>;
  let uploadDir: string;
  let et: string;

  const api = (p: Person, account = A) => as(app, p.token, account.accountId);
  const invite = async (role: string, units: object[], name: string): Promise<Person> => {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === role).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('zincir'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    return { token: acc.body.accessToken };
  };
  const card = async (name: string, extra: object = {}, abbr = 'kg') =>
    (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit[abbr], trackLots: true, ...extra }).expect(201)).body.id as string;
  const buy = (productId: string, quantity: number, extra: object = {}, entry: object = {}, warehouseId = merkez) =>
    api(A).post('/stock/entries').send({ warehouseId, ...entry, lines: [{ productId, quantity, unitId: unit.kg, ...extra }] });
  const lots = async (q: object) => (await api(A).get('/stock/lots').query({ state: 'ALL', ...q }).expect(200)).body.items as any[];
  const lot = async (warehouseId: string, productId: string, lotNo: string) => (await lots({ warehouseId, productId })).find((l) => l.lotNo === lotNo);
  const left = async (warehouseId: string, productId: string) => Object.fromEntries((await lots({ warehouseId, productId })).map((l) => [l.lotNo, l.remaining]));
  const send = (body: { lines: object[] } & Record<string, unknown>, who: Person = A) => api(who).post('/stock/transfers').send({ sourceWarehouseId: merkez, targetWarehouseId: kdepo, ...body });
  const diff = async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE isletme_app_test');
    await db.query(`SELECT set_config('app.account_id', $1, true)`, [A.accountId]);
    const n = Number((await db.query('SELECT stock_daily_totals_diff() AS n')).rows[0].n);
    await db.query('ROLLBACK');
    return n;
  };
  const recipe = async (stockProductId: string, inputs: [string, number][]) =>
    (await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId, yieldQuantity: 1, explodeOnSale: false, lines: inputs.map(([productId, quantity]) => ({ productId, quantity, unitId: unit.kg })) }).expect(201)).body.id as string;
  const produce = async (recipeId: string, quantity: number, extra: object = {}) => {
    const wo = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, outputWarehouseId: merkez, plannedDate: day(0), quantity, ...extra }).expect(201)).body.order;
    await api(A).post(`/production/work-orders/${wo.id}/start`).send({}).expect(201);
    return (await api(A).post(`/production/work-orders/${wo.id}/complete`).send({ quantity }).expect(201)).body;
  };
  const openRecall = async (productId: string, lotNo: string, extra: object = {}) =>
    (await api(A).post('/stock/recalls').send({ businessId: A.businessId, productId, lotNo, source: 'SUPPLIER', reason: 'Yabancı madde', ...extra }).expect(201)).body;

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'zincir-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Zincir Mutfak');
    B = await signup(app, 'Başka Mutfak');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    kadikoy = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    second = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'İkinci Yetkili');
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoy }], 'Müdür Kadıköy');
    staff = await invite('Personel', [{ branchId: kadikoy }], 'Ali Personel');
    unit = Object.fromEntries((await api(A).get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    const whs = (await api(A).get('/stock/warehouses').expect(200)).body.items;
    merkez = whs.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    kdepo = whs.find((w: any) => w.branchId === kadikoy && w.isSales).id;
    soguk = (await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Soğuk Oda' }).expect(201)).body.id;
    cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Gıda' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  describe('ürün kartı', () => {
    it('raf ömrü 5 gün olan malın son günü girişte hesaplanır; yazılan gün geçerlidir', async () => {
      const p = await card('Taze peynir', { shelfLifeDays: 5 });
      const entry = (await buy(p, 4, { lotNo: 'P-1' }).expect(201)).body;
      expect(entry.lots).toEqual([expect.objectContaining({ lotNo: 'P-1', expiryDate: day(5), expiryComputed: true, quantity: 4 })]);
      expect(await lot(merkez, p, 'P-1')).toMatchObject({ expiryDate: day(5), daysLeft: 5, expiryComputed: true });
      // Gün, malın giriş gününden sayılır.
      await buy(p, 1, { lotNo: 'P-0' }, { entryDate: day(-2) }).expect(201);
      expect(await lot(merkez, p, 'P-0')).toMatchObject({ expiryDate: day(3) });
      await buy(p, 1, { lotNo: 'P-2', expiryDate: day(9) }).expect(201);
      expect(await lot(merkez, p, 'P-2')).toMatchObject({ expiryDate: day(9), expiryComputed: false });
    });

    it('aynı partinin ikinci girişi hesaplanan gün yüzünden reddedilmez; yazılı gün hesaplananın yerine geçer', async () => {
      const p = await card('Kaymak', { shelfLifeDays: 5 });
      await buy(p, 1, { lotNo: 'K-1' }, { entryDate: day(-2) }).expect(201);
      await buy(p, 1, { lotNo: 'K-1' }).expect(201);
      expect(await lot(merkez, p, 'K-1')).toMatchObject({ remaining: 2, expiryDate: day(3) });
      await buy(p, 1, { lotNo: 'K-1', expiryDate: day(8) }).expect(201);
      expect(await lot(merkez, p, 'K-1')).toMatchObject({ remaining: 3, expiryDate: day(8), expiryComputed: false });
      await buy(p, 1, { lotNo: 'K-1' }).expect(201);
      expect(await lot(merkez, p, 'K-1')).toMatchObject({ remaining: 4, expiryDate: day(8) });
      await buy(p, 1, { lotNo: 'K-1', expiryDate: day(9) }).expect(400);
    });

    it('aynı gün iki numarasız giriş, raf ömrü arada değişse de kaydolur', async () => {
      const p = await card('Labne', { shelfLifeDays: 5 });
      await buy(p, 1).expect(201);
      await api(A).patch(`/stock/products/${p}`).send({ shelfLifeDays: 10 }).expect(200);
      await buy(p, 1).expect(201);
      expect((await lots({ productId: p })).map((l) => [l.expiryDate, l.remaining])).toEqual([[day(5), 1], [day(10), 1]]);
    });

    it('raf ömrü boşken parti tarihsiz açılır', async () => {
      const p = await card('Tuz');
      await buy(p, 1, { lotNo: 'T-1' }).expect(201);
      expect(await lot(merkez, p, 'T-1')).toMatchObject({ expiryDate: null, expiryState: 'NONE', expiryComputed: false });
    });

    it('sınırlar kartta okunur, değişir, boşaltılır; hatalı değer reddedilir', async () => {
      const p = await card('Yoğurt', { shelfLifeDays: 20, minShipDays: 7, expiryWarnDays: 4, priceDeviationPct: 30 });
      const got = (await api(A).get(`/stock/products/${p}`).expect(200)).body;
      expect(got.product ?? got).toMatchObject({ shelfLifeDays: 20, minShipDays: 7, expiryWarnDays: 4, priceDeviationPct: 30 });
      for (const bad of [{ shelfLifeDays: 0 }, { minShipDays: -1 }, { expiryWarnDays: 400 }, { priceDeviationPct: 501 }, { shelfLifeDays: 2.5 }]) await api(A).patch(`/stock/products/${p}`).send(bad).expect(400);
      // Eski ekranın kaydı alanlara dokunmaz.
      const kept = (await api(A).patch(`/stock/products/${p}`).send({ name: 'Süzme yoğurt' }).expect(200)).body;
      expect(kept).toMatchObject({ shelfLifeDays: 20, minShipDays: 7, expiryWarnDays: 4, priceDeviationPct: 30 });
      const cleared = (await api(A).patch(`/stock/products/${p}`).send({ shelfLifeDays: null, minShipDays: null, expiryWarnDays: null, priceDeviationPct: null }).expect(200)).body;
      expect(cleared).toMatchObject({ shelfLifeDays: null, minShipDays: null, expiryWarnDays: null, priceDeviationPct: null });
    });

    it('uyarı günü ürüne göre çalışır: listede, özette ve süzgeçte', async () => {
      const near = await card('Çilek', { expiryWarnDays: 2 });
      const far = await card('Konserve', { expiryWarnDays: 30 });
      const plain = await card('Bisküvi');
      for (const p of [near, far, plain]) await buy(p, 1, { lotNo: 'U-1', expiryDate: day(5) }).expect(201);
      await buy(far, 1, { lotNo: 'U-2', expiryDate: day(20) }).expect(201);
      const stateOf = async (p: string, no: string) => (await lot(merkez, p, no)).expiryState;
      expect([await stateOf(near, 'U-1'), await stateOf(far, 'U-1'), await stateOf(plain, 'U-1'), await stateOf(far, 'U-2')]).toEqual(['OK', 'SOON', 'SOON', 'SOON']);
      const soon = async (productId: string) => (await api(A).get('/stock/lots').query({ state: 'SOON', productId }).expect(200)).body;
      expect((await soon(near)).items).toHaveLength(0);
      expect((await soon(near)).summary.soon).toBe(0);
      expect((await soon(far)).items.map((l: any) => l.lotNo)).toEqual(['U-1', 'U-2']);
      expect((await soon(far)).summary.soon).toBe(2);
      expect((await soon(plain)).items).toHaveLength(1);
      // Genel gün değişince yalnız günü yazılmamış ürün değişir.
      expect((await api(A).get('/stock/lots').query({ state: 'SOON', productId: plain, soonDays: 3 }).expect(200)).body.items).toHaveLength(0);
      expect((await api(A).get('/stock/lots').query({ state: 'SOON', productId: far, soonDays: 3 }).expect(200)).body.items).toHaveLength(2);
    });

    it('üretilen partinin son günü raf ömründen hesaplanır; iş emrine yazılan gün geçerlidir', async () => {
      const un = await card('Un ekmeklik');
      const ekmek = await card('Ekmek', { type: 'SEMI', shelfLifeDays: 3 });
      await buy(un, 10, { lotNo: 'UE-1' }).expect(201);
      const r = await recipe(ekmek, [[un, 1]]);
      const a = await produce(r, 2);
      expect(a.order.expiryDate).toBe(day(3));
      const b = await produce(r, 1, { expiryDate: day(1) });
      expect(b.order.expiryDate).toBe(day(1));
      expect((await lots({ productId: ekmek })).map((l) => [l.expiryDate, l.expiryComputed])).toEqual([[day(1), false], [day(3), true]]);
    });

    it('ürünün sapma sınırı genel ayardan önce gelir ve girişte uyarır; boşsa genel sınır geçer', async () => {
      const strict = await card('Safran', { priceDeviationPct: 5 });
      const loose = await card('Domates', { priceDeviationPct: 60 });
      const silent = await card('Maydanoz', { priceDeviationPct: 0 });
      const plain = await card('Pirinç');
      for (const p of [strict, loose, silent, plain]) await buy(p, 1, { unitPrice: 1_000 }).expect(201);
      const warned = (await buy(strict, 1, { unitPrice: 1_100 }).expect(409)).body;
      expect(warned).toMatchObject({ code: 'PRICE_DEVIATION' });
      expect(warned.deviations ?? warned.items).toEqual([expect.objectContaining({ productId: strict, threshold: 5 })]);
      expect(warned.message).not.toContain('%20');
      await buy(loose, 1, { unitPrice: 1_500 }).expect(201);
      await buy(silent, 1, { unitPrice: 9_000 }).expect(201);
      await buy(plain, 1, { unitPrice: 1_100 }).expect(201);
      expect((await buy(plain, 1, { unitPrice: 1_500 }).expect(409)).body.message).toContain('%20');
      // Genel uyarı kapalıyken ürünün kendi sınırı çalışmayı sürdürür.
      await api(A).put('/purchasing/settings').send({ businessId: A.businessId, entryPriceAlert: null }).expect(200);
      await buy(plain, 1, { unitPrice: 9_000 }).expect(201);
      await buy(strict, 1, { unitPrice: 1_100 }).expect(409);
      await buy(strict, 1, { unitPrice: 1_100 }, { confirmPriceDeviation: true }).expect(201);
      await api(A).put('/purchasing/settings').send({ businessId: A.businessId, entryPriceAlert: 20 }).expect(200);
    });
  });

  it('fatura onayında da ürünün sapma sınırı genel eşikten önce gelir', async () => {
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const partyId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, isSupplier: true, name: 'Toptancı' }).expect(201)).body.id;
    const strict = await card('Fındık', { priceDeviationPct: 5 });
    const silent = await card('Ceviz', { priceDeviationPct: 0 });
    const invoice = async (no: string, stockProductId: string, unitPrice: number) =>
      (await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId, documentNo: no, documentDate: day(0), lines: [{ productName: 'Kuruyemiş', quantity: 1, unit: 'kg', unitPrice, vatRate: 1, stockProductId, stockUnitId: unit.kg }] }).expect(201)).body.id as string;
    const approve = async (id: string) => api(A).post(`/finance/invoices/${id}/approve`).send({});
    for (const [i, p] of [strict, silent].entries()) expect((await approve(await invoice(`F-${i}`, p, 1_000))).status).toBe(200);
    const denied = await approve(await invoice('F-3', strict, 1_100));
    expect(denied.status).toBe(409);
    expect(denied.body).toMatchObject({ code: 'PRICE_DEVIATION', deviations: [expect.objectContaining({ threshold: 5 })] });
    expect(denied.body.message).toContain('sapma sınırını');
    expect((await approve(await invoice('F-4', silent, 9_000))).status).toBe(200);
  });

  describe('sevkte parti seçimi', () => {

    beforeAll(async () => {
      et = await card('Et', { minShipDays: 6 });
      await buy(et, 10, { lotNo: 'E-1', expiryDate: day(3), unitPrice: 10_000 }).expect(201);
      await buy(et, 10, { lotNo: 'E-2', expiryDate: day(30), unitPrice: 11_000 }).expect(201);
      await buy(et, 5, { lotNo: 'E-3', expiryDate: day(40), unitPrice: 11_000 }).expect(201);
    });
    const line = (quantity: number, extra: object = {}) => ({ productId: et, quantity, unitId: unit.kg, ...extra });

    it('seçim yoksa ilk biten gider; sınırın altındaki parti uyarı verir, bugünkü ekran engellenmez', async () => {
      const t = (await send({ lines: [line(2)] }).expect(201)).body;
      expect(await left(merkez, et)).toEqual({ 'E-1': 8, 'E-2': 10, 'E-3': 5 });
      expect(t.lines[0]).toMatchObject({ lotId: null, lotNo: null });
      expect(t.lotWarnings).toEqual([expect.objectContaining({ productId: et, lotNo: 'E-1', expiryDate: day(3), daysLeft: 3, minDays: 6, quantity: 2 })]);
      await api(A).post(`/stock/transfers/${t.id}/cancel`).send({ reason: 'Deneme' }).expect(200);
      expect(await left(merkez, et)).toEqual({ 'E-1': 10, 'E-2': 10, 'E-3': 5 });
    });

    it('sorulmasını isteyen ekrana kaydedilmeden 409 döner; onaylayınca gönderilir', async () => {
      const res = (await send({ confirmShortLife: false, lines: [line(2)] }).expect(409)).body;
      expect(res).toMatchObject({ code: 'LOT_SHORT_LIFE', lotWarnings: [expect.objectContaining({ lotNo: 'E-1' })] });
      expect(await left(merkez, et)).toEqual({ 'E-1': 10, 'E-2': 10, 'E-3': 5 });
      const t = (await send({ confirmShortLife: true, lines: [line(2)] }).expect(201)).body;
      await api(A).post(`/stock/transfers/${t.id}/cancel`).send({ reason: 'Deneme' }).expect(200);
      const e2 = await lot(merkez, et, 'E-2');
      const ok = (await send({ confirmShortLife: false, lines: [line(1, { lotId: e2.id })] }).expect(201)).body;
      expect(ok.lotWarnings).toEqual([]);
      await api(A).post(`/stock/transfers/${ok.id}/cancel`).send({ reason: 'Deneme' }).expect(200);
    });

    it('seçilen parti düşer, hedefte aynı parti açılır; aynı ürünün öteki satırı kalan sıradan gider', async () => {
      const e2 = await lot(merkez, et, 'E-2');
      const t = (await send({ lines: [line(4), line(3, { lotId: e2.id })] }).expect(201)).body;
      expect(t.lines[1]).toMatchObject({ lotId: e2.id, lotNo: 'E-2', lotExpiryDate: day(30) });
      expect(await left(merkez, et)).toEqual({ 'E-1': 6, 'E-2': 7, 'E-3': 5 });
      await api(kmgr).post(`/stock/transfers/${t.id}/receive`).send({}).expect(200);
      expect(await left(kdepo, et)).toEqual({ 'E-1': 4, 'E-2': 3 });
      expect(await lot(kdepo, et, 'E-2')).toMatchObject({ expiryDate: day(30), transferred: true });
      await api(A).post(`/stock/transfers/${t.id}/cancel`).send({ reason: 'Geri alındı' }).expect(200);
      expect(await left(merkez, et)).toEqual({ 'E-1': 10, 'E-2': 10, 'E-3': 5 });
      expect(await left(kdepo, et)).toEqual({ 'E-1': 0, 'E-2': 0 });
      expect(await diff()).toBe(0);
    });

    it('eksik gelen seçili parti kendi partisine döner', async () => {
      const [e2, e3] = [await lot(merkez, et, 'E-2'), await lot(merkez, et, 'E-3')];
      const t = (await send({ lines: [line(3, { lotId: e2.id }), line(3, { lotId: e3.id })] }).expect(201)).body;
      await api(kmgr)
        .post(`/stock/transfers/${t.id}/receive`)
        .send({ shortageAction: 'RETURN_TO_SOURCE', lines: [{ lineId: t.lines[0].id, receivedQuantity: 1, reason: 'SHORT' }, { lineId: t.lines[1].id, receivedQuantity: 3 }] })
        .expect(200);
      expect(await left(merkez, et)).toEqual({ 'E-1': 10, 'E-2': 9, 'E-3': 2 });
      expect(await left(kdepo, et)).toMatchObject({ 'E-2': 1, 'E-3': 3 });
      await api(A).post(`/stock/transfers/${t.id}/cancel`).send({ reason: 'Geri alındı' }).expect(200);
      expect(await left(merkez, et)).toEqual({ 'E-1': 10, 'E-2': 10, 'E-3': 5 });
      expect(await diff()).toBe(0);
    });

    it('yetmeyen, engelli, başka ürünün ya da başka deponun partisi reddedilir ve hiçbir şey yazılmaz', async () => {
      const [e2, e3] = [await lot(merkez, et, 'E-2'), await lot(merkez, et, 'E-3')];
      const over = (await send({ force: true, lines: [line(3, { lotId: e3.id }), line(2.5, { lotId: e3.id })] }).expect(409)).body;
      expect(over).toMatchObject({ code: 'LOT_INSUFFICIENT', lotId: e3.id, available: 5 });
      await api(A).post(`/stock/lots/${e3.id}/quarantine`).send({ reason: 'Koku var' }).expect(200);
      expect((await send({ lines: [line(1, { lotId: e3.id })] }).expect(409)).body.code).toBe('LOT_BLOCKED');
      const opts = (await api(A).get('/stock/transfers/lot-options').query({ warehouseId: merkez, productId: et }).expect(200)).body;
      expect(opts.items.map((i: any) => [i.lotNo, i.shortLife, i.blocked])).toEqual([['E-1', true, null], ['E-2', false, null], ['E-3', false, 'QUARANTINED']]);
      await api(A).post(`/stock/lots/${e3.id}/release`).send({}).expect(200);
      const r = await openRecall(et, 'E-3');
      expect((await send({ lines: [line(1, { lotId: e3.id })] }).expect(409)).body.code).toBe('LOT_BLOCKED');
      await api(second).post(`/stock/recalls/${r.recall.id}/close`).send({ disposition: 'RELEASED' }).expect(201);
      const other = await card('Kıyma');
      await buy(other, 1, { lotNo: 'KY-1' }).expect(201);
      expect((await send({ lines: [line(1, { lotId: (await lot(merkez, other, 'KY-1')).id })] }).expect(400)).body.code).toBe('LOT_NOT_FOUND');
      expect((await send({ sourceWarehouseId: soguk, force: true, lines: [line(1, { lotId: e2.id })] }).expect(400)).body.code).toBe('LOT_NOT_FOUND');
      expect(await left(merkez, et)).toEqual({ 'E-1': 10, 'E-2': 10, 'E-3': 5 });
    });

    it('düzeltmede partiyi bilmeyen ekran seçimi bozmaz; boş gönderilen seçim kalkar', async () => {
      const e2 = await lot(merkez, et, 'E-2');
      const t = (await send({ lines: [line(3, { lotId: e2.id })] }).expect(201)).body;
      const old = (await api(A).put(`/stock/transfers/${t.id}`).send({ lines: [{ id: t.lines[0].id, ...line(4) }] }).expect(200)).body;
      expect(old.lines[0].lotId).toBe(e2.id);
      expect(await left(merkez, et)).toEqual({ 'E-1': 10, 'E-2': 6, 'E-3': 5 });
      const none = (await api(A).put(`/stock/transfers/${t.id}`).send({ lines: [{ id: old.lines[0].id, ...line(4, { lotId: null }) }] }).expect(200)).body;
      expect(none.lines[0].lotId).toBeNull();
      expect(await left(merkez, et)).toEqual({ 'E-1': 6, 'E-2': 10, 'E-3': 5 });
      await api(A).post(`/stock/transfers/${t.id}/cancel`).send({ reason: 'Geri alındı' }).expect(200);
      expect(await diff()).toBe(0);
    });

    it('aynı partiyi iki kişi aynı anda gönderince yalnız yeten kadarı gider', async () => {
      const e3 = await lot(merkez, et, 'E-3');
      const both = await Promise.all([send({ lines: [line(3, { lotId: e3.id })] }), send({ lines: [line(3, { lotId: e3.id })] }, second)]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(both.find((r) => r.status === 409)!.body).toMatchObject({ code: 'LOT_INSUFFICIENT', available: 2 });
      expect(await left(merkez, et)).toEqual({ 'E-1': 10, 'E-2': 10, 'E-3': 2 });
      await api(A).post(`/stock/transfers/${both.find((r) => r.status === 201)!.body.id}/cancel`).send({ reason: 'Geri alındı' }).expect(200);
    });

    it('aynı istek numarasıyla başka parti gönderilemez', async () => {
      const clientRequestId = '6f1c2b0e-5a53-4c60-9d0f-0a7a5b1f2c3d';
      const [e2, e3] = [await lot(merkez, et, 'E-2'), await lot(merkez, et, 'E-3')];
      const a = (await send({ clientRequestId, lines: [line(1, { lotId: e2.id })] }).expect(201)).body;
      expect((await send({ clientRequestId, lines: [line(1, { lotId: e2.id })] }).expect(201)).body).toMatchObject({ id: a.id, duplicate: true });
      await send({ clientRequestId, lines: [line(1, { lotId: e3.id })] }).expect(409);
      await api(A).post(`/stock/transfers/${a.id}/cancel`).send({ reason: 'Geri alındı' }).expect(200);
    });

    it('talepten sevkte seçilen partiler gider, kalanı ilk bitenden', async () => {
      await api(A).patch(`/stock/products/${et}`).send({ requestable: true }).expect(200);
      const e2 = await lot(merkez, et, 'E-2');
      const open = async (quantity: number) => {
        const r = (await api(kmgr).post('/stock/product-requests').send({ warehouseId: kdepo, supplyWarehouseId: merkez, lines: [line(quantity)] }).expect(201)).body;
        await api(A).post(`/stock/product-requests/${r.id}/approve`).send({}).expect(200);
        return { id: r.id as string, lineId: r.lines[0].id as string };
      };
      const r = await open(5);
      const ship = (lots: object[], extra: object = {}) => api(A).post('/stock/product-requests/ship').send({ ids: [r.id], ...extra, lines: [{ lineId: r.lineId, quantity: 5, lots }] });
      expect((await ship([{ lotId: e2.id, quantity: 6 }]).expect(400)).body.code).toBe('LOT_PICK_TOO_MUCH');
      expect((await ship([{ lotId: e2.id, quantity: 3 }], { confirmShortLife: false }).expect(409)).body.code).toBe('LOT_SHORT_LIFE');
      await ship([{ lotId: e2.id, quantity: 3 }]).expect((x) => expect([200, 201]).toContain(x.status));
      expect(await left(merkez, et)).toEqual({ 'E-1': 8, 'E-2': 7, 'E-3': 5 });
    });

    it('parti seçenekleri yetkiyle okunur', async () => {
      const q = { warehouseId: merkez, productId: et };
      await api(kmgr).get('/stock/transfers/lot-options').query(q).expect(403);
      await api(staff).get('/stock/transfers/lot-options').query(q).expect(403);
      await api(B, B).get('/stock/transfers/lot-options').query(q).expect(404);
      await api(kmgr).get('/stock/transfers/lot-options').query({ ...q, warehouseId: kdepo }).expect(200);
    });
  });

  describe('geri çağırma zinciri', () => {
    let seker: string;
    let hamur: string;
    let kek: string;
    let surup: string;
    let id: string;

    beforeAll(async () => {
      seker = await card('Şeker zincir');
      hamur = await card('Hamur zincir', { type: 'SEMI' });
      kek = await card('Kek zincir', { type: 'SEMI' }, 'adet');
      surup = await card('Şurup zincir', { type: 'SEMI', trackLots: false });
      await buy(seker, 10, { lotNo: 'S-1', unitPrice: 4_000 }).expect(201);
      const hamurRecipe = await recipe(hamur, [[seker, 1]]);
      await produce(hamurRecipe, 4);
      const kekRecipe = await recipe(kek, [[hamur, 0.5]]);
      await produce(kekRecipe, 4);
      await produce(await recipe(surup, [[seker, 1]]), 1);
      // Geri alınan üretim zincire girmez.
      const undone = await produce(hamurRecipe, 1);
      await api(A).post(`/production/work-orders/${undone.order.id}/reverse`).send({ reason: 'Tutmadı' }).expect(201);
      // Temiz parti ile üretilen hamur zincire girmez.
      const clean = await card('Bal zincir');
      await buy(clean, 1, { lotNo: 'B-1' }).expect(201);
      await produce(await recipe(await card('Ballı hamur', { type: 'SEMI' }), [[clean, 1]]), 1);
      // Kekin yarısı Kadıköy'e gitti.
      const [k] = (await lots({ productId: kek })).filter((l) => l.remaining > 0);
      const t = (await send({ lines: [{ productId: kek, quantity: 2, unitId: unit.adet, lotId: k.id }] }).expect(201)).body;
      await api(kmgr).post(`/stock/transfers/${t.id}/receive`).send({}).expect(200);
    });

    it('geri çağrılan malzemenin girdiği üretimler zincir halinde listelenir; istenmeden üretilen parti çekilmez', async () => {
      const r = await openRecall(seker, 'S-1');
      id = r.recall.id;
      const root = r.lots[0];
      expect(r.lots).toHaveLength(1);
      expect(r).toMatchObject({ remaining: 5 });
      const chain = r.productionChain;
      const h = chain.lots.find((l: any) => l.product.id === hamur && l.received === 4);
      const keks = chain.lots.filter((l: any) => l.product.id === kek);
      expect(chain.lots).toHaveLength(3);
      expect(h).toMatchObject({ remaining: 2, viaLotIds: [root.id], inRecall: false, canAdd: true, transferred: false });
      expect(h.workOrders).toHaveLength(1);
      expect(keks.map((l: any) => [l.transferred, l.remaining]).sort()).toEqual([[false, 2], [true, 2]]);
      expect(keks.find((l: any) => !l.transferred).viaLotIds).toEqual([h.lotId]);
      expect(chain.untracked).toEqual([expect.objectContaining({ product: expect.objectContaining({ id: surup }), producedQuantity: 1 })]);
      expect((await lots({ productId: kek })).every((l) => !l.recalled)).toBe(true);
    });

    it('zincirdeki partiler eklenince kullanımdan çekilir; miktarlar geri çağrılan ürüne karışmaz', async () => {
      const yabanci = await lot(merkez, et, 'E-2');
      expect((await api(A).post(`/stock/recalls/${id}/lots`).send({ lotIds: [yabanci.id] }).expect(400)).body.code).toBe('LOT_NOT_IN_CHAIN');
      const kekLot = (await lots({ productId: kek, warehouseId: merkez })).find((l) => l.remaining > 0);
      // Partinin transferle giden kopyası da çekilir.
      const one = (await api(A).post(`/stock/recalls/${id}/lots`).send({ lotIds: [kekLot.id] }).expect(200)).body;
      expect(one.lots.filter((l: any) => l.produced).map((l: any) => l.product.id)).toEqual([kek, kek]);
      const all = (await api(A).post(`/stock/recalls/${id}/lots`).send({}).expect(200)).body;
      expect(all.lots.filter((l: any) => l.produced)).toHaveLength(3);
      expect(all.remaining).toBe(5);
      expect(all.productionChain.lots.every((l: any) => l.inRecall && !l.canAdd)).toBe(true);
      const row = (await api(A).get('/stock/recalls').query({ businessId: A.businessId }).expect(200)).body;
      expect(row.acceptsSplit).toBe(true);
      expect(row.items.find((x: any) => x.id === id)).toMatchObject({ remaining: 5, lotCount: 4 });
      expect((await send({ lines: [{ productId: kek, quantity: 1, unitId: unit.adet, lotId: kekLot.id }] }).expect(409)).body.code).toBe('LOT_BLOCKED');
      // Gelen geri çağırma: Kadıköy müdürü kendi partisini görür, zinciri merkez adıyla görmez.
      const seen = (await api(kmgr).get(`/stock/recalls/${id}`).expect(200)).body;
      expect(seen.productionChain.lots.filter((l: any) => !l.visible).every((l: any) => l.remaining === null && l.warehouseName === null && !l.workOrders.length)).toBe(true);
      await api(kmgr).post(`/stock/recalls/${id}/lots`).send({}).expect(403);
      await api(staff).post(`/stock/recalls/${id}/lots`).send({}).expect(403);
      await api(B, B).post(`/stock/recalls/${id}/lots`).send({}).expect(404);
    });

    it('bildirim günleri, tutanak ve yapılacaklar kaydolur', async () => {
      const got = (await api(A).patch(`/stock/recalls/${id}`).send({ authorityNotifiedOn: day(-1), customersNotifiedOn: day(0), reportNo: ' TT-15 ', photoRequired: true }).expect(200)).body;
      expect(got.recall).toMatchObject({ authorityNotifiedOn: day(-1), customersNotifiedOn: day(0), reportNo: 'TT-15', photoRequired: true });
      expect((await api(A).patch(`/stock/recalls/${id}`).send({ customersNotifiedOn: null }).expect(200)).body.recall).toMatchObject({ authorityNotifiedOn: day(-1), customersNotifiedOn: null });
      await api(A).patch(`/stock/recalls/${id}`).send({ authorityNotifiedOn: day(1) }).expect(400);
      await api(A).patch(`/stock/recalls/${id}`).send({ authorityNotifiedOn: '2026-02-31' }).expect(400);
      const added = (await api(A).post(`/stock/recalls/${id}/tasks`).send({ title: 'Müşterileri ara', dueOn: day(-1) }).expect(201)).body;
      expect(added.tasks).toEqual([expect.objectContaining({ title: 'Müşterileri ara', dueOn: day(-1), done: false, late: true })]);
      const taskId = added.tasks[0].id;
      const done = (await api(second).patch(`/stock/recalls/${id}/tasks/${taskId}`).send({ done: true }).expect(200)).body.tasks[0];
      expect(done).toMatchObject({ done: true, doneByName: 'İkinci Yetkili', late: false });
      const extra = (await api(A).post(`/stock/recalls/${id}/tasks`).send({ title: 'Kasaları ayır' }).expect(201)).body.tasks[1];
      expect((await api(A).get('/stock/recalls').query({ businessId: A.businessId }).expect(200)).body.items.find((x: any) => x.id === id).openTaskCount).toBe(1);
      expect((await api(A).delete(`/stock/recalls/${id}/tasks/${extra.id}`).expect(200)).body.tasks).toHaveLength(1);
      await api(A).post(`/stock/recalls/${id}/tasks`).send({ title: '  ' }).expect(400);
      // Yetki: başka hesap görmez, personel yapamaz, şube müdürü bildirim günlerini değiştiremez.
      await api(kmgr).patch(`/stock/recalls/${id}`).send({ reportNo: 'X' }).expect(403);
      for (const [who, acc, code] of [[staff, A, 403], [B, B, 404]] as const) {
        await api(who, acc).patch(`/stock/recalls/${id}`).send({ reportNo: 'X' }).expect(code);
        await api(who, acc).post(`/stock/recalls/${id}/tasks`).send({ title: 'Deneme' }).expect(code);
        await api(who, acc).patch(`/stock/recalls/${id}/tasks/${taskId}`).send({ done: false }).expect(code);
        await api(who, acc).delete(`/stock/recalls/${id}/tasks/${taskId}`).expect(code);
      }
      const other = await openRecall(seker, (await buy(seker, 1, { lotNo: 'S-9' }).expect(201), 'S-9'));
      await api(A).patch(`/stock/recalls/${other.recall.id}/tasks/${taskId}`).send({ done: false }).expect(404);
      await api(second).post(`/stock/recalls/${other.recall.id}/close`).send({ disposition: 'RELEASED' }).expect(201);
    });

    it('istenen fotoğraf olmadan, toplam kalana eşit olmadan kapanmaz; miktar imha ve iade arasında bölünür', async () => {
      const detail = (await api(A).get(`/stock/recalls/${id}`).expect(200)).body;
      const root = detail.lots.find((l: any) => !l.produced);
      const h = detail.lots.find((l: any) => l.product.id === hamur);
      const keks = detail.lots.filter((l: any) => l.product.id === kek);
      const good = [
        { lotId: root.id, wasted: 2, returned: 3 },
        { lotId: h.id, wasted: 2, returned: 0 },
        { lotId: keks[0].id, wasted: 2, returned: 0 },
        { lotId: keks[1].id, wasted: 0, returned: 0, released: true },
      ];
      const close = (body: object) => api(second).post(`/stock/recalls/${id}/close`).send(body);
      const short = [{ ...good[0], returned: 2.5 }, ...good.slice(1)];
      const bad = (await close({ disposition: 'SPLIT', split: short }).expect(409)).body;
      expect(bad).toMatchObject({ code: 'RECALL_SPLIT_MISMATCH', lots: [{ lotId: root.id, lotNo: 'S-1', expected: 5, given: 4.5 }] });
      expect((await close({ disposition: 'SPLIT', split: good.slice(0, 3) }).expect(409)).body.lots).toHaveLength(1);
      expect((await close({ disposition: 'SPLIT' }).expect(409)).body.lots).toHaveLength(4);
      await close({ disposition: 'SPLIT', split: [{ ...good[0], wasted: 0, returned: 0, released: true }, ...good.slice(1)] }).expect(400);
      await close({ disposition: 'SPLIT', split: [...good, good[0]] }).expect(400);
      await close({ disposition: 'WASTED', split: good }).expect(400);
      expect((await close({ disposition: 'SPLIT', split: good }).expect(409)).body.code).toBe('RECALL_PHOTO_REQUIRED');
      await api(A).post(`/stock/recalls/${id}/documents`).attach('file', PDF, 'tutanak.pdf').expect(201);
      expect((await close({ disposition: 'WASTED' }).expect(409)).body.code).toBe('RECALL_PHOTO_REQUIRED');
      await api(A).post(`/stock/recalls/${id}/documents`).attach('file', PNG, 'imha.png').expect(201);
      expect((await api(A).post(`/stock/recalls/${id}/close`).send({ disposition: 'SPLIT', split: good }).expect(409)).body.code).toBe('FOUR_EYES');
      const closed = (await close({ disposition: 'SPLIT', split: good }).expect(201)).body;
      expect(closed.recall).toMatchObject({ status: 'CLOSED', disposition: 'SPLIT', disposedQuantity: 5 });
      expect(closed.lots.find((l: any) => l.id === root.id)).toMatchObject({ remaining: 0, wastedQuantity: 2, returnedQuantity: 3, recalled: false });
      expect(closed.lots.find((l: any) => l.id === keks[1].id)).toMatchObject({ remaining: 2, wastedQuantity: 0, returnedQuantity: 0, recalled: false });
      const waste = await db.query(`SELECT quantity::float8 AS q, cost_amount::float8 AS c FROM stock_wastes WHERE product_id = $1`, [seker]);
      expect(waste.rows).toEqual([{ q: 2, c: 8_000 }]);
      const back = await db.query(`SELECT quantity::float8 AS q, cost_given FROM stock_movements WHERE source_type = 'STOCK_RECALL' AND source_id = $1`, [id]);
      expect(back.rows).toEqual([{ q: -3, cost_given: false }]);
      expect(await diff()).toBe(0);
      const levels = await db.query(`SELECT l.quantity::float8 AS q, (SELECT sum(remaining)::float8 FROM stock_lots x WHERE x.warehouse_id = l.warehouse_id AND x.product_id = l.product_id) AS lots FROM stock_levels l WHERE product_id = ANY($1::uuid[])`, [[hamur, kek]]);
      for (const x of levels.rows) expect(x.lots).toBe(x.q);
      await api(A).post(`/stock/recalls/${id}/lots`).send({}).expect(409);
    });

    it('üretilen partisi başka geri çağırmada da olan parti ilk kapanışta kullanıma açılmaz', async () => {
      const a = await card('Süt tozu');
      const b = await card('Kakao');
      const mix = await card('Karışım', { type: 'SEMI' });
      await buy(a, 5, { lotNo: 'A-1' }).expect(201);
      await buy(b, 5, { lotNo: 'B-1' }).expect(201);
      await produce(await recipe(mix, [[a, 1], [b, 1]]), 2);
      const ra = await openRecall(a, 'A-1', { includeProduced: true });
      const rb = await openRecall(b, 'B-1', { includeProduced: true });
      expect(ra.lots.map((l: any) => l.produced)).toEqual([false, true]);
      expect(rb.productionChain.lots[0]).toMatchObject({ inRecall: false, otherRecall: true });
      const [m] = await lots({ productId: mix });
      await api(second).post(`/stock/recalls/${ra.recall.id}/close`).send({ disposition: 'RELEASED' }).expect(201);
      expect((await lots({ productId: mix }))[0]).toMatchObject({ id: m.id, recalled: true, recallId: rb.recall.id });
      // Üretilen partinin kendi geri çağırması kapanınca da süren geri çağırmaya döner.
      const own = await openRecall(mix, m.lotNo);
      expect((await lots({ productId: mix }))[0].recallId).toBe(own.recall.id);
      await api(second).post(`/stock/recalls/${own.recall.id}/close`).send({ disposition: 'RELEASED' }).expect(201);
      expect((await lots({ productId: mix }))[0].recallId).toBe(rb.recall.id);
      await api(second).post(`/stock/recalls/${rb.recall.id}/close`).send({ disposition: 'WASTED' }).expect(201);
      expect((await lots({ productId: mix }))[0]).toMatchObject({ recalled: false, remaining: 0 });
      expect(await diff()).toBe(0);
    });
  });

  describe('eşzamanlılık ve karışan partiler', () => {
    const transfer = async (productId: string, quantity: number, from: string, to: string, extra: object = {}) =>
      (await send({ sourceWarehouseId: from, targetWarehouseId: to, lines: [{ productId, quantity, unitId: unit.kg, ...extra }] }).expect(201)).body;
    const receive = (id: string) => api(A).post(`/stock/transfers/${id}/receive`).send({});
    /** Gönderir ve teslim alır (aynı şubedeki depoya giden zaten alınmıştır). */
    const move = async (productId: string, quantity: number, from: string, to: string) => {
      const t = await transfer(productId, quantity, from, to);
      if (t.status === 'IN_TRANSIT') await receive(t.id).expect(200);
    };
    const closeRecall = (id: string, body: object = { disposition: 'RELEASED' }) => api(second).post(`/stock/recalls/${id}/close`).send(body);
    /** Kilit bekleyen bağlantı sayısı `n` olana kadar bekler. */
    const waiting = async (n: number) => {
      for (let i = 0; i < 200; i++) {
        const w = Number((await db.query(`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows[0].n);
        if (w >= n) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`${n} bekleyen bağlantı görülmedi`);
    };

    it('numarasız girişlerin partileri transferde karışmaz: günü başka olan mal ayrı partide kalır', async () => {
      const p = await card('Taze makarna', { shelfLifeDays: 5 });
      await buy(p, 2).expect(201);
      await buy(p, 3, { expiryDate: day(20) }, {}, soguk).expect(201);
      for (let i = 0; i < 2; i++) await move(p, 1, merkez, soguk);
      expect((await lots({ productId: p, warehouseId: soguk })).map((l) => [l.expiryDate, l.remaining])).toEqual([[day(5), 2], [day(20), 3]]);
    });

    it('numarası aynı iki üretimin karıştığı depodaki parti de zincirde görünür', async () => {
      const un = await card('Un karışan');
      const p = await card('Yufka', { type: 'SEMI' });
      const r1 = await recipe(p, [[un, 1]]);
      for (const [no, w] of [['UA', merkez], ['UB', soguk]]) {
        await buy(un, 2, { lotNo: no }).expect(201);
        await produce(r1, 2, { lotNo: 'YF-1', outputWarehouseId: w });
        await move(p, 2, w, kdepo);
      }
      for (const no of ['UA', 'UB']) {
        const r = await openRecall(un, no, { includeProduced: true });
        expect(r.lots.filter((l: any) => l.produced && l.warehouse.id === kdepo).map((l: any) => l.remaining)).toEqual([4]);
        expect((await lot(kdepo, p, 'YF-1')).recalled).toBe(true);
        await closeRecall(r.recall.id).expect(201);
      }
    });

    it('yoldayken geri çağrılan parti hedefte başka malın partisine karışırsa o parti de çekilir', async () => {
      const un = await card('Un karışan yolda');
      const p = await card('Bazlama', { type: 'SEMI' });
      const r1 = await recipe(p, [[un, 1]]);
      const make = async (no: string, w: string) => {
        await buy(un, 2, { lotNo: no }).expect(201);
        await produce(r1, 2, { lotNo: 'BZ-1', outputWarehouseId: w });
      };
      await make('KA', soguk);
      await move(p, 2, soguk, kdepo);
      await make('KB', merkez);
      const t = await transfer(p, 2, merkez, kdepo);
      const r = await openRecall(un, 'KB', { includeProduced: true });
      await receive(t.id).expect(200);
      expect(await lot(kdepo, p, 'BZ-1')).toMatchObject({ remaining: 4, recalled: true, recallId: r.recall.id });
      expect((await api(A).get(`/stock/recalls/${r.recall.id}`).expect(200)).body.lots.find((l: any) => l.warehouse.id === kdepo)).toMatchObject({ produced: true, remaining: 4 });
      await closeRecall(r.recall.id, { disposition: 'WASTED' }).expect(201);
      expect(await left(kdepo, p)).toEqual({ 'BZ-1': 0 });
      expect(await diff()).toBe(0);
    });

    it('yoldaki üretilmiş parti teslim alınırken geri çağırma kapanınca iki işlem birbirini kilitlemez', async () => {
      const un = await card('Un yolda');
      const p = await card('Simit', { type: 'SEMI' });
      await buy(un, 5, { lotNo: 'YL-1' }).expect(201);
      await produce(await recipe(p, [[un, 1]]), 4);
      const t = await transfer(p, 2, merkez, kdepo);
      const r = await openRecall(un, 'YL-1', { includeProduced: true });
      await db.query('BEGIN');
      await db.query('SELECT id FROM stock_products WHERE id = $1 FOR NO KEY UPDATE', [p]);
      const a = receive(t.id).then((x) => x);
      await waiting(1);
      const b = closeRecall(r.recall.id).then((x) => x);
      await waiting(2);
      await db.query('COMMIT');
      expect([(await a).status, (await b).status]).toEqual([200, 201]);
      const after = await lots({ productId: p });
      expect(after.map((l) => [l.remaining, l.recalled])).toEqual([[2, false], [2, false]]);
    });

    it('sevk sürerken karantinaya alınan seçili parti gönderilmez', async () => {
      const p = await card('Kuşbaşı');
      await buy(p, 5, { lotNo: 'KS-1' }).expect(201);
      const l = await lot(merkez, p, 'KS-1');
      await db.query('BEGIN');
      await db.query(`UPDATE stock_lots SET quarantined_at = now(), quarantine_reason = 'Koku' WHERE id = $1`, [l.id]);
      const res = send({ lines: [{ productId: p, quantity: 2, unitId: unit.kg, lotId: l.id }] }).then((x) => x);
      await waiting(1);
      await db.query('COMMIT');
      expect((await res).body.code).toBe('LOT_BLOCKED');
      expect(await left(merkez, p)).toEqual({ 'KS-1': 5 });
    });

    it('iki yetkili aynı anda bölerek kapatınca miktar bir kez düşer', async () => {
      const p = await card('Zeytin bölünen');
      await buy(p, 0.3, { lotNo: 'Z-1' }).expect(201);
      const r = await openRecall(p, 'Z-1');
      const body = { disposition: 'SPLIT', split: [{ lotId: r.lots[0].id, wasted: 0.1, returned: 0.2 }] };
      const both = await Promise.all([closeRecall(r.recall.id, body), closeRecall(r.recall.id, body)]);
      expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
      expect(await left(merkez, p)).toEqual({ 'Z-1': 0 });
      expect(await diff()).toBe(0);
    });

    it('şube yöneticisi kapanan geri çağırmanın kalan işini bitirebilir', async () => {
      const p = await card('Pastırma');
      await buy(p, 5, { lotNo: 'PS-1' }).expect(201);
      await move(p, 2, merkez, kdepo);
      await api(A).post('/roles').send({ name: 'Şube stokçusu', permissions: ['STOCK_VIEW', 'STOCK_MANAGE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
      const stokcu = await invite('Şube stokçusu', [{ branchId: kadikoy }], 'Kadıköy Stok');
      const r = await openRecall(p, 'PS-1');
      const taskId = (await api(A).post(`/stock/recalls/${r.recall.id}/tasks`).send({ title: 'Rafı temizle' }).expect(201)).body.tasks[0].id;
      await closeRecall(r.recall.id, { disposition: 'WASTED' }).expect(201);
      expect((await api(stokcu).get(`/stock/recalls/${r.recall.id}`).expect(200)).body.canManageTasks).toBe(true);
      const done = (await api(stokcu).patch(`/stock/recalls/${r.recall.id}/tasks/${taskId}`).send({ done: true }).expect(200)).body;
      expect(done.tasks[0].done).toBe(true);
      await api(staff).patch(`/stock/recalls/${r.recall.id}/tasks/${taskId}`).send({ done: false }).expect(403);
    });

    it('sipariş tesliminde de ürünün sapma sınırı geçer ve son gün teslim gününden hesaplanır', async () => {
      await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, isSupplier: true, name: 'Baharatçı' }).expect(201)).body.id;
      const p = await card('Kimyon', { priceDeviationPct: 5, shelfLifeDays: 30 });
      await buy(p, 1, { unitPrice: 1_000, lotNo: 'KM-0' }).expect(201);
      const o = (await api(A).post('/purchasing/orders').send({ warehouseId: merkez, supplierId, lines: [{ productId: p, quantity: 2, unitId: unit.kg, unitPrice: 1_100 }] }).expect(201)).body;
      await api(A).post(`/purchasing/orders/${o.id}/approve`).expect(201);
      const body = { lines: [{ orderLineId: o.lines[0].id, quantity: 2, lotNo: 'KM-1' }] };
      const denied = (await api(A).post(`/purchasing/orders/${o.id}/receipts`).send(body).expect(409)).body;
      expect(denied).toMatchObject({ code: 'PRICE_DEVIATION', deviations: [expect.objectContaining({ threshold: 5 })] });
      await api(A).post(`/purchasing/orders/${o.id}/receipts`).send({ ...body, confirmPriceDeviation: true }).expect(201);
      expect(await lot(merkez, p, 'KM-1')).toMatchObject({ expiryDate: day(30), expiryComputed: true, remaining: 2 });
    });

    it('başka işletmeye seçilen parti, hedef kartın birimiyle doğru miktarda açılır', async () => {
      const businessId = (await api(A).post('/businesses').send({ name: 'Yan İşletme' }).expect(201)).body.id;
      const branchId = (await api(A).post('/branches').send({ businessId, name: 'Yan Şube' }).expect(201)).body.id;
      const wid = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === branchId).id;
      const c2 = (await api(A).post('/stock/categories').send({ businessId, name: 'Gıda' }).expect(201)).body.id;
      const p = await card('Tarçın');
      const p2 = (await api(A).post('/stock/products').send({ businessId, categoryId: c2, name: 'Tarçın', unitId: unit.g, trackLots: true }).expect(201)).body.id;
      await buy(p, 1, { lotNo: 'T-A', expiryDate: day(5), unitPrice: 50_000 }).expect(201);
      await buy(p, 1, { lotNo: 'T-B', expiryDate: day(50), unitPrice: 50_000 }).expect(201);
      const tb = await lot(merkez, p, 'T-B');
      const t = (await send({ targetWarehouseId: wid, lines: [{ productId: p, quantity: 0.4, unitId: unit.kg, lotId: tb.id }, { productId: p, quantity: 0.1, unitId: unit.kg }] }).expect(201)).body;
      await receive(t.id).expect(200);
      expect(await left(wid, p2)).toEqual({ 'T-A': 100, 'T-B': 400 });
      expect(await left(merkez, p)).toEqual({ 'T-A': 0.9, 'T-B': 0.6 });
      expect(await diff()).toBe(0);
    });
  });
});
