/**
 * Satış raporunda bölge, format ve çıkarılan şube süzgeci; dosyada sütun
 * seçimi, PDF, şube başına Excel sayfası; kampanyanın önceki dönemle kıyası;
 * aynı seçimlerin hazırlanan dosyaya ve aboneliğe geçmesi.
 */
import { INestApplication } from '@nestjs/common';
import { unzipSync } from 'fflate';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { pdfText } from './pdf-metin';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const DAY = 86_400_000;
const dayOf = (days: number) => new Date(Date.now() + 3 * 3_600_000 + days * DAY).toISOString().slice(0, 10);
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;
const D1 = dayOf(-2);
const D2 = dayOf(-1);
const range = { from: D1, to: D2 };

const unescape = (v: string) => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
function sheets(body: Buffer) {
  const files = unzipSync(new Uint8Array(body));
  const text = (p: string) => Buffer.from(files[p]).toString('utf8');
  return [...text('xl/workbook.xml').matchAll(/<sheet name="([^"]*)"/g)].map((m, n) => ({
    name: unescape(m[1]),
    rows: [...text(`xl/worksheets/sheet${n + 1}.xml`).matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((r) => {
      // Boş hücre dosyada yoktur; yeri hücre adından (B4) bulunur.
      const cells: (string | number | null)[] = [];
      for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"[^>]*?(?:\/>|>(.*?)<\/c>)/gs)) {
        const at = [...c[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        while (cells.length < at) cells.push(null);
        const t = c[2]?.match(/<t[^>]*>(.*?)<\/t>/s)?.[1];
        const v = c[2]?.match(/<v>(.*?)<\/v>/)?.[1];
        cells[at] = t !== undefined ? unescape(t) : v === undefined ? null : Number(v);
      }
      return cells;
    }),
  }));
}
const csvRows = (body: Buffer) => body.toString('utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n').map((l) => l.split(';'));

