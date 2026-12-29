/**
 * Para birimi sözleşmesi, satış raporları: hiçbir ekran ya da dosya iki para
 * birimini tek toplamda toplamaz. Lira hesabı eskisi gibi çalışır, tek birimli
 * başka hesap kendi kodunu görür, karışık kapsam 409 alır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { eskiBirimDegisimi } from './birim-kit';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';
// Uygulama kodu test ortamı kurulduktan sonra yüklenmeli: sıra önemli.
import { DEPTH_REPORTS, EXPORT_TABLES, NETWORK_REPORTS } from '../src/sales/dto';
import { SalesDepthService } from '../src/sales/sales-depth.service';
import { SalesReportsService } from '../src/sales/sales-reports.service';

type Q = Record<string, string>;
const A_DAY = '2024-03-02';
const DAY = '2024-03-03';
const NOW = { from: A_DAY, to: DAY };
/** NOW'dan hemen önceki eşit dönem; bir hafta önceki günler de (24-25 Şubat) satışlıdır. */
const OLD = { from: '2024-02-29', to: '2024-03-01' };
const WEEK_AGO = { from: '2024-02-24', to: '2024-02-25' };
const EMPTY = { from: '2024-01-10', to: '2024-01-11' };
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;

const MIXED = {
  statusCode: 409,
  code: 'MIXED_CURRENCY',
  message: 'Seçilen kapsamda birden çok para birimi var (EUR, TRY). Tek para birimli bir işletme, şube ya da tarih aralığı seçin.',
  currencies: ['EUR', 'TRY'],
};

/** Raporun para toplamasını sağlayan süzgeçler; adı geçmeyen rapor yalnız tarihle çalışır. */
const REPORT_QUERY: Record<string, Q> = {
  'ledger-day': { day: DAY },
  'day-compare': { day: A_DAY, day2: DAY },
  'days-side': { days: `${A_DAY},${DAY}` },
  'branch-sell-counts': { measure: 'revenue' },
  'option-groups': { usage: 'yes' },
};
/** Kişi sayısı raporu para toplamaz; hiçbir zaman denetlenmez. */
const NO_MONEY = ['staff-demographics'];
const SLUGS = [...DEPTH_REPORTS, ...NETWORK_REPORTS] as string[];

const UNIT = /\bTL\b|₺/;

/** Şimdiye göre süre (açık adisyon): iki istek arasında dakika dönebilir. */
const settle = (text: string) => text.replace(/\b\d{7}\b/g, '0');
/** Aynı fişin kalemleri rastgele kimlik sırasındadır; satırlar içeriğe göre dizilir. */
const byText = (a: unknown, b: unknown) => JSON.stringify(a).localeCompare(JSON.stringify(b));
const lines = (text: string) => settle(text).split('\r\n').sort();

/** Kimlikler, üretim zamanı ve yeni alanlar dışında gövde. */
function plain(body: unknown, unit = 'TL'): unknown {
  const text = JSON.stringify(body, (k, v) => (['currency', 'currencies', 'generatedAt', 'receivedAt', 'cancelledAt'].includes(k) ? undefined : v));
  const out = JSON.parse(settle(text).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'kimlik').replace(new RegExp(`\\b${unit}\\b`, 'g'), 'TL'));
  if (Array.isArray(out.rows)) out.rows.sort(byText);
  return out;
}

