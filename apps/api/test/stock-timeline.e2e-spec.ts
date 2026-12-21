/**
 * İkinci tur (stok2): ürün ayrıntısında zamana göre giriş / tüketim / zayi.
 *
 * Giriş, zayi ve elle düzeltmeden sonra dönem toplamları, dönem sonu
 * bakiyeleri ve maliyet tutarları hareket defteriyle tutar. Şube kapsamı,
 * yetkisiz kişi ve başka hesap ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));

describe('stok zaman çizelgesi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let kmgr: { token: string };
  let staff: { token: string };
  let gram: string;
  let un: string;
  let merkezDepo: string;
  let kadikoyDepo: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D0 = istDay(0);
  const D1 = istDay(1);
  const D2 = istDay(2);
  const D3 = istDay(3);
  const timeline = (p: { token: string }, q: Record<string, string>, account = A) => api(p, account).get(`/stock/products/${un}/timeline`).query(q);

  async function invite(roleName: string, units: object[], name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('zaman'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Zaman Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Personel');
  });
  afterAll(async () => {
    await app.close();
  });

  it('modül kapalıyken uç çalışmaz', async () => {
    const res = await api(A).get(`/stock/products/${A.businessId}/timeline`);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'STOCK' });
  });

  it('kurulum: ürün, giriş (D-2), zayi (D-1), elle düzeltme (bugün)', async () => {
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const units = await api(A).get('/stock/units').expect(200);
    gram = units.body.items.find((u: any) => u.abbreviation === 'g').id;
    const whs = await api(A).get('/stock/warehouses').expect(200);
    merkezDepo = whs.body.items.find((w: any) => w.branchId === A.branchId).id;
    kadikoyDepo = whs.body.items.find((w: any) => w.branchId === kadikoyId).id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    un = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Un', unitId: gram }).expect(201)).body.id;
    const reasons = await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200);

    // 1.000 g, gramı 2 kuruş → 2.000 kuruş alış.
    await api(A).post('/stock/entries').send({ warehouseId: merkezDepo, entryDate: D2, lines: [{ productId: un, quantity: 1000, unitId: gram, unitPrice: 2 }] }).expect(201);
    // 100 g zayi → 200 kuruş.
    await api(A).post('/stock/wastes').send({ warehouseId: merkezDepo, wasteDate: D1, lines: [{ productId: un, quantity: 100, unitId: gram, reasonId: reasons.body.items[0].id }] }).expect(201);
    // 900 → 850: 50 g eksi düzeltme.
    await api(A).post('/stock/adjustments').send({ warehouseId: merkezDepo, productId: un, newQuantity: 850, unitId: gram, reasonCode: 'LOSS' }).expect(200);
  });

  it('günlük dönemler: giriş, zayi, düzeltme, bakiye ve tutarlar defterle tutar', async () => {
    const res = await timeline(A, { granularity: 'day', from: D3, to: D0 }).expect(200);
    const b = res.body;
    expect(b).toMatchObject({ granularity: 'day', from: D3, to: D0, days: 4, opening: 0, closing: 850, seesCost: true, product: { id: un, name: 'Un', unit: 'g' } });
    expect(b.periods.map((p: any) => p.key)).toEqual([D3, D2, D1, D0]);
    expect(b.periods.map((p: any) => p.balance)).toEqual([0, 1000, 900, 850]);
    const [p3, p2, p1, p0] = b.periods;
    expect(p3).toMatchObject({ totalIn: 0, totalOut: 0, consumption: 0 });
    expect(p2.in).toMatchObject({ purchase: 1000, transfer: 0, countSurplus: 0 });
    expect(p2.value).toMatchObject({ purchase: 2000, consumption: 0 });
    expect(p1.out).toMatchObject({ waste: 100, sale: 0 });
    expect(p1).toMatchObject({ totalOut: 100, consumption: 100 });
    expect(p1.value).toMatchObject({ waste: 200, consumption: 200 });
    // Elle düzeltme tüketim sayılmaz (tüketim raporuyla aynı sınıflama).
    expect(p0.out).toMatchObject({ adjustment: 50 });
    expect(p0).toMatchObject({ totalOut: 50, consumption: 0 });
    expect(b.totals).toMatchObject({ totalIn: 1000, totalOut: 150, consumption: 100 });
    expect(b.totals.avgDailyConsumption).toBe(25);
    expect(b.closingValue).toBe(1700);
    expect(b.branches.map((x: any) => x.id).sort()).toEqual([A.branchId, kadikoyId].sort());
  });

  it('aralık ortasından başlayınca dönem başı bakiyesi önceki hareketlerden gelir; depo süzgeci uygulanır', async () => {
    const res = await timeline(A, { granularity: 'week', from: D1, to: D0 }).expect(200);
    expect(res.body.opening).toBe(1000);
    expect(res.body.closing).toBe(850);
    expect(res.body.totals).toMatchObject({ totalIn: 0, totalOut: 150 });

    const other = await timeline(A, { granularity: 'day', from: D3, to: D0, warehouseId: kadikoyDepo }).expect(200);
    expect(other.body.closing).toBe(0);
    expect(other.body.totals.totalIn).toBe(0);
    await timeline(A, { warehouseId: B.businessId }).expect(404);
  });

  it('şube kapsamı: Kadıköy müdürü Merkez hareketlerini görmez', async () => {
    const res = await timeline(kmgr, { granularity: 'day', from: D3, to: D0 }).expect(200);
    expect(res.body.branches.map((x: any) => x.id)).toEqual([kadikoyId]);
    expect(res.body.closing).toBe(0);
    expect(res.body.totals.totalIn).toBe(0);
    await timeline(kmgr, { branchId: A.branchId }).expect(403);
    await timeline(kmgr, { warehouseId: merkezDepo }).expect(404);
  });

  it('yetkisiz kişi ve başka hesap göremez', async () => {
    await timeline(staff, {}).expect(403);
    // Başka hesap: modülü kapalıyken modül hatası, açıkken ürün satır güvenliğiyle görünmez.
    expect((await timeline(B, {}, B).expect(403)).body.code).toBe('MODULE_DISABLED');
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await timeline(B, {}, B).expect(404);
    await api(B, B).get(`/stock/products/${un}/timeline/export`).query({ format: 'csv' }).expect(404);
  });

  it('doğrulama: geçersiz dönem ve 400 dönemi aşan aralık reddedilir', async () => {
    await timeline(A, { granularity: 'year' }).expect(400);
    const long = await timeline(A, { granularity: 'day', from: istDay(500), to: D0 }).expect(400);
    expect(long.body.message).toMatch(/400 dönem/);
    await timeline(A, { granularity: 'week', from: istDay(500), to: D0 }).expect(200);
  });

  it('CSV ve Excel dışa aktarma dönem satırlarını yazar', async () => {
    const csv = await api(A).get(`/stock/products/${un}/timeline/export`).query({ granularity: 'day', from: D3, to: D0, format: 'csv' }).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const text = csv.text.replace(/^\uFEFF/, '');
    expect(text).toMatch(/Alış girişi \(g\)/);
    expect(text).toMatch(/Dönem sonu bakiye \(g\)/);
    expect(text).toMatch(/Tüketim maliyeti \(TL\)/);
    expect(text.trim().split(/\r?\n/)).toHaveLength(5);
    const xlsx = await api(A).get(`/stock/products/${un}/timeline/export`).query({ format: 'xlsx' }).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
  });
});