describe('satış raporu: şube süzgeci, sütun, PDF, kampanya kıyası', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoy: string;
  let izmir: string;
  let mgr: { token: string };
  let marmara: string;
  let anadolu: string;
  let ege: string;
  let avm: string;
  let foreignRegion: string;
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const report = async (slug: string, q: object = {}, who: { token: string } = A) => (await api(who).get(`/sales-reports/${slug}`).query({ ...range, ...q }).expect(200)).body;
  const get = (slug: string, q: object, who: { token: string } = A) =>
    api(who).get(`/sales-reports/${slug}/export`).query({ ...range, ...q }).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
  const file = async (slug: string, q: object, who?: { token: string }) => {
    const r = await get(slug, q, who);
    if (r.status !== 200) throw new Error(`${slug} ${JSON.stringify(q)} ${r.status} ${r.body}`);
    return r.body as Buffer;
  };
  const failed = async (slug: string, q: object, status: number, who?: { token: string }) => JSON.parse((await get(slug, q, who).expect(status)).body.toString()).message as string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Süzgeç Kafe');
    B = await signup(app, 'Komşu Kafe');
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    await setBusinessModel(B.accountId, 'MULTI_BRANCH');
    kadikoy = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy Çarşı' }).expect(201)).body.id;
    izmir = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'İzmir' }).expect(201)).body.id;
    const region = async (body: object, who = A) => (await api(who, who).post('/network/regions').send(body).expect(201)).body.id as string;
    marmara = await region({ name: 'Marmara' });
    anadolu = await region({ name: 'Anadolu Yakası', parentId: marmara });
    ege = await region({ name: 'Ege' });
    foreignRegion = await region({ name: 'Komşu bölge' }, B);
    avm = (await api(A).post('/network/formats').send({ name: 'AVM' }).expect(201)).body.id;
    await api(A).put(`/network/branches/${A.branchId}/profile`).send({ regionId: marmara }).expect(200);
    await api(A).put(`/network/branches/${kadikoy}/profile`).send({ regionId: anadolu, formatId: avm }).expect(200);
    await api(A).put(`/network/branches/${izmir}/profile`).send({ regionId: ege, formatId: avm }).expect(200);
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Şube Müdürü').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('suzgec'), roleId: role, units: [{ branchId: kadikoy }] }).expect(201);
    mgr = { token: (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Müdür', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken };

    let n = 0;
    for (const [branch, amount] of [[A.branchId, 100], [kadikoy, 250.5], [izmir, 1000]] as const) {
      const src = (await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${n}`, kind: 'API' }).expect(201)).body.id;
      const key = (await api(A).post(`/sales-sources/${src}/keys`).send({ branchId: branch, name: 'Kasa' }).expect(201)).body.key;
      const sale = (day: string, total: number, method: string) => ({
        externalId: `F${(n += 1)}`, receiptNo: String(n), soldAt: ist(day, '12:30'), total, guestCount: 2, discountTotal: 10, discountName: 'Öğrenci', staff: { id: 'G1', name: 'Çağrı Işık' }, table: 'B4',
        items: [{ name: 'Şiş köfte', quantity: 2, unitPrice: (total + 10) / 2, category: 'Ana yemek ğüşıöç', taxRate: 10 }], payments: [{ method, amount: total }],
      });
      await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales: [sale(D1, amount, 'Nakit'), sale(D2, amount * 2, 'Kredi Kartı')] }).expect(200);
    }
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('şube süzgeci', () => {
    const net = (r: any) => r.totals.net;

    it('bölge alanlarıyla, format ve ikisi birlikte; çıkarılan şube toplamdan düşer ve yazıyla belirtilir', async () => {
      const all = await report('branches');
      expect(net(all)).toBe(405_150);
      expect(all.appliedUnits).toBeUndefined();
      expect(net(await report('branches', { regions: marmara }))).toBe(105_150);
      expect(net(await report('branches', { regions: anadolu }))).toBe(75_150);
      expect(net(await report('branches', { regions: `${anadolu},${ege}` }))).toBe(375_150);
      expect(net(await report('branches', { formats: avm }))).toBe(375_150);
      expect(net(await report('branches', { formats: avm, regions: marmara }))).toBe(75_150);
      const out = await report('branches', { formats: avm, excludeBranches: izmir });
      expect(net(out)).toBe(75_150);
      expect(out.appliedUnits).toEqual({ regions: [], formats: ['AVM'], excluded: ['İzmir'] });
      expect(out.notes).toEqual(expect.arrayContaining(['Şube formatı: AVM', 'Rapordan çıkarılan şubeler toplama girmez: İzmir']));
      const csv = csvRows(await file('branches', { formats: avm, excludeBranches: izmir }));
      expect(csv.map((r) => r[0])).toEqual(expect.arrayContaining(['Toplam (çıkarılan şubeler hariç)', 'Rapordan çıkarılan şubeler toplama girmez: İzmir']));
      const en = (await api(A).get('/sales-reports/branches').query({ ...range, excludeBranches: izmir }).set('Accept-Language', 'en').expect(200)).body;
      expect(en.notes[0]).toBe('Branches left out of the report are not in the total: İzmir');
    });

    it('her raporda tek şubelik bölge, o şubeyi seçmekle aynı sonucu verir', async () => {
      const slugs = (await api(A).get('/sales-reports').expect(200)).body as { slug: string; exportFormats: string[] }[];
      let checked = 0;
      for (const { slug, exportFormats } of slugs) {
        expect(exportFormats).toEqual(['csv', 'xlsx', 'pdf']);
        const by = await api(A).get(`/sales-reports/${slug}`).query({ ...range, regions: anadolu });
        const one = await api(A).get(`/sales-reports/${slug}`).query({ ...range, branchId: kadikoy });
        expect([slug, by.status]).toEqual([slug, one.status]);
        if (one.status !== 200) continue;
        checked += 1;
        expect([slug, by.body.rows, by.body.totals]).toEqual([slug, one.body.rows, one.body.totals]);
      }
      expect(checked).toBeGreaterThan(25);
    });

    it('yalnız yetkili şubeler katılır; görülmeyen şube, başka hesabın bölgesi ve boş kapsam', async () => {
      expect(net(await report('branches', { regions: marmara }, mgr))).toBe(75_150);
      expect(net(await report('branches', { formats: avm }, mgr))).toBe(75_150);
      // Görmediği şubeyi çıkarmak ne sonucu değiştirir ne şubenin varlığını söyler.
      const same = await report('branches', { excludeBranches: izmir }, mgr);
      expect([net(same), same.appliedUnits.excluded]).toEqual([75_150, []]);
      await api(mgr).get('/sales-reports/branches').query({ ...range, regions: ege }).expect(400);
      await api(mgr).get('/sales-reports/branches').query({ ...range, excludeBranches: kadikoy }).expect(400);
      await api(A).get('/sales-reports/branches').query({ ...range, regions: foreignRegion }).expect(404);
      await api(A).get('/sales-reports/branches').query({ ...range, formats: randomUUID() }).expect(404);
      await api(A).get('/sales-reports/branches').query({ ...range, regions: 'ege' }).expect(400);
      await api(B, B).get('/sales-reports/branches').query({ ...range, regions: ege }).expect(404);
      await api(mgr).get('/sales-reports/branches').query({ ...range, branchId: izmir, regions: ege }).expect(403);
    });

    it('seçenekler yalnız görülen şubelerin bölge ve formatlarıdır; süzgeç seçiliyken daralmaz', async () => {
      const o = (await api(A).get('/sales-reports/options').query({ ...range, regions: ege }).expect(200)).body;
      expect(o.regions).toEqual([{ value: anadolu, label: 'Anadolu Yakası', parentId: marmara }, { value: ege, label: 'Ege', parentId: null }, { value: marmara, label: 'Marmara', parentId: null }]);
      expect(o.formats).toEqual([{ value: avm, label: 'AVM' }]);
      expect(o.branches).toHaveLength(3);
      const m = (await api(mgr).get('/sales-reports/options').query(range).expect(200)).body;
      expect([m.regions.map((r: any) => r.value), m.branches.map((b: any) => b.value)]).toEqual([[anadolu, marmara], [kadikoy]]);
    });
  });

  it('personel dağılımı süzülen şubelere bağlı kişileri sayar; küçük şubeyi çıkarmak o kişileri ele vermez', async () => {
    const roles = (await api(A).get('/roles').expect(200)).body;
    const role = roles.find((r: any) => r.name === 'Şube Müdürü').id;
    const join = async (unit: object) => {
      const inv = await api(A).post('/invitations').send({ email: uniqueEmail('dagilim'), roleId: role, units: [unit] }).expect(201);
      await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    };
    for (let i = 0; i < 3; i += 1) await join({ branchId: izmir });
    await join({ businessId: A.businessId });
    const total = async (q: object) => (await report('staff-demographics', q)).cards.find((c: any) => c.key === 'total').value;
    expect(await total({ branchId: izmir })).toBe(3);
    expect(await total({ regions: ege })).toBe(3);
    expect(await total({ formats: avm })).toBe(4);
    // Kadıköy'de tek kişi var: onsuz dağılım, tam dağılımla farkından okunurdu.
    expect((await api(A).get('/sales-reports/staff-demographics').query({ ...range, excludeBranches: kadikoy }).expect(400)).body.message).toContain('gizlilik');
    expect(await total({ formats: avm, excludeBranches: A.branchId })).toBe(4);
  });

  describe('sütun ve dosya', () => {
    it('CSV ve Excel yalnız seçilen sütunları istenen sırayla yazar; bilinmeyen sütun 400', async () => {
      const q = { columns: 'net,branch,receipts' };
      const csv = csvRows(await file('branches', q));
      const x = sheets(await file('branches', { ...q, format: 'xlsx' }))[0].rows;
      const screen = await report('branches');
      expect(csv[0]).toEqual([expect.stringContaining('(TL)'), 'Şube', 'Fiş']);
      expect(x[0]).toEqual(csv[0]);
      expect(csv.slice(1, 4).map((r) => r[1])).toEqual(screen.rows.map((r: any) => r.branch));
      expect(csv.find((r) => r[1] === 'Toplam')).toEqual(['4051,50', 'Toplam', '6']);
      expect(x.find((r) => r[1] === 'Toplam')).toEqual([4051.5, 'Toplam', 6]);
      for (const format of ['csv', 'xlsx', 'pdf']) expect(await failed('branches', { columns: 'net,yok', format }, 400)).toBe('Bilinmeyen sütun: yok');
      // Dönemde satışı olmayan KDV oranı hata değildir; atlandığı yazılır.
      const ledger = csvRows(await file('ledger', { columns: 'net,tax_2000' }));
      expect(ledger[0]).toHaveLength(1);
      expect(ledger.at(-1)![0]).toContain('tax_2000');
      expect((await report('branches', q)).columns.length).toBe(screen.columns.length);
    });

    it('her raporun ekranı, CSV, Excel ve PDF toplamı aynıdır; Türkçe harfler bozulmaz', async () => {
      const slugs = (await api(A).get('/sales-reports').expect(200)).body as { slug: string }[];
      let compared = 0;
      for (const { slug } of slugs) {
        const screen = await api(A).get(`/sales-reports/${slug}`).query(range);
        const pdf = await get(slug, { format: 'pdf' });
        expect([slug, pdf.status]).toEqual([slug, screen.status]);
        if (screen.status !== 200) continue;
        expect(pdf.headers['content-type']).toContain('application/pdf');
        const text = pdfText(pdf.body);
        expect([slug, text.join('').includes('\uFFFD')]).toEqual([slug, false]);
        const { columns, totals, rows } = screen.body;
        if (!rows.length) expect([slug, text]).toEqual([slug, expect.arrayContaining(['Kayıt yok.'])]);
        if (!totals || !rows.length) continue;
        const csv = csvRows(await file(slug, { format: 'csv' }));
        const x = sheets(await file(slug, { format: 'xlsx' }))[0].rows;
        const at = columns.findIndex((c: any, n: number) => n > 0 && c.kind === 'money' && typeof totals[c.key] === 'number');
        if (at < 0) continue;
        const value = totals[columns[at].key] / 100;
        const row = csv.find((r) => r[0] === 'Toplam')!;
        expect([slug, Number(row[at].replace(',', '.'))]).toEqual([slug, value]);
        expect([slug, x.find((r) => r[0] === 'Toplam')![at]]).toEqual([slug, value]);
        expect([slug, text]).toEqual([slug, expect.arrayContaining(['Toplam', new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)])]);
        compared += 1;
      }
      expect(compared).toBeGreaterThan(10);
      const text = pdfText(await file('sell-counts', { format: 'pdf' }));
      expect(text).toEqual(expect.arrayContaining(['Satış sayıları', 'Şiş köfte']));
      const money = (await report('sell-counts')).columns.find((c: any) => c.kind === 'money').key;
      const picked = pdfText(await file('sell-counts', { format: 'pdf', columns: `${money},label`, excludeBranches: izmir }));
      expect(picked.join(' ')).toContain('Rapordan çıkarılan şubeler toplama girmez: İzmir');
    });

    it('Excel her şube için gün gün ciro sayfası yazar; sayfa toplamı şube raporuna eşittir', async () => {
      const body = await file('branches', { format: 'xlsx', sheets: 'branch', excludeBranches: A.branchId });
      const [main, ...branches] = sheets(body);
      expect(branches.map((s) => s.name).sort()).toEqual(['Kadıköy Çarşı', 'İzmir'].sort());
      const screen = await report('branches');
      for (const s of branches) {
        const own = main.rows.find((r) => r[main.rows[0].indexOf('Şube')] === s.name)!;
        expect(s.rows.slice(1, -1).map((r) => r[0])).toEqual([D1, D2]);
        expect(s.rows.at(-1)![0]).toBe('Toplam');
        let same = 0;
        s.rows[0].forEach((head, n) => {
          if (n === 0) return;
          expect([s.name, head, s.rows.at(-1)![n]]).toEqual([s.name, head, own[main.rows[0].indexOf(head)]]);
          same += 1;
        });
        expect(same).toBeGreaterThan(8);
        const net = s.rows[0].indexOf(main.rows[0][screen.columns.findIndex((c: any) => c.key === 'net')]);
        expect(s.rows.at(-1)![net]).toBe(screen.rows.find((r: any) => r.branch === s.name).net / 100);
      }
      const narrow = sheets(await file('branches', { format: 'xlsx', sheets: 'branch', columns: 'branch,net' }, mgr));
      expect(narrow.map((s) => [s.name, s.rows[0].length])).toEqual([[expect.any(String), 2], ['Kadıköy Çarşı', 2]]);
    });
  });

  describe('hazırlanan dosya ve abonelik', () => {
    const wait = async (id: string) => {
      for (let i = 0; i < 100; i += 1) {
        const f = (await api(A).get(`/report-files/${id}`).expect(200)).body;
        if (f.status === 'READY' || f.status === 'FAILED') return f;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('Dosya hazırlanmadı.');
    };

    it('arka planda PDF hazırlanır, süzgeçler geçer; yanlış seçim sıraya girmez', async () => {
      const post = (over: object, params: object = {}) => api(A).post('/report-files').send({ slug: 'branches', format: 'pdf', params: { ...range, ...params }, ...over });
      const f = await wait((await post({}, { regions: ege, columns: 'branch,net' }).expect(201)).body.id);
      expect(f).toMatchObject({ status: 'READY', format: 'pdf', fileName: expect.stringMatching(/\.pdf$/) });
      const dl = await api(A).get(`/report-files/${f.id}/download`).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      const text = pdfText(dl.body);
      expect(text).toEqual(expect.arrayContaining(['İzmir', '3.000,00']));
      expect(text).not.toContain('Kadıköy Çarşı');
      expect((await post({}, { columns: 'yok' }).expect(400)).body.message).toContain('Bilinmeyen sütun');
      await post({}, { regions: foreignRegion }).expect(404);
      await post({ format: 'docx' }).expect(400);
      expect((await api(A).get('/report-files/catalog').expect(200)).body[0].exportFormats).toContain('pdf');
    });

    it('abonelik süzgeçleri ve PDF biçimini saklar, önizlemede hazırlar', async () => {
      const member = (await db.query('SELECT id FROM memberships WHERE account_id = $1 ORDER BY created_at LIMIT 1', [A.accountId])).rows[0].id;
      const body = (params: object, format = 'pdf') => ({ name: 'PDF özet', sections: [], frequency: 'DAILY', sendHour: 8, memberIds: [member], emails: [], report: { slug: 'branches', format, params } });
      expect((await api(A).get('/report-subscriptions/catalog').expect(200)).body.reportFormats).toEqual(['csv', 'xlsx', 'pdf']);
      const s = (await api(A).post('/report-subscriptions').send(body({ regions: ege, excludeBranches: kadikoy, columns: 'branch,net' })).expect(201)).body;
      expect(s.report).toMatchObject({ format: 'pdf', params: { regions: ege, excludeBranches: kadikoy, columns: 'branch,net' } });
      const pv = (await api(A).get(`/report-subscriptions/${s.id}/preview`).expect(200)).body;
      expect(pv.report).toMatchObject({ filename: expect.stringMatching(/\.pdf$/), error: null });
      await api(A).post('/report-subscriptions').send(body({ columns: 'net,yok' })).expect(400);
      await api(A).post('/report-subscriptions').send(body({ regions: foreignRegion })).expect(404);
      await api(A).post('/report-subscriptions').send(body({}, 'docx')).expect(400);
      // Bütün şubeleri çıkaran seçim her gece boşa çalışmasın.
      await api(A).post('/report-subscriptions').send(body({ excludeBranches: [A.branchId, kadikoy, izmir].join(',') })).expect(400);
      await api(A).delete(`/report-subscriptions/${s.id}`).expect(204);
    });
  });

  describe('kampanya', () => {
    const kit = posKit(() => app, () => P);
    let P: SignedUp;
    let manager: Person;
    let koftem: string;
    let past: (day: string, name: string, quantity: number, unitPrice: number, branch?: string) => Promise<void>;
    let sell: (lines: [string, number][]) => Promise<void>;
    let ayran: string;
    const today = dayOf(0);
    const campaigns = async (q: object = {}, who: { token: string } = P) => (await as(app, who.token, P.accountId).get('/sales-reports/campaigns').query({ from: today, to: today, ...q }).expect(200)).body;
    const promo = async (body: object) => (await as(app, P.token, P.accountId).post('/pos/ops/promotions').send({ businessId: P.businessId, effectType: 'PERCENT', effectValue: 1000, ...body }).expect(201)).body.id as string;

    beforeAll(async () => {
      P = await signup(app, 'Kampanya Büfe');
      const p = as(app, P.token, P.accountId);
      await p.put('/modules/POS').send({ enabled: true }).expect(200);
      manager = await kit.invite('Şube Müdürü', [{ branchId: P.branchId }], 'Mine Müdür');
      await p.put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
      koftem = (await p.post('/pos/menu/items').send({ businessId: P.businessId, name: 'Köfte', price: 20_000, taxRateBp: 1000 }).expect(201)).body.id;
      ayran = (await p.post('/pos/menu/items').send({ businessId: P.businessId, name: 'Ayran', price: 4_000, taxRateBp: 1000 }).expect(201)).body.id;
      const cash = (await p.get('/pos/payment-methods').query({ businessId: P.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
      const device = (await kit.pairedTerminal(P, P.branchId, 'Kasa')).deviceToken;
      const t = kit.terminal(device, await kit.login(device, manager.membershipId, '8642'));
      sell = async (lines) => {
        let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
        for (const [id, quantity] of lines) tk = (await kit.cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
        await kit.cmd(t, tk, { type: 'PAY', paymentMethodId: cash.id, amount: tk.total });
      };
      const src = (await p.post('/sales-sources').send({ businessId: P.businessId, name: 'Eski kasa', kind: 'API' }).expect(201)).body.id;
      const keys = new Map<string, string>();
      let n = 0;
      past = async (day, name, quantity, unitPrice, branch = P.branchId) => {
        if (!keys.has(branch)) keys.set(branch, (await p.post(`/sales-sources/${src}/keys`).send({ branchId: branch, name: 'Kasa' }).expect(201)).body.key);
        await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${keys.get(branch)}`)
          .send({ sales: [{ externalId: `E${(n += 1)}`, receiptNo: String(n), soldAt: ist(day, '13:00'), total: quantity * unitPrice, items: [{ name, quantity, unitPrice, category: 'Yemek' }], payments: [{ method: 'Nakit', amount: quantity * unitPrice }] }] }).expect(200);
        await db.query(`UPDATE sale_items i SET product_key = m.product_key FROM pos_menu_items m WHERE i.account_id = $1 AND m.account_id = $1 AND m.name = i.name AND i.product_key <> m.product_key`, [P.accountId]);
      };
    });

    it('kapsamdaki ürünün aynı uzunluktaki önceki döneme göre adet ve ciro farkı; şube yeni açıldıysa nedeni', async () => {
      const id = await promo({ name: 'Köfte %10', itemIds: [koftem] });
      await promo({ name: 'Ayran günü', itemIds: [ayran] });
      await sell([[koftem, 3], [ayran, 1]]);
      const early = (await campaigns()).rows.find((r: any) => r.name === 'Köfte %10');
      expect(early).toMatchObject({ receipts: 1, items: 3, discount: 6_000, quantity: 3, revenue: 54_000, prevQuantity: null, quantityDiff: null, revenueChange: null });
      expect(early.compare).toMatch(/^Karşılaştırılamıyor/);

      await past(dayOf(-9), 'Köfte', 1, 200);
      await past(dayOf(-1), 'Köfte', 2, 200);
      await past(dayOf(-1), 'Ayran', 5, 40);
      const r = await campaigns();
      const row = r.rows.find((x: any) => x.name === 'Köfte %10');
      expect(row).toMatchObject({ quantity: 3, prevQuantity: 2, quantityDiff: 1, quantityChange: 50, revenue: 54_000, prevRevenue: 40_000, revenueDiff: 14_000, revenueChange: 35 });
      expect(row.compare).toBe(`Önceki 1 gün (${dayOf(-1)} – ${dayOf(-1)})`);
      expect(r.rows.find((x: any) => x.name === 'Ayran günü')).toMatchObject({ quantityDiff: -4, prevRevenue: 20_000 });
      expect(r.totals).toMatchObject({ receipts: 1, items: 4, discount: 6_400 });

      // Kampanya 2 gündür sürüyorsa dönem 2 gün, önceki dönem ondan önceki 2 gündür.
      await db.query(`UPDATE pos_promotions SET created_at = created_at - interval '1 day' WHERE id = $1`, [id]);
      const wide = (await campaigns({ from: dayOf(-6) })).rows.find((x: any) => x.name === 'Köfte %10');
      expect(wide).toMatchObject({ quantity: 5, prevQuantity: 0, quantityDiff: 5, quantityChange: null });
      expect(wide.compare).toContain(`Önceki 2 gün (${dayOf(-3)} – ${dayOf(-2)})`);
      // Yalnız bugüne bakınca önceki gün de kampanyalıdır; bu yazılır.
      expect((await campaigns()).rows.find((x: any) => x.name === 'Köfte %10').compare).toContain('o günlerde de geçerliydi');

      const en = (await as(app, P.token, P.accountId).get('/sales-reports/campaigns').query({ from: today, to: today }).set('Accept-Language', 'en').expect(200)).body;
      expect(en.rows.find((x: any) => x.name === 'Köfte %10').compare).toContain('Previous 1 days');
      const csv = await as(app, P.token, P.accountId).get('/sales-reports/campaigns/export').query({ from: today, to: today, columns: 'name,quantityDiff,revenueDiff,compare' }).expect(200);
      expect(csv.text).toContain('Köfte %10;1;140;"Önceki 1 gün');
    });

    it('önceki dönemde kapalı olan şube kıyası bozar; silinen kampanya adıyla ve nedeniyle kalır; başka hesap görmez', async () => {
      const p = as(app, P.token, P.accountId);
      const yeni = (await p.post('/branches').send({ businessId: P.businessId, name: 'Yeni Şube' }).expect(201)).body.id;
      await past(today, 'Köfte', 4, 200, yeni);
      const row = (await campaigns()).rows.find((x: any) => x.name === 'Köfte %10');
      expect(row).toMatchObject({ quantity: 7, prevQuantity: null, revenueDiff: null });
      expect(row.compare).toContain('Yeni Şube');
      expect((await campaigns({ excludeBranches: yeni })).rows.find((x: any) => x.name === 'Köfte %10').quantityDiff).toBe(1);
      // Yetkisi yalnız Merkez olan müdür yeni şubenin satışını görmez.
      expect((await campaigns({}, manager)).rows.find((x: any) => x.name === 'Köfte %10')).toMatchObject({ quantity: 3, quantityDiff: 1 });
      await db.query(`DELETE FROM pos_promotions WHERE account_id = $1 AND name = 'Ayran günü'`, [P.accountId]);
      const gone = (await campaigns()).rows.find((x: any) => x.name === 'Ayran günü');
      expect(gone).toMatchObject({ receipts: 1, discount: 400, quantity: null, compare: expect.stringContaining('silinmiş') });
      expect((await as(app, B.token, B.accountId).get('/sales-reports/campaigns').query(range).expect(200)).body.rows).toEqual([]);
    });

    it('çakışan kampanyalar kendi günü, şubesi, satış türü ve ürünleriyle ayrı ayrı toplanır; iade düşer', async () => {
      const F = await signup(app, 'Çakışan Büfe');
      const f = as(app, F.token, F.accountId);
      await f.put('/modules/POS').send({ enabled: true }).expect(200);
      const other = (await f.post('/branches').send({ businessId: F.businessId, name: 'İkinci' }).expect(201)).body.id;
      const src = (await f.post('/sales-sources').send({ businessId: F.businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
      const items: Record<string, string> = {};
      for (const name of ['Çay', 'Simit']) items[name] = (await f.post('/pos/menu/items').send({ businessId: F.businessId, name, price: 1000, taxRateBp: 1000 }).expect(201)).body.id;
      const key = Object.fromEntries((await db.query('SELECT name, product_key FROM pos_menu_items WHERE account_id = $1', [F.accountId])).rows.map((r) => [r.name, r.product_key]));
      const sales: { day: number; branch: string; type: string; order: string; product: string; qty: number }[] = [];
      const put = async (day: number, branch: string, product: string, qty: number, order = 'DINE_IN', type = 'SALE') => {
        const id = randomUUID();
        await db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, type, total, order_type, updated_at) VALUES ($1::uuid, $2, $3, $4, $5, $1::text, ($6::date + time '10:00')::timestamp, $7::"SaleType", $8, $9, now())`,
          [id, F.accountId, F.businessId, branch, src, dayOf(day), type, qty * 1000, order]);
        await db.query(`INSERT INTO sale_items (id, account_id, sale_id, name, product_key, quantity, unit_price, total) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 1000, $6)`, [F.accountId, id, product, key[product], qty, qty * 1000]);
        sales.push({ day, branch, type, order, product, qty });
      };
      for (const branch of [F.branchId, other]) await put(-20, branch, 'Çay', 1);
      for (let d = -8; d <= 0; d += 1)
        for (const branch of [F.branchId, other]) {
          await put(d, branch, 'Çay', 10 + d, d % 2 ? 'TAKEAWAY' : 'DINE_IN');
          await put(d, branch, 'Simit', 2);
        }
      await put(-1, F.branchId, 'Çay', 3, 'TAKEAWAY', 'RETURN');
      await put(-5, other, 'Simit', 1, 'DINE_IN', 'RETURN');
      const plans = [
        { name: 'Hepsi', days: 4, products: ['Çay', 'Simit'], branches: [F.branchId, other], types: [] as string[] },
        { name: 'Gel al çay', days: 4, products: ['Çay'], branches: [F.branchId, other], types: ['TAKEAWAY'] },
        { name: 'İkinci simit', days: 2, products: ['Simit'], branches: [other], types: [] },
        { name: 'Üç gün ikisi', days: 3, products: ['Çay', 'Simit'], branches: [F.branchId], types: ['DINE_IN'] },
      ];
      for (const [n, p] of plans.entries())
        await db.query(`INSERT INTO pos_promotions (id, account_id, business_id, name, effect_type, item_ids, branch_ids, order_types, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'PERCENT', $4::uuid[], $5::uuid[], $6::text[], $7::timestamp, now())`,
          [F.accountId, F.businessId, p.name, n === 0 ? [] : p.products.map((x) => items[x]), p.branches.length === 2 ? [] : p.branches, p.types, `${dayOf(1 - p.days)} 09:00`]);
      const rows = (await f.get('/sales-reports/campaigns').query({ from: dayOf(-6), to: dayOf(0) }).expect(200)).body.rows as any[];
      for (const p of plans) {
        const sum = (from: number, to: number) => sales.filter((s) => s.day >= from && s.day <= to && p.products.includes(s.product) && p.branches.includes(s.branch) && (!p.types.length || p.types.includes(s.order))).reduce((a, s) => a + (s.type === 'RETURN' ? -s.qty : s.qty), 0);
        const now = sum(1 - p.days, 0);
        const prev = sum(1 - 2 * p.days, -p.days);
        expect(now).toBeGreaterThan(0);
        expect(rows.find((r) => r.name === p.name)).toMatchObject({ quantity: now, prevQuantity: prev, quantityDiff: now - prev, revenue: now * 1000, prevRevenue: prev * 1000 });
      }

      // 300'den çok kampanya sessizce kesilmez.
      await db.query(`INSERT INTO pos_promotions (id, account_id, business_id, name, effect_type, created_at, updated_at) SELECT gen_random_uuid(), $1, $2, 'Kupon ' || g, 'PERCENT', now() - interval '1 day', now() FROM generate_series(1, 300) g`, [F.accountId, F.businessId]);
      const many = (await f.get('/sales-reports/campaigns').query({ from: dayOf(-6), to: dayOf(0) }).expect(200)).body;
      expect(many.rows).toHaveLength(300);
      expect(many.notes.at(-1)).toContain('300 kampanya');
    });
  });
});
