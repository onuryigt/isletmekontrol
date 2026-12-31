/**
 * Hazır asistan soruları ve veri araçları (P43): şubeler, ürünler, gelir ve
 * gider, personel, operasyon, veri alanları ve menü önerisi. Her yanıt aynı
 * dönem ve şubelerle açılan panel raporunun uç noktasıyla karşılaştırılır.
 * Saat sabittir (21 Aralık 2026 pazartesi, 15:00); yapay zekâ sağlayıcısı sahtedir.
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, secretScan, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { AiConnectionsService } from '../src/ai/connections.service';
import { AiService } from '../src/ai/ai.service';
import { money } from '../src/ai/business-day';
import { toolMeta } from '../src/ai/catalog';
import { FinanceReportsService } from '../src/finance/finance-reports.service';
import { SalesDepthService } from '../src/sales/sales-depth.service';

const NOW = new Date('2026-12-21T15:00:00+03:00');
const DECEMBER = { from: '2026-12-01', to: '2026-12-21' };
const NOVEMBER = { from: '2026-11-01', to: '2026-11-21' };
const LAST_WEEK = { from: '2026-12-14', to: '2026-12-20' };
const SEVEN = { from: '2026-12-15', to: '2026-12-21' };
const TODAY = { from: '2026-12-21', to: '2026-12-21' };

const tl = (minor: number) => money(minor, 'TRY');
const pct = (v: number) => `%${v.toLocaleString('tr-TR')}`;

type Item = [name: string, category: string, quantity: number, total: number];
interface SaleOpts {
  type?: string; status?: string; staff?: string; table?: string; guests?: number; minutes?: number; orderType?: string; channel?: string;
  discount?: [amount: number, name: string | null, reason: string | null];
  removed?: { name: string; quantity: number; total: number; waste: boolean }[];
}

describe('hazır asistan soruları ve veri araçları', () => {
  let app: INestApplication;
  let db: Client;
  /** Üç şubeli hesap: Merkez, Kadıköy ve hiç satışı olmayan Moda. */
  let A: SignedUp;
  /** Tek şubeli, kaydı olmayan hesap. */
  let B: SignedUp;
  let kadikoy: string;
  let moda: string;
  /** Hesap çapında raporları görür, asistanı yalnız Merkez'de kullanır. */
  let narrow: string;
  /** Yalnız asistan izni. */
  let bare: string;

  const api = (token = A.token, account = A) => as(app, token, account.accountId);
  const panel = async (path: string, query: Record<string, string> = {}, token = A.token, account = A) => (await api(token, account).get(path).query(query).expect(200)).body;
  const ask = async (body: string | Record<string, unknown>, token = A.token, account = A) => {
    const res = await api(token, account).post('/ai/ask').send(typeof body === 'string' ? { text: body } : body).expect(200);
    expect(res.body.credits).toBe(0);
    return res.body.messages[1];
  };

  async function member(name: string, permissions: { permission: string; scope: string }[], branchId: string, account = A) {
    const role = (await api(account.token, account).post('/roles').send({ name: `Rol ${name}`, permissions }).expect(201)).body;
    const inv = await api(account.token, account).post('/invitations').send({ email: uniqueEmail('hazir'), roleId: role.id, units: [{ branchId }] }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    return { token: acc.body.accessToken as string, membershipId: acc.body.membershipId as string };
  }

  const insert = async (table: string, cols: Record<string, unknown>) => {
    const id = (cols.id as string | undefined) ?? randomUUID();
    const all = { ...cols, id };
    await db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(all));
    return id;
  };
  const utc = (at: string) => new Date(`${at}:00+03:00`).toISOString().slice(0, 19);

  const sources = new Map<string, string>();
  async function sale(account: SignedUp, businessId: string, branchId: string, at: string, items: Item[], o: SaleOpts = {}) {
    if (!sources.has(businessId)) sources.set(businessId, await insert('sales_sources', { account_id: account.accountId, business_id: businessId, name: 'Kasa', kind: 'FILE', updated_at: new Date() }));
    const id = randomUUID();
    const gross = items.reduce((a, i) => a + i[3], 0);
    const closed = new Date(`${at}:00+03:00`);
    await insert('sales', {
      id, account_id: account.accountId, business_id: businessId, branch_id: branchId, source_id: sources.get(businessId), external_id: id, receipt_no: `F-${id.slice(0, 6)}`, sold_at: utc(at),
      type: o.type ?? 'SALE', status: o.status ?? 'COMPLETED', total: gross - (o.discount?.[0] ?? 0), discount_total: o.discount?.[0] ?? 0, discount_name: o.discount?.[1] ?? null, discount_reason: o.discount?.[2] ?? null,
      staff_ref: o.staff ? `n:${o.staff}` : null, staff_name: o.staff ?? null, order_type: o.orderType ?? null, channel: o.channel ?? null, guest_count: o.guests ?? null,
      table_name: o.table ?? null, table_key: o.table ? `n:${o.table}` : null, ...(o.minutes ? { opened_at: new Date(closed.getTime() - o.minutes * 60_000).toISOString().slice(0, 19), closed_at: utc(at) } : {}), updated_at: new Date(),
    });
    for (const [name, category, quantity, total] of items) await insert('sale_items', { account_id: account.accountId, sale_id: id, name, category, quantity, unit_price: Math.round(total / quantity), total, tax_rate_bp: 0 });
    for (const r of o.removed ?? []) await insert('sale_removed_items', { account_id: account.accountId, sale_id: id, name: r.name, quantity: r.quantity, unit_price: Math.round(r.total / r.quantity), total: r.total, waste: r.waste });
    return id;
  }

  beforeAll(async () => {
    const previous = process.env.AI_DRIVER;
    process.env.AI_DRIVER = 'fake';
    try {
      app = await createTestApp();
    } finally {
      if (previous === undefined) delete process.env.AI_DRIVER;
      else process.env.AI_DRIVER = previous;
    }
    for (const s of [AiService, AiConnectionsService, SalesDepthService, FinanceReportsService]) (app.get(s) as { now: () => Date }).now = () => NOW;
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Hazır Soru Kafe');
    B = await signup(app, 'Tek Şube Lokanta');
    for (const x of [A, B]) for (const m of ['AI', 'FINANCE', 'STOCK', 'POS', 'LOYALTY']) await api(x.token, x).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kadikoy = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    moda = (await api().post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;

    const wide = ['SALES_VIEW', 'FINANCE_VIEW', 'REPORT_VIEW', 'POS_REPORTS_VIEW', 'LOYALTY_MANAGE'].map((permission) => ({ permission, scope: 'ACCOUNT' }));
    narrow = (await member('Dar Yönetici', [...wide, { permission: 'AI_USE', scope: 'BRANCH' }, { permission: 'AI_CONNECT', scope: 'BRANCH' }], A.branchId)).token;
    bare = (await member('Yalnız Asistan', [{ permission: 'AI_USE', scope: 'BRANCH' }], A.branchId)).token;

    const m = (at: string, items: Item[], o: SaleOpts = {}) => sale(A, A.businessId, A.branchId, at, items, o);
    const k = (at: string, items: Item[], o: SaleOpts = {}) => sale(A, A.businessId, kadikoy, at, items, o);
    await m('2026-11-10T12:00', [['Tost', 'Yiyecek', 4, 40_000]], { staff: 'Ali Yılmaz' });
    await m('2026-12-08T12:30', [['Tost', 'Yiyecek', 5, 50_000], ['Çay', 'İçecek', 2, 4_000]], { staff: 'Ali Yılmaz' });
    await m('2026-12-15T12:30', [['Tost', 'Yiyecek', 3, 30_000], ['Çay', 'İçecek', 10, 20_000]], { staff: 'Ali Yılmaz', table: 'Bahçe 1', guests: 4, minutes: 60, discount: [5_000, 'Öğrenci', 'Kampanya'] });
    await k('2026-12-17T13:00', [['Kahve', 'İçecek', 4, 40_000]], { staff: 'Ayşe Demir', table: 'Salon 2', guests: 2, minutes: 30, discount: [2_000, null, 'Gecikme'] });
    await m('2026-12-19T19:00', [['Çay', 'İçecek', 6, 12_000]], { staff: 'Ayşe Kara', orderType: 'DELIVERY', channel: 'Telefon', removed: [{ name: 'Tost', quantity: 1, total: 10_000, waste: false }, { name: 'Çay', quantity: 2, total: 4_000, waste: true }] });
    await k('2026-12-20T11:00', [['Kahve', 'İçecek', 1, 10_000], ['Çay', 'İçecek', 2, 4_000]], { staff: 'Ali Yılmaz' });
    await m('2026-12-18T20:00', [['Lahmacun', 'Yiyecek', 7, 70_000]], { status: 'CANCELLED', staff: 'Ali Yılmaz' });
    await m('2026-12-21T10:00', [['Kahve', 'İçecek', 2, 20_000]], { staff: 'Ayşe Demir' });

    // Çalışma: üç kişi, biri başka şubede.
    const worker = async (name: string, branchId: string) => (await member(name, [{ permission: 'SHIFT_VIEW', scope: 'OWN' }], branchId)).membershipId;
    const clock = (membershipId: string, branchId: string, day: string, start: string, end: string) => insert('attendance_records', { account_id: A.accountId, branch_id: branchId, membership_id: membershipId, clock_in_at: utc(`${day}T${start}`), clock_out_at: utc(`${day}T${end}`), updated_at: new Date() });
    const [ali, ayse] = [await worker('Ali Yılmaz', A.branchId), await worker('Ayşe Demir', kadikoy)];
    await clock(ali, A.branchId, '2026-12-21', '08:00', '14:30');
    await clock(ayse, kadikoy, '2026-12-21', '09:00', '12:00');
    await clock(ali, A.branchId, '2026-12-16', '08:00', '16:00');

    // Seçenek: satış ekranından geçen iki fiş.
    const options = async (branch: string, n: number, at: string, picks: [string, number, number][]) => {
      const saleId = await sale(A, A.businessId, branch, at, [['Tost', 'Yiyecek', 1, 1_000]]);
      const ticket = await insert('pos_tickets', { account_id: A.accountId, business_id: A.businessId, branch_id: branch, number: n, status: 'PAID', opened_by_name: 'Kasa', sale_id: saleId, updated_at: new Date() });
      for (const [name, quantity, total] of picks) await insert('pos_ticket_lines', { account_id: A.accountId, ticket_id: ticket, name, product_key: `secenek:${name}`, tax_rate_bp: 0, unit_price: 0, quantity, total, kind: 'OPTION', group_name: 'Sos', added_by_name: 'Kasa', updated_at: new Date() });
    };
    await options(A.branchId, 1, '2026-10-05T12:00', [['Acılı', 3, 600], ['Peynirli', 1, 500]]);
    await options(kadikoy, 2, '2026-10-06T12:00', [['Peynirli', 4, 2_000]]);

    // Sadakat: iki şubede üç işlem; biri dönem dışında.
    const loyal = await insert('loyalty_members', { account_id: A.accountId, business_id: A.businessId, code: `U${randomUUID().slice(0, 7)}`, name: 'Müşteri Zeynep', consent_at: new Date(), created_by_name: 'Test', created_at: new Date(), updated_at: new Date() });
    const point = (kind: string, points: number, amount: number | null, branch: string, at: string) => insert('loyalty_transactions', { account_id: A.accountId, business_id: A.businessId, member_id: loyal, branch_id: branch, kind, points, amount, created_by_name: 'Test', created_at: utc(at) });
    await point('EARN', 10, 10_000, A.branchId, '2026-12-05T12:00');
    await point('REDEEM', -5, 500, A.branchId, '2026-12-06T12:00');
    await point('EARN', 7, 7_000, kadikoy, '2026-12-07T12:00');
    await point('EARN', 99, 99_000, kadikoy, '2026-11-07T12:00');

    // Menü önerisi (eylül): üç ürünün reçetesi ve maliyeti var, Cheesecake'in maliyeti bilinmiyor.
    const unit = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Hammadde' }).expect(201)).body.id;
    for (const [name, unitCost] of [['Latte', 1_000], ['Menemen', 8_000], ['Limonata', 1_000]] as const) {
      const productId = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name: `${name} malzemesi`, unitId: unit, type: 'RAW' }).expect(201)).body.id;
      await api().post(`/stock/products/${productId}/costs`).send({ unitId: unit, unitCost, effectiveDate: '2026-01-01' }).expect(201);
      await api().post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: `urun:${name}`, name, lines: [{ productId, quantity: 1, unitId: unit }], groups: [] }).expect(201);
    }
    const menu = await m('2026-09-10T12:00', [['Latte', 'İçecek', 20, 200_000], ['Menemen', 'Yiyecek', 15, 150_000], ['Limonata', 'İçecek', 2, 20_000], ['Cheesecake', 'Tatlı', 1, 10_000]]);
    await db.query("UPDATE sale_items SET product_key = 'urun:' || name, tax_rate_bp = 1000 WHERE sale_id = $1", [menu]);

    // Kasa: gece yarısını geçen çekim oturumunun gününe yazılır; giriş, silinen gider ve nakit gider sayılmaz.
    const drawer = await insert('pos_drawers', { account_id: A.accountId, branch_id: A.branchId });
    const [{ id: owner }] = (await db.query('SELECT id FROM memberships WHERE account_id = $1 ORDER BY created_at LIMIT 1', [A.accountId])).rows;
    const session = await insert('pos_drawer_sessions', { account_id: A.accountId, branch_id: A.branchId, drawer_id: drawer, terminal_id: randomUUID(), business_date: '2026-11-30', cashier_id: owner, cashier: 'Test', opened_by: 'Test', opening: 0, opened_at: utc('2026-11-30T09:00'), closed_at: utc('2026-12-01T01:00') });
    const move = (branch: string, kind: string, amount: number, at: string, sessionId: string | null = null) => insert('pos_cash_movements', { account_id: A.accountId, branch_id: branch, member_id: owner, actor: 'Test', kind, amount, created_at: utc(at), session_id: sessionId, reason: 'Elden verildi' });
    await move(A.branchId, 'OUT', 7_000, '2026-12-01T00:30', session);
    await move(A.branchId, 'OUT', 3_000, '2026-12-10T12:00');
    await move(A.branchId, 'OUT', 1_500, '2026-12-16T12:00');
    await move(A.branchId, 'DROP', 25_000, '2026-12-16T18:00');
    await move(A.branchId, 'IN', 90_000, '2026-12-16T18:30');
    await move(kadikoy, 'DROP', 11_000, '2026-12-17T18:00');
    const category = await insert('expense_categories', { account_id: A.accountId, business_id: A.businessId, name: 'Malzeme', updated_at: new Date() });
    const spend = (branch: string, amount: number, method: string, deleted: Date | null = null) => insert('expenses', { account_id: A.accountId, business_id: A.businessId, branch_id: branch, category_id: category, business_date: '2026-12-16', amount, payment_method: method, created_by_name: 'Test', updated_at: new Date(), deleted_at: deleted });
    await spend(A.branchId, 4_000, 'CASH_REGISTER');
    await spend(A.branchId, 60_000, 'CASH_REGISTER', new Date());
    await spend(A.branchId, 8_000, 'CASH');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('şubeler grubu', () => {
    const start = async (token = A.token, account = A) => await panel('/ai', {}, token, account);

    it('birden çok şubesi olan hesapta hazır sorularda "Şubeler" grubu gelir', async () => {
      const o = await start();
      expect(o.manyBranches).toBe(true);
      expect(o.categories).toContainEqual({ key: 'BRANCHES', label: 'Şubeler' });
      expect(o.categories.map((c: any) => c.key)).toEqual(['SALES', 'BRANCHES', 'FINANCE', 'STAFF', 'OPERATIONS']);
      const group = o.presets.filter((p: any) => p.category === 'BRANCHES');
      expect(group.map((p: any) => p.key)).toContain('branch_change');
      for (const p of group) expect(p.categoryLabel).toBe('Şubeler');
    });

    it('tek şubelide ve yalnız bir şubede asistan kullanan kişide gelmez', async () => {
      for (const o of [await start(B.token, B), await start(narrow)]) {
        expect(o.manyBranches).toBe(false);
        expect(o.categories.map((c: any) => c.key)).toEqual(['SALES', 'FINANCE', 'STAFF', 'OPERATIONS']);
        expect(o.presets.filter((p: any) => p.category === 'BRANCHES')).toEqual([]);
        expect(o.presets.find((p: any) => p.key === 'branch_change')).toMatchObject({ category: 'SALES', categoryLabel: 'Satış ve ürünler' });
      }
    });

    it('arşivdeki şube sayılmaz; grup kalan şubeye göre kapanır', async () => {
      const x = await signup(app, 'Arşivli Hesap');
      await api(x.token, x).put('/modules/AI').send({ enabled: true }).expect(200);
      const second = (await api(x.token, x).post('/branches').send({ businessId: x.businessId, name: 'İkinci' }).expect(201)).body.id;
      expect((await start(x.token, x)).categories.map((c: any) => c.key)).toContain('BRANCHES');
      await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [second]);
      expect((await start(x.token, x)).categories.map((c: any) => c.key)).not.toContain('BRANCHES');
    });
  });

  describe('şube soruları şube raporuyla aynıdır', () => {
    const branches = async (range: Record<string, string>, token?: string) => (await panel('/sales-reports/branches', range, token)).rows as any[];
    const named = (r: any) => `${r.business} · ${r.branch}`;
    const QUESTIONS = ['branch_top_products', 'branch_basket', 'branch_no_sales', 'branch_list'];

    it('başlangıçta yalnız çok şubelide görünür; tek şubelide yazılınca yanıtlanır', async () => {
      const of = async (token?: string, account?: SignedUp) => (await panel('/ai', {}, token, account)).presets.filter((p: any) => QUESTIONS.includes(p.key));
      const many = await of();
      expect(many.map((p: any) => p.key)).toEqual(QUESTIONS);
      expect(new Set(many.map((p: any) => p.category))).toEqual(new Set(['BRANCHES']));
      expect(await of(B.token, B)).toEqual([]);
      expect(await of(narrow)).toEqual([]);
      const next = await ask('Şube ciroları önceki döneme göre nasıl değişti?', narrow);
      expect((next.suggestions ?? []).filter((s: any) => QUESTIONS.includes(s.key))).toEqual([]);
      expect((await ask('Şube ciroları önceki döneme göre nasıl değişti?')).suggestions.map((s: any) => s.key)).toContain('branch_basket');
    });

    it('şubelerin en çok satan ürünleri satış sayıları raporundan gelir', async () => {
      const a = await ask('Bu ay şubelerin en çok satan ürünleri hangileri?');
      expect(a.intent).toBe('branch_top_products');
      const rows: unknown[] = [];
      for (const r of await branches(DECEMBER)) {
        if (!r.receipts) continue;
        const items = (await panel('/sales-reports/sell-counts', { ...DECEMBER, groupBy: 'product', branchId: r._link.params.branchId })).rows;
        rows.push(...items.sort((x: any, y: any) => y.quantity - x.quantity || y.revenue - x.revenue).slice(0, 3).map((x: any) => [named(r), x.label, x.quantity, tl(x.revenue)]));
      }
      expect(a.table.rows).toEqual(rows);
      expect(a.table.rows).toHaveLength(5);
      expect(a.table.rows[0]).toEqual([expect.stringContaining('Merkez'), 'Çay', 18, tl(36_000)]);
      expect(a.table.rows).toContainEqual([expect.stringContaining('Kadıköy'), 'Kahve', 5, tl(50_000)]);
      expect(JSON.stringify(a.table)).not.toContain('Lahmacun');
      const one = await ask('Kadıköy şubesinde en çok satan ürünler şubelere göre');
      expect(one.table.rows.every((r: string[]) => r[0].includes('Kadıköy'))).toBe(true);
    });

    it('ortalama hesap iki dönemin şube raporuyla karşılaştırılır', async () => {
      const a = await ask('Şubelerin ortalama hesabı önceki döneme göre nasıl değişti?');
      expect(a.intent).toBe('branch_basket');
      const [now, before] = [await panel('/sales-reports/branches', DECEMBER), await panel('/sales-reports/branches', NOVEMBER)];
      const avg = (r: any, name: string) => r.rows.find((x: any) => x.branch === name);
      expect(before.totals.avgBasket).toBe(40_000);
      const [m, k] = [avg(now, 'Merkez'), avg(now, 'Kadıköy')];
      expect(a.table.rows).toContainEqual([named(m), tl(m.avgBasket), tl(40_000), expect.stringMatching(/^-\d+(,\d)?%$/), 4]);
      expect(a.table.rows).toContainEqual([named(k), tl(k.avgBasket), 'Satış yok', '—', 2]);
      expect(a.table.rows).toHaveLength(2);
      expect(a.content).toContain(`Ortalama hesap ${tl(now.totals.avgBasket)}`);
      expect(a.content).toContain('1 Kasım 2026 – 21 Kasım 2026');
    });

    it('satışı olmayan şube bugün, dün ve ay için söylenir', async () => {
      const today = await ask('Bugün satış yapmayan şubeler hangileri?');
      expect(today.intent).toBe('branch_no_sales');
      expect(today.table.rows).toEqual([[expect.stringContaining('Kadıköy'), '20 Aralık 2026'], [expect.stringContaining('Moda'), 'Önceki 60 günde yok']]);
      expect((await branches(TODAY)).filter((r) => !r.receipts).map((r) => r.branch).sort()).toEqual(['Kadıköy', 'Moda']);
      const month = await ask('Bu ay satış yapmayan şubeler');
      expect(month.table.rows.map((r: string[]) => r[0])).toEqual([expect.stringContaining('Moda')]);
      expect((await ask('Mart ayında satış yapmayan şubeler')).content).toContain('hiçbirinde kapanan satış fişi yok');
      expect((await ask('Bu ay satış yapmayan şubeler', narrow)).content).toContain('satışı olmayan şube yok');
    });

    it('şube listesi satışı olmayan şubeyi de sayar', async () => {
      const a = await ask('Şubelerimin listesi ve bu ayki ciroları nedir?');
      expect(a.intent).toBe('branch_list');
      const r = await panel('/sales-reports/branches', DECEMBER);
      expect(a.table.rows).toEqual(r.rows.map((x: any) => [named(x), x.receipts ? tl(x.net) : 'Satış yok', x.receipts, pct(x.share)]));
      expect(a.table.rows).toHaveLength(3);
      expect(a.content).toContain(`3 şube. Toplam net ciro ${tl(r.totals.net)}, 6 fiş`);
    });

    it('dört soru da yalnız izinli şubeleri kapsar; izinsiz kişi ve başka hesap yanıt almaz', async () => {
      for (const key of QUESTIONS) {
        const question = (await panel('/ai')).presets.find((p: any) => p.key === key).question;
        const own = await ask({ tool: key, text: question }, narrow);
        expect([key, JSON.stringify(own).match(/Kadıköy|Moda|Kahve \(5/)]).toEqual([key, null]);
        expect(own.content).toContain('Merkez');
        const none = await ask({ tool: key, text: question }, bare);
        expect([key, none.table ?? null, none.sources]).toEqual([key, null, []]);
        expect(JSON.stringify(await ask({ tool: key, text: question }, B.token, B))).not.toMatch(/Hazır Soru|Kadıköy|Moda/);
        await as(app, B.token, A.accountId).post('/ai/ask').send({ tool: key, text: question }).expect(403);
        expect((await ask({ tool: key, text: `${question} Beşiktaş şubesi` })).content).toContain('bulamadım');
      }
      const list = await ask('Şube listesi', narrow);
      expect(list.table.rows).toEqual([[expect.stringContaining('Merkez'), tl((await branches({ ...DECEMBER, branchId: A.branchId }))[0].net), 4, '%100']]);
    });
  });

  describe('satış ve ürün soruları', () => {
    it('gün gün satış gün defteriyle aynıdır', async () => {
      const a = await ask('Son 7 gün gün gün satış');
      expect(a.intent).toBe('daily_sales');
      const r = await panel('/sales-reports/ledger', SEVEN);
      expect(a.table.rows).toHaveLength(7);
      const day = (d: string) => `${Number(d.slice(8))} Aralık 2026`;
      for (const x of r.rows.filter((y: any) => y.receipts)) expect(a.table.rows).toContainEqual([day(x.day), tl(x.net), x.receipts, tl(x.returns), tl(x.discount)]);
      expect(a.table.rows[0]).toEqual(['15 Aralık 2026', tl(45_000), 1, tl(0), tl(5_000)]);
      expect(a.table.rows[1]).toEqual(['16 Aralık 2026', 'Satış yok', 0, '—', '—']);
      expect(a.content).toContain(`Net ciro ${tl(r.totals.net)}, ${r.totals.receipts} fiş`);
      expect(a.content).toContain('En yüksek gün 15 Aralık 2026');
      const own = await ask('Son 7 gün gün gün satış', narrow);
      expect(own.content).toContain(tl((await panel('/sales-reports/ledger', { ...SEVEN, branchId: A.branchId })).totals.net));
      expect((await ask('Bu yıl gün gün satış')).content).toContain('en fazla 92 günlük');
    });

    it('ciro farkının nedeni panelin "Ciro neden değişti?" hesabıyla aynıdır', async () => {
      const a = await ask('Ciro neden değişti?');
      expect(a.intent).toBe('revenue_why');
      const w = await panel('/sales/why', { ...SEVEN, compare: 'week' });
      const r = w.result;
      const plus = (n: number) => (n > 0 ? '+' : '') + tl(n);
      expect(r.diff).toBe(r.split.receipts + r.split.basket + r.split.returns);
      expect(a.content).toContain(`Son 7 gün (15 Aralık 2026 – 21 Aralık 2026): Net ciro ${tl(r.after.net)}. Karşılaştırılan dönemde (8 Aralık 2026 – 14 Aralık 2026, aynı saate kadar) ${tl(r.before.net)} idi, ${tl(r.diff)} arttı`);
      expect(a.content).toContain(`Fiş sayısı ${r.before.receipts} iken ${r.after.receipts} oldu; ciroya etkisi ${plus(r.split.receipts)}.`);
      expect(a.table.columns).toEqual(['Neden', 'Önce', 'Şimdi', 'Fark']);
      const top = r.products.items.find((x: any) => x.diff > 0);
      expect(a.content).toContain(`En çok artan ürün ${top.name} (${plus(top.diff)}).`);
      expect(a.table.rows).toContainEqual([`Ürün: ${top.name}`, tl(top.before), tl(top.after), plus(top.diff)]);
      expect(a.table.rows).toContainEqual(['Şube: Kadıköy', tl(0), tl(52_000), plus(52_000)]);
      expect(a.sources).toHaveLength(1);
      // Aylık soru geçen ayın aynı günleriyle; toplamlar şube raporundaki gibidir.
      const month = await ask('Bu ay ciro neden arttı?');
      const [now, before] = [await panel('/sales-reports/branches', DECEMBER), await panel('/sales-reports/branches', NOVEMBER)];
      expect(month.content).toContain(`Net ciro ${tl(now.totals.net)}. Karşılaştırılan dönemde (1 Kasım 2026 – 21 Kasım 2026, aynı saate kadar) ${tl(before.totals.net)} idi`);
      // Yalnız izinli şube; adı yazılan şube de süzülür.
      const own = await ask('Ciro neden değişti?', narrow);
      expect(own.content).not.toContain('şube Kadıköy');
      expect(JSON.stringify(own.table)).not.toContain('Kadıköy');
      expect((await ask("Kadıköy'ün cirosu neden arttı")).content).toContain(`Net ciro ${tl(52_000)}. Karşılaştırılan dönemde (8 Aralık 2026 – 14 Aralık 2026, aynı saate kadar) satış olmadığı için`);
      expect((await ask('Ciro neden değişti?', bare)).table ?? null).toBeNull();
    });

    it('ciro yanıtının ardından yazılan kısa "neden" aynı dönem ve şubeyle, kredisiz yanıtlanır', async () => {
      const first = (await api().post('/ai/ask').send({ text: 'Kadıköy geçen hafta ciro ne kadar?' }).expect(200)).body;
      const conversationId = first.conversation?.id ?? first.conversationId;
      expect(conversationId).toBeTruthy();
      const next = (await api().post('/ai/ask').send({ text: 'Peki neden arttı?', conversationId }).expect(200)).body;
      expect(next.credits).toBe(0);
      const a = next.messages.at(-1);
      expect(a.intent).toBe('revenue_why');
      expect(a.content).toContain('Kadıköy');
      expect(a.content).toContain('Geçen hafta (14 Aralık 2026 – 20 Aralık 2026)');
      // Önceki yanıt ciro değilse kısa soru bu hesaba gitmez.
      const other = (await api().post('/ai/ask').send({ text: 'Bugün satış yapmayan şubeler hangileri?' }).expect(200)).body;
      const free = await api().post('/ai/ask').send({ text: 'neden?', conversationId: other.conversation?.id ?? other.conversationId });
      expect(free.body.messages?.at(-1)?.intent).not.toBe('revenue_why');
    });

    it('geçen haftanın en çok satanları satış sayıları raporundadır', async () => {
      const a = await ask('geçen hafta en çok satan');
      expect(a.intent).toBe('top_products');
      const r = await panel('/sales-reports/sell-counts', { ...LAST_WEEK, groupBy: 'product' });
      const rows = r.rows.sort((x: any, y: any) => y.quantity - x.quantity).map((x: any) => [x.label, x.quantity, tl(x.revenue), pct(x.share)]);
      expect(a.table.rows).toEqual(rows);
      expect(rows.map((x: unknown[]) => x.slice(0, 2))).toEqual([['Çay', 18], ['Kahve', 5], ['Tost', 3]]);
      expect(a.content).toContain('Geçen hafta (14 Aralık 2026 – 20 Aralık 2026)');
      const one = await ask('Kadıköy geçen hafta en çok satan ürünler');
      expect(one.table.rows.map((x: unknown[]) => x.slice(0, 2))).toEqual([['Kahve', 5], ['Çay', 2]]);
      expect((await ask('Bugün en çok ne sattık?')).intent).toBe('top_products_today');
    });
  });

  describe('gelir ve gider soruları', () => {
    it('indirim toplamı ve dağılımı İndirimler raporuyla aynıdır', async () => {
      for (const [text, range, token] of [['Bu ay ne kadar indirim yapıldı, hangi indirimler kullanıldı?', DECEMBER, A.token], ['Geçen hafta ne kadar indirim yaptık', LAST_WEEK, A.token], ['Bu ayki indirimler', { ...DECEMBER, branchId: A.branchId }, narrow]] as const) {
        const a = await ask(text, token);
        expect(a.intent).toBe('discounts');
        const [names, reasons] = [await panel('/sales-reports/discounts', { ...range, groupBy: 'name' }), await panel('/sales-reports/discounts', { ...range, groupBy: 'reason' })];
        const row = (kind: string) => (x: any) => [kind, x.label, x.receipts, tl(x.discount), pct(x.share)];
        expect(a.table.rows).toEqual([...names.rows.map(row('İndirim adı')), ...reasons.rows.map(row('Neden'))]);
        expect(a.content).toContain(`İndirim toplamı ${tl(names.totals.discount)}, ${names.totals.receipts} fişte`);
      }
      expect((await ask('Bu ayki indirimler')).content).toContain(`İndirim toplamı ${tl(7_000)}, 2 fişte`);
      expect((await ask('Kasım ayında indirim toplamı')).content).toContain('indirimli fiş yok');
    });

    it('kasadan çıkan para kasa hareketleri ve kasa giderleriyle aynıdır', async () => {
      const a = await ask('Bu ay kasadan ne kadar para çıktı?');
      expect(a.intent).toBe('cash_out');
      const moves = async (id: string) => (await panel(`/pos-admin/drawers/${id}`, { from: '2026-12-02T00:00', to: '2026-12-21T23:59' })).timeline as { kind: string; amount: number }[];
      const sum = (rows: { kind: string; amount: number }[], kind: string) => rows.filter((r) => r.kind === kind).reduce((x, r) => x + r.amount, 0);
      const [merkez, other] = [await moves(A.branchId), await moves(kadikoy)];
      expect([sum(merkez, 'OUT'), sum(merkez, 'DROP'), sum(other, 'DROP')]).toEqual([4_500, 25_000, 11_000]);
      expect(a.table.rows).toEqual([
        [expect.stringContaining('Merkez'), 'Ara çekim', 1, tl(25_000)], [expect.stringContaining('Kadıköy'), 'Ara çekim', 1, tl(11_000)],
        [expect.stringContaining('Merkez'), 'Para çıkışı', 2, tl(4_500)], [expect.stringContaining('Merkez'), 'Kasadan ödenen gider', 1, tl(4_000)],
      ]);
      expect(a.content).toContain(`Kasadan çıkan para ${tl(44_500)}`);
      expect(JSON.stringify(a)).not.toContain('Elden verildi');
      expect((await ask('Kasım ayında kasadan çıkan para')).content).toContain(`Kasadan çıkan para ${tl(7_000)}`);
      const own = await ask('Bu ay kasadan ne kadar para çıktı?', narrow);
      expect(own.content).toContain(`Kasadan çıkan para ${tl(33_500)}`);
      expect(JSON.stringify(own)).not.toContain('Kadıköy');
      expect((await ask('Dün kasadan para çıkışı')).content).toContain('kasadan para çıkışı kaydı yok');
      expect((await ask('Bu ay kasadan ne kadar para çıktı?', bare)).table ?? null).toBeNull();
    });
  });

  describe('personel soruları', () => {
    it('kişinin sattığı ürünler satış sayıları raporuyla aynıdır', async () => {
      const ref = encodeURIComponent('n:Ali Yılmaz');
      for (const [text, range, token] of [['Ali hangi ürünleri sattı', DECEMBER, A.token], ['Geçen hafta Ali ne sattı?', LAST_WEEK, A.token], ["Ali'nin bu ay sattığı ürünler", { ...DECEMBER, branchId: A.branchId }, narrow]] as const) {
        const a = await ask(text, token);
        expect(a.intent).toBe('staff_products');
        const r = await panel('/sales-reports/sell-counts', { ...range, groupBy: 'product', staffs: ref });
        const rows = r.rows.sort((x: any, y: any) => y.quantity - x.quantity).map((x: any) => ['Ali Yılmaz', x.label, x.quantity, tl(x.revenue)]);
        expect(a.table.rows).toEqual(rows);
        expect(a.content).toContain(tl(r.totals.revenue));
        expect(a.content).not.toContain('Yılmaz');
      }
      expect((await ask('Ali hangi ürünleri sattı')).table.rows).toContainEqual(['Ali Yılmaz', 'Kahve', 1, tl(10_000)]);
      expect(JSON.stringify((await ask('Ali hangi ürünleri sattı', narrow)).table)).not.toContain('Kahve');
      expect(JSON.stringify((await ask('Ali hangi ürünleri sattı')).table)).not.toContain('Lahmacun');
    });

    it('adı belirsiz ya da kayıtta olmayan kişi için rakam verilmez; görülmeyen şubedeki ad açılmaz', async () => {
      const many = await ask('Ayşe hangi ürünleri sattı');
      expect([many.table ?? null, many.content.includes('birden fazla kişi')]).toEqual([null, true]);
      expect((await ask('Ayşe Kara hangi ürünleri sattı')).table.rows).toEqual([['Ayşe Kara', 'Çay', 6, tl(12_000)]]);
      const none = await ask('Veli hangi ürünleri sattı');
      expect([none.table ?? null, none.content.includes('bulamadım')]).toEqual([null, true]);
      const hidden = await ask('Ali geçen hafta Kadıköy şubesinde hangi ürünleri sattı', narrow);
      expect(hidden.table ?? null).toBeNull();
      expect((await ask('Ali hangi ürünleri sattı', bare)).table ?? null).toBeNull();
      expect((await ask('Ali hangi ürünleri sattı', B.token, B)).table ?? null).toBeNull();
    });

    it('ad yazılmazsa kişilerin en çok sattıkları personel dağılımı raporundan gelir', async () => {
      const a = await ask('Bu ay hangi personel hangi ürünleri sattı?');
      const r = await panel('/sales-reports/staff-matrix', { ...DECEMBER, groupBy: 'product', measure: 'quantity' });
      expect(Object.fromEntries(a.table.rows.map((x: any[]) => [x[0], x[2]]))).toEqual(Object.fromEntries(r.rows.map((x: any) => [x.staff, x.total])));
      expect(a.table.rows[0]).toEqual(['Ali Yılmaz', 'Çay (14), Tost (8), Kahve (1)', 23]);
    });

    it('çalışılan saat çalışma saatleri raporuyla aynıdır ve izin denetlenir', async () => {
      const a = await ask('Bu hafta kim kaç saat çalıştı?');
      expect(a.intent).toBe('staff_hours');
      const r = await panel('/reports/working-hours', TODAY);
      expect(r.rows.map((x: any) => [x.personName, x.activeMinutes])).toEqual([['Ali Yılmaz', 390], ['Ayşe Demir', 180]]);
      expect(a.table.rows.map((x: string[]) => x.slice(0, 3))).toEqual([['Ali Yılmaz', 1, '6 saat 30 dk'], ['Ayşe Demir', 1, '3 saat']]);
      // Bölüm seçilince rapor bölünür, asistanın toplamı değişmez.
      const mutfak = (await api().post('/departments').send({ businessId: A.businessId, name: 'Mutfak' }).expect(201)).body.id;
      const [first] = (await db.query(`SELECT id FROM attendance_records WHERE account_id = $1 AND clock_in_at >= '2026-12-21' ORDER BY clock_in_at LIMIT 1`, [A.accountId])).rows;
      await db.query('UPDATE attendance_records SET department_id = $2 WHERE id = $1', [first.id, mutfak]);
      const split = await panel('/reports/working-hours', TODAY);
      expect(split.departments.map((d: any) => [d.departmentName, d.activeMinutes])).toEqual([['Mutfak', 390], [null, 180]]);
      expect((await ask('Bu hafta kim kaç saat çalıştı?')).table).toEqual(a.table);
      const own = await ask('Bu hafta kim kaç saat çalıştı?', narrow);
      expect(own.table.rows.map((x: string[]) => x[0])).toEqual(['Ali Yılmaz']);
      expect((await ask('Ali son 7 gün kaç saat çalıştı')).table.rows).toEqual([['Ali Yılmaz', 2, '14 saat 30 dk', expect.any(String), expect.any(String), expect.any(String)]]);
      expect((await ask('Bu hafta kim kaç saat çalıştı?', bare)).table ?? null).toBeNull();
      const sales = (await member('Yalnız Satış', [{ permission: 'AI_USE', scope: 'BRANCH' }, { permission: 'SALES_VIEW', scope: 'BRANCH' }], A.branchId)).token;
      expect((await ask('Bu hafta kim kaç saat çalıştı?', sales)).table ?? null).toBeNull();
    });
  });

  describe('operasyon soruları', () => {
    it('iptal yanıtı iptal edilen, silinen ve zayi ürünlerin adını sayar', async () => {
      const a = await ask('Bu ay kaç fiş iptal edildi?');
      expect(a.intent).toBe('cancellations');
      const r = await panel('/sales-reports/items', { ...DECEMBER, state: 'cancelled' });
      expect(r.rows.map((x: any) => [x.name, x.quantity])).toEqual([['Lahmacun', 7]]);
      expect(a.content).toContain('İptal edilen fişlerdeki ürünler: Lahmacun (7).');
      const removed = await panel('/sales-reports/removed', { ...DECEMBER, groupBy: 'product' });
      expect(a.content).toContain(`Ürünler: ${removed.rows.map((x: any) => `${x.label} (${x.quantity})`).join(', ')}.`);
      expect(removed.rows.map((x: any) => x.label).sort()).toEqual(['Tost', 'Çay']);
      const other = await ask('Kadıköy şubesinde bu ay iptaller');
      expect(other.content).not.toMatch(/Lahmacun|Tost/);
    });

    it('haftalık sapma yedi günü tek yanıtta, gün defteriyle aynı sayılarla toplar', async () => {
      const a = await ask('Bu haftanın dikkat isteyen sapmaları neler?');
      expect(a.intent).toBe('weekly_deviations');
      const [now, before] = [await panel('/sales-reports/ledger', SEVEN), await panel('/sales-reports/ledger', { from: '2026-12-08', to: '2026-12-14' })];
      expect(a.table.rows).toHaveLength(7);
      expect(a.table.rows[0]).toEqual(['15 Aralık 2026', tl(45_000), tl(54_000), '-16,7%', tl(0), tl(5_000), tl(0)]);
      expect(a.table.rows[3][4]).toBe(tl(70_000));
      expect(a.content).toContain(`Net ciro ${tl(now.totals.net)} (önceki hafta ${tl(before.totals.net)}`);
      expect(a.content).toContain(`iptal ${tl(now.totals.cancelled)} (önceki hafta ${tl(0)})`);
      expect(a.content).toContain(`silinen ürün ${tl(now.totals.removed + now.totals.waste)}`);
      expect(a.content).toContain('3 günde net ciro önceki haftanın aynı gününden');
      expect(a.content).not.toContain('21 Aralık 2026 2');
      const own = await ask('Haftalık sapmalar', narrow);
      expect(own.content).toContain(tl((await panel('/sales-reports/ledger', { ...SEVEN, branchId: A.branchId })).totals.net));
      expect((await ask('Haftalık sapmalar', bare)).table ?? null).toBeNull();
    });
  });

  describe('veri alanları raporlarıyla aynı sayıyı verir', () => {
    const AREAS = ['daily_sales', 'option_sales', 'delivery_sales', 'table_history', 'discounts', 'customer_transactions'];

    it('altı alanın her biri hazır sorudur, izinsiz kişiye ve başka hesaba kapalıdır', async () => {
      const presets = (await panel('/ai')).presets as { key: string; question: string }[];
      for (const key of AREAS) {
        const p = presets.find((x) => x.key === key)!;
        expect([key, !!p]).toEqual([key, true]);
        const none = await ask({ tool: key, text: p.question }, bare);
        expect([key, none.table ?? null, none.sources]).toEqual([key, null, []]);
        expect([key, (await ask({ tool: key, text: p.question }, B.token, B)).table ?? null]).toEqual([key, null]);
      }
      expect((await panel('/ai', {}, bare)).presets.filter((x: any) => AREAS.includes(x.key))).toEqual([]);
    });

    it('ürün seçenekleri', async () => {
      const range = { from: '2026-10-01', to: '2026-10-31' };
      for (const [token, extra] of [[A.token, {}], [narrow, { branchId: A.branchId }]] as const) {
        const a = await ask('Ekim ayında en çok seçilen seçenekler', token);
        expect(a.intent).toBe('option_sales');
        const r = await panel('/sales-reports/option-sales', { ...range, ...extra });
        expect(a.table.rows).toEqual(r.rows.sort((x: any, y: any) => y.quantity - x.quantity).map((x: any) => [x.group, x.option, x.quantity, pct(x.share), tl(x.extra)]));
        expect(a.content).toContain(`Toplam ${r.totals.quantity} seçim, seçeneklerden ek ciro ${tl(r.totals.extra)}`);
      }
      expect((await ask('Ekim ayında en çok seçilen seçenekler')).table.rows[0]).toEqual(['Sos', 'Peynirli', 5, expect.any(String), tl(2_500)]);
    });

    it('paket servis', async () => {
      const a = await ask('Bu ay paket servis satışları nasıl?');
      const r = await panel('/sales-reports/channels', DECEMBER);
      const own = r.rows.find((x: any) => x.label === 'Paket · komisyonsuz');
      expect([own.net, own.receipts]).toEqual([12_000, 1]);
      expect(a.content).toContain(`Paket servis cirosu ${tl(own.net)}, 1 fiş; cironun ${pct(own.share)} kadarı`);
      expect(a.table.rows).toEqual([['Telefon', 'Komisyonsuz', 1, tl(12_000), tl(0), tl(12_000)]]);
      expect((await ask('Kadıköy bu ay paket servis')).content).toContain('paket servis satışı yok');
      // Yanıt ve kanal adları çevrilince de rakam aynıdır; yalnız sayının yazımı dile uyar.
      const share = (locale: string) => `${own.share.toLocaleString(locale)}%`;
      const said = { en: `Delivery revenue 120.00 TL, receipts: 1; ${share('en-GB')} of revenue`, de: `Lieferumsatz 120,00 TL, Belege: 1; ${share('de-DE')} des Umsatzes` };
      for (const [lang, text] of Object.entries(said)) {
        const res = await api(A.token, A).post('/ai/ask').set('Accept-Language', lang).send({ text: 'Bu ay paket servis satışları nasıl?' }).expect(200);
        expect(res.body.messages[1].content).toContain(text);
      }
    });

    it('masa geçmişi', async () => {
      for (const [token, extra, tables] of [[A.token, {}, ['Salon 2', 'Bahçe 1']], [narrow, { branchId: A.branchId }, ['Bahçe 1']]] as const) {
        const a = await ask('Bu ay masaların adisyon geçmişi nasıl?', token);
        const r = await panel('/sales-reports/table-history', { ...DECEMBER, ...extra });
        expect(a.table.rows.map((x: string[]) => x[0])).toEqual(tables);
        expect(a.table.rows.map((x: string[]) => x[5])).toEqual(r.rows.map((x: any) => tl(x.total)));
        expect(a.content).toContain(`${r.count} masalı adisyon; kapanan ${r.count}, ciro ${tl(r.totals.total)}, ${r.totals.guests} kişi`);
      }
      expect((await ask('Masa geçmişi')).table.rows[0]).toEqual(['Salon 2', 'Kadıköy', '17 Aralık 2026 13:00', '30 dk', 2, tl(38_000), expect.any(String)]);
    });

    it('müşteri işlemleri; ad yalnız tabloda', async () => {
      const a = await ask('Bu ay müşterilerin sadakat işlemleri neler?');
      expect(a.intent).toBe('customer_transactions');
      const r = await panel('/loyalty/transactions', { businessId: A.businessId, ...DECEMBER });
      expect(a.table.rows.map((x: any[]) => [x[1], x[3]])).toEqual(r.items.map((x: any) => [x.memberName, x.points]));
      expect(a.content).toContain(`${r.total} sadakat işlemi: 2 kazanım, 1 kullanım`);
      expect(a.content).not.toContain('Zeynep');
      expect(a.table.rows[0][0]).toContain('7 Aralık 2026');
      const own = await ask('Bu ay müşterilerin sadakat işlemleri neler?', narrow);
      expect(own.content).toContain('2 sadakat işlemi: 1 kazanım, 1 kullanım');
      expect(JSON.stringify(own.table)).not.toContain('Kadıköy');
    });
  });

  describe('menü önerileri', () => {
    const SEPTEMBER = { from: '2026-09-01', to: '2026-09-30' };

    it('az satan ve düşük marjlı ürün gerekçesi ve raporun sayılarıyla döner; maliyeti bilinmeyen marj önerisine girmez', async () => {
      const a = await ask('Eylül ayında menü önerileri');
      expect(a.intent).toBe('menu_suggestions');
      const r = await panel('/sales-reports/sell-counts', { ...SEPTEMBER, groupBy: 'product', cost: 'yes' });
      const row = (label: string) => r.rows.find((x: any) => x.label === label);
      expect([row('Menemen')._costState, row('Cheesecake')._costState, row('Cheesecake').margin]).toEqual(['FULL', 'NONE', null]);
      expect(a.table.rows).toEqual([
        ['Menemen', `Marjı düşük: ${pct(row('Menemen').margin)}, menü ortalaması ${pct(r.totals.margin)}`, 'Fiyatını ya da reçetesini gözden geçirin', 15, tl(150_000), pct(row('Menemen').margin)],
        ['Cheesecake', 'Az satıyor: 1 adet, ürün başına ortalama 9,5', 'Öne çıkarın ya da menüdeki yerini gözden geçirin', 1, tl(10_000), 'Bilinmiyor'],
        ['Limonata', 'Az satıyor: 2 adet, ürün başına ortalama 9,5', 'Öne çıkarın ya da menüdeki yerini gözden geçirin', 2, tl(20_000), pct(row('Limonata').margin)],
      ]);
      expect(a.content).toContain('3 ürün için öneri var: 2 az satan, 1 düşük marjlı.');
      expect(a.content).toContain('Maliyeti tam bilinmeyen 1 ürün marj önerisine girmedi.');
    });

    it('stok yetkisi olmayana maliyet ve marj verilmez, yalnız satışa bakan öneri gelir', async () => {
      const a = await ask('Eylül ayında menü önerileri', narrow);
      expect(a.table.rows.map((x: any[]) => [x[0], x[5]])).toEqual([['Cheesecake', 'Bilinmiyor'], ['Limonata', 'Bilinmiyor']]);
      expect(a.content).toContain('stok değerini görme yetkisi gerekir');
      expect(JSON.stringify(a)).not.toContain('Marjı düşük');
      expect((await ask('Eylül ayında menü önerileri', bare)).table ?? null).toBeNull();
      expect((await ask('Kadıköy Eylül ayında menü önerileri')).content).toContain('öneri çıkarılamıyor');
    });
  });

  describe('mobil uygulama, personel dağılımı ve satın alan kişi', () => {
    let C: SignedUp;
    let second: string;
    let oneBranch: string;
    let noSales: string;
    const askC = (body: string | Record<string, unknown>, token = C.token) => ask(body, token, C);
    const KEYS = ['app_usage', 'app_payments', 'app_products', 'staff_demographics', 'staff_purchases'];

    beforeAll(async () => {
      C = await signup(app, 'Uygulamalı Kafe');
      for (const m of ['AI', 'STOCK', 'POS', 'LOYALTY']) await api(C.token, C).put(`/modules/${m}`).send({ enabled: true }).expect(200);
      second = (await api(C.token, C).post('/branches').send({ businessId: C.businessId, name: 'Sahil' }).expect(201)).body.id;
      const ai = { permission: 'AI_USE', scope: 'ACCOUNT' };
      const rights = ['SALES_VIEW', 'LOYALTY_MANAGE', 'STOCK_VIEW', 'PERSONNEL_VIEW'];
      oneBranch = (await member('Tek Şube Müdürü', [ai, ...rights.map((permission) => ({ permission, scope: 'BRANCH' }))], C.branchId, C)).token;
      noSales = (await member('İnsan Kaynakları', [ai, { permission: 'PERSONNEL_VIEW', scope: 'ACCOUNT' }], C.branchId, C)).token;
      for (const [name, branch] of [['Kasa Görevlisi', C.branchId], ['Sahil Görevlisi', second]] as const) await member(name, [{ permission: 'SHIFT_VIEW', scope: 'OWN' }], branch, C);

      const own = { account_id: C.accountId, business_id: C.businessId };
      const person = (name: string) => insert('loyalty_members', { ...own, code: `U${randomUUID().slice(0, 7)}`, name, consent_at: new Date(), created_by_name: 'Test', created_at: new Date(), updated_at: new Date() });
      const [zeynep, mert] = [await person('Müşteri Zeynep'), await person('Müşteri Mert')];
      for (const [member_id, day] of [[zeynep, '2026-11-20'], [zeynep, '2026-12-03'], [zeynep, '2026-12-10'], [mert, '2026-12-10']] as const)
        await db.query('INSERT INTO mobile_activity_days (account_id, business_id, member_id, day) VALUES ($1, $2, $3, $4)', [C.accountId, C.businessId, member_id, day]);
      let number = 0;
      const order = async (memberId: string, branch: string, at: string, items: Item[], back?: Item[]) => {
        const total = items.reduce((a, i) => a + i[3], 0);
        const saleId = await sale(C, C.businessId, branch, at, items);
        const ticket = await insert('pos_tickets', { ...own, branch_id: branch, number: ++number, status: 'PAID', opened_by_name: 'Uygulama', sale_id: saleId, total, updated_at: new Date() });
        // Aynı adisyondaki iki sipariş ürünleri iki kez saydırmaz.
        for (let i = 0; i < 2; i++) await insert('mobile_orders', { ...own, branch_id: branch, member_id: memberId, ticket_id: ticket, kind: 'PICKUP', delivery_id: randomUUID(), client_op_id: randomUUID(), created_at: utc(at) });
        if (!back) return;
        const returned = await sale(C, C.businessId, branch, at, back, { type: 'RETURN' });
        await insert('pos_refunds', { account_id: C.accountId, branch_id: branch, business_id: C.businessId, ticket_id: ticket, seq: 1, kind: 'PARTIAL', lines: '[]', payments: '[]', amount: back.reduce((a, i) => a + i[3], 0), sale_id: returned, reason: 'Test', by_name: 'Test' });
      };
      await order(zeynep, C.branchId, '2026-12-03T12:00', [['Tost', 'Yiyecek', 3, 30_000], ['Çay', 'İçecek', 5, 10_000]], [['Çay', 'İçecek', 1, 2_000]]);
      await order(mert, second, '2026-12-10T12:00', [['Tost', 'Yiyecek', 2, 20_000]]);
      await order(zeynep, C.branchId, '2026-11-20T12:00', [['Kahve', 'İçecek', 9, 90_000]]);
      // Uygulamadan gelmeyen satış.
      await sale(C, C.businessId, C.branchId, '2026-12-11T12:00', [['Limonata', 'İçecek', 50, 500_000]]);
      const pay = (memberId: string, amount: number, at: string, status = 'PAID') => insert('mobile_payments', { ...own, member_id: memberId, amount, provider: 'TEST', status, created_at: utc(at), ...(status === 'PAID' ? {} : { closed_at: utc(at) }) });
      await pay(zeynep, 30_000, '2026-12-03T12:00');
      await pay(mert, 20_000, '2026-12-10T12:00');
      await pay(mert, 5_000, '2026-12-11T12:00', 'REFUNDED');
      await pay(zeynep, 90_000, '2026-11-20T12:00');

      const store = async (branch: string) => (await db.query('SELECT id FROM stock_warehouses WHERE branch_id = $1 LIMIT 1', [branch])).rows[0]?.id ?? insert('stock_warehouses', { ...own, branch_id: branch, name: 'Depo', updated_at: new Date() });
      const [w1, w2] = [await store(C.branchId), await store(second)];
      const entry = (branch: string, warehouse: string, by: string, total: number, day: string, status = 'ACTIVE') => insert('stock_entries', { ...own, branch_id: branch, warehouse_id: warehouse, entry_date: day, total_amount: total, status, created_by_name: by, updated_at: new Date() });
      await entry(C.branchId, w1, 'Ali Yılmaz', 40_000, '2026-12-05');
      await entry(C.branchId, w1, 'Ali Yılmaz', 10_000, '2026-12-06');
      await entry(second, w2, 'Ayşe Demir', 70_000, '2026-12-07');
      await entry(C.branchId, w1, 'Ayşe Demir', 99_000, '2026-12-08', 'CANCELLED');
      await entry(C.branchId, w1, 'Ali Yılmaz', 77_000, '2026-11-08');
      const supplier = await insert('ledger_parties', { ...own, name: 'Toptancı', is_supplier: true, created_by_name: 'Test', updated_at: new Date() });
      let no = 0;
      const purchase = (branch: string, warehouse: string, by: string, total: number, status: string) => insert('purchase_orders', { ...own, branch_id: branch, warehouse_id: warehouse, number: ++no, supplier_id: supplier, status, approved_at: status === 'SENT' ? new Date() : null, order_date: '2026-12-09', total_amount: total, created_by_name: by, updated_at: new Date() });
      await purchase(C.branchId, w1, 'Ali Yılmaz', 25_000, 'SENT');
      await purchase(C.branchId, w1, 'Ali Yılmaz', 88_000, 'DRAFT');
      await purchase(C.branchId, w1, 'Ali Yılmaz', 88_000, 'CANCELLED');
    });

    it('beş soru hazır sorularda görünür; izinsiz kişi görmez ve yanıt almaz', async () => {
      const keys = async (token: string) => (await panel('/ai', {}, token, C)).presets.map((p: any) => p.key).filter((k: string) => KEYS.includes(k)).sort();
      expect(await keys(C.token)).toEqual([...KEYS].sort());
      expect(await keys(noSales)).toEqual([]);
      for (const key of KEYS) expect([key, (await askC({ tool: key, text: toolMeta(key)!.question }, noSales)).table ?? null]).toEqual([key, null]);
    });

    it('uygulamayı kullananlar uygulama raporuyla aynıdır', async () => {
      const a = await askC('Bu ay mobil uygulamayı kaç kişi kullandı?');
      expect(a.intent).toBe('app_usage');
      const r = (await panel('/mobile-admin/reports', { businessId: C.businessId, ...DECEMBER }, C.token, C)) as any;
      expect([r.current.activeMembers, r.current.newUsers, r.current.inAppOrders]).toEqual([2, 1, 4]);
      expect(a.table.rows).toEqual([['Uygulamalı Kafe', 2, r.previous.activeMembers, 1, 0, 4, tl(r.current.inAppSales - r.current.inAppRefunds)]]);
      expect(a.content).toContain('2 üye kullandı');
      expect(a.content).toContain('1 yeni kullanıcı');
      expect(JSON.stringify(a)).not.toContain('Zeynep');
    });

    it('uygulama ödemeleri raporun ödeme özetiyle aynıdır', async () => {
      const a = await askC('Bu ay mobil uygulamadan ne kadar ödeme alındı?');
      expect(a.intent).toBe('app_payments');
      const { payments } = (await panel('/mobile-admin/reports', { businessId: C.businessId, ...DECEMBER }, C.token, C)) as any;
      expect([payments.count, payments.total, payments.refundTotal, payments.net]).toEqual([3, 55_000, 5_000, 50_000]);
      expect(a.table.rows).toEqual([['Uygulamalı Kafe', 3, 2, tl(55_000), 1, tl(5_000), tl(50_000)]]);
      expect(a.content).toContain(`3 ödeme, ${tl(55_000)}`);
      expect((await askC('Mart ayında uygulama ödemeleri')).content).toContain('uygulamadan alınan ödeme yok');
    });

    it('uygulamada satılan ürünler: iade düşer, ortak adisyon bir kez sayılır', async () => {
      const a = await askC('Bu ay mobil uygulamada en çok hangi ürünler satıldı?');
      expect(a.intent).toBe('app_products');
      expect(a.table.rows).toEqual([['Uygulamalı Kafe', 'Tost', 5, tl(50_000)], ['Uygulamalı Kafe', 'Çay', 4, tl(8_000)]]);
      expect(a.content).toContain('Tost (5 adet)');
      expect((await askC('Mart ayında uygulamada satılan ürünler')).content).toContain('uygulamadan satılan ürün yok');
    });

    it('uygulama sayıları işletmenindir: şube adıyla ve tek şube yetkisiyle verilmez', async () => {
      for (const key of ['app_usage', 'app_payments', 'app_products']) {
        const q = toolMeta(key)!.question;
        const byBranch = await askC(`Sahil ${q}`);
        expect([key, byBranch.table ?? null]).toEqual([key, null]);
        expect(byBranch.content).toContain('şubelere ayrılmaz');
        const limited = await askC({ tool: key, text: q }, oneBranch);
        expect([key, limited.table ?? null]).toEqual([key, null]);
        expect(limited.content).toContain('işletmenin tamamında');
      }
    });

    it('personel dağılımı raporun gizlediği küçük grupları açmaz', async () => {
      const few = await askC('Personelin yaş, cinsiyet ve kıdem dağılımı nasıl?');
      expect(few.intent).toBe('staff_demographics');
      expect(few.table.rows.length).toBeGreaterThan(0);
      const r = await panel('/sales-reports/staff-demographics', TODAY, C.token, C);
      expect(few.table.rows).toEqual(r.rows.map((x: any) => [x.dimension, x.group, x.count ?? 'Gizli', x.share === null ? 'Gizli' : pct(x.share)]));
      expect(few.content).toContain('4 personel');
      expect((await askC('Sahil personelinin yaş dağılımı')).content).toContain('3 kişiden az');
      expect((await askC({ tool: 'staff_demographics', text: 'Geçen ay personelin yaş dağılımı' })).table ?? null).toBeNull();
    });

    it('kimin ne kadar satın aldığı: iptal ve taslak sayılmaz, ad yalnız tabloda', async () => {
      const a = await askC('Bu ay kim ne kadar satın alma yaptı?');
      expect(a.intent).toBe('staff_purchases');
      expect(a.table.rows).toEqual([['Ayşe Demir', 1, tl(70_000), 0, tl(0)], ['Ali Yılmaz', 2, tl(50_000), 1, tl(25_000)]]);
      expect(a.content).toContain(`3 mal girişi, ${tl(120_000)}`);
      expect(a.content).toContain(`1 satın alma siparişi, ${tl(25_000)}`);
      expect(a.content).not.toMatch(/Ayşe|Ali/);
      const own = await askC('Bu ay kim ne kadar satın alma yaptı?', oneBranch);
      expect(own.table.rows).toEqual([['Ali Yılmaz', 2, tl(50_000), 1, tl(25_000)]]);
      expect((await askC('Mart ayında kim ne kadar satın alma yaptı?')).content).toContain('mal girişi ya da satın alma siparişi yok');
    });
  });

  describe('dış bağlantı', () => {
    const connect = async (categories: string[], token = A.token) => (await api(token).post('/ai/connections').send({ name: `Hazır ${categories.join()}`, days: 30, categories }).expect(201)).body.token as string;
    const rpc = async (token: string, method: string, params: object = {}) => (await request(app.getHttpServer()).post('/mcp').set('Authorization', `Bearer ${token}`).send({ jsonrpc: '2.0', id: 1, method, params }).expect(200)).body.result;

    it('şube grubu izin grubunu değiştirmez; kişi adı içeren araçlar verilmez', async () => {
      const names = async (categories: string[]) => (await rpc(await connect(categories), 'tools/list')).tools.map((t: { name: string }) => t.name) as string[];
      const sales = await names(['SALES']);
      expect(sales).toEqual(expect.arrayContaining(['branch_list', 'branch_no_sales', 'daily_sales', 'option_sales', 'delivery_sales', 'menu_suggestions']));
      for (const key of ['discounts', 'cash_out', 'table_history', 'weekly_deviations']) expect(sales).not.toContain(key);
      const all = await names(['SALES', 'FINANCE', 'STAFF', 'OPERATIONS']);
      expect(all).toEqual(expect.arrayContaining(['discounts', 'cash_out', 'table_history', 'weekly_deviations']));
      for (const key of ['staff_products', 'staff_hours', 'customer_transactions']) expect(all).not.toContain(key);
    });

    it('operasyon grubu kapalı bağlantıya maliyet ve marj verilmez', async () => {
      const call = async (categories: string[]) => (await rpc(await connect(categories), 'tools/call', { name: 'menu_suggestions', arguments: { period: 'Eylül' } })).structuredContent;
      const closed = await call(['SALES']);
      expect(closed.text).toContain('izinli grupları dışında');
      expect(closed.data.results[0].suggestions.map((x: any) => [x.product, x.marginPct])).toEqual([['Cheesecake', null], ['Limonata', null]]);
      expect((await call(['SALES', 'OPERATIONS'])).data.results[0].suggestions[0]).toMatchObject({ product: 'Menemen', lowMargin: true, marginPct: expect.any(Number) });
    });
  });
});
