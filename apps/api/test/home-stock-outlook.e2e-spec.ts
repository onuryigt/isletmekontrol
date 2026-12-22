/**
 * Anasayfa kritik stok: listelenen ürünlerin kaç gün yeteceği. Tüketim
 * bilinmiyorsa sayı yerine neden döner; hesaplama çökse ya da gecikse de
 * stok genel bakışı açılır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { PrismaService } from '../src/db/prisma.service';
import { productKeyOf } from '../src/sales/normalized';
import { dec } from '../src/stock/stock';
import * as consumption from '../src/stock/stock-consumption';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));
const at = (back: number, hm: string) => new Date(`${istDay(back)}T${hm}:00+03:00`).toISOString();
const noonOf = (back: number) => at(back, '12:00');

describe('anasayfa: kritik stok kaç gün yeter', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let manager: { token: string };
  let staff: { token: string };
  let kadikoyId: string;
  let ambarId: string;
  let merkezDepo: string;
  let arkaDepo: string;
  let kadikoyDepo: string;
  let ambarDepo: string;
  let cat: string;
  let kg: string;
  let reasonId: string;
  let kahve: string;
  let merkezKey: string;
  let kadikoyKey: string;
  let keyFor: (branchId: string) => Promise<string>;
  let saleNo = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const invite = async (roleName: string, units: object[], name: string) => {
    const roleId = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('kritik'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string };
  };
  const product = async (name: string, extra: object = {}) =>
    (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: kg, type: 'RAW', criticalLevel: 1_000, ...extra }).expect(201)).body.id as string;
  const entry = (warehouseId: string, productId: string, quantity: number, back = 30) =>
    api(A).post('/stock/entries').send({ warehouseId, entryDate: istDay(back), lines: [{ productId, quantity, unitId: kg, unitPrice: 2_000 }] }).expect(201);
  const waste = (productId: string, quantity: number, back = 0) => api(A).post('/stock/wastes').send({ warehouseId: merkezDepo, wasteDate: istDay(back), lines: [{ productId, quantity, unitId: kg, reasonId }] }).expect(201);
  const transfer = async (sourceWarehouseId: string, targetWarehouseId: string, productId: string, quantity: number) =>
    (await api(A).post('/stock/transfers').send({ sourceWarehouseId, targetWarehouseId, lines: [{ productId, quantity, unitId: kg }] }).expect(201)).body;
  const cancel = (id: string) => api(A).post(`/stock/transfers/${id}/cancel`).send({ reason: 'Yanlış gönderildi' }).expect(200);
  const setDeduction = (saleDeduction: boolean, allowNegative = true) =>
    api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction, allowNegative, restockReturns: false, deductSince: istDay(40) }).expect(200);
  const sellAt = (key: string, name: string, quantity: number, soldAt: string, extra: object = {}) =>
    request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key}`)
      .send({ sales: [{ externalId: `ks-${++saleNo}`, soldAt, total: 90, items: [{ name, quantity, unitPrice: 90 }], ...extra }] })
      .expect(200);
  const sell = (key: string, name: string, quantity: number, back: number, extra: object = {}) => sellAt(key, name, quantity, noonOf(back), extra);
  const backfill = (from: number, to: number) => api(A).post('/stock/sale-deduction/backfill').send({ businessId: A.businessId, from: istDay(from), to: istDay(to) }).expect(200);
  const recipe = (name: string, productId: string) =>
    api(A)
      .post('/stock/recipes')
      .send({ businessId: A.businessId, kind: 'MENU', productKey: productKeyOf(name, null), name, lines: [{ productId, quantity: 0.1, unitId: kg }] })
      .expect(201);
  /** Hareketlerin yazılma anını gerçekte yazılacakları güne çeker (testte hepsi şimdi yazılır). */
  const writtenOnTheirDay = (productId: string) => db.query(`UPDATE stock_movements SET created_at = business_date + interval '12 hours' WHERE product_id = $1`, [productId]);
  const overview = async (branchId?: string, p: { token: string } = A) => (await api(p).get('/stock/overview').query(branchId ? { branchId } : {}).expect(200)).body;
  /** Hesaplanmış genel bakış: çok yüklü makinede 1,5 saniyelik sınır aşılırsa yeniden sorulur. */
  const calculated = async (...args: Parameters<typeof overview>) => {
    let res = await overview(...args);
    for (let i = 0; i < 4 && res.critical.some((c: any) => c.outlook === null); i++) res = await overview(...args);
    return res;
  };
  const outlookOf = async (branchId: string, productId: string) => {
    const row = (await calculated(branchId)).critical.find((c: any) => c.productId === productId);
    expect(row).toBeDefined();
    return row.outlook;
  };
  const unknown = (state: string) => ({ state, daysLeft: null, dailyUse: null, historyDays: 28 });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kritik Kafe');
    B = await signup(app, 'Komşu Lokanta');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const newBranch = async (name: string) => (await api(A).post('/branches').send({ businessId: A.businessId, name }).expect(201)).body.id as string;
    kadikoyId = await newBranch('Kadıköy');
    ambarId = await newBranch('Ana Ambar');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Merkez');
    kg = (await api(A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const whs = (await api(A).get('/stock/warehouses').expect(200)).body.items;
    const depoOf = (branchId: string) => whs.find((w: any) => w.branchId === branchId && w.isSales).id;
    merkezDepo = depoOf(A.branchId);
    kadikoyDepo = depoOf(kadikoyId);
    ambarDepo = depoOf(ambarId);
    arkaDepo = (await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Arka depo' }).expect(201)).body.id;
    cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    reasonId = (await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
    const src = (await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
    keyFor = async (branchId) => (await api(A).post(`/sales-sources/${src}/keys`).send({ branchId, name: 'Kasa 1' }).expect(201)).body.key as string;
    merkezKey = await keyFor(A.branchId);
    kadikoyKey = await keyFor(kadikoyId);

    kahve = await product('Kahve');
    await entry(merkezDepo, kahve, 6);
    await entry(arkaDepo, kahve, 4);
    await recipe('Latte', kahve);
    await setDeduction(true);
    await sell(merkezKey, 'Latte', 28, 3);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('şubenin bütün depoları toplanır; günlük tüketim satın alma önerisiyle aynıdır, alanlar yalnız kararlaştırılanlardır', async () => {
    // 10 kg girdi, 28 fincanda 2,8 kg gitti: günde 0,1 kg, kalan 7,2 kg.
    const outlook = await outlookOf(A.branchId, kahve);
    expect(outlook).toEqual({ state: 'DAYS', daysLeft: 72, dailyUse: 0.1, historyDays: 28 });
    const suggestions = await api(A).get('/purchasing/suggestions').query({ warehouseId: merkezDepo }).expect(200);
    expect(suggestions.body.items.find((i: any) => i.product.id === kahve).dailyUse).toBe(outlook.dailyUse);
  });

  it('geçmiş uzunluğu satın alma ayarından gelir', async () => {
    await api(A).put('/purchasing/settings').send({ businessId: A.businessId, historyDays: 7 }).expect(200);
    expect(await outlookOf(A.branchId, kahve)).toEqual({ state: 'DAYS', daysLeft: 18, dailyUse: 0.4, historyDays: 7 });
    await api(A).put('/purchasing/settings').send({ businessId: A.businessId, historyDays: 28 }).expect(200);
  });

  it('düşüm bir gün kapalı kaldıysa sayı verilmez; o gün geriye dönük düşülünce gelir', async () => {
    await setDeduction(false);
    await sell(merkezKey, 'Latte', 28, 2);
    expect(await outlookOf(A.branchId, kahve)).toEqual(unknown('SALES_NOT_DEDUCTED'));
    await setDeduction(true);
    expect(await outlookOf(A.branchId, kahve)).toEqual(unknown('SALES_NOT_DEDUCTED'));
    await backfill(2, 2);
    expect(await outlookOf(A.branchId, kahve)).toEqual({ state: 'DAYS', daysLeft: 22, dailyUse: 0.2, historyDays: 28 });
  });

  it('tam düşülemeyen fiş varsa sayı verilmez; eksiye düşme sonradan açılsa da fiş yeniden düşülene kadar sürer', async () => {
    await entry(kadikoyDepo, kahve, 5);
    await setDeduction(true, false);
    // Pencereden bir gün önceki eksik fiş hesabı etkilemez.
    await sell(kadikoyKey, 'Latte', 60, 28);
    await sell(kadikoyKey, 'Latte', 14, 2);
    expect(await outlookOf(kadikoyId, kahve)).toEqual({ state: 'DAYS', daysLeft: 72, dailyUse: 0.05, historyDays: 28 });
    await sell(kadikoyKey, 'Latte', 60, 1);
    expect(await outlookOf(kadikoyId, kahve)).toEqual(unknown('SALES_NOT_DEDUCTED'));
    expect(await outlookOf(A.branchId, kahve)).toMatchObject({ state: 'DAYS' });
    await setDeduction(true, true);
    expect(await outlookOf(kadikoyId, kahve)).toEqual(unknown('SALES_NOT_DEDUCTED'));
    await backfill(1, 1);
    expect(await outlookOf(kadikoyId, kahve)).toMatchObject({ state: 'OUT', daysLeft: 0 });
    await entry(kadikoyDepo, kahve, 10, 0);
    // 5 - 1,4 - 6 + 10 = 7,6 kg; 28 günde 7,4 kg.
    expect(await outlookOf(kadikoyId, kahve)).toEqual({ state: 'DAYS', daysLeft: 28.7, dailyUse: 0.264, historyDays: 28 });
  });

  it('gün kesimi değişince düşülmüş satışlar düşülmemiş görünmez; gerçekten düşülmeyen fiş yine görünür', async () => {
    const geceId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Gece Şubesi' }).expect(201)).body.id as string;
    const geceDepo = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === geceId && w.isSales).id;
    const geceKey = await keyFor(geceId);
    await db.query('UPDATE branches SET day_cutoff_hour = 4 WHERE id = $1', [geceId]);
    await entry(geceDepo, kahve, 10);
    await sellAt(geceKey, 'Latte', 14, at(5, '22:00'));
    await sellAt(geceKey, 'Latte', 14, at(4, '01:00'));
    const days = { state: 'DAYS', daysLeft: 72, dailyUse: 0.1, historyDays: 28 };
    expect(await outlookOf(geceId, kahve)).toEqual(days);
    // 01:00 satışı artık ertesi günün satışıdır; stok kaydı eski günde kalır.
    await db.query('UPDATE branches SET day_cutoff_hour = 0 WHERE id = $1', [geceId]);
    expect(await outlookOf(geceId, kahve)).toEqual(days);
    // Aynı güne düşülmemiş bir fiş eklenince o gün yine eksiktir.
    await setDeduction(false);
    await sell(geceKey, 'Latte', 14, 4);
    await setDeduction(true);
    expect(await outlookOf(geceId, kahve)).toEqual(unknown('SALES_NOT_DEDUCTED'));
    await backfill(4, 4);
    expect(await outlookOf(geceId, kahve)).toMatchObject({ state: 'DAYS' });
  });

  it('elle hesaplanan örnek: pencerenin ilk günü sayılır, bir gün öncesi sayılmaz; zayi eklenir, iptal edilen satış düşülür', async () => {
    const sut = await product('Süt tozu');
    await recipe('Mocha', sut);
    await entry(merkezDepo, sut, 10, 35);
    await sell(merkezKey, 'Mocha', 30, 28); // 3 kg, pencereden bir gün önce
    await sell(merkezKey, 'Mocha', 14, 27); // 1,4 kg, pencerenin ilk günü
    await sell(merkezKey, 'Mocha', 10, 10); // 1 kg
    await sell(merkezKey, 'Mocha', 20, 5, { externalId: 'iptal-olan' }); // 2 kg, sonra iptal
    await sell(merkezKey, 'Mocha', 20, 5, { externalId: 'iptal-olan', status: 'CANCELLED' });
    await waste(sut, 0.4, 3);
    await writtenOnTheirDay(sut);
    // Kalan 10 - 3 - 1,4 - 1 - 0,4 = 4,2 kg; 28 günde 1,4 + 1 + 0,4 = 2,8 kg.
    expect(await outlookOf(A.branchId, sut)).toEqual({ state: 'DAYS', daysLeft: 42, dailyUse: 0.1, historyDays: 28 });
    const suggestions = await api(A).get('/purchasing/suggestions').query({ warehouseId: merkezDepo }).expect(200);
    expect(suggestions.body.items.find((i: any) => i.product.id === sut).dailyUse).toBe(0.1);
  });

  it('kısa geçmiş, yalnız zayi ve biten ürün', async () => {
    const yeni = await product('Yeni ürün');
    const sinirda = await product('Sınırdaki ürün');
    const biten = await product('Biten ürün');
    await entry(merkezDepo, yeni, 5, 26);
    await entry(merkezDepo, sinirda, 5, 27);
    await entry(merkezDepo, biten, 2);
    await waste(yeni, 1);
    await waste(sinirda, 1);
    await waste(biten, 2);
    expect(await outlookOf(A.branchId, yeni)).toEqual(unknown('SHORT_HISTORY'));
    expect(await outlookOf(A.branchId, sinirda)).toEqual(unknown('NO_USE'));
    expect(await outlookOf(A.branchId, biten)).toEqual({ state: 'OUT', daysLeft: 0, dailyUse: null, historyDays: 28 });
  });

  it('şube içi aktarım ve iptal edilen çıkış sayı vermez; iptal edilen giriş hesabı bozmaz', async () => {
    const icinde = await product('Depolar arası');
    const giden = await product('Vazgeçilen');
    await entry(merkezDepo, icinde, 5);
    await entry(merkezDepo, giden, 5);
    await entry(kadikoyDepo, giden, 5);
    await transfer(merkezDepo, arkaDepo, icinde, 2);
    const t = await transfer(merkezDepo, kadikoyDepo, giden, 2);
    await cancel(t.id);
    expect(await outlookOf(A.branchId, icinde)).toEqual(unknown('TRANSFER'));
    expect(await outlookOf(A.branchId, giden)).toEqual(unknown('TRANSFER'));
    expect(await outlookOf(kadikoyId, giden)).toEqual(unknown('NO_USE'));
  });

  it('satışı olmayan merkez depo şubelere gönderdiği miktarla hesaplanır', async () => {
    const un = await product('Un');
    await entry(ambarDepo, un, 50);
    await transfer(ambarDepo, kadikoyDepo, un, 14);
    expect(await outlookOf(ambarId, un)).toEqual({ state: 'DAYS', daysLeft: 72, dailyUse: 0.5, historyDays: 28 });
  });

  it('üretimde kullanılan malzeme hesaplanamaz', async () => {
    const seker = await product('Şeker');
    const surup = await product('Şurup', { type: 'SEMI', criticalLevel: null });
    await entry(merkezDepo, seker, 5);
    const recipeId = (await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId: surup, yieldQuantity: 1, explodeOnSale: false, lines: [{ productId: seker, quantity: 1, unitId: kg }] }).expect(201)).body.id;
    const wo = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkezDepo, outputWarehouseId: merkezDepo, plannedDate: istDay(0), quantity: 1 }).expect(201)).body.order;
    await api(A).post(`/production/work-orders/${wo.id}/start`).send({}).expect(201);
    await api(A).post(`/production/work-orders/${wo.id}/record`).send({ quantity: 1 }).expect(201);
    expect(await outlookOf(A.branchId, seker)).toEqual(unknown('PRODUCTION'));
    // Kullanım pencereden önce kalsa da geri alınması pencerededir: üretim yine hesabı bozar.
    await db.query(`UPDATE stock_movements SET business_date = $2::date, created_at = $2::date WHERE product_id = $1 AND type = 'PRODUCTION_CONSUME'`, [seker, istDay(40)]);
    expect(await outlookOf(A.branchId, seker)).toEqual(unknown('NO_USE'));
    await api(A).post(`/production/work-orders/${wo.id}/reverse`).send({ reason: 'Yanlış üretim' }).expect(201);
    expect(await outlookOf(A.branchId, seker)).toEqual(unknown('PRODUCTION'));
  });

  it('şubeye özel kritik seviye geçerlidir; liste 12 satır, sayı tamdır ve her satırda sonuç vardır', async () => {
    const ozel = await product('Şubeye özel', { criticalLevel: 1 });
    await entry(ambarDepo, ozel, 5);
    expect((await overview(ambarId)).critical.some((c: any) => c.productId === ozel)).toBe(false);
    await api(A).put(`/stock/products/${ozel}/branch-levels`).send({ levels: [{ branchId: ambarId, criticalLevel: 10 }] }).expect(200);
    const row = (await calculated(ambarId)).critical.find((c: any) => c.productId === ozel);
    expect(row).toMatchObject({ criticalLevel: 10, outlook: unknown('NO_USE') });

    for (const i of [1, 2, 3]) await entry(ambarDepo, await product(`Raf ürünü ${i}`), 5);
    const all = await calculated();
    expect(all.criticalCount).toBeGreaterThan(12);
    expect(all.critical).toHaveLength(12);
    for (const c of all.critical) expect(Object.keys(c.outlook).sort()).toEqual(['dailyUse', 'daysLeft', 'historyDays', 'state']);
  });

  it('şube müdürü yalnız kendi şubesini görür; izinsiz 403; başka hesap hiçbir satır göremez', async () => {
    const mine = await calculated(undefined, manager);
    expect(mine.critical.length).toBeGreaterThan(0);
    expect(mine.critical.every((c: any) => c.branchId === A.branchId && c.outlook !== null)).toBe(true);
    await api(manager).get('/stock/overview').query({ branchId: kadikoyId }).expect(403);
    await api(staff).get('/stock/overview').expect(403);
    await api(A).get('/stock/overview').query({ gun: 7 }).expect(400);
    const other = await api(B, B).get('/stock/overview').expect(200);
    expect(other.body).toMatchObject({ criticalCount: 0, critical: [] });
    await api(B, B).get('/stock/overview').query({ branchId: A.branchId }).expect(404);

    // Ham sorgular satır düzeyi güvenliğe bağlıdır: başka hesabın kimlikleriyle hareket de satış da görünmez.
    const prisma = app.get(PrismaService);
    const pair = { branchId: A.branchId, businessId: A.businessId, productId: kahve, tz: TZ, quantity: dec(5) };
    const [own] = await prisma.run({ accountId: A.accountId, userId: A.userId }, (tx) => consumption.loadConsumption(tx, [pair]));
    const [foreign] = await prisma.run({ accountId: B.accountId, userId: B.userId }, (tx) => consumption.loadConsumption(tx, [pair]));
    expect(own).toMatchObject({ state: 'DAYS' });
    expect(foreign).toEqual(unknown('SHORT_HISTORY'));
  });

  it('hesaplama hata verirse satırlar sonuçsuz gelir, istek 200 kalır', async () => {
    jest.spyOn(consumption, 'loadConsumption').mockRejectedValue(new Error('deneme hatası'));
    const res = await overview(A.branchId);
    expect(res.critical.length).toBeGreaterThan(0);
    expect(res.critical.every((c: any) => c.outlook === null)).toBe(true);
  });

  it('sorgu 1,5 saniyede bitmezse kesilir; sonraki istek normal çalışır', async () => {
    await db.query('BEGIN');
    try {
      await db.query('LOCK TABLE stock_sale_syncs IN ACCESS EXCLUSIVE MODE');
      const started = Date.now();
      const res = await overview(A.branchId);
      const took = Date.now() - started;
      expect(took).toBeGreaterThanOrEqual(1_400);
      expect(took).toBeLessThan(4_000);
      expect(res.critical.every((c: any) => c.outlook === null)).toBe(true);
    } finally {
      await db.query('ROLLBACK');
    }
    expect(await outlookOf(A.branchId, kahve)).toMatchObject({ state: 'DAYS' });
  });

  it('dikkat listesi ve genel bakış bu hesabı çalıştırmaz', async () => {
    const spy = jest.spyOn(consumption, 'loadConsumption');
    const res = await api(A).get('/overview/today').expect(200);
    const item = res.body.attention.items.find((i: any) => i.kind.includes('STOCK'));
    expect(item).toBeDefined();
    expect(JSON.stringify(res.body)).not.toContain('outlook');
    expect(spy).not.toHaveBeenCalled();
    await overview(A.branchId);
    expect(spy).toHaveBeenCalledTimes(1);
    // Kritik ürünü olmayan hesapta hiç sorgu yapılmaz.
    await api(B, B).get('/stock/overview').expect(200);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
