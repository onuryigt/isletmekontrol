/**
 * Para birimi sözleşmesi, panel ve bildirimler: ana sayfa kartları, telefon
 * özeti, şüpheli işlemler, arka plan dosyaları, e-posta özeti ve asistan iki
 * para birimini tek toplamda toplamaz. Lira hesabı eskisi gibi çalışır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import type { MemoryMailSender as Memory } from '../src/mail/mail';
import { eskiBirimDegisimi } from './birim-kit';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
// Uygulama kodu test ortamı kurulduktan sonra yüklenmeli: sıra önemli.
import type { Access } from '../src/access/access';
import { AccessService } from '../src/access/access.service';
import { AiToolsService } from '../src/ai/tools';
import { MobileHomeService } from '../src/overview/mobile-home.service';
import { OverviewService } from '../src/overview/overview.service';
import { PanoHomeService } from '../src/overview/pano-home.service';
import { PanoService } from '../src/overview/pano.service';
import { ReportSubscriptionsService } from '../src/report-delivery/report-subscriptions.service';

type Q = Record<string, string>;
/** Çarşamba 15.00; bir önceki gün, geçen haftanın aynı günü ve ondan önceki hafta satışlıdır. */
const NOW = new Date('2024-03-06T12:00:00Z');
const DAY = '2024-03-06';
const PREV = '2024-03-05';
const RANGE = { from: PREV, to: DAY };
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;
const realDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));

const MIXED = {
  statusCode: 409,
  code: 'MIXED_CURRENCY',
  message: 'Seçilen kapsamda birden çok para birimi var (EUR, TRY). Tek para birimli bir işletme, şube ya da tarih aralığı seçin.',
  currencies: ['EUR', 'TRY'],
};
const UNIT = /\bTL\b|₺/;
const NEW_FIELDS = ['currency', 'currencies', 'currencyTotals', 'laborCurrency', 'laborCurrencies'];
/** Kimlikler ve yeni alanlar dışında gövde. */
const plain = (body: unknown) =>
  JSON.parse(JSON.stringify(body, (k, v) => (NEW_FIELDS.includes(k) ? undefined : v)).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'kimlik'));

const line = (name: string, unitPrice: number) => [{ name, quantity: 1, unitPrice, category: 'Kahve' }];
const oldSales = () => [
  { externalId: 'indirim', receiptNo: 'P-3', soldAt: ist(PREV, '12:00'), total: 70, discountTotal: 30, items: line('Latte', 70), payments: [{ method: 'Nakit', amount: 70 }] },
  { externalId: 'iptal', receiptNo: 'P-4', soldAt: ist(PREV, '13:00'), status: 'CANCELLED', total: 25, items: line('Su', 25) },
  { externalId: 'hafta', receiptNo: 'P-5', soldAt: ist('2024-02-28', '12:00'), total: 60, items: line('Latte', 60), payments: [{ method: 'Nakit', amount: 60 }] },
  { externalId: 'once', receiptNo: 'P-6', soldAt: ist('2024-02-21', '12:00'), total: 40, items: line('Latte', 40), payments: [{ method: 'Nakit', amount: 40 }] },
];
const newSales = () => [
  { externalId: 'bugun', receiptNo: 'P-1', soldAt: ist(DAY, '12:00'), total: 100, items: line('Latte', 100), payments: [{ method: 'Nakit', amount: 100 }] },
  { externalId: 'iade', receiptNo: 'P-2', soldAt: ist(DAY, '13:00'), type: 'RETURN', total: 10, items: line('Çay', 10), payments: [{ method: 'Nakit', amount: 10 }] },
];

