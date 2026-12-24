/**
 * Ağ raporları ve telefonda çok şube: şube tablosunda menü içi adet, şube ×
 * seçenek, demografide medeni hal ve eğitim, tarih aralıklı günlük şube
 * raporu, matriste arşivli stok, sayım farkı/KDV/fatura şubeler yan yana ve
 * telefonda bütün şubelerin toplamı. Her raporun toplamı tek şubeli raporların
 * toplamıdır; farklı para birimleri toplanmaz; 3 kişiden küçük grup gizlidir.
 */
import type { INestApplication } from '@nestjs/common';
import { inflateRawSync } from 'node:zlib';
import { Client } from 'pg';
import request from 'supertest';

import { needsOf } from '../src/report-delivery/delivery-needs';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(120_000);

const num = (v: unknown) => Number(v ?? 0);
const add = (list: any[], key: string) => Math.round(list.reduce((a, r) => a + num(r[key]), 0) * 1000) / 1000;
const range = { from: '2026-05-01', to: '2026-05-31' };

/** Dosyadaki bir sayfanın hücreleri (sıkıştırılmış ya da düz kayıt). */
function sheetXml(file: Buffer, name: string): string {
  let at = 0;
  while (file.readUInt32LE(at) === 0x04034b50) {
    const [method, size, nameLength, extra] = [file.readUInt16LE(at + 8), file.readUInt32LE(at + 18), file.readUInt16LE(at + 26), file.readUInt16LE(at + 28)];
    const start = at + 30 + nameLength + extra;
    const data = file.subarray(start, start + size);
    if (file.toString('utf8', at + 30, at + 30 + nameLength) === name) return (method ? inflateRawSync(data) : data).toString('utf8');
    at = start + size;
  }
  throw new Error(`${name} yok`);
}
/** Satırlar; boş hücre dosyaya yazılmaz, sütunu hücre adından bulunur (en çok 26 sütun). */
const cells = (xml: string) =>
  [...xml.matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map((r) => {
    const row: string[] = [];
    for (const [, column, text] of r[1].matchAll(/<c r="([A-Z])\d+"[^>]*?(?:\/>|>(.*?)<\/c>)/gs)) row[column.charCodeAt(0) - 65] = (text ?? '').replace(/<[^>]+>/g, '');
    return row;
  });

describe('ağ raporları ve telefonda çok şube', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp; // üç şubeli ağ
  let M: SignedUp; // lira ve avro işletmesi
  let S: SignedUp; // tek işletme
  let euro: { businessId: string; branchId: string };
  const branch: Record<string, string> = {};
  let manager: string; // yalnız Kadıköy
  let staff: string;
  let seller: string; // satış görür; stok, personel ve finans görmez

  const api = (who: SignedUp, token = who.token) => as(app, token, who.accountId);
  const report = async (slug: string, q: Record<string, unknown> = {}, token = A.token) => (await api(A, token).get(`/sales-reports/${slug}`).query({ ...range, ...q }).expect(200)).body;
  const singles = (slug: string, q: Record<string, unknown> = {}) => Promise.all(Object.values(branch).map((branchId) => report(slug, { ...q, branchId })));
  /** Raporun her satırı ve toplamı, tek şubeli raporların aynı satırlarının toplamıdır; şube sütunu o şubenin raporudur. */
  async function expectSum(slug: string, q: Record<string, unknown>, id: (r: any) => string) {
    const [all, one] = [await report(slug, q), await singles(slug, q)];
    expect(all.rows.length).toBeGreaterThan(1);
    const branches = Object.values(branch);
    expect(all.columns.map((c: any) => c.key)).toEqual(expect.arrayContaining(branches.map((b) => `b_${b}`)));
    for (const row of all.rows) {
      const parts = one.map((r) => r.rows.find((x: any) => id(x) === id(row)));
      branches.forEach((b, i) => expect([id(row), b, row[`b_${b}`]]).toEqual([id(row), b, num(parts[i]?.[`b_${b}`])]));
      expect(add(branches.map((b) => ({ v: row[`b_${b}`] })), 'v')).toBe(row.total ?? row.quantity);
    }
    for (const b of branches) expect(all.totals[`b_${b}`]).toBe(one[branches.indexOf(b)].totals[`b_${b}`]);
    return { all, one };
  }

  async function invite(roleName: string, units: object[], name: string) {
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('ag'), roleId: role.id, units }).expect(201);
    return (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken as string;
  }

  /** Şubeye `scale` katı satış: menü bileşenli, seçenekli, iadeli, iki KDV oranlı fişler. */
  async function sell(who: SignedUp, businessId: string, branchId: string, scale: number, currency = 'TRY') {
    const source = (await db.query(`SELECT id FROM sales_sources WHERE account_id = $1 AND business_id = $2 AND kind = 'POS'`, [who.accountId, businessId])).rows[0]?.id
      ?? (await db.query(`INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Satış ekranı', 'POS', now()) RETURNING id`, [who.accountId, businessId])).rows[0].id;
    for (const [n, day, type] of [[1, '2026-05-04', 'SALE'], [2, '2026-05-20', 'SALE'], [3, '2026-05-31', 'RETURN']] as const) {
      const sale = (await db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, type, status, sold_at, business_date, total, tax_total, currency, updated_at)
        VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6::"SaleType", 'COMPLETED', $7::date + interval '10 hours', $7::date, $8, $9, $10, now()) RETURNING id`,
      [who.accountId, businessId, branchId, source, `ag-${branchId}-${n}`, type, day, 10_000 * scale, n === 2 ? null : 900 * scale, currency])).rows[0].id;
      const ticket = (await db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, opened_by_name, sale_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'PAID', 'Kasa', $5, now()) RETURNING id`, [who.accountId, businessId, branchId, n, sale])).rows[0].id;
      // Hamburger hem tek başına hem menü içinde satılır; menüde adet başına 15,55 TL fark vardır.
      for (const [name, key, quantity, total, rate, bundle] of [['Hamburger', 'urun:h', 2 * scale, 6_001 * scale, 1000, false], ['Hamburger', 'urun:h', 3, 2_000 * scale, 1000, true], ['Kola', 'urun:k', scale, 1_999 * scale, 2000, true]] as const)
        await db.query(`INSERT INTO sale_items (id, account_id, sale_id, name, category, quantity, unit_price, total, product_key, tax_rate_bp, in_bundle) VALUES (gen_random_uuid(), $1, $2, $3, 'Yemek', $4, 100, $5, $6, $7, $8)`, [who.accountId, sale, name, quantity, total, key, rate, bundle]);
      const line = async (kind: string, name: string, key: string, quantity: number, extra: Record<string, unknown> = {}) => {
        const cols = { account_id: who.accountId, ticket_id: ticket, name, product_key: key, tax_rate_bp: 1000, unit_price: 0, quantity, total: 0, kind, added_by_name: 'Kasa', updated_at: new Date(), ...extra };
        return (await db.query(`INSERT INTO pos_ticket_lines (id, ${Object.keys(cols).join(', ')}) VALUES (gen_random_uuid(), ${Object.keys(cols).map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(cols))).rows[0].id as string;
      };
      const burger = await line('COMPONENT', 'Hamburger', 'urun:h', 3, { price_delta: 1_555 });
      await line('COMPONENT', 'Kola', 'urun:k', scale, { price_delta: 0 });
      const { group, spicy, cheese } = options[who.accountId];
      await line('OPTION', 'Acılı', 'secenek:a', scale, { parent_line_id: burger, option_group_id: group, option_id: spicy, group_name: 'Sos' });
      if (scale > 1) await line('OPTION', 'Peynirli', 'secenek:p', 0.5 * scale, { parent_line_id: burger, option_group_id: group, option_id: cheese, group_name: 'Sos', total: 250 * scale });
    }
  }
  const options: Record<string, { group: string; spicy: string; cheese: string }> = {};
  async function optionGroup(who: SignedUp, businessId: string) {
    const group = (await db.query(`INSERT INTO pos_option_groups (id, account_id, business_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Sos', now()) RETURNING id`, [who.accountId, businessId])).rows[0].id;
    const [spicy, cheese] = await Promise.all(['Acılı', 'Peynirli'].map(async (name) => (await db.query(`INSERT INTO pos_options (id, account_id, group_id, name, sale_key, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, gen_random_uuid()::text, now()) RETURNING id`, [who.accountId, group, name])).rows[0].id));
    options[who.accountId] = { group, spicy, cheese };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ağ Burger');
    M = await signup(app, 'Lira Burger');
    S = await signup(app, 'Tek Burger');
    for (const who of [A, M]) {
      await setBusinessModel(who.accountId, 'MULTI_BRANCH');
      for (const module of ['STOCK', 'FINANCE', 'POS']) await api(who).put(`/modules/${module}`).send({ enabled: true }).expect(200);
    }
    branch.merkez = A.branchId;
    await db.query(`UPDATE branches SET city = 'İstanbul' WHERE id = $1`, [A.branchId]);
    for (const [key, name, city] of [['kadikoy', 'Kadıköy', 'istanbul '], ['alsancak', 'Alsancak', 'İzmir']])
      branch[key] = (await db.query(`INSERT INTO branches (id, account_id, business_id, name, city, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, now()) RETURNING id`, [A.accountId, A.businessId, name, city])).rows[0].id;
    manager = await invite('Şube Müdürü', [{ branchId: branch.kadikoy }], 'Müdür Kadıköy');
    staff = await invite('Personel', [{ branchId: branch.kadikoy }], 'Personel Kadıköy');
    await api(A).post('/roles').send({ name: 'Yalnız satış', permissions: [{ permission: 'SALES_VIEW', scope: 'ACCOUNT' }] }).expect(201);
    seller = await invite('Yalnız satış', [{ businessId: A.businessId }], 'Satış Gören');
    const businessId = (await api(M).post('/businesses').send({ name: 'Avro Burger', currency: 'EUR' }).expect(201)).body.id;
    euro = { businessId, branchId: (await api(M).post('/branches').send({ businessId, name: 'Avro Şube' }).expect(201)).body.id };
    await optionGroup(A, A.businessId);
    await optionGroup(M, M.businessId);
    let scale = 1;
    for (const id of Object.values(branch)) await sell(A, A.businessId, id, scale++);
    await sell(M, M.businessId, M.branchId, 1);
    await sell(M, euro.businessId, euro.branchId, 2, 'EUR');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('şube satış adetleri: menü içi adet ve ek ücret', () => {
    it('istenince ayrı yazar; toplamı satış sayılarıyla ve tek şubeli raporlarla aynıdır', async () => {
      const { all, one } = await expectSum('branch-sell-counts', { bundle: 'yes' }, (r) => r.name);
      const counts = await report('sell-counts');
      const kinds = Object.fromEntries(all.columns.map((c: any) => [c.key, c.kind]));
      expect(kinds).toMatchObject({ bundleQty: 'number', bundleExtra: 'money' });
      for (const row of all.rows) {
        const same = counts.rows.find((r: any) => r.label === row.name);
        expect(row).toMatchObject({ total: same.quantity, bundleQty: same.bundleQty, bundleExtra: same.bundleExtra });
        for (const key of ['bundleQty', 'bundleExtra']) expect([key, row[key]]).toEqual([key, add(one.map((r) => r.rows.find((x: any) => x.name === row.name)), key)]);
      }
      expect(all.totals).toMatchObject({ total: counts.totals.quantity, bundleQty: counts.totals.bundleQty, bundleExtra: counts.totals.bundleExtra });
      expect(counts.totals.bundleExtra).toBeGreaterThan(0);
      const section = all.sections.find((s: any) => s.columns.some((c: any) => c.key === 'bundleQty'));
      for (const [i, id] of Object.values(branch).entries()) {
        const row = section.rows.find((r: any) => r._branchId === id);
        expect(row).toMatchObject({ quantity: one[i].totals.total, bundleQty: one[i].totals.bundleQty, bundleExtra: one[i].totals.bundleExtra });
        expect(row.outside).toBe(row.quantity - row.bundleQty);
      }
    });

    it('istenmeyince bugünkü rapor değişmez; farklı para birimleri toplanmaz', async () => {
      const today = await report('branch-sell-counts');
      expect(JSON.stringify(today)).not.toMatch(/bundle/);
      expect(today.sections).toHaveLength(1);
      expect((await api(M).get('/sales-reports/branch-sell-counts').query({ ...range, bundle: 'yes' }).expect(409)).body).toMatchObject({ code: 'MIXED_CURRENCY', currencies: ['EUR', 'TRY'] });
      await api(M).get('/sales-reports/branch-sell-counts').query(range).expect(200);
      await api(A).get('/sales-reports/branch-sell-counts').query({ ...range, bundle: 'evet' }).expect(400);
    });

    it('Excel ve CSV istenen sütunları yazar', async () => {
      const csv = (await api(A).get('/sales-reports/branch-sell-counts/export').query({ ...range, bundle: 'yes', columns: 'name,total,bundleQty,bundleExtra' }).expect(200)).text;
      expect(csv.split('\r\n')[0]).toContain('Menü içinde');
      expect(csv.split('\r\n')[0]).toContain('Menü ek ücreti');
    });
  });

  describe('şube × seçenek', () => {
    it('şube sütunları tek şubeli raporların toplamıdır; satır kimlik ve ayrıntı bağlantısı taşır', async () => {
      const { all } = await expectSum('option-sales', { byBranch: 'yes' }, (r) => `${r.group}/${r.option}`);
      const { group, spicy } = options[A.accountId];
      const row = all.rows.find((r: any) => r.option === 'Acılı');
      expect(row).toMatchObject({ groupId: group, optionId: spicy, quantity: 18 });
      const detail = await report(row._link.slug, row._link.params);
      expect(detail.rows.length).toBeGreaterThan(0);
      expect(new Set(detail.rows.map((r: any) => r.group))).toEqual(new Set(['Sos']));
      expect(all.totals.quantity).toBe(add(await Promise.all(Object.values(branch).map(async (branchId) => (await report('option-sales', { branchId })).totals)), 'quantity'));
    });

    it('istenmeyince şube sütunu yok; müdür yalnız kendi şubesini görür; başka hesabın şubesi açılmaz', async () => {
      const plain = await report('option-sales');
      expect(plain.columns.some((c: any) => c.key.startsWith('b_'))).toBe(false);
      const mine = await report('option-sales', { byBranch: 'yes' }, manager);
      expect(mine.columns.filter((c: any) => c.key.startsWith('b_')).map((c: any) => c.key)).toEqual([`b_${branch.kadikoy}`]);
      expect([403, 404]).toContain((await api(M).get('/sales-reports/option-sales').query({ ...range, byBranch: 'yes', branchId: branch.merkez })).status);
      expect((await api(M).get('/sales-reports/option-sales').query({ ...range, byBranch: 'yes' }).expect(409)).body.code).toBe('MIXED_CURRENCY');
    });
  });

  describe('personel demografisi', () => {
    it('medeni hal ve eğitim boyutları; 3 kişiden küçük grup gizli', async () => {
      const people: [string, string | null, string | null][] = [['MARRIED', 'BACHELOR', 'GRADUATE'], ['MARRIED', 'BACHELOR', 'GRADUATE'], ['MARRIED', 'BACHELOR', 'STUDENT'], ['SINGLE', 'HIGH', 'STUDENT'], ['SINGLE', 'HIGH', 'STUDENT'], ['SINGLE', 'HIGH', 'STUDENT'], ['SINGLE', 'HIGH', null], ['DIVORCED', 'DOCTORATE', null]];
      const role = (await db.query(`SELECT id FROM roles WHERE account_id = $1 AND name = 'Personel'`, [A.accountId])).rows[0].id;
      for (const [i, [marital, level, status]] of people.entries()) {
        const user = (await db.query(`INSERT INTO users (id, email, full_name, password_hash, updated_at) VALUES (gen_random_uuid(), $1, $2, 'x', now()) RETURNING id`, [uniqueEmail('demo'), `Kişi ${i}`])).rows[0].id;
        const member = (await db.query(`INSERT INTO memberships (id, account_id, user_id, role_id, status, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'ACTIVE', now()) RETURNING id`, [A.accountId, user, role])).rows[0].id;
        await db.query(`INSERT INTO membership_units (id, account_id, membership_id, branch_id) VALUES (gen_random_uuid(), $1, $2, $3)`, [A.accountId, member, branch.alsancak]);
        await db.query(`INSERT INTO member_profiles (id, account_id, membership_id, marital_status, education_level, education_status, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`, [A.accountId, member, marital, level, status]);
      }
      const res = await report('staff-demographics', { branchId: branch.alsancak });
      const of = (dimension: string) => Object.fromEntries(res.rows.filter((r: any) => r.dimension === dimension).map((r: any) => [r.group, r.count]));
      // Boşanmış 1 kişi gizlenir; tek gizli grup toplamdan bulunmasın diye en küçük komşusu da.
      expect(of('Medeni durum')).toEqual({ Bekar: 4, 'Evli (gizli)': null, 'Boşanmış (gizli)': null });
      expect(of('Eğitim düzeyi')).toEqual({ Lise: 4, 'Lisans (gizli)': null, 'Doktora (gizli)': null });
      expect(JSON.stringify(res.rows)).not.toMatch(/:[12][,}]/);
      await api(A, staff).get('/sales-reports/staff-demographics').query(range).expect(403);
    });
  });

  describe('günlük şube raporu: tarih aralığı, şehir ve Excel', () => {
    const daily = async (q: Record<string, unknown>, token = A.token) => (await api(A, token).get('/franchise-daily').query(q).expect(200)).body;
    const FIELDS = ['net', 'receipts', 'discount', 'treat', 'cancelledCount', 'returnCount'];

    it('31 güne kadar aralık günlerin toplamıdır; önceki aynı uzunlukta hafta hizalı dönemle kıyaslanır', async () => {
      const month = await daily(range);
      expect(month).toMatchObject({ from: range.from, to: range.to, days: 31, compareFrom: '2026-03-27', compareTo: '2026-04-26', currency: 'TRY' });
      const days = await Promise.all(Array.from({ length: 31 }, (_, i) => daily({ day: new Date(Date.parse(range.from) + i * 86_400_000).toISOString().slice(0, 10) })));
      for (const f of FIELDS) expect([f, month.totals[f]]).toEqual([f, add(days.map((d) => d.totals), f)]);
      for (const f of FIELDS) expect([f, month.totals[f]]).toEqual([f, add(month.rows, f)]);
      expect(month.totals.net).toBe(10_000 * 6);
      // Tek gün bugünkü gibi: geçen haftanın aynı günü.
      const one = await daily({ day: '2026-05-04' });
      expect(one).toMatchObject({ day: '2026-05-04', compareDay: '2026-04-27', from: '2026-05-04', to: '2026-05-04', days: 1 });
      expect(await daily({ from: '2026-05-04', to: '2026-05-04' })).toEqual(one);
    });

    it('şehir kırılımı: yazımı farklı aynı şehir birleşir, şehirler ağın toplamıdır', async () => {
      const { cities, totals, rows } = await daily(range);
      expect(cities.map((c: any) => [c.city, c.branchCount])).toEqual([['İstanbul', 2], ['İzmir', 1]]);
      for (const f of FIELDS) expect([f, totals[f]]).toEqual([f, add(cities, f)]);
      expect(rows.find((r: any) => r.branchId === branch.alsancak).city).toBe('İzmir');
    });

    it('Excel ekranla aynı toplamı yazar ve işlem geçmişine düşer', async () => {
      const screen = await daily(range);
      const res = await api(A).get('/franchise-daily/export').query(range).buffer(true).parse((r, done) => {
        const parts: Buffer[] = [];
        r.on('data', (d: Buffer) => parts.push(d));
        r.on('end', () => done(null, Buffer.concat(parts)));
      }).expect(200);
      expect(res.headers['content-disposition']).toContain('2026-05-01_2026-05-31');
      const [head, ...body] = cells(sheetXml(res.body, 'xl/worksheets/sheet1.xml'));
      const net = head.indexOf('Net ciro');
      expect(head).toContain('Şehir');
      expect(body).toHaveLength(screen.rows.length + 1);
      expect(Number(body.at(-1)![net])).toBe(screen.totals.net / 100);
      expect(body.slice(0, -1).reduce((a, r) => a + Number(r[net]), 0)).toBe(screen.totals.net / 100);
      const city = cells(sheetXml(res.body, 'xl/worksheets/sheet2.xml'));
      expect(city.slice(1, -1).map((r) => r[0])).toEqual(['İstanbul', 'İzmir']);
      expect((await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'report.exported' AND entity_id = 'franchise-daily'`, [A.accountId])).rows).toHaveLength(1);
    });

    it('sınırlar ve yetki: 32 gün, ters ve yarım aralık 400; müdür yalnız şubesini görür; tek işletme ve yetkisiz 403', async () => {
      for (const q of [{ from: '2026-05-01', to: '2026-06-01' }, { from: '2026-05-02', to: '2026-05-01' }, { from: '2026-05-02' }, { to: '2026-05-02' }, { from: '2026-02-30', to: '2026-03-02' }])
        for (const path of ['/franchise-daily', '/franchise-daily/export']) expect([q, path, (await api(A).get(path).query(q)).status]).toEqual([q, path, 400]);
      expect((await daily(range, manager)).rows.map((r: any) => r.branchId)).toEqual([branch.kadikoy]);
      for (const path of ['/franchise-daily', '/franchise-daily/export']) {
        await api(S).get(path).query(range).expect(403);
        await api(A, staff).get(path).query(range).expect(403);
      }
    });

    it('iki para birimi toplanmaz: tutarlar boş, her birimin toplamı ayrı', async () => {
      const mixed = (await api(M).get('/franchise-daily').query(range).expect(200)).body;
      expect(mixed.totals.net).toBeNull();
      expect(mixed.currencyTotals.map((t: any) => [t.currency, t.net])).toEqual([['EUR', 20_000], ['TRY', 10_000]]);
      const file = await api(M).get('/franchise-daily/export').query(range).buffer(true).parse((r, done) => {
        const parts: Buffer[] = [];
        r.on('data', (d: Buffer) => parts.push(d));
        r.on('end', () => done(null, Buffer.concat(parts)));
      }).expect(200);
      const [head, ...body] = cells(sheetXml(file.body, 'xl/worksheets/sheet1.xml'));
      expect(body.slice(-2).map((r) => [r[head.indexOf('Para birimi')], Number(r[head.indexOf('Net ciro')])])).toEqual([['EUR', 200], ['TRY', 100]]);
    });
  });

  describe('stok, sayım farkı, KDV ve fatura', () => {
    const depot: Record<string, string> = {};
    const product: Record<string, string> = {};

    beforeAll(async () => {
      const unit = (await api(A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
      for (const [key, id] of Object.entries(branch)) {
        depot[key] = (await db.query(`SELECT id FROM stock_warehouses WHERE branch_id = $1 LIMIT 1`, [id])).rows[0]?.id
          ?? (await db.query(`INSERT INTO stock_warehouses (id, account_id, business_id, branch_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Depo', now()) RETURNING id`, [A.accountId, A.businessId, id])).rows[0].id;
      }
      const category = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Ambalaj' }).expect(201)).body.id;
      for (const name of ['Bardak', 'Eski kutu', 'Bitmiş kutu'])
        product[name] = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: category, name, unitId: unit, criticalLevel: 5 }).expect(201)).body.id;
      const level = (key: string, name: string, quantity: number) => db.query(`INSERT INTO stock_levels (id, account_id, warehouse_id, product_id, quantity, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, now())`, [A.accountId, depot[key], product[name], quantity]);
      await level('merkez', 'Bardak', 50);
      await level('merkez', 'Eski kutu', 3);
      await level('kadikoy', 'Eski kutu', 0);
      await level('merkez', 'Bitmiş kutu', 0);
      await db.query(`UPDATE stock_products SET archived_at = now() WHERE id = ANY($1::uuid[])`, [[product['Eski kutu'], product['Bitmiş kutu']]]);
      // Onaylı sayımlar: her şubede iki ürün; biri birim maliyetsiz. Açık ve arşivli sayım rapora girmez.
      let n = 0;
      for (const [key, id] of Object.entries(branch)) {
        n++;
        for (const [status, archived] of [['APPROVED', false], ['APPROVED', true], ['OPEN', false]] as const) {
          const amount = Math.round(-2.5 * n * 333.333) + 3 * 1_001;
          const count = (await db.query(`INSERT INTO stock_counts (id, account_id, business_id, branch_id, warehouse_id, count_date, status, diff_amount, created_by_name, archived_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, '2026-05-10', $5::"StockCountStatus", $6, 'Sayan', $7, now()) RETURNING id`,
            [A.accountId, A.businessId, id, depot[key], status, status === 'APPROVED' ? amount : null, archived ? new Date() : null])).rows[0].id;
          for (const [name, correction, cost] of [['Bardak', -2.5 * n, 333.333], ['Eski kutu', 3, 1_001], ['Bitmiş kutu', 1, null]] as const)
            await db.query(`INSERT INTO stock_count_lines (id, account_id, count_id, product_id, counted_quantity, approved, expected_quantity, unit_cost, correction, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 10, true, 10, $4, $5, now())`, [A.accountId, count, product[name], cost, correction]);
        }
      }
      // Onaylı alış, alış iadesi, satış faturası; taslak ve silinmiş belge rapora girmez.
      const party = (await db.query(`INSERT INTO ledger_parties (id, account_id, business_id, name, is_supplier, is_customer, created_by_name, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Toptancı', true, true, 'Sahip', now()) RETURNING id`, [A.accountId, A.businessId])).rows[0].id;
      n = 0;
      for (const id of Object.values(branch)) {
        n++;
        for (const [kind, status, back, deleted, base] of [['PURCHASE', 'APPROVED', false, false, 10_000], ['PURCHASE', 'APPROVED', true, false, 1_000], ['SALES', 'APPROVED', false, false, 5_000], ['PURCHASE', 'DRAFT', false, false, 700], ['PURCHASE', 'APPROVED', false, true, 800]] as const)
          for (const owner of [party, null])
            await db.query(`INSERT INTO ledger_invoices (id, account_id, business_id, branch_id, kind, status, is_return, party_type, party_id, counter_branch_id, document_no, document_date, subtotal, vat_total, grand_total, vat_breakdown, created_by_name, deleted_at, updated_at)
              VALUES (gen_random_uuid(), $1, $2, $3, $4::"LedgerInvoiceKind", $5::"LedgerInvoiceStatus", $6, $7::"LedgerPartyType", $8, $9, gen_random_uuid()::text, '2026-05-15', $10, $11, $12, $13, 'Sahip', $14, now())`,
            [A.accountId, A.businessId, id, kind, status, back, owner ? 'SUPPLIER' : 'BRANCH', owner, owner ? null : branch.merkez, base * n, (base * n) / 5, (base * n * 6) / 5, JSON.stringify([{ rate: 20, base: base * n, vat: (base * n) / 5 }]), deleted ? new Date() : null]);
      }
    });

    it('matris: elinde stok kalan arşivli ürün istenince etiketiyle görünür ve süzülür', async () => {
      const matrix = async (q: object = {}, token = A.token) => (await api(A, token).get('/stock/levels/matrix').query({ businessId: A.businessId, ...q }).expect(200)).body;
      const names = (m: any) => m.items.map((i: any) => i.name).sort();
      expect(names(await matrix())).toEqual(['Bardak']);
      const all = await matrix({ archived: 'include' });
      expect(names(all)).toEqual(['Bardak', 'Eski kutu']);
      const old = all.items.find((i: any) => i.name === 'Eski kutu');
      expect(old).toMatchObject({ archived: true, total: 3, criticalCount: 0 });
      expect(all.items.find((i: any) => i.name === 'Bardak').archived).toBe(false);
      expect(names(await matrix({ archived: 'only' }))).toEqual(['Eski kutu']);
      expect(names(await matrix({ archived: 'only', q: 'bardak' }))).toEqual([]);
      // Müdür yalnız Kadıköy'ü görür: orada kalan yok.
      expect(names(await matrix({ archived: 'only' }, manager))).toEqual([]);
      await api(A).get('/stock/levels/matrix').query({ archived: 'hepsi' }).expect(400);
      await api(A, staff).get('/stock/levels/matrix').query({ archived: 'only' }).expect(403);
      const file = (q: object) => api(A).get('/stock/levels/matrix/export').query({ businessId: A.businessId, format: 'csv', ...q }).expect(200);
      expect((await file({ archived: 'include' })).text).toMatch(/Eski kutu.*Arşivde/);
      expect((await file({})).text).not.toContain('Arşiv');
    });

    it('sayım farkı: şubeler yan yana, toplamı onaylı sayımların farkıdır', async () => {
      const { all } = await expectSum('branch-count-diff', {}, (r) => r.name);
      const { total } = (await api(A).get('/stock/counts').query({ ...range, status: 'APPROVED' }).expect(200)).body;
      expect(all.totals.total).toBe(total.diffAmount);
      const summary = all.sections[0].rows;
      for (const id of Object.values(branch)) expect(summary.find((r: any) => r._branchId === id)).toMatchObject({ counts: 1, net: all.totals[`b_${id}`] });
      expect(all.rows.map((r: any) => r.name).sort()).toEqual(['Bardak', 'Bitmiş kutu', 'Eski kutu']);
      const quantity = await report('branch-count-diff', { measure: 'quantity' });
      expect(quantity.rows.find((r: any) => r.name === 'Bardak').total).toBe(-15);
      // Farklı birimlerin miktarı toplanmaz.
      expect(quantity.totals).toBeNull();
      expect((await report('branch-count-diff', { q: 'bardak' })).rows.map((r: any) => r.name)).toEqual(['Bardak']);
    });

    it('KDV: oranlar satırda, şubeler sütunda; tek şubenin kasa özetindeki KDV dökümüyle aynıdır', async () => {
      const { all } = await expectSum('branch-vat', {}, (r) => r.rate);
      for (const branchId of Object.values(branch)) {
        const tax = (await report('register', { branchId })).sections.find((s: any) => s.title === 'KDV dökümü').rows;
        for (const t of tax.filter((r: any) => r.tax !== null)) expect(all.rows.find((r: any) => r.rate === t.rate)[`b_${branchId}`]).toBe(t.tax);
        const base = all.sections.find((s: any) => s.title === 'Matrah');
        for (const t of tax) expect(base.rows.find((r: any) => r.rate === t.rate)[`b_${branchId}`]).toBe(t.base);
      }
      expect(all.rows.map((r: any) => r.rate)).toEqual(expect.arrayContaining(['%10', '%20']));
    });

    it('fatura: cariler satırda, şubeler sütunda; iade düşer, KDV toplamı tek şubenin belgeleridir', async () => {
      const { all } = await expectSum('branch-invoices', {}, (r) => r.party);
      expect(all.totals.total).toBe((10_000 - 1_000) * 1.2 * 2 * 6);
      expect(all.rows.map((r: any) => r.party).sort()).toEqual(['Merkez', 'Toptancı']);
      expect(all.sections[0].rows.find((r: any) => r._branchId === branch.kadikoy)).toMatchObject({ invoices: 2, returns: 2, base: 36_000, vat: 7_200, total: 43_200 });
      const vat = (await api(A).get('/finance/vat-report').query({ ...range, side: 'SUPPLIER' }).expect(200)).body;
      expect(all.rows.find((r: any) => r.party === 'Toptancı').total).toBe(vat.totals.total);
      const { all: sales } = await expectSum('branch-invoices', { side: 'sales' }, (r) => r.party);
      expect(sales.totals.total).toBe(5_000 * 1.2 * 2 * 6);
      await api(A).get('/sales-reports/branch-invoices').query({ ...range, side: 'x' }).expect(400);
    });

    it.each([['branch-count-diff', 'STOCK_VIEW'], ['branch-invoices', 'FINANCE_VIEW']] as const)('%s: ek izin ister, yalnız izinli şubeler, tek işletmede ve başka hesapta kapalı', async (slug, permission) => {
      await api(A, seller).get(`/sales-reports/${slug}`).query(range).expect(403);
      await api(A, seller).get(`/sales-reports/${slug}/export`).query(range).expect(403);
      const mine = await report(slug, {}, manager);
      expect(mine.columns.filter((c: any) => c.key.startsWith('b_')).map((c: any) => c.key)).toEqual([`b_${branch.kadikoy}`]);
      expect([403, 404]).toContain((await api(A, manager).get(`/sales-reports/${slug}`).query({ ...range, branchId: branch.merkez })).status);
      expect([403, 404]).toContain((await api(M).get(`/sales-reports/${slug}`).query({ ...range, branchId: branch.merkez })).status);
      await api(S).get(`/sales-reports/${slug}`).query(range).expect(403);
      expect((await api(M).get(`/sales-reports/${slug}`).query(range).expect(409)).body.code).toBe('MIXED_CURRENCY');
      // Abonelikle gönderilen dosyayı indiren de aynı izinle sınanır.
      const all = { coversBranch: () => true, isOwner: true } as any;
      const refs = [{ id: branch.merkez, businessId: A.businessId }];
      expect(needsOf(all, { sections: [], report: { slug, params: {} }, branches: refs }).branches).toHaveProperty(permission);
    });

    it('KDV raporu tek işletmede kapalı, iki para biriminde 409; yetkisiz personel göremez; liste üç raporu da gösterir', async () => {
      await api(S).get('/sales-reports/branch-vat').query(range).expect(403);
      expect((await api(M).get('/sales-reports/branch-vat').query(range).expect(409)).body.code).toBe('MIXED_CURRENCY');
      await api(A, staff).get('/sales-reports/branch-vat').query(range).expect(403);
      const slugs = async (who: SignedUp) => (await api(who).get('/sales-reports').expect(200)).body.map((c: any) => c.slug);
      expect(await slugs(A)).toEqual(expect.arrayContaining(['branch-count-diff', 'branch-vat', 'branch-invoices']));
      expect((await slugs(S)).filter((s: string) => s.startsWith('branch-'))).toEqual([]);
    });

    it('ekran 2000 satırla sınırlı, dosya bütün satırları yazar: satırların toplamı toplam satırıdır', async () => {
      const [day, n] = ['2026-08-10', 2_005];
      await db.query(`INSERT INTO stock_products (id, account_id, business_id, category_id, unit_id, name, code, created_by_name, updated_at)
        SELECT gen_random_uuid(), p.account_id, p.business_id, p.category_id, p.unit_id, 'Çok ' || k, 'COK' || k, 'Sahip', now() FROM stock_products p, generate_series(1, ${n}) k WHERE p.id = $1`, [product['Bardak']]);
      const count = (await db.query(`INSERT INTO stock_counts (id, account_id, business_id, branch_id, warehouse_id, count_date, status, created_by_name, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'APPROVED', 'Sayan', now()) RETURNING id`, [A.accountId, A.businessId, branch.merkez, depot.merkez, day])).rows[0].id;
      await db.query(`INSERT INTO stock_count_lines (id, account_id, count_id, product_id, counted_quantity, approved, unit_cost, correction, updated_at) SELECT gen_random_uuid(), account_id, $2, id, 0, true, 100, -1, now() FROM stock_products WHERE account_id = $1 AND name LIKE 'Çok %'`, [A.accountId, count]);
      const sale = (await db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, total, updated_at) SELECT gen_random_uuid(), account_id, business_id, branch_id, source_id, 'cok-urun', $2::date, $2::date, ${n}, now() FROM sales WHERE account_id = $1 AND branch_id = $3 LIMIT 1 RETURNING id`, [A.accountId, day, branch.merkez])).rows[0].id;
      await db.query(`INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total) SELECT gen_random_uuid(), $1, $2, 'Çok ' || k, 1, 1, 1 FROM generate_series(1, ${n}) k`, [A.accountId, sale]);
      const q = { from: day, to: day };
      for (const [slug, total] of [['branch-count-diff', -100 * n], ['branch-sell-counts', n]] as const) {
        const screen = await report(slug, q);
        expect([slug, screen.rows.length, screen.totals.total]).toEqual([slug, 2_000, total]);
        expect(screen.notes.join(' ')).toContain('İlk 2000');
        const [, ...lines] = (await api(A).get(`/sales-reports/${slug}/export`).query({ ...q, format: 'csv', columns: 'name,total' }).expect(200)).text.trim().split('\r\n');
        const product = lines.filter((l: string) => l.includes('Çok '));
        expect([slug, product.length]).toEqual([slug, n]);
      }
    });
  });

  describe('telefonda bütün şubeler', () => {
    const path = '/pos-admin/mobile/total';
    const custom = { period: 'custom', from: '2026-05-01T00:00', to: '2026-06-01T00:00' };

    it('tek istekle gelir; toplamı şube satırlarının, şube satırı o şubenin raporunun aynısıdır', async () => {
      const all = (await api(A).get(path).query(custom).expect(200)).body;
      expect(all.branches.map((b: any) => b.branchId).sort()).toEqual(Object.values(branch).sort());
      expect(all).toMatchObject({ currency: 'TRY', currencies: ['TRY'], revenue: 60_000, receipts: 6 });
      for (const f of ['revenue', 'receipts']) expect(all[f]).toBe(add(all.branches, f));
      for (const b of all.branches) {
        const one = (await api(A).get(`/pos-admin/mobile/${b.branchId}/sales`).query(custom).expect(200)).body;
        expect([b.revenue, b.receipts, b.localFrom, b.localTo]).toEqual([one.revenue, one.receipts, one.localFrom, one.localTo]);
      }
      const today = (await api(A).get(path).query({ period: 'today' }).expect(200)).body;
      const summary = (await api(A).get(`/pos-admin/mobile/${branch.merkez}/summary`).expect(200)).body;
      expect(today.branches.find((b: any) => b.branchId === branch.merkez)).toMatchObject({ revenue: summary.revenue, receipts: summary.receipts, localFrom: summary.localFrom });
    });

    it('farklı para birimi karışmaz: toplam boş, birimler ayrı', async () => {
      const all = (await api(M).get(path).query(custom).expect(200)).body;
      expect(all).toMatchObject({ currency: null, currencies: ['EUR', 'TRY'], revenue: null, receipts: 4, currencyTotals: [{ currency: 'EUR', revenue: 20_000, receipts: 2 }, { currency: 'TRY', revenue: 10_000, receipts: 2 }] });
    });

    it('müdür yalnız kendi şubesini, personel hiçbirini; satış ekranı kapalı şube gelmez; 45 günden uzun aralık 400', async () => {
      expect((await api(A, manager).get(path).query(custom).expect(200)).body.branches.map((b: any) => b.branchId)).toEqual([branch.kadikoy]);
      await api(A, staff).get(path).query(custom).expect(403);
      await api(A).get(path).query({ ...custom, to: '2026-07-01T00:00' }).expect(400);
      await api(A).get(path).expect(400);
      // Alsancak'ta satış ekranı kapanınca toplamdan ve listeden çıkar.
      const policy = (await api(A).get(`/modules/branches/${branch.alsancak}/policy`).expect(200)).body;
      await api(A).put(`/modules/branches/${branch.alsancak}/policy`).send({ revision: policy.revision, blocked: ['POS'] }).expect(200);
      const open = (await api(A).get(path).query(custom).expect(200)).body;
      expect(open.branches.map((b: any) => b.branchId).sort()).toEqual([branch.merkez, branch.kadikoy].sort());
      expect(open.revenue).toBe(30_000);
    });
  });
});