describe('satış raporlarında para birimi', () => {
  let app: INestApplication;
  let db: Client;

  const api = (who: SignedUp, token = who.token) => as(app, token, who.accountId);
  const push = (key: string, path = '/integrations/sales') => request(app.getHttpServer()).post(path).set('Authorization', `Bearer ${key}`);

  async function keyFor(who: SignedUp, businessId: string, branchId: string) {
    const src = await api(who).post('/sales-sources').send({ businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
    return (await api(who).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  }
  const setCurrency = (who: SignedUp, businessId: string, currency: string) => eskiBirimDegisimi(businessId, currency);

  async function newBusiness(who: SignedUp, name: string, currency: string) {
    const businessId = (await api(who).post('/businesses').send({ name, currency }).expect(201)).body.id as string;
    const branchId = (await api(who).post('/branches').send({ businessId, name: `${name} Şube` }).expect(201)).body.id as string;
    return { businessId, branchId };
  }

  /** İki dönem öncesine ve bir hafta öncesine birer fiş. */
  const oldSales = () => [OLD.to, WEEK_AGO.to].map((day, i) => ({
    externalId: `eski-${i}`, receiptNo: `10${i}`, soldAt: ist(day, '12:00'), total: 80, guestCount: 2, table: 'M1', staff: { id: 'G1', name: 'Ali Garson' },
    items: [{ name: 'Latte', quantity: 1, unitPrice: 80, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 80 }],
  }));
  /** Raporların bütün sütunlarını dolduran dönem: indirim, ikram, silinen, atık, iade, iptal, açık, paket. */
  const newSales = () => [
    {
      externalId: 'masa', receiptNo: '1', soldAt: ist(DAY, '12:00'), table: 'M1', tableSection: 'Bahçe', guestCount: 2, channel: 'Salon', orderType: 'DINE_IN', device: 'Kasa 1',
      total: 190, discountTotal: 10, tip: 5, serviceCharge: 20, treatTotal: 60, openedAt: ist(DAY, '11:00'), closedAt: ist(DAY, '12:00'), staff: { id: 'G1', name: 'Ali Garson' },
      items: [
        { name: 'Latte', quantity: 2, unitPrice: 90, total: 170, discount: 10, category: 'Kahve', taxRate: 10 },
        { name: 'Pasta', quantity: 1, unitPrice: 60, category: 'Tatlı', treat: true },
        { name: 'Tost', quantity: 1, unitPrice: 70, category: 'Yemek', removed: true, removeReason: 'Yanlış', removedBy: { id: 'G1', name: 'Ali Garson' } },
        { name: 'Çorba', quantity: 1, unitPrice: 40, category: 'Yemek', waste: true, sentToKitchen: true, removedBy: { id: 'G1', name: 'Ali Garson' } },
      ],
      payments: [{ method: 'Kart', amount: 190, bank: 'Banka A', paidAt: ist(DAY, '12:00') }, { method: 'Nakit', amount: 5, removed: true }],
    },
    { externalId: 'gel', receiptNo: '2', soldAt: ist(A_DAY, '13:00'), orderType: 'TAKEAWAY', channel: 'Gel al', total: 45, guestCount: 1, staff: { id: 'G2', name: 'Veli Garson' }, items: [{ name: 'Çay', quantity: 3, unitPrice: 15, category: 'Çay' }], payments: [{ method: 'Nakit', amount: 45 }] },
    { externalId: 'paket', receiptNo: '3', soldAt: ist(DAY, '14:00'), orderType: 'DELIVERY', channel: 'Yemeksepeti', total: 120, items: [{ name: 'Latte', quantity: 1, unitPrice: 120, category: 'Kahve' }], payments: [{ method: 'Online', amount: 120 }] },
    { externalId: 'iade', receiptNo: '4', soldAt: ist(DAY, '15:00'), type: 'RETURN', total: 30, items: [{ name: 'Çay', quantity: 2, unitPrice: 15, category: 'Çay' }], payments: [{ method: 'Nakit', amount: 30 }] },
    { externalId: 'iptal', receiptNo: '5', soldAt: ist(DAY, '16:00'), status: 'CANCELLED', total: 25, items: [{ name: 'Su', quantity: 1, unitPrice: 25 }] },
    { externalId: 'acik', receiptNo: '6', soldAt: ist(DAY, '16:30'), status: 'OPEN', table: 'M2', total: 35, items: [{ name: 'Su', quantity: 1, unitPrice: 35 }] },
  ];
  const priceChange = { priceChanges: [{ externalId: 'FD1', product: 'Latte', category: 'Kahve', oldPrice: 80, newPrice: 90, reason: 'Zam', changedBy: { name: 'Ali Garson' }, changedAt: ist(DAY, '09:00') }] };

  async function fill(key: string, which: 'old' | 'new' | 'all') {
    const sales = [...(which !== 'new' ? oldSales() : []), ...(which !== 'old' ? newSales() : [])];
    await push(key).send({ sales }).expect(200);
    if (which !== 'old') await push(key, '/integrations/sales/price-changes').send(priceChange).expect(200);
  }

  /** Personel eşiği, çalışma saati, cari tahsilat ve pazaryeri hakedişi. */
  async function extras(who: SignedUp, businessId: string, branchId: string) {
    await api(who).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(who).put('/sales-report-settings')
      .send({ paymentFees: [{ label: 'Kart', percent: 2 }], discountStaffPercent: 1, discountStaffAmount: 100, staffHourMin: 9_000_000, treatFactor: 1, treatMin: 100 }).expect(200);
    const member = (await db.query(`SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2`, [who.accountId, who.userId])).rows[0].id;
    await db.query(`UPDATE sales SET staff_membership_id = $1 WHERE account_id = $2 AND external_id = 'masa'`, [member, who.accountId]);
    await db.query(
      `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now(), now())`,
      [who.accountId, branchId, member, `${DAY} 07:00:00`, `${DAY} 11:00:00`],
    );
    const party = randomUUID();
    await db.query(`INSERT INTO ledger_parties (id, account_id, business_id, name, is_customer, created_by_name, updated_at) VALUES ($1, $2, $3, 'Cari', true, 'Sahip', now())`, [party, who.accountId, businessId]);
    for (const day of [DAY, OLD.to]) {
      await db.query(
        `INSERT INTO pos_account_entries (id, account_id, business_id, party_id, branch_id, kind, amount, by_name, business_date) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'COLLECTION', 5000, 'Kasa', $5::date)`,
        [who.accountId, businessId, party, branchId, day],
      );
      await db.query(
        `INSERT INTO channel_settlements (id, account_id, branch_id, platform, period_from, period_to, commission_amount, payout_amount, created_by_name) VALUES (gen_random_uuid(), $1, $2, 'Yemeksepeti', $3::date, $3::date, 1000, 9000, 'Sahip')`,
        [who.accountId, branchId, day],
      );
    }
  }

  let L: SignedUp; // yalnız lira
  let E: SignedUp; // yalnız avro, aynı satışlar
  let M: SignedUp; // lira işletmesi + avro işletmesi
  let euro: { businessId: string; branchId: string };
  let C: SignedUp; // önce lira, sonra avro
  let limited: string; // M'de yalnız lira şubesini gören müdür

  const report = async (who: SignedUp, slug: string, q: Q = NOW, token = who.token) => (await api(who, token).get(`/sales-reports/${slug}`).query({ ...q, ...REPORT_QUERY[slug] }).expect(200)).body;
  const cardOf = (body: any, key: string) => body.cards.find((c: any) => c.key === key);
  const audits = async (who: SignedUp) => (await db.query(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE account_id = $1`, [who.accountId])).rows[0].n as number;

  beforeAll(async () => {
    app = await createTestApp();
    app.get(SalesDepthService).now = () => new Date(`${DAY}T17:00:00Z`);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    L = await signup(app, 'Birim Kafe');
    E = await signup(app, 'Birim Kafe');
    M = await signup(app, 'Lira Kafe');
    C = await signup(app, 'Değişen Kafe');
    for (const who of [L, E, M, C]) await setBusinessModel(who.accountId, 'MULTI_BRANCH');
    // Sayım farkı ve fatura raporları kendi modülünü ister.
    for (const who of [L, E, M, C]) for (const module of ['STOCK', 'FINANCE']) await api(who).put(`/modules/${module}`).send({ enabled: true }).expect(200);
    await setCurrency(E, E.businessId, 'EUR');
    euro = await newBusiness(M, 'Avro Kafe', 'EUR');
    await fill(await keyFor(L, L.businessId, L.branchId), 'all');
    await fill(await keyFor(E, E.businessId, E.branchId), 'all');
    await fill(await keyFor(M, M.businessId, M.branchId), 'all');
    await fill(await keyFor(M, euro.businessId, euro.branchId), 'all');
    const changing = await keyFor(C, C.businessId, C.branchId);
    await fill(changing, 'old');
    await setCurrency(C, C.businessId, 'EUR');
    await fill(changing, 'new');
    await extras(L, L.businessId, L.branchId);
    await extras(E, E.businessId, E.branchId);
    await extras(C, C.businessId, C.branchId);
    const role = (await api(M).get('/roles').expect(200)).body.find((r: any) => r.name === 'Şube Müdürü').id;
    const inv = await api(M).post('/invitations').send({ email: uniqueEmail('birim'), roleId: role, units: [{ branchId: M.branchId }] }).expect(201);
    limited = (await request(app.getHttpServer()).post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Lira Müdürü', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  /** Aynı satışlar iki hesapta: gövde ve dosyalar yalnız birim yazısında ayrılır. */
  const VARIANTS: [string, Q][] = [
    ...SLUGS.map((slug) => [slug, {}] as [string, Q]),
    ['removed', { groupBy: 'matrix' }], ['register', { groupBy: 'channel' }], ['matrix', { dim: 'payment' }], ['matrix', { dim: 'product', bucket: 'hour' }],
    ['discounts', { groupBy: 'staff' }], ['staff-hours', { groupBy: 'branch' }], ['items', { state: 'all' }], ['branch-sell-counts', { measure: 'quantity' }],
  ];

  it('lira ve avro hesapları aynı raporu görür; yalnız birim yazısı ayrılır', async () => {
    for (const [slug, extra] of VARIANTS) {
      const [l, e] = [await report(L, slug, { ...NOW, ...extra }), await report(E, slug, { ...NOW, ...extra })];
      const checked = !NO_MONEY.includes(slug);
      expect([slug, l.currency, l.currencies]).toEqual([slug, checked ? 'TRY' : null, checked ? ['TRY'] : []]);
      expect([slug, e.currency, e.currencies]).toEqual([slug, checked ? 'EUR' : null, checked ? ['EUR'] : []]);
      expect(JSON.stringify(e)).not.toMatch(UNIT);
      expect({ slug, body: plain(e, 'EUR') }).toEqual({ slug, body: plain(l) });
    }
  });

  it('birim yazısı ipucu, uyarı ve notlarda gerçekten geçer', async () => {
    expect(cardOf(await report(L, 'branches'), 'net').hint).toBe('Önceki 2 gün: 80,00 TL');
    expect(cardOf(await report(E, 'branches'), 'net').hint).toBe('Önceki 2 gün: 80,00 EUR');
    expect(cardOf(await report(E, 'covers'), 'perGuest').hint).toContain('40,00 EUR');
    expect(cardOf(await report(E, 'channels'), 'delivery').hint).toBe('120,00 EUR');
    expect(cardOf(await report(E, 'register'), 'netCollected').hint).toContain(' EUR');
    expect(cardOf(await report(E, 'matrix', { ...NOW, dim: 'payment' }), 'tax').hint).toMatch(/^Matrah .* EUR$/);
    expect(cardOf(await report(E, 'removed', { ...NOW, groupBy: 'matrix' }), 'worst').hint).toBe('110,00 EUR');
    const discounts = await report(E, 'discounts', { ...NOW, groupBy: 'staff' });
    expect(cardOf(discounts, 'overLimit')).toMatchObject({ value: 1, hint: expect.stringContaining('1,00 EUR') });
    expect(discounts.rows[0].alert).toContain(' EUR');
    const hours = await report(E, 'staff-hours');
    expect(hours.rows[0].alert).toMatch(/^Saat başı .* EUR < eşik 90\.000,00 EUR$/);
    expect(hours.notes.join(' ')).toContain('EUR)');
    const treats = await report(E, 'unusual-treats');
    expect(treats.rows[0].reason).toMatch(/^İkram 60,00 EUR; personel-gün ortalaması .* EUR/);
    expect(cardOf(treats, 'factor').value).toContain('en az 1,00 EUR');
  });

  it('özet, kırılım, ürün ve fişler birimi söyler; dosya başlıkları birimi yazar, lira dosyası (TL) kalır', async () => {
    const screens: [string, Q][] = [['/sales/summary', { compare: 'previous' }], ['/sales/breakdown', {}], ['/sales/product', { name: 'Latte' }], ['/sales', {}]];
    for (const [path, q] of screens) {
      const [l, e] = [(await api(L).get(path).query({ ...NOW, ...q }).expect(200)).body, (await api(E).get(path).query({ ...NOW, ...q }).expect(200)).body];
      expect(l).toMatchObject({ currency: 'TRY', currencies: ['TRY'] });
      expect(e).toMatchObject({ currency: 'EUR', currencies: ['EUR'] });
      expect(plain(e, 'EUR')).toEqual(plain(l));
    }
    const files: [string, Q][] = [...EXPORT_TABLES.map((table) => ['/sales/export', { table }] as [string, Q]), ['/sales/receipts/export', {}], ...VARIANTS.map(([s, q]) => [`/sales-reports/${s}/export`, { ...REPORT_QUERY[s], ...q }] as [string, Q])];
    let money = 0;
    for (const [path, q] of files) {
      const [l, e] = [await api(L).get(path).query({ ...NOW, ...q }).expect(200), await api(E).get(path).query({ ...NOW, ...q }).expect(200)];
      expect(e.headers['content-disposition']).toBe(l.headers['content-disposition']);
      expect(l.text).not.toContain('EUR');
      expect({ path, q, unit: UNIT.test(e.text) }).toEqual({ path, q, unit: false });
      // Şube sütunu kimliği dosyada geçmez; kalan tek fark birim yazısıdır.
      expect({ path, q, text: lines(e.text.replace(/\bEUR\b/g, 'TL')) }).toEqual({ path, q, text: lines(l.text) });
      if (l.text.split('\n')[0].includes('(TL)')) money += 1;
    }
    expect(money).toBeGreaterThan(35);
    expect((await api(L).get('/sales/export').query({ ...NOW, table: 'days' }).expect(200)).text).toBe('\uFEFFGün;Net ciro (TL);Fiş sayısı\r\n2024-03-02;45;1\r\n2024-03-03;280;2\r\n');
    expect((await api(E).get('/sales/export').query({ ...NOW, table: 'days' }).set('Accept-Language', 'en').expect(200)).text.split('\r\n')[0]).toMatch(/\(EUR\)/);
    // Gün başına sayfa: tutar başlıkları da birimi yazar.
    const book = await api(E).get('/sales-reports/matrix/export').query({ ...NOW, dim: 'product', format: 'xlsx', sheets: 'day' }).buffer(true).parse((res, cb) => {
      const parts: Buffer[] = [];
      res.on('data', (d: Buffer) => parts.push(d));
      res.on('end', () => cb(null, Buffer.concat(parts)));
    }).expect(200);
    const xml = (book.body as Buffer).toString('utf8');
    expect(xml).toContain('tutar (EUR)');
    expect(xml).toContain('Tutar (EUR)');
    expect(xml).not.toContain('(TL)');
  });

  it('karışık kapsam: özet, kırılım, ürün ve dosyalar 409 verir; denetim kaydı yazılmaz', async () => {
    const before = await audits(M);
    const calls: [string, Q][] = [
      ['/sales/summary', {}], ['/sales/breakdown', {}], ['/sales/product', { name: 'Latte' }], ['/sales/receipts/export', {}], ['/sales/receipts/export', { format: 'xlsx' }],
      ...EXPORT_TABLES.map((table) => ['/sales/export', { table }] as [string, Q]),
    ];
    for (const [path, q] of calls) {
      const res = await api(M).get(path).query({ ...NOW, ...q }).expect(409);
      expect(res.body).toEqual(MIXED);
      expect(res.headers['content-type']).toMatch(/json/);
      expect(res.headers['content-disposition']).toBeUndefined();
    }
    const en = (await api(M).get('/sales/summary').query(NOW).set('Accept-Language', 'en').expect(409)).body;
    expect(en).toMatchObject({ statusCode: 409, code: 'MIXED_CURRENCY', currencies: ['EUR', 'TRY'] });
    expect(en.message).toContain('EUR, TRY');
    expect(en.message).not.toContain('Seçilen');
    expect(await audits(M)).toBe(before);
  });

  it('katalogdaki her rapor karışık kapsamda ekranda ve dosyada 409 verir; para toplamayanlar açılır', async () => {
    const catalog = (await api(M).get('/sales-reports').query(NOW).expect(200)).body.map((x: any) => x.slug);
    expect([...catalog].sort()).toEqual([...SLUGS].sort());
    const options = (await api(M).get('/sales-reports/options').query(NOW).expect(200)).body;
    expect(options).not.toHaveProperty('currency');
    const before = await audits(M);
    for (const slug of SLUGS.filter((s) => !NO_MONEY.includes(s))) {
      for (const path of [`/sales-reports/${slug}`, `/sales-reports/${slug}/export`]) {
        const res = await api(M).get(path).query({ ...NOW, ...REPORT_QUERY[slug] });
        expect({ path, status: res.status, body: res.body }).toEqual({ path, status: 409, body: MIXED });
      }
    }
    expect(await audits(M)).toBe(before);
    for (const slug of ['staff-demographics', 'branch-sell-counts', 'option-groups']) {
      const { body } = await api(M).get(`/sales-reports/${slug}`).query(NOW).expect(200);
      expect([slug, body.currency, body.currencies]).toEqual([slug, null, []]);
      await api(M).get(`/sales-reports/${slug}/export`).query(NOW).expect(200);
    }
    // Adet görünümünde önceki dönem bölümü durur: para toplamaz.
    expect((await api(M).get('/sales-reports/branch-sell-counts').query(NOW).expect(200)).body.sections).toHaveLength(1);
  });

  it('tek işletme ya da şube seçilince rapor açılır; boş dönem karışık sayılmaz', async () => {
    for (const slug of SLUGS.filter((s) => !NO_MONEY.includes(s))) {
      expect((await report(M, slug, { ...NOW, businessId: M.businessId })).currency).toBe('TRY');
      expect((await report(M, slug, { ...NOW, branchId: euro.branchId })).currency).toBe('EUR');
    }
    expect((await api(M).get('/sales/summary').query({ ...NOW, businessId: euro.businessId }).expect(200)).body).toMatchObject({ currency: 'EUR', currencies: ['EUR'], totals: { net: 32_500 } });
    expect((await api(M).get('/sales/summary').query(EMPTY).expect(200)).body).toMatchObject({ currency: null, currencies: [], totals: { net: 0 } });
    expect(await report(M, 'ledger', EMPTY)).toMatchObject({ currency: null, currencies: [] });
    await api(M).get('/sales/export').query({ ...EMPTY, table: 'days' }).expect(200);
    // Ayarı kullanan iki rapor boş dönemde de ayarlar karışıksa toplamaz.
    for (const slug of ['price-changes', 'items']) expect((await api(M).get(`/sales-reports/${slug}`).query(EMPTY).expect(409)).body).toEqual(MIXED);
    // Satışı olmayan yeni işletme kendi ayarını söyler.
    const fresh = await newBusiness(E, 'Yeni Avro', 'EUR');
    expect((await api(E).get('/sales/summary').query({ ...NOW, businessId: fresh.businessId }).expect(200)).body).toMatchObject({ currency: 'EUR', currencies: ['EUR'], totals: { net: 0 } });
    expect((await api(E).get('/sales/summary').query({ ...NOW }).expect(200)).body.currency).toBe('EUR');
  });

  it('iki günü yan yana koyan raporlar bütün günlerini birlikte denetler', async () => {
    expect((await api(C).get('/sales-reports/day-compare').query({ day: OLD.to, day2: DAY }).expect(409)).body).toEqual(MIXED);
    expect((await api(C).get('/sales-reports/days-side').query({ days: `${OLD.to},${DAY}` }).expect(409)).body).toEqual(MIXED);
    expect((await api(C).get('/sales-reports/category-compare').query({ ...NOW, from2: OLD.from, to2: OLD.to }).expect(409)).body).toEqual(MIXED);
    expect((await api(C).get('/sales-reports/category-compare').query(NOW).expect(409)).body).toEqual(MIXED);
    // Aradaki seçilmeyen gün karıştırmaz.
    expect((await api(C).get('/sales-reports/days-side').query({ days: `${WEEK_AGO.to},${OLD.to}` }).expect(200)).body.currency).toBe('TRY');
    expect((await api(C).get('/sales-reports/days-side').query({ days: `${WEEK_AGO.from},${DAY}` }).expect(200)).body.currency).toBe('EUR');
    expect((await api(C).get('/sales-reports/ledger-day').query({ day: OLD.to }).expect(200)).body.currency).toBe('TRY');
    expect((await api(M).get('/sales-reports/ledger-day').query({ day: DAY }).expect(409)).body).toEqual(MIXED);
  });

  it('ayar değişince: eski dönem lira, yeni dönem avro, ikisi birden 409; özet karşılaştırma yapmaz', async () => {
    const get = (path: string, q: Q, status = 200) => api(C).get(path).query(q).expect(status);
    expect((await get('/sales/summary', OLD)).body).toMatchObject({ currency: 'TRY', totals: { net: 8_000 } });
    expect((await get('/sales/summary', { from: OLD.from, to: DAY }, 409)).body).toEqual(MIXED);
    // Kalem dökümü açık taslakları da içerdiği için bugünkü ayar da sayılır.
    expect((await get('/sales-reports/items', OLD, 409)).body).toEqual(MIXED);
    expect((await get('/sales-reports/items', NOW)).body.currency).toBe('EUR');
    const now = (await get('/sales/summary', { ...NOW, compare: 'previous' })).body;
    expect(now).toMatchObject({ currency: 'EUR', currencies: ['EUR'], compare: null, totals: { net: 32_500 } });
    for (const row of [...now.branches, ...now.businesses]) expect(row).toMatchObject({ net: 32_500, previousNet: null, change: null });
    const product = (await get('/sales/product', { ...NOW, name: 'Latte' })).body;
    expect(product.previous).toEqual({ quantity: 1, revenue: null });
    expect(product.change).toEqual({ quantity: 200, revenue: null });
    // Aynı birimdeki karşılaştırma eskisi gibi.
    expect((await api(E).get('/sales/summary').query({ ...NOW, compare: 'previous' }).expect(200)).body).toMatchObject({ compare: { totals: { net: 8_000 } }, branches: expect.arrayContaining([expect.objectContaining({ previousNet: 8_000 })]) });
    // Karşılaştırma döneminde satış yoksa karşılaştırma durur (sıfır).
    expect((await get('/sales/summary', { ...WEEK_AGO, compare: 'previous' })).body).toMatchObject({ currency: 'TRY', compare: { totals: { net: 0 } } });
  });

  it('derin raporlarda başka birimdeki karşılaştırma boştur, sıfır yazılmaz', async () => {
    const branches = await report(C, 'branches');
    expect(branches.rows[0]).toMatchObject({ net: 32_500, prevNet: null, change: null });
    expect(branches.totals).toMatchObject({ net: 32_500, prevNet: null, change: null });
    expect(cardOf(branches, 'net')).not.toHaveProperty('hint');
    expect(cardOf(branches, 'change').value).toBeNull();
    const covers = await report(C, 'covers');
    for (const row of [...covers.rows, covers.totals]) expect(row).toMatchObject({ prevPerGuest: null, change: null });
    expect(covers.totals.perGuest).toEqual(expect.any(Number));
    expect(cardOf(covers, 'perGuest')).not.toHaveProperty('hint');
    const titles = async (who: SignedUp, slug: string, q: Q = {}) => (await report(who, slug, { ...NOW, ...q })).sections.map((s: any) => s.title) as string[];
    const same = await titles(E, 'matrix');
    const other = await titles(C, 'matrix');
    expect(same.length).toBe(other.length + 1);
    expect(same).toEqual(expect.arrayContaining(other));
    expect(await titles(E, 'branch-sell-counts')).toHaveLength(1);
    expect(await titles(C, 'branch-sell-counts')).toEqual([]);
    const csv = (await api(C).get('/sales-reports/branches/export').query(NOW).expect(200)).text.trim().split('\r\n');
    const prev = csv[0].split(';').indexOf('Önceki dönem (EUR)');
    expect(prev).toBeGreaterThan(0);
    for (const line of csv.slice(1, 3)) expect(line.split(';')[prev]).toBe('');
  });

  it('ayar satışların biriminden farklıysa cari tahsilat, hakediş ve reçete maliyeti boş kalır, nedeni yazılır', async () => {
    const collections = (b: any) => b.sections[0].rows.find((r: any) => r.label === 'Cari tahsilatı');
    const same = await report(E, 'register');
    expect(collections(same).amount).toBe(5_000);
    const other = await report(C, 'register', OLD);
    expect(other.currency).toBe('TRY');
    expect(collections(other)).toMatchObject({ receipts: 1, amount: null });
    expect(other.notes.join(' ')).toContain('Cari tahsilatı');
    expect(same.notes.join(' ')).not.toContain('Cari tahsilatı');
    const settled = await report(C, 'channels', OLD);
    expect(settled.sections[0].rows).toEqual([expect.objectContaining({ label: 'Yemeksepeti', actualCommission: null, payout: null, diff: null })]);
    expect(settled.notes.join(' ')).toContain('hakediş tutarları gösterilmedi');
    expect((await report(C, 'channels')).sections[0].rows[0]).toMatchObject({ actualCommission: 1_000, payout: 9_000 });
    // Reçete maliyeti: ayar geri alınınca avro satışları liranın maliyetiyle toplanmaz.
    const unpriced = await report(C, 'treats');
    expect(unpriced.totals.cost).toBeNull();
    expect(unpriced.notes.join(' ')).not.toContain('Reçete maliyeti gösterilmedi');
    await setCurrency(C, C.businessId, 'TRY');
    const treats = await report(C, 'treats');
    expect(treats.currency).toBe('EUR');
    expect(treats.totals.cost).toBeNull();
    expect(treats.rows.every((r: any) => r.cost === null)).toBe(true);
    expect(cardOf(treats, 'cost').value).toBeNull();
    expect(treats.notes.join(' ')).toContain('Reçete maliyeti gösterilmedi');
    await setCurrency(C, C.businessId, 'EUR');
  });

  it('fiş listesi karışıkken de açılır, toplamı boş bırakır; süzgeç tek birim bırakırsa toplar ve dosya da buna uyar', async () => {
    const list = async (who: SignedUp, q: Q = {}, token?: string) => (await api(who, token).get('/sales').query({ ...NOW, ...q }).expect(200)).body;
    const all = await list(M);
    expect(all).toMatchObject({ total: 12, currency: null, currencies: ['EUR', 'TRY'], sums: { total: null, discountTotal: null, guests: 6 } });
    expect(all.rows).toHaveLength(12);
    for (const r of all.rows) expect(r.currency).toBe(r.branchId === euro.branchId ? 'EUR' : 'TRY');
    const one = all.rows.find((r: any) => r.currency === 'EUR');
    expect((await api(M).get(`/sales/${one.id}`).expect(200)).body.currency).toBe('EUR');
    await db.query(`UPDATE sales SET receipt_no = 'TEKAVRO' WHERE id = $1`, [one.id]);
    const only = await list(M, { q: 'TEKAVRO' });
    expect(only).toMatchObject({ total: 1, currency: 'EUR', currencies: ['EUR'], sums: { total: one.total, discountTotal: one.discountTotal } });
    const file = await api(M).get('/sales/receipts/export').query({ ...NOW, q: 'TEKAVRO' }).expect(200);
    expect(file.text.split('\r\n')[0]).toContain('Toplam (EUR)');
    expect(file.text.trim().split('\r\n')).toHaveLength(2);
    expect(await list(M, { q: 'yok-boyle-fis' })).toMatchObject({ total: 0, currency: null, currencies: [], sums: { total: 0, discountTotal: 0 } });
    expect(await list(L)).toMatchObject({ currency: 'TRY', currencies: ['TRY'], sums: { total: 44_500, discountTotal: 1_000, guests: 3 } });
  });

  it('yalnız lira şubesini gören müdür avrodan haber almaz; hesaplar karışmaz', async () => {
    for (const slug of SLUGS.filter((s) => !['staff-demographics', 'staff-hours'].includes(s))) {
      const body = await report(M, slug, NOW, limited);
      expect([slug, body.currencies]).toEqual([slug, ['TRY']]);
      expect(JSON.stringify(body)).not.toContain('EUR');
    }
    for (const path of ['/sales', '/sales/summary', '/sales/breakdown']) expect((await api(M, limited).get(path).query(NOW).expect(200)).body).toMatchObject({ currency: 'TRY', currencies: ['TRY'] });
    const denied = await api(M, limited).get('/sales/summary').query({ ...NOW, businessId: euro.businessId }).expect(403);
    expect(JSON.stringify(denied.body)).not.toContain('EUR');
    expect((await api(L).get('/sales/summary').query(NOW).expect(200)).body.currencies).toEqual(['TRY']);
  });

  it('eski hatalar para birimi uyarısından önce gelir', async () => {
    const many = Array.from({ length: 101 }, (_, i) => `n:u${i}`).join(',');
    const cases: [string, Q, number][] = [
      ['/sales/summary', { from: '2024-03-05', to: DAY }, 400],
      ['/sales-reports/matrix', { ...NOW, measure: 'quantity' }, 400],
      ['/sales-reports/matrix', { ...NOW, dim: 'payment', category: 'Kahve' }, 400],
      ['/sales-reports/ledger', { from: '2023-01-01', to: DAY }, 400],
      ['/sales-reports/items', { ...NOW, products: many }, 400],
      ['/sales-reports/ledger', { ...NOW, devices: many }, 400],
      ['/sales-reports/days-side', { days: `${DAY},2030-01-01` }, 400],
      ['/sales-reports/option-sales', { ...NOW, optionGroups: randomUUID() }, 404],
      ['/sales-reports/yok', NOW, 404],
    ];
    for (const [path, q, status] of cases) expect([path, q, (await api(M).get(path).query(q)).status]).toEqual([path, q, status]);
  });

  it('dosya hazırlanırken kaydedilen ikinci birimli satış dosyaya girmez', async () => {
    const S = await signup(app, 'Anlık Kafe');
    const key = await keyFor(S, S.businessId, S.branchId);
    await push(key).send({ sales: [{ externalId: 'ilk', soldAt: ist(DAY, '12:00'), total: 100, items: [{ name: 'Latte', quantity: 1, unitPrice: 100 }] }] }).expect(200);
    const file = () => api(S).get('/sales/export').query({ ...NOW, table: 'days' });
    const before = (await file().expect(200)).text;
    const service = app.get(SalesReportsService) as any;
    const days = service.days;
    const spy = jest.spyOn(service, 'days').mockImplementationOnce(async function (this: unknown, ...args: unknown[]) {
      await setCurrency(S, S.businessId, 'EUR');
      await push(key).send({ sales: [{ externalId: 'araya', soldAt: ist(DAY, '13:00'), total: 9_999, items: [{ name: 'Çay', quantity: 1, unitPrice: 9_999 }] }] }).expect(200);
      return days.apply(service, args);
    });
    expect((await file().expect(200)).text).toBe(before);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    expect((await file().expect(409)).body).toEqual(MIXED);
  });

  it('yeniden gönderilen eski fiş ilk para biriminde kalır', async () => {
    const S = await signup(app, 'Tekrar Kafe');
    const key = await keyFor(S, S.businessId, S.branchId);
    const send = (total: number) => push(key).send({ sales: [{ externalId: 'ayni', soldAt: ist(DAY, '12:00'), total, items: [{ name: 'Latte', quantity: 1, unitPrice: total }] }] }).expect(200);
    await send(100);
    await setCurrency(S, S.businessId, 'EUR');
    await send(150);
    expect((await db.query(`SELECT total, currency FROM sales WHERE account_id = $1`, [S.accountId])).rows).toEqual([{ total: 15_000, currency: 'TRY' }]);
  });

  it('işletme para birimi kırpılıp büyütülür; üç harf olmayan kod 400 alır', async () => {
    const S = await signup(app, 'Kod Kafe');
    expect((await api(S).patch(`/businesses/${S.businessId}`).send({ currency: 'eur ' }).expect(200)).body.currency).toBe('EUR');
    for (const currency of ['12$', 'EU', 'EURO', '']) {
      const res = await api(S).patch(`/businesses/${S.businessId}`).send({ currency }).expect(400);
      expect(res.body).toMatchObject({ statusCode: 400, message: expect.anything() });
      await api(S).post('/businesses').send({ name: 'İkinci', currency }).expect(400);
    }
    expect((await db.query(`SELECT currency FROM businesses WHERE id = $1`, [S.businessId])).rows[0].currency).toBe('EUR');
  });
});

describe('satış ekranı iadesinde para birimi', () => {
  let k: Pos5;
  beforeAll(async () => {
    k = await pos5Setup('Birimli Lokanta');
  });
  afterAll(async () => k?.close());

  const sold = async () => {
    const t = await k.ticketWith(k.W(), [[k.items.cay, 2]]);
    return (await k.kit.cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
  };
  const refund = (t: any) => k.kit.cmd(k.W(), t, { type: 'REFUND', reason: 'Ürün hatalı', ...k.approve() });

  it('iade fişi asıl satışın birimiyle yazılır; asıl satış yoksa işletme ayarı kullanılır', async () => {
    const first = await sold();
    const orphan = await sold();
    expect((await k.saleOf(first.id)).currency).toBe('TRY');
    // Açık kasada panel birimi değiştirmez; eski karışık kayıt veritabanından kurulur.
    await k.db.query(`UPDATE businesses SET currency = 'EUR' WHERE id = $1`, [k.A.businessId]);
    await refund(first);
    expect(await k.saleOf(`${first.id}:refund:1`)).toMatchObject({ type: 'RETURN', currency: 'TRY' });
    await k.db.query(`UPDATE pos_tickets SET sale_id = NULL WHERE id = $1`, [orphan.id]);
    await refund(orphan);
    expect(await k.saleOf(`${orphan.id}:refund:1`)).toMatchObject({ type: 'RETURN', currency: 'EUR' });
    const later = await sold();
    expect((await k.saleOf(later.id)).currency).toBe('EUR');
  });
});