describe('panelde ve bildirimlerde para birimi', () => {
  let app: INestApplication;
  let db: Client;
  let mail: Memory;
  let L: SignedUp; // yalnız lira, iki şube
  let E: SignedUp; // yalnız avro, aynı satışlar
  let M: SignedUp; // lira işletmesi + avro işletmesi
  let C: SignedUp; // önce lira, 6 Mart'ta avro
  let euro: { businessId: string; branchId: string };
  let mixedKeys: string[];
  let changingKey: string;
  let limited: string; // M'de yalnız lira şubesini gören müdür
  const access = new Map<SignedUp, Access>();

  const api = (who: SignedUp, token = who.token) => as(app, token, who.accountId);
  const push = (key: string, sales: object[]) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);
  async function keyFor(who: SignedUp, businessId: string, branchId: string) {
    const src = await api(who).post('/sales-sources').send({ businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
    return (await api(who).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  }
  const setCurrency = (who: SignedUp, currency: string, businessId = who.businessId) => eskiBirimDegisimi(businessId, currency);
  const newBranch = async (who: SignedUp, businessId: string, name: string) => (await api(who).post('/branches').send({ businessId, name }).expect(201)).body.id as string;
  const accessOf = async (userId: string, accountId: string) => ((await app.get(AccessService).load(userId, accountId)) as { access: Access }).access;

  const daily = (who: SignedUp, q: Q = {}, now = NOW) => app.get(OverviewService).daily(access.get(who)!, q, now) as Promise<any>;
  const period = (who: SignedUp, q: Q = {}, now = NOW) => app.get(PanoService).period(access.get(who)!, q as object, now) as Promise<any>;
  const pulse = (who: SignedUp, now = NOW) => app.get(PanoService).pulse(access.get(who)!, now) as Promise<any>;
  const stock = (who: SignedUp, q: Q = {}, now = NOW) => app.get(PanoHomeService).stockPulse(access.get(who)!, q as object, now) as Promise<any>;
  const home = (who: SignedUp, q: Q = {}, now = NOW) => app.get(MobileHomeService).home(access.get(who)!, q, now) as Promise<any>;
  const ask = (who: SignedUp, tool: string, q?: string) => app.get(AiToolsService).run(tool, access.get(who)!, NOW, q ? { q } : {}) as Promise<any>;
  const audits = async (who: SignedUp) => (await db.query(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE account_id = $1`, [who.accountId])).rows[0].n as number;

  /** Hesap sahibine saat ücreti (100) ve verilen günde dört saat çalışma. */
  async function work(who: SignedUp, branchId: string, day: string) {
    const member = (await db.query(`SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2`, [who.accountId, who.userId])).rows[0].id;
    await db.query(
      `INSERT INTO member_pay_rates (id, account_id, membership_id, pay_type, amount, effective_from, updated_at) VALUES (gen_random_uuid(), $1, $2, 'HOURLY', 10000, '2024-01-01', now()) ON CONFLICT DO NOTHING`,
      [who.accountId, member],
    );
    await db.query(
      `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now(), now())`,
      [who.accountId, branchId, member, `${day} 05:00:00`, `${day} 09:00:00`],
    );
  }
  async function waste(who: SignedUp, day: string) {
    const adet = (await api(who).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const depo = (await api(who).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === who.branchId).id;
    const cat = (await api(who).post('/stock/categories').send({ businessId: who.businessId, name: 'Fırın' }).expect(201)).body.id;
    const bread = (await api(who).post('/stock/products').send({ businessId: who.businessId, categoryId: cat, name: 'Ekmek', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    await api(who).post('/stock/entries').send({ warehouseId: depo, entryDate: realDay(1), lines: [{ productId: bread, quantity: 20, unitId: adet, unitPrice: 2_000 }] }).expect(201);
    const reasons = (await api(who).get('/stock/waste-reasons').query({ businessId: who.businessId }).expect(200)).body.items;
    await api(who).post('/stock/wastes').send({ warehouseId: depo, lines: [{ productId: bread, quantity: 2, unitId: adet, reasonId: reasons[0].id }] }).expect(201);
    await db.query(`UPDATE stock_wastes SET waste_date = $2::date WHERE account_id = $1`, [who.accountId, day]);
  }
  const targets = (who: SignedUp, branchId = who.branchId) =>
    api(who).put(`/sales-targets/${branchId}`).send({ dailyAmounts: Array(7).fill(200), alertEnabled: false }).expect(200);
  const budget = (who: SignedUp) => api(who).put('/sales-targets/budgets').send({ year: 2024, rows: [{ branchId: who.branchId, months: Array(12).fill(1000) }] }).expect(200);

  beforeAll(async () => {
    const { MemoryMailSender } = await import('../src/mail/mail');
    mail = new MemoryMailSender();
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    L = await signup(app, 'Pano Kafe');
    E = await signup(app, 'Pano Kafe');
    M = await signup(app, 'Lira Kafe');
    C = await signup(app, 'Değişen Kafe');
    for (const who of [L, E, M, C]) {
      await setBusinessModel(who.accountId, 'MULTI_BRANCH');
      await api(who).put('/modules/STOCK').send({ enabled: true }).expect(200);
      await api(who).put('/modules/AI').send({ enabled: true }).expect(200);
    }
    await setCurrency(E, 'EUR');
    for (const who of [L, E]) {
      const second = await newBranch(who, who.businessId, 'İkinci');
      for (const b of [who.branchId, second]) await push(await keyFor(who, who.businessId, b), [...oldSales(), ...newSales()]);
      await work(who, who.branchId, DAY);
      await targets(who);
      await budget(who);
    }
    const businessId = (await api(M).post('/businesses').send({ name: 'Avro Kafe', currency: 'EUR' }).expect(201)).body.id as string;
    euro = { businessId, branchId: await newBranch(M, businessId, 'Avro Şube') };
    mixedKeys = [await keyFor(M, M.businessId, M.branchId), await keyFor(M, euro.businessId, euro.branchId)];
    for (const key of mixedKeys) {
      await push(key, [...oldSales(), ...newSales()]);
      // Gerçek dün ve bugün: uçlar kendi saatini kullanır.
      await push(key, [1, 0].map((back) => ({ externalId: `gercek-${back}`, soldAt: ist(realDay(back), '00:00'), total: 50, items: line('Latte', 50), payments: [{ method: 'Nakit', amount: 50 }] })));
    }
    await work(M, M.branchId, DAY);
    await targets(M);
    changingKey = await keyFor(C, C.businessId, C.branchId);
    await push(changingKey, oldSales());
    await setCurrency(C, 'EUR');
    await push(changingKey, newSales());
    await work(C, C.branchId, PREV);
    await targets(C);
    await budget(C);
    const role = (await api(M).get('/roles').expect(200)).body.find((r: any) => r.name === 'Şube Müdürü').id;
    const inv = await api(M).post('/invitations').send({ email: uniqueEmail('panel'), roleId: role, units: [{ branchId: M.branchId }] }).expect(201);
    limited = (await request(app.getHttpServer()).post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Lira Müdürü', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken;
    for (const who of [L, E, M, C]) access.set(who, await accessOf(who.userId, who.accountId));
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('lira hesabında rakamlar ve yazılar eskisi gibi', async () => {
    const d = await daily(L);
    expect(d.sales.total).toMatchObject({ day: { net: 18_000, gross: 20_000, returns: 2_000, receipts: 2, avgBasket: 10_000 }, previousDay: { net: 14_000, cancelledCount: 2 }, lastWeek: { net: 12_000 }, lastWeekSameTime: { net: 12_000 } });
    expect(d.sales.hourly.day[12]).toBe(20_000);
    expect(d.labor.total.day).toMatchObject({ cost: 40_000, ratio: 222.2 });
    expect(d.target).toMatchObject({ target: 20_000, net: 9_000 });
    const p = await period(L);
    expect(p.sales.total).toEqual({ net: 18_000, previousNet: 14_000, changePct: 28.6, receipts: 2, avgBasket: 10_000 });
    expect(p.labor.total).toMatchObject({ cost: 40_000, ratio: 222.2 });
    expect(p.trend.weeks.slice(-3).map((w: any) => w.net)).toEqual([8_000, 12_000, 32_000]);
    expect(p.trend.movers).toMatchObject({ comparison: { from: '2024-02-26' }, risingCount: 2, notComparedCount: 0 });
    expect(await pulse(L)).toMatchObject({ todayNet: 18_000, lastSaleAt: '2024-03-06T10:00:00.000Z' });
    expect((await stock(L)).lines.find((x: any) => x.kind === 'sale')).toMatchObject({ revenue: 18_000, quantity: 0 });
    expect((await home(L)).sales).toMatchObject({ net: 18_000, receipts: 2, target: { target: 20_000 } });
    expect((await ask(L, 'revenue_yesterday')).text).toBe('Tüm şubeler · Dün (5 Mart 2024): Net ciro 140,00 TL, 2 satış fişi. Geçen haftanın aynı gününde kayıt yok. Önceki gün 0,00 TL.');
    expect((await ask(L, 'revenue_week')).text).toContain('Net ciro 320,00 TL');
    const file = await api(L).get('/sales-alerts/export').query({ ...RANGE, table: 'suspicious' }).expect(200);
    expect(file.text.split('\r\n')[0]).toContain('Tutar (TL);İndirim (TL)');
    const mailText = (await preview(L)).text;
    for (const part of ['Net ciro · 180,00 TL · +28,6%', 'AYLIK BÜTÇE İLERLEMESİ', 'Merkez · 90,00 TL · 1 · 90,00 TL · 60,00 TL · +50% · —', 'EN AZ 50 TL']) expect(mailText).toContain(part);
  });

  it('avro hesabı aynı rakamları kendi koduyla görür', async () => {
    for (const [who, code] of [[L, 'TRY'], [E, 'EUR']] as const) {
      const single = { currency: code, currencies: [code], currencyTotals: [] };
      const labor = { laborCurrency: code, laborCurrencies: [code] };
      expect(await daily(who)).toMatchObject({ ...single, ...labor });
      expect(await period(who)).toMatchObject({ ...single, ...labor });
      expect(await home(who)).toMatchObject(single);
      expect(await pulse(who)).toMatchObject({ currency: code, currencies: [code] });
      expect(await stock(who)).toMatchObject({ currency: code, currencies: [code] });
    }
    for (const run of [daily, period, home, stock] as ((w: SignedUp) => Promise<unknown>)[]) expect(plain(await run(E))).toEqual(plain(await run(L)));
    expect(plain(await pulse(E))).toEqual(plain(await pulse(L)));
    expect(JSON.stringify(await period(E))).not.toMatch(UNIT);
  });

  it('karışık hesap: günlük kart toplam vermez, birim başına satır verir', async () => {
    const totals = [{ currency: 'EUR', net: 9_000, receipts: 1 }, { currency: 'TRY', net: 9_000, receipts: 1 }];
    const d = await daily(M);
    expect(d).toMatchObject({ sales: null, target: null, currency: null, currencies: ['EUR', 'TRY'], currencyTotals: totals, laborCurrency: 'TRY', laborCurrencies: ['TRY'] });
    expect(d.labor.total.day).toMatchObject({ cost: 40_000, ratio: null });
    expect(d.labor.branches.every((b: any) => b.day.ratio === null)).toBe(true);
    const web = (await api(M).get('/overview/daily').query({ day: DAY }).expect(200)).body;
    expect(web).toMatchObject({ sales: null, currency: null, currencies: ['EUR', 'TRY'], currencyTotals: totals });
    const m = await home(M);
    expect(m).toMatchObject({ sales: null, currency: null, currencies: ['EUR', 'TRY'], currencyTotals: totals });
    expect(m.branches).toHaveLength(2);
    // Şube seçilince tek toplam gelir.
    expect(await daily(M, { branchId: euro.branchId })).toMatchObject({ currency: 'EUR', currencies: ['EUR'], currencyTotals: [], sales: { total: { day: { net: 9_000 } } } });
    expect(await home(M, { branchId: M.branchId })).toMatchObject({ currency: 'TRY', sales: { net: 9_000 } });
  });

  it('karışık hesap: dönem kartı, eğilim ve şube hareketleri birleşik rakam vermez', async () => {
    const totals = [{ currency: 'EUR', net: 9_000, receipts: 1 }, { currency: 'TRY', net: 9_000, receipts: 1 }];
    const p = await period(M);
    expect(p).toMatchObject({ sales: null, trend: null, currency: null, currencies: ['EUR', 'TRY'], currencyTotals: totals, laborCurrency: 'TRY' });
    // Şube hareketleri eğilimin içindedir; ayrı bir yerden de gelmez.
    expect(p.trend?.movers ?? null).toBeNull();
    expect(p.labor.total).toMatchObject({ cost: 40_000, ratio: null, previousRatio: null });
    const web = (await api(M).get('/overview/period').query({ preset: 'custom', from: DAY, to: DAY }).expect(200)).body;
    expect(web).toMatchObject({ sales: null, currencies: ['EUR', 'TRY'], currencyTotals: totals });
    const one = await period(M, { businessId: euro.businessId });
    expect(one).toMatchObject({ currency: 'EUR', sales: { total: { net: 9_000 } }, trend: { weeks: expect.anything() } });
    // Kalan bölümler çalışır.
    await api(M).get('/overview/freshness').expect(200);
    await api(M).get('/overview/people').expect(200);
  });

  it('karışık hesap: canlı şerit ve stok kartı', async () => {
    expect(await pulse(M)).toMatchObject({ todayNet: null, lastSaleAt: '2024-03-06T10:00:00.000Z', currency: null, currencies: ['EUR', 'TRY'] });
    expect((await api(M).get('/overview/pulse').expect(200)).body).toMatchObject({ todayNet: null, lastSaleAt: expect.any(String), currencies: ['EUR', 'TRY'] });
    expect(await stock(M)).toMatchObject({ lines: [], coverage: null, currency: null, currencies: ['EUR', 'TRY'], salesAllowed: true, branchCount: 2 });
    expect(await stock(M, { branchId: M.branchId })).toMatchObject({ currency: 'TRY', lines: expect.arrayContaining([expect.objectContaining({ kind: 'sale', revenue: 9_000 })]) });
  });

  it('satışsız dönem karışık sayılmaz', async () => {
    const empty = { preset: 'custom', from: '2023-01-10', to: '2023-01-10' };
    expect(await daily(M, { day: '2023-01-10' })).toMatchObject({ sales: { total: { day: { net: 0 } } }, currency: null, currencies: [], currencyTotals: [], target: null });
    expect(await period(M, empty)).toMatchObject({ sales: { total: { net: 0 } }, currency: null, currencies: [], currencyTotals: [], trend: null });
    expect(await daily(E, { day: '2023-01-10' })).toMatchObject({ currency: 'EUR', currencies: ['EUR'] });
    expect((await stock(M, empty)).lines.length).toBeGreaterThan(0);
  });

  it('yetkisi dar kişi başka birimi görmez; satış izni yoksa alanlar boştur', async () => {
    const own = (await api(M, limited).get('/overview/daily').query({ day: DAY }).expect(200)).body;
    expect(own).toMatchObject({ currency: 'TRY', currencies: ['TRY'], currencyTotals: [], sales: { total: { day: { net: 9_000 } } } });
    expect(JSON.stringify(own)).not.toContain('EUR');
    const role = (await api(M).post('/roles').send({ name: 'Bordro', permissions: [{ permission: 'PAYROLL_VIEW', scope: 'ACCOUNT' }] }).expect(201)).body;
    const inv = await api(M).post('/invitations').send({ email: uniqueEmail('bordro'), roleId: role.id, units: [{ businessId: M.businessId }] }).expect(201);
    const token = (await request(app.getHttpServer()).post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Bordro', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken;
    const pay = (await api(M, token).get('/overview/daily').query({ day: DAY }).expect(200)).body;
    expect(pay).toMatchObject({ sales: null, currency: null, currencies: [], currencyTotals: [], laborCurrency: 'TRY', labor: { total: { day: { cost: 40_000, ratio: null } } } });
    expect((await api(M, token).get('/overview/pulse').expect(200)).body).toEqual({ asOf: expect.any(String), inside: null, todayNet: null, lastSaleAt: null, currency: null, currencies: [] });
    expect((await api(M, token).get('/overview/mobile/home').expect(200)).body).toMatchObject({ sales: null, currency: null, currencies: [], currencyTotals: [] });
  });

  it('ayarı sonradan değişen işletme: değişimi içeren gün karışıktır, oran ve hedef eski satışla kıyaslanmaz', async () => {
    expect(await daily(C)).toMatchObject({ sales: null, currencies: ['EUR', 'TRY'], currencyTotals: [{ currency: 'EUR', net: 9_000, receipts: 1 }] });
    const old = await daily(C, { day: PREV });
    expect(old).toMatchObject({ currency: 'TRY', currencies: ['TRY'], laborCurrency: 'EUR', laborCurrencies: ['EUR'], target: null, sales: { total: { day: { net: 7_000 } } } });
    expect(old.labor.total.day).toMatchObject({ cost: 40_000, ratio: null });
    // Dönem tek birimli ama eğilimin haftaları değil.
    const p = await period(C, { preset: 'custom', from: '2024-02-28', to: '2024-02-28' });
    expect(p).toMatchObject({ currency: 'TRY', sales: { total: { net: 6_000 } }, trend: null });
    // Zayi bugünkü ayarla değerlenir; satışlar eski birimde.
    expect(await stock(C, { preset: 'custom', from: PREV, to: PREV })).toMatchObject({ currency: 'TRY' });
    await waste(C, PREV);
    expect(await stock(C, { preset: 'custom', from: PREV, to: PREV })).toMatchObject({ lines: [], coverage: null, currency: null, currencies: ['EUR', 'TRY'] });
  });

  it('personel maliyeti iki ayrı birimdeyse toplanmaz', async () => {
    await work(M, euro.branchId, PREV);
    for (const body of [await daily(M), await period(M)]) expect(body).toMatchObject({ labor: null, laborCurrency: null, laborCurrencies: ['EUR', 'TRY'] });
    expect(await daily(M, { businessId: euro.businessId })).toMatchObject({ laborCurrency: 'EUR', labor: { total: { previousDay: { cost: 40_000 } } } });
  });

  it('şüpheli işlemler: liste her zaman gelir; özet, indirim ve dosya karışık kapsamda 409', async () => {
    const list = (await api(M).get('/sales-alerts').query(RANGE).expect(200)).body;
    expect(list).toMatchObject({ total: 6, currency: null, currencies: ['EUR', 'TRY'] });
    for (const r of list.rows) expect(r.currency).toBe(r.branchId === euro.branchId ? 'EUR' : 'TRY');
    const before = await audits(M);
    for (const path of ['summary', 'discounts']) expect((await api(M).get(`/sales-alerts/${path}`).query(RANGE).expect(409)).body).toEqual(MIXED);
    for (const table of ['suspicious', 'discount-staff', 'discount-days']) {
      const res = await api(M).get('/sales-alerts/export').query({ ...RANGE, table }).expect(409);
      expect(res.body).toEqual(MIXED);
      expect(res.headers['content-type']).toContain('json');
      const file = (await api(E).get('/sales-alerts/export').query({ ...RANGE, table }).expect(200)).text;
      expect(file.split('\r\n')[0]).toContain('İndirim (EUR)');
      expect(file).not.toMatch(UNIT);
      const lira = (await api(L).get('/sales-alerts/export').query({ ...RANGE, table }).expect(200)).text;
      expect(file.replaceAll('(EUR)', '(TL)').split('\r\n').sort()).toEqual(lira.split('\r\n').sort());
    }
    expect(await audits(M)).toBe(before);
    for (const path of ['', '/summary', '/discounts']) {
      expect((await api(E).get(`/sales-alerts${path}`).query(RANGE).expect(200)).body).toMatchObject({ currency: 'EUR', currencies: ['EUR'] });
      expect((await api(M).get(`/sales-alerts${path}`).query({ ...RANGE, branchId: M.branchId }).expect(200)).body).toMatchObject({ currency: 'TRY', currencies: ['TRY'] });
    }
  });

  it('şüpheli işlem bildirimi satışın birimini yazar; iki birimli bildirimde toplam yoktur', async () => {
    const S = await signup(app, 'Bildirim Kafe');
    const key = await keyFor(S, S.businessId, S.branchId);
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const bodies = async () => (await api(S).get('/notifications?limit=20').expect(200)).body.items.filter((n: any) => n.kind === 'SALES_SUSPICIOUS').map((n: any) => n.body) as string[];
    const old = { externalId: 'eski', receiptNo: 'B-1', soldAt: at(60), total: 80 };
    await push(key, [old]);
    await setCurrency(S, 'EUR');
    await push(key, [{ externalId: 'i1', receiptNo: 'B-2', soldAt: at(50), type: 'RETURN', total: 12 }]);
    expect(await bodies()).toEqual(['Fiş B-2 · 12 EUR']);
    await push(key, [{ externalId: 'i2', receiptNo: 'B-3', soldAt: at(40), type: 'RETURN', total: 10 }, { externalId: 'i3', receiptNo: 'B-4', soldAt: at(39), type: 'RETURN', total: 5 }]);
    expect((await bodies())).toContain('2 iade · toplam 15 EUR');
    await push(key, [{ ...old, status: 'CANCELLED' }, { externalId: 'i4', receiptNo: 'B-5', soldAt: at(30), type: 'RETURN', total: 7 }]);
    expect((await bodies())).toContain('1 kapandıktan sonra iptal, 1 iade');
  });

  it('arka plan dosyası karışık kapsamda 409 cümlesiyle biter', async () => {
    const created = await api(M).post('/report-files').set('Accept-Language', 'en').send({ slug: 'branches', format: 'csv', params: RANGE }).expect(201);
    expect(created.body.status).toBe('PENDING');
    let file = created.body;
    for (let i = 0; i < 100 && !['READY', 'FAILED'].includes(file.status); i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      file = (await api(M).get(`/report-files/${created.body.id}`).expect(200)).body;
    }
    expect(file).toMatchObject({ status: 'FAILED', error: MIXED.message });
  });

  const sections = ['totals', 'branches', 'products', 'categories', 'payments', 'hours', 'franchise', 'budget', 'chart', 'alerts'];
  const draft = (over: object = {}) => ({ name: 'Özet', sections, frequency: 'DAILY', sendHour: 8, memberIds: [], emails: ['muhasebe@ornek.test'], attachXlsx: true, ...over }) as any;
  const preview = (who: SignedUp, now = NOW) => app.get(ReportSubscriptionsService).previewDraft(access.get(who)!, draft(), now) as Promise<any>;

  it('e-posta özeti aboneliğin birimini yazar; lira metni aynı kalır', async () => {
    const [l, e] = [await preview(L), await preview(E)];
    expect(l.text).not.toContain('EUR');
    for (const part of ['text', 'html'] as const) {
      expect(e[part]).not.toMatch(UNIT);
      expect(e[part].replace(/\bEUR\b/g, 'TL')).toBe(l[part]);
    }
    expect(e.chart.svg).not.toMatch(UNIT);
    expect(e.chart.svg.replace(/\bEUR\b/g, 'TL')).toBe(l.chart.svg);
  });

  it('özet eski birimle kıyas yapmaz ve başka birimdeki bütçeyi yazmaz', async () => {
    const now = await preview(C);
    expect(now.text).toContain('Net ciro · 90,00 EUR · —');
    expect(now.text).toMatch(/90,00 EUR · 1 · 90,00 EUR · — · — · —/);
    expect(now.text).not.toMatch(UNIT);
    expect(now.text).not.toContain('AYLIK BÜTÇE');
    const old = await preview(C, new Date('2024-03-05T12:00:00Z'));
    expect(old.text).toContain('Net ciro · 70,00 TL');
    expect(old.text).not.toContain('EUR');
    expect(old.text).not.toContain('AYLIK BÜTÇE');
  });

  it('karışık abonelik: önizleme ve deneme 409, zamanlı gönderim tek FAILED satırı bırakır', async () => {
    const before = mail.sent.length;
    expect((await api(M).post('/report-subscriptions/preview').send(draft()).expect(409)).body).toEqual(MIXED);
    const id = (await api(M).post('/report-subscriptions').send(draft()).expect(201)).body.id as string;
    const url = `/report-subscriptions/${id}`;
    expect((await api(M).get(`${url}/preview`).expect(409)).body).toEqual(MIXED);
    // Deneme bekleme süresi harcanmaz.
    for (let i = 0; i < 2; i += 1) expect((await api(M).post(`${url}/test`).expect(409)).body).toEqual(MIXED);
    expect((await api(M).get(`${url}/deliveries`).expect(200)).body).toEqual([]);
    const sub = (await api(M).get('/report-subscriptions').expect(200)).body.find((s: any) => s.id === id);
    const at = new Date(new Date(sub.nextRunAt).getTime() + 60_000);
    expect(await app.get(ReportSubscriptionsService).runAccount(M.accountId, at)).toBe(0);
    const rows = (await api(M).get(`${url}/deliveries`).expect(200)).body;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ recipient: '-', status: 'FAILED', error: MIXED.message, isTest: false });
    const after = (await api(M).get('/report-subscriptions').expect(200)).body.find((s: any) => s.id === id);
    expect(after).toMatchObject({ active: true, lastStatus: 'FAILED' });
    expect(new Date(after.nextRunAt).getTime()).toBeGreaterThan(at.getTime());
    expect(mail.sent.length).toBe(before);
  });

  it('asistan: karışık ciro birim başına söylenir, fiş kendi birimiyle yazılır', async () => {
    const yesterday = await ask(M, 'revenue_yesterday');
    expect(yesterday.denied).toBeUndefined();
    for (const part of ['Net ciro 70,00 EUR, 1 satış fişi.', 'Net ciro 70,00 TL, 1 satış fişi.', 'Farklı para birimleri toplanmadı.', 'Önceki gün 0,00 EUR ve 0,00 TL.']) expect(yesterday.text).toContain(part);
    expect(yesterday.text).not.toContain('140,00');
    const each = (net: number, receipts: number) => ['EUR', 'TRY'].map((currency) => expect.objectContaining({ currency, net, receipts }));
    expect(yesterday.data.results).toEqual(expect.arrayContaining(each(7_000, 1)));
    expect(yesterday.data.results).toHaveLength(2);
    const week = await ask(M, 'revenue_week');
    expect(week.text).not.toContain('320,00');
    expect(week.data.results).toEqual(expect.arrayContaining(each(16_000, 2)));
    expect(week.data.results).toHaveLength(2);
    for (const tool of ['revenue_yesterday', 'revenue_week']) {
      const e = await ask(E, tool);
      expect(e.data.currency).toBe('EUR');
      expect(JSON.stringify(e)).not.toMatch(UNIT);
    }
    const both = await ask(M, 'find_sale', 'P-1');
    expect(both.table.rows.map((r: any) => r[3]).sort()).toEqual(['100,00 EUR', '100,00 TL']);
    expect(both.data.sales.map((s: any) => s.currency).sort()).toEqual(['EUR', 'TRY']);
    expect((await ask(C, 'find_sale', 'P-1')).text).toContain('100,00 EUR');
    expect((await ask(C, 'find_sale', 'P-3')).text).toContain('70,00 TL');
  });
});
