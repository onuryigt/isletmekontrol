/**
 * Asistanın dönem okuyan rapor yanıtları: kategori, yoğun saat, personel
 * satışı, iptal ve zayi, şube değişimi, gelir-gider, tahmini kâr, molalar.
 * Her yanıt, aynı dönem ve şubelerle açılan panel raporunun uç noktasıyla
 * karşılaştırılır. Saat sabittir; test günün her saatinde aynı sonucu verir.
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, secretScan } from './helpers';
import { AiConnectionsService } from '../src/ai/connections.service';
import { AiService } from '../src/ai/ai.service';
import { money } from '../src/ai/business-day';
import { TOOL_CATALOG } from '../src/ai/catalog';
import { AI_PROVIDER, FakeAiProvider } from '../src/ai/provider';
import { FinanceReportsService } from '../src/finance/finance-reports.service';
import { SalesDepthService } from '../src/sales/sales-depth.service';
import { hoursText } from '../src/workforce/shift-issues';

const NOW = new Date('2026-12-21T15:00:00+03:00');
const DECEMBER = { from: '2026-12-01', to: '2026-12-21' };
const PREVIOUS = { from: '2026-11-01', to: '2026-11-21' };
const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' };
const SIX_MONTHS = { from: '2026-07-01', to: '2026-12-21' };
const DEC_TEXT = '1 Aralık 2026 – 21 Aralık 2026';
const REPORTS = TOOL_CATALOG.filter((t) => t.period);
/** Varsayılan dönemi bu ay olmayan raporların yazdığı tarih. */
const DEFAULT_RANGE: Record<string, string> = {
  income_expense: '1 Temmuz 2026 – 21 Aralık 2026',
  branch_no_sales: 'Bugün (21 Aralık 2026)',
  menu_suggestions: '22 Kasım 2026 – 21 Aralık 2026',
  weekly_deviations: '15 Aralık 2026 – 21 Aralık 2026',
  revenue_why: '15 Aralık 2026 – 21 Aralık 2026',
  staff_hours: '21 Aralık 2026',
  staff_demographics: 'Bugün (21 Aralık 2026)',
  daily_sales: '15 Aralık 2026 – 21 Aralık 2026',
  top_products: '14 Aralık 2026 – 20 Aralık 2026',
};

const tl = (minor: number) => money(minor, 'TRY');
const pct = (v: number) => `%${v.toLocaleString('tr-TR')}`;
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '-' : ''}%${Math.abs(v).toLocaleString('tr-TR')}`;
const share = (part: number, total: number) => pct(Math.round((part / total) * 1000) / 10);

type Item = [name: string, category: string, quantity: number, total: number];
interface Removed { name: string; quantity: number; total: number; waste: boolean }

describe('asistan rapor yanıtları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoy: string;
  let narrow: string;
  let bare: string;
  let ayse: string;
  let burak: string;
  /** Sabit saat; iş günü sınırı testleri geçici olarak değiştirir. */
  let clock = NOW;

  const api = (token = A.token, account = A) => as(app, token, account.accountId);
  const panel = async (path: string, query: Record<string, string>, token = A.token, account = A) => (await api(token, account).get(path).query(query).expect(200)).body;
  const ask = async (body: string | Record<string, unknown>, token = A.token, account = A) => {
    const res = await api(token, account).post('/ai/ask').send(typeof body === 'string' ? { text: body } : body).expect(200);
    expect(res.body.credits).toBe(0);
    return res.body.messages[1];
  };

  async function member(name: string, permissions: { permission: string; scope: string }[], branchId: string | string[], account = A) {
    const role = (await api(account.token, account).post('/roles').send({ name: `Rol ${name}`, permissions }).expect(201)).body;
    const inv = await api(account.token, account).post('/invitations').send({ email: uniqueEmail('rapor'), roleId: role.id, units: [branchId].flat().map((id) => ({ branchId: id })) }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    return { token: acc.body.accessToken as string, membershipId: acc.body.membershipId as string };
  }

  const sources = new Map<string, string>();
  async function sale(account: SignedUp, businessId: string, branchId: string, at: string, items: Item[], opts: { type?: string; status?: string; staff?: string; currency?: string; removed?: Removed[] } = {}) {
    let source = sources.get(businessId);
    if (!source) {
      sources.set(businessId, (source = randomUUID()));
      await db.query("INSERT INTO sales_sources(id,account_id,business_id,name,kind,updated_at) VALUES ($1,$2,$3,'Kasa','FILE',now())", [source, account.accountId, businessId]);
    }
    const id = randomUUID();
    await db.query(
      `INSERT INTO sales(id,account_id,business_id,branch_id,source_id,external_id,receipt_no,sold_at,type,status,total,currency,staff_ref,staff_name,updated_at)
       VALUES ($1,$2,$3,$4,$5,$13,'R-1',$6,$7,$8,$9,$10,$11,$12,now())`,
      [id, account.accountId, businessId, branchId, source, new Date(`${at}:00+03:00`).toISOString().slice(0, 19), opts.type ?? 'SALE', opts.status ?? 'COMPLETED', items.reduce((a, i) => a + i[3], 0), opts.currency ?? 'TRY', opts.staff ? `n:${opts.staff}` : null, opts.staff ?? null, id],
    );
    for (const [name, category, quantity, total] of items) {
      await db.query('INSERT INTO sale_items(id,account_id,sale_id,name,category,quantity,unit_price,total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), account.accountId, id, name, category, quantity, total / quantity, total]);
    }
    for (const r of opts.removed ?? []) {
      await db.query('INSERT INTO sale_removed_items(id,account_id,sale_id,name,quantity,unit_price,total,waste) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(), account.accountId, id, r.name, r.quantity, r.total / r.quantity, r.total, r.waste]);
    }
  }

  async function worked(membershipId: string, branchId: string, day: string, from: string, to: string, breaks: { from: string; to: string; paid: boolean; limit: number }[], account = A) {
    const ist = (hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString().slice(0, 19);
    const id = randomUUID();
    await db.query('INSERT INTO attendance_records(id,account_id,branch_id,membership_id,clock_in_at,clock_out_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,now())', [id, account.accountId, branchId, membershipId, ist(from), ist(to)]);
    for (const b of breaks) {
      await db.query('INSERT INTO attendance_breaks(id,account_id,attendance_record_id,membership_id,started_at,ended_at,paid,limit_minutes,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())', [randomUUID(), account.accountId, id, membershipId, ist(b.from), ist(b.to), b.paid, b.limit]);
    }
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
    for (const s of [AiService, AiConnectionsService, SalesDepthService, FinanceReportsService]) (app.get(s) as { now: () => Date }).now = () => clock;
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Rapor Kafe');
    B = await signup(app, 'Öbür Lokanta');
    for (const m of ['AI', 'FINANCE', 'STOCK', 'POS', 'LOYALTY']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    for (const m of ['AI', 'FINANCE', 'STOCK', 'POS', 'LOYALTY']) await api(B.token, B).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kadikoy = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;

    const wide = ['SALES_VIEW', 'ATTENDANCE_VIEW', 'FINANCE_VIEW'].map((permission) => ({ permission, scope: 'ACCOUNT' }));
    narrow = (await member('Dar Yönetici', [...wide, { permission: 'AI_USE', scope: 'BRANCH' }, { permission: 'AI_CONNECT', scope: 'BRANCH' }], A.branchId)).token;
    bare = (await member('Yalnız Asistan', [{ permission: 'AI_USE', scope: 'BRANCH' }, { permission: 'ATTENDANCE_VIEW', scope: 'OWN' }], A.branchId)).token;
    ayse = (await member('Ayşe Merkezli', [{ permission: 'ATTENDANCE_VIEW', scope: 'OWN' }], A.branchId)).membershipId;
    burak = (await member('Burak Kadıköylü', [{ permission: 'ATTENDANCE_VIEW', scope: 'OWN' }], kadikoy)).membershipId;

    const m = (at: string, items: Item[], opts = {}) => sale(A, A.businessId, A.branchId, at, items, opts);
    const k = (at: string, items: Item[], opts = {}) => sale(A, A.businessId, kadikoy, at, items, opts);
    await m('2026-12-05T12:30', [['Tost', 'Yiyecek', 2, 20_000], ['Çay', 'İçecek', 4, 10_000]], { staff: 'Garson Ayla', removed: [{ name: 'Tost', quantity: 1, total: 10_000, waste: false }] });
    await m('2026-12-12T12:45', [['Tost', 'Yiyecek', 5, 50_000]], { staff: 'Garson Bora', removed: [{ name: 'Çay', quantity: 2, total: 5_000, waste: true }] });
    await m('2026-12-12T19:10', [['Çay', 'İçecek', 2, 5_000]]);
    await m('2026-12-13T12:10', [['Tost', 'Yiyecek', 1, 10_000]], { type: 'RETURN', staff: 'Garson Ayla' });
    await m('2026-12-14T20:00', [['Tost', 'Yiyecek', 7, 70_000]], { status: 'CANCELLED', staff: 'Garson Bora' });
    await k('2026-12-15T12:05', [['Kahve', 'İçecek', 3, 15_000]], { staff: 'Garson Ayla', removed: [{ name: 'Kahve', quantity: 1, total: 5_000, waste: true }] });
    await m('2026-11-10T13:00', [['Tost', 'Yiyecek', 4, 40_000]], { staff: 'Garson Bora' });
    // Karşılaştırılan 21 günün dışında; "geçen ay" içinde.
    await m('2026-11-25T21:00', [['Kahve', 'İçecek', 9, 99_900]], { staff: 'Garson Ayla' });
    await m('2026-09-10T12:00', [['Tost', 'Yiyecek', 6, 60_000]]);
    // Altı ayın dışında.
    await m('2026-06-30T12:00', [['Tost', 'Yiyecek', 1, 777_700]]);

    const category = randomUUID();
    await db.query("INSERT INTO expense_categories(id,account_id,business_id,name,updated_at) VALUES ($1,$2,$3,'Malzeme',now())", [category, A.accountId, A.businessId]);
    for (const [branch, day, amount] of [[A.branchId, '2026-12-02', 20_000], [kadikoy, '2026-12-03', 5_000], [A.branchId, '2026-09-04', 12_000], [A.branchId, '2026-06-29', 888_800]] as const) {
      await db.query("INSERT INTO expenses(id,account_id,business_id,branch_id,category_id,business_date,amount,payment_method,created_by_name,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,'CASH','Test',now())", [randomUUID(), A.accountId, A.businessId, branch, category, day, amount]);
    }

    await worked(ayse, A.branchId, '2026-12-10', '09:00', '17:00', [{ from: '13:00', to: '13:30', paid: false, limit: 45 }, { from: '15:00', to: '15:20', paid: true, limit: 10 }]);
    await worked(burak, kadikoy, '2026-12-11', '12:00', '16:00', [{ from: '14:00', to: '14:15', paid: true, limit: 30 }]);
    await worked(ayse, A.branchId, '2026-11-20', '09:00', '17:00', [{ from: '12:00', to: '13:00', paid: false, limit: 60 }]);
    await db.query("INSERT INTO member_pay_rates(id,account_id,membership_id,pay_type,amount,effective_from,updated_at) VALUES ($1,$2,$3,'HOURLY',1000,'2026-01-01',now())", [randomUUID(), A.accountId, ayse]);

    const adet = (await panel('/stock/units', {})).items.find((u: { abbreviation: string }) => u.abbreviation === 'adet').id;
    const depo = (await panel('/stock/warehouses', {})).items.find((w: { branchId: string }) => w.branchId === A.branchId).id;
    const cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Fırın' }).expect(201)).body.id;
    const ekmek = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Ekmek', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    await api().post('/stock/entries').send({ warehouseId: depo, lines: [{ productId: ekmek, quantity: 20, unitId: adet, unitPrice: 2_000 }] }).expect(201);
    const reasonId = (await panel('/stock/waste-reasons', { businessId: A.businessId })).items[0].id;
    await api().post('/stock/wastes').send({ warehouseId: depo, lines: [{ productId: ekmek, quantity: 2, unitId: adet, reasonId }] }).expect(201);
    await db.query("UPDATE stock_wastes SET waste_date='2026-12-16' WHERE account_id=$1", [A.accountId]);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  /** Her aracın tablosu, aynı süzgeçli panel raporundan kurulur. `branchId` yalnız dar kapsam içindir. */
  const expected = {
    sales_by_category: async (range: Record<string, string>) => {
      const r = await panel('/sales-reports/sell-counts', { groupBy: 'category', ...range });
      return r.rows.map((x: any) => [x.label, x.quantity, tl(x.revenue), pct(x.share)]);
    },
    busiest_hours: async (range: Record<string, string>) => {
      const row = (await panel('/sales-reports/matrix', { bucket: 'hour', dim: 'total', measure: 'receipts', ...range })).rows[0];
      return Object.entries(row).filter(([key, v]) => /^b_\d\d$/.test(key) && Number(v) > 0).sort((a, b) => Number(b[1]) - Number(a[1]) || a[0].localeCompare(b[0]))
        .map(([key, v]) => [`${key.slice(2)}:00`, v, pct(row[`share_${key}`])]);
    },
    staff_sales: async (range: Record<string, string>) => {
      const r = await panel('/sales-reports/staff-matrix', { groupBy: 'product', measure: 'revenue', ...range });
      return r.rows.filter((x: any) => x.staff !== 'Garson bilgisi yok').map((x: any) => [x.staff, tl(x.total), share(x.total, r.totals.total)]);
    },
    cancellations: async (range: Record<string, string>) => {
      const t = (await panel('/sales/summary', range)).totals;
      const all = (await panel('/sales-reports/removed', { groupBy: 'product', ...range })).totals;
      const waste = (await panel('/sales-reports/removed', { groupBy: 'product', line: 'waste', ...range })).totals;
      return [
        ['İptal edilen fişler', t.cancelledCount, tl(t.cancelledTotal)], ['İadeler', t.returnCount, tl(t.returns)],
        ['Fişten silinen ürünler (zayi dahil)', all.quantity, tl(all.total)], ['Bunların zayi olanı', waste.quantity, tl(waste.total)],
      ];
    },
    income_expense: async (range: Record<string, string>) => {
      const r = await panel('/finance/reports/expenses', { groupBy: 'month', ...range });
      return r.buckets.map((b: any) => [b.label, b.revenue === null ? 'Kayıt yok' : tl(b.revenue), b.total ? tl(b.total) : 'Kayıt yok', b.revenue === null || !b.total ? '—' : tl(b.revenue - b.total)]);
    },
    staff_breaks: async (range: { from: string; to: string; branchId?: string }) => {
      const { from, to, ...rest } = range;
      const next = new Date(Date.parse(`${to}T00:00:00+03:00`) + 86_400_000).toISOString();
      const r = await panel('/attendance/breaks', { from: new Date(`${from}T00:00:00+03:00`).toISOString(), to: next, ...rest });
      return r.people.sort((a: any, b: any) => b.minutes - a.minutes).map((p: any) => [p.personName, p.count, hoursText(p.minutes), hoursText(Math.round(p.minutes / p.count)), p.longCount]);
    },
  };

  it('kategori cirosu satış sayıları raporuyla aynıdır', async () => {
    const a = await ask('Bu ay hangi kategori ne kadar ciro yaptı?');
    expect(a.intent).toBe('sales_by_category');
    expect(a.table.rows).toEqual([['Yiyecek', 6, tl(60_000), '%66,7'], ['İçecek', 9, tl(30_000), '%33,3']]);
    expect(a.table.rows).toEqual(await expected.sales_by_category(DECEMBER));
    expect(a.content).toContain(`Bu ay (${DEC_TEXT})`);
    expect(a.content).toContain(tl(90_000));
    // Kaynak bağlantısı aynı süzgeçle aynı raporu açar.
    const link = new URL(a.sources[0].path, 'http://x');
    expect(link.pathname).toBe('/panel/satis-raporlari/sell-counts');
    expect(Object.fromEntries(link.searchParams)).toEqual({ groupBy: 'category', ...DECEMBER });

    const nov = await ask('Geçen ay kategori ciroları');
    expect(nov.table.rows).toEqual(await expected.sales_by_category(NOVEMBER));
    expect(nov.table.rows[0]).toEqual(['İçecek', 9, tl(99_900), expect.any(String)]);
    expect(nov.content).toContain('Geçen ay (1 Kasım 2026 – 30 Kasım 2026)');
    const branch = await ask('Kadıköy şubesinde bu ay kategori cirosu');
    expect(branch.table.rows).toEqual(await expected.sales_by_category({ ...DECEMBER, branchId: kadikoy }));
    expect(branch.table.rows).toEqual([['İçecek', 3, tl(15_000), '%100']]);
    expect((await ask('Beşiktaş şubesinde kategori cirosu')).content).toContain('bulamadım');
  });

  it('en yoğun saat zaman kırılımı raporuyla aynıdır', async () => {
    const a = await ask('En yoğun saatler hangileri?');
    expect(a.intent).toBe('busiest_hours');
    expect(a.table.rows).toEqual([['12:00', 3, '%75'], ['19:00', 1, '%25']]);
    expect(a.table.rows).toEqual(await expected.busiest_hours(DECEMBER));
    expect(a.content).toContain(DEC_TEXT);
    expect((await ask('Kasım ayında en yoğun saatler')).table.rows).toEqual(await expected.busiest_hours(NOVEMBER));
  });

  it('personel satışları garson raporuyla aynıdır; adlar yalnız tablodadır', async () => {
    const a = await ask('En çok satan garson');
    expect(a.intent).toBe('staff_sales');
    expect(a.table.rows).toEqual([['Garson Bora', tl(50_000), '%55,6'], ['Garson Ayla', tl(35_000), '%38,9']]);
    expect(a.table.rows).toEqual(await expected.staff_sales(DECEMBER));
    expect(a.content).toContain(`${tl(5_000)} tutarındaki satışta garson bilgisi yok`);
    expect(a.content).not.toContain('Bora');
    expect((await ask('Geçen ay garson satışları')).table.rows).toEqual(await expected.staff_sales(NOVEMBER));
  });

  it('iptal, silinen ürün ve zayi raporlarla aynıdır; stok zayisi ayrı satırdadır', async () => {
    const a = await ask('Bu ay iptaller, silinen ürünler ve zayi ne kadar?');
    expect(a.intent).toBe('cancellations');
    expect(a.table.rows.slice(0, 4)).toEqual([
      ['İptal edilen fişler', 1, tl(70_000)], ['İadeler', 1, tl(10_000)], ['Fişten silinen ürünler (zayi dahil)', 4, tl(20_000)], ['Bunların zayi olanı', 3, tl(10_000)],
    ]);
    expect(a.table.rows.slice(0, 4)).toEqual(await expected.cancellations(DECEMBER));
    const wastes = (await panel('/stock/wastes', DECEMBER)).items as { costAmount: number }[];
    expect(a.table.rows[4]).toEqual(['Stokta girilen zayi (maliyet)', wastes.length, tl(wastes.reduce((s, w) => s + w.costAmount, 0))]);
    expect(a.table.rows[4]).toEqual(['Stokta girilen zayi (maliyet)', 1, tl(4_000)]);
    expect(a.content).toContain(DEC_TEXT);
    const year = await ask('Bu yıl iptaller ne kadar?');
    expect(year.content).toContain('en fazla 90 günlük dönem');
    expect(year.table.rows.map((r: string[]) => r[0])).not.toContain('Bunların zayi olanı');
  });

  it('şube değişimi iki dönemin şube raporuyla aynıdır; süren ay aynı uzunlukla karşılaştırılır', async () => {
    const a = await ask('Şube ciroları önceki döneme göre nasıl değişti?');
    expect(a.intent).toBe('branch_change');
    const [now, before] = [await panel('/sales-reports/branches', DECEMBER), await panel('/sales-reports/branches', PREVIOUS)];
    const net = (r: any, name: string) => r.rows.find((x: any) => x.branch === name)?.net ?? 0;
    expect([net(now, 'Merkez'), net(before, 'Merkez'), net(now, 'Kadıköy'), net(before, 'Kadıköy')]).toEqual([75_000, 40_000, 15_000, 0]);
    expect(a.table.rows).toHaveLength(2);
    expect(a.table.rows).toContainEqual([expect.stringContaining('Merkez'), tl(75_000), tl(40_000), signed(87.5)]);
    expect(a.table.rows).toContainEqual([expect.stringContaining('Kadıköy'), tl(15_000), 'Satış yok', '—']);
    expect(a.content).toContain(DEC_TEXT);
    expect(a.content).toContain('1 Kasım 2026 – 21 Kasım 2026');
    expect(a.content).toContain(`Net ciro ${tl(90_000)}`);
    expect(a.content).toContain('+%125');
  });

  it('altı aylık gelir ve gider, gider grafiğiyle aynıdır', async () => {
    const a = await ask('Son 6 ayın gelir ve gideri nasıl?');
    expect(a.intent).toBe('income_expense');
    expect(a.table.rows).toHaveLength(6);
    expect(a.table.rows).toEqual(await expected.income_expense(SIX_MONTHS));
    expect(a.content).toContain(`Ciro ${tl(289_900)}, gider ${tl(37_000)}, fark ${tl(252_900)}`);
    expect(a.content).toContain('1 Temmuz 2026 – 21 Aralık 2026');
    // Gider girilmemiş ay sıfır gider gibi gösterilmez.
    const nov = await ask('Geçen ayın gelir gideri');
    expect(nov.table.rows).toEqual(await expected.income_expense(NOVEMBER));
    expect(nov.content).toContain('girilmiş gider yok');
    expect((await ask('Geçen ayın giderleri ne kadar?')).intent).toBe('income_expense');
  });

  it('net kâr ve marj tahmini kâr raporuyla aynıdır; eksik ücret ve gider söylenir', async () => {
    const a = await ask('Bu ay net kâr ve kâr marjı ne kadar?');
    const r = await panel('/finance/reports/profit', { groupBy: 'month', ...DECEMBER });
    expect(a.intent).toBe('net_profit');
    expect(r.total).toMatchObject({ revenue: 90_000, expenses: 25_000, staffCost: 7_500, profit: 57_500, marginPct: null });
    expect(r.rows.map((x: any) => x.marginPct)).toEqual([null]);
    expect(a.table.rows).toEqual(expect.arrayContaining([
      ['Ciro', tl(r.total.revenue)], ['Giderler', tl(r.total.expenses)], ['Personel maliyeti', tl(r.total.staffCost)], ['Tahmini net kâr', tl(r.total.profit)], ['Kâr marjı', '—'],
    ]));
    expect(a.content).toContain(`Tahmini net kâr ${tl(57_500)}. Ciro`);
    expect(a.content).toContain('1 kişinin ücreti girilmediği');
    expect(a.content).toContain(DEC_TEXT);
    // İndirilen dosya da oranı boş bırakır ve nedenini yazar.
    const file = (await api(A.token).get('/finance/reports/profit/export').query({ groupBy: 'month', format: 'csv', ...DECEMBER }).expect(200)).text;
    expect(file).toContain('Personel maliyeti durumu');
    expect(file).toContain('Eksik: 1 kişinin ücreti girilmemiş; gerçek kâr daha düşük olabilir');
    expect(file).not.toMatch(/63[.,]9/);
    // Birkaç aylık dönem panelin aynı aralığıyla aynı tutarı verir.
    const quarter = await ask('Son 3 ay net kâr');
    const q = await panel('/finance/reports/profit', { groupBy: 'month', from: '2026-10-01', to: DECEMBER.to });
    expect(quarter.intent).toBe('net_profit');
    expect(quarter.table.rows).toContainEqual(['Tahmini net kâr', tl(q.total.profit)]);
    const nov = await ask('Geçen ay net kâr ne kadar?');
    expect(nov.content).toContain('kâr güvenilir değil');
    expect(nov.table.rows).toContainEqual(['Giderler', 'Kayıt yok']);
    expect((await ask('Mayıs ayında net kâr')).content).toContain('kâr hesaplanamıyor');
  });

  it('kâr farkının nedeni panelin "Kâr neden değişti?" hesabıyla aynıdır; kısa "neden" kâr yanıtını sürdürür', async () => {
    const plus = (n: number) => (n > 0 ? '+' : '') + tl(n);
    const a = await ask('Kâr neden değişti?');
    expect(a.intent).toBe('profit_why');
    const w = await panel('/finance/reports/profit-why', DECEMBER);
    const r = w.result;
    expect(r.effects.reduce((s: number, e: any) => s + e.effect, 0)).toBe(r.diff);
    expect(r.after.profit).toBe(57_500);
    expect(a.content).toContain(`${DEC_TEXT}): Tahmini net kâr ${tl(r.after.profit)}. Karşılaştırılan dönemde (1 Kasım 2026 – 21 Kasım 2026) ${tl(r.before.profit)} idi, ${tl(Math.abs(r.diff))} ${r.diff < 0 ? 'azaldı' : 'arttı'}`);
    const spent = r.effects.find((e: any) => e.key === 'expenses');
    expect(a.content).toContain(`Giderler ${tl(spent.before)} iken ${tl(spent.after)} oldu; kâra etkisi ${plus(spent.effect)}.`);
    expect(a.content).toContain('Personel maliyeti eksik olduğu için fark kesin değil.');
    expect(a.content).toContain('Bugün henüz bitmedi');
    expect(a.table.columns).toEqual(['Neden', 'Önce', 'Şimdi', 'Kâra etkisi']);
    expect(a.table.rows).toContainEqual(['Giderler', tl(spent.before), tl(spent.after), plus(spent.effect)]);
    for (const c of r.categories.items) expect(a.table.rows).toContainEqual([`Gider: ${c.name}`, tl(c.before), tl(c.after), plus(-c.diff)]);

    const first = (await api().post('/ai/ask').send({ text: 'Bu ay net kâr ne kadar?' }).expect(200)).body;
    const next = (await api().post('/ai/ask').send({ text: 'neden düştü?', conversationId: first.conversation?.id ?? first.conversationId }).expect(200)).body;
    expect(next.credits).toBe(0);
    expect(next.messages.at(-1)).toMatchObject({ intent: 'profit_why', content: a.content });
    // Ay ortasından başlayan dönemde aylık maliyetler günlere yayılır; panelin aynı seçeneğiyle aynıdır.
    const week = await ask('Son 7 günde kâr neden değişti?');
    const s = (await panel('/finance/reports/profit-why', { from: '2026-12-15', to: '2026-12-21', spread: 'true' })).result;
    expect(week.content).toContain(`Tahmini net kâr ${tl(s.after.profit)}`);
    expect(week.content).toContain('günlere yayılarak');
  });

  it('başabaş ciro paneldeki kartla aynıdır; izinsiz kişiye verilmez', async () => {
    const a = await ask('Bu ay masrafı çıkarmak için ne kadar ciro gerekiyor?');
    expect(a.intent).toBe('break_even');
    const r = await panel('/finance/reports/break-even', {});
    expect(r).toMatchObject({ status: 'OK', today: DECEMBER.to });
    expect(a.content).toContain(`${tl(r.result.breakEven)} ciro gerekiyor; şu ana kadar ${tl(r.revenue)} yapıldı.`);
    expect(a.table.rows.slice(0, 5).map((x: any) => x[1])).toEqual([r.result.breakEven, r.revenue, r.fixed.recurring, r.fixed.expenses, r.fixed.staff].map(tl));
    expect(a.content.includes('Personel maliyeti') || a.content.includes('Bazı çalışanların maliyeti eksik')).toBe(r.staffStatus !== 'OK');
    expect((await ask('Bu ay masrafı çıkarmak için ne kadar ciro gerekiyor?', bare)).table ?? null).toBeNull();
  });

  it('şubelerin kârı panelin şube dökümüyle aynıdır; gideri girilmemiş şube söylenir', async () => {
    const a = await ask('Hangi şube zarar ediyor?');
    expect(a.intent).toBe('branch_profit');
    const r = await panel('/finance/reports/profit', { groupBy: 'branch', ...DECEMBER });
    const known = r.rows.filter((x: any) => x.hasRevenue || x.expenses || x.fixedCosts || x.staffCost);
    expect(known.length).toBeGreaterThan(1);
    expect(a.table.columns).toEqual(['Şube', 'Ciro', 'Gider ve maliyet', 'Tahmini net kâr', 'Kâr marjı', 'Fark']);
    expect(a.table.rows.map((x: any) => [x[0], x[1], x[3]])).toEqual(known.map((x: any) => [x.label, x.hasRevenue ? tl(x.revenue) : 'Kayıt yok', tl(x.profit)]));
    const best = known[0];
    expect(a.content).toContain(`${DEC_TEXT}): En kârlı: ${best.label} (${tl(best.profit)})`);
    const costless = known.filter((x: any) => x.hasRevenue && !x.expenses && !x.fixedCosts);
    expect(a.content.includes('Gideri girilmemiş:')).toBe(costless.length > 0);
    expect(a.content).toContain('Personel maliyeti eksik:');
    expect((await ask('Hangi şube zarar ediyor?', bare)).table ?? null).toBeNull();
  });

  it('personel maliyeti ve nedeni Personel maliyeti sayfasıyla aynıdır; kişi adı yazılmaz, ücret izni aranır', async () => {
    const a = await ask('Bu ay personel maliyeti neden değişti?');
    expect(a.intent).toBe('labor_cost');
    const now = (await panel('/reports/labor-cost', { ...DECEMBER, groupBy: 'month' })) as any;
    const old = (await panel('/reports/labor-cost', { ...PREVIOUS, groupBy: 'month' })) as any;
    expect(a.table.columns).toEqual(['Konu', 'Önce', 'Şimdi', 'Fark']);
    expect(a.table.rows[0].slice(0, 3)).toEqual(['Personel maliyeti', tl(old.total.cost), tl(now.total.cost)]);
    expect(a.table.rows[1].slice(0, 3)).toEqual(['Çalışılan süre', hoursText(old.total.minutes), hoursText(now.total.minutes)]);
    expect(a.content).toContain(`Personel maliyeti ${tl(now.total.cost)}.`);
    expect(now.missingRates.length > 0).toBe(a.content.includes('ücreti girilmediği için'));
    expect(JSON.stringify(a)).not.toMatch(/Ayşe|Burak/);
    expect((await ask('Bu ay personel maliyeti neden değişti?', narrow)).table ?? null).toBeNull();
  });

  it('stok değeri stok durumuyla aynıdır, farkı nedenlere ayırır; stok izni aranır', async () => {
    const a = await ask('Stok değeri ne kadar, bu ay neden değişti?');
    expect(a.intent).toBe('stock_value');
    const value = ((await panel('/stock/levels', { businessId: A.businessId })) as any).total.stockValue as number;
    expect(value).toBe(36_000);
    expect(a.content).toContain(`Stok değeri şu anda ${tl(value)}.`);
    expect(a.content).toContain(`30 Kasım 2026 gün sonunda ${tl(0)} idi`);
    expect(a.table.columns).toEqual(['Konu', 'Tutar']);
    expect(a.table.rows).toEqual([['30 Kasım 2026 gün sonu', tl(0)], ['Alış ve giriş', `+${tl(40_000)}`], ['Zayi', tl(-4_000)], ['Bugün', tl(value)], ['En çok değişen: Ekmek', `+${tl(value)}`]]);
    // Bitmiş dönemin sonu bugünkü stoktan değil hareketlerden bulunur.
    expect((await ask('Geçen ay stok değeri neden değişti?')).content).toContain('fiyatı girilmiş stok yok');
    expect((await ask('Stok değeri neden değişti?', narrow)).table ?? null).toBeNull();
  });

  it('daha ucuza alınabilecek ürün: kıyaslanacak fiyat yoksa sayı uydurulmaz; stok izni aranır', async () => {
    const a = await ask('Bu ay hangi ürünü daha ucuza alabilirdim?');
    expect(a.intent).toBe('purchase_savings');
    expect(a.content).toContain('kıyaslanacak başka tedarikçi fiyatı yok');
    expect(a.table ?? null).toBeNull();
    expect((await ask('Bu ay hangi ürünü daha ucuza alabilirdim?', narrow)).content).not.toContain('kıyaslanacak');
  });

  it('mola süreleri mola ekranıyla aynıdır; adlar yalnız tablodadır', async () => {
    const a = await ask('Bu ay kim ne kadar mola yaptı?');
    expect(a.intent).toBe('staff_breaks');
    expect(a.table.rows).toEqual([['Ayşe Merkezli', 2, hoursText(50), hoursText(25), 1], ['Burak Kadıköylü', 1, hoursText(15), hoursText(15), 0]]);
    expect(a.table.rows).toEqual(await expected.staff_breaks(DECEMBER));
    expect(a.content).toContain(`2 kişi 3 mola yaptı, toplam ${hoursText(65)} (ücretsiz ${hoursText(30)})`);
    expect(a.content).not.toContain('Ayşe');
    expect((await ask('Geçen ay mola süreleri')).table.rows).toEqual(await expected.staff_breaks(NOVEMBER));
    expect((await ask('Bu yıl mola süreleri')).content).toContain('en fazla 62 günlük');
  });

  it('hazır soru metinsiz seçilince varsayılan dönem kullanılır', async () => {
    for (const t of REPORTS) {
      const a = await ask({ tool: t.key, text: t.question });
      expect([t.key, a.intent]).toEqual([t.key, t.key]);
      expect(a.content).toContain(DEFAULT_RANGE[t.key] ?? DEC_TEXT);
    }
  });

  it('okunamayan dönem için başka dönemin rakamı verilmez', async () => {
    for (const text of ['Geçen yıl kategori cirosu', '15-18 Aralık garson satışları', 'Hafta sonu en yoğun saat']) {
      const res = await api().post('/ai/ask').send({ text }).expect(200);
      expect(REPORTS.map((t) => t.key)).not.toContain(res.body.messages[1].intent);
      expect(res.body.messages[1].table ?? null).toBeNull();
    }
    const a = await ask({ tool: 'sales_by_category', text: '15-18 Aralık kategori cirosu' });
    expect(a.content).toContain('dönemi okuyamadım');
    expect(a.table ?? null).toBeNull();
    // Bugünün tarihi yazılınca da bitmemiş gün kıyaslanmaz.
    for (const [tool, text] of [['net_profit', 'net kâr'], ['profit_why', 'kâr neden düştü'], ['branch_change', 'şube ciroları nasıl değişti']]) {
      const [today, same] = [await ask({ tool, text: `21 Aralık ${text}` }), await ask({ tool, text: `Bugün ${text}` })];
      expect([tool, today.content]).toEqual([tool, same.content]);
    }
  });

  it('dar kapsamlı kişi yalnız asistan izni olan şubeyi görür; ücret izni yoksa marj verilmez', async () => {
    const own = { ...DECEMBER, branchId: A.branchId };
    const answers = new Map<string, any>();
    for (const t of REPORTS) answers.set(t.key, await ask(t.question, narrow));
    for (const key of ['sales_by_category', 'busiest_hours', 'staff_sales', 'staff_breaks', 'cancellations'] as const) {
      expect([key, answers.get(key).table.rows]).toEqual([key, await expected[key](own)]);
    }
    expect(answers.get('income_expense').table.rows).toEqual(await expected.income_expense({ ...SIX_MONTHS, branchId: A.branchId }));
    expect(answers.get('sales_by_category').table.rows).toEqual([['Yiyecek', 6, tl(60_000), '%80'], ['İçecek', 6, tl(15_000), '%20']]);
    expect(answers.get('branch_change').table.rows).toEqual([[expect.stringContaining('Merkez'), tl(75_000), tl(40_000), signed(87.5)]]);
    const profit = answers.get('net_profit');
    expect(profit.content).toContain('Personel maliyetini görme yetkiniz olmadığı');
    expect(profit.content).not.toContain('kâr marjı %');
    expect(profit.table.rows).toEqual(expect.arrayContaining([['Ciro', tl(75_000)], ['Giderler', tl(20_000)], ['Personel maliyeti', 'Hesaba katılmadı'], ['Kâr marjı', '—']]));
    expect(answers.get('cancellations').content).toContain('Stokta girilen zayi, stok yetkisi ya da modülü olmadığı için eklenmedi');
    const all = JSON.stringify([...answers.values()]);
    expect(all).not.toContain('Kadıköy');
    expect(all).not.toContain('Burak');
    expect((await ask('Kadıköy şubesinde kategori cirosu', narrow)).content).toContain('bulamadım');
  });

  it('asistanın kapatıldığı şube hesap sahibinin yanıtlarına da girmez', async () => {
    const path = `/modules/branches/${kadikoy}/policy`;
    const { revision } = await panel(path, {});
    await api().put(path).send({ revision, blocked: ['AI'] }).expect(200);
    try {
      const own = { ...DECEMBER, branchId: A.branchId };
      expect((await ask('Mola süreleri')).table.rows).toEqual(await expected.staff_breaks(own));
      expect((await ask('Kategori cirosu')).table.rows).toEqual(await expected.sales_by_category(own));
      expect((await ask('Bu ay net kâr')).table.rows).toContainEqual(['Ciro', tl(75_000)]);
      expect((await ask('Şube ciroları geçen aya göre')).table.rows).toHaveLength(1);
    } finally {
      await api().put(path).send({ revision: (await panel(path, {})).revision, blocked: [] }).expect(200);
    }
    expect((await ask('Mola süreleri')).table.rows).toHaveLength(2);
  });

  it('raporun izni olmayan kişiye yanıt verilmez', async () => {
    for (const t of REPORTS) {
      const a = await ask({ tool: t.key, text: t.question }, bare);
      expect([t.key, a.table ?? null, a.sources]).toEqual([t.key, null, []]);
      expect(a.content).not.toMatch(/\d+,\d\d TL|Aralık/);
    }
  });

  it('başka hesap veriyi görmez; kaydı olmayana sıfır değil "yok" denir', async () => {
    await as(app, B.token, A.accountId).post('/ai/ask').send({ text: 'Kategori cirosu' }).expect(403);
    for (const t of REPORTS) {
      const a = await ask(t.question, B.token, B);
      expect([t.key, a.intent, a.table ?? null]).toEqual([t.key, t.key, null]);
      expect(a.content).toMatch(/yok/);
      expect(a.content).not.toMatch(/\d+,\d\d TL/);
    }
  });

  it('para birimleri toplanmaz: işletmeler ayrı ayrı yazılır', async () => {
    const euro = (await api(B.token, B).post('/businesses').send({ name: 'Berlin Kafe' }).expect(201)).body.id;
    const branch = (await api(B.token, B).post('/branches').send({ businessId: euro, name: 'Mitte' }).expect(201)).body.id;
    await db.query("UPDATE businesses SET currency='EUR' WHERE id=$1", [euro]);
    await sale(B, B.businessId, B.branchId, '2026-12-05T12:00', [['Çorba', 'Yiyecek', 1, 12_000]]);
    await sale(B, euro, branch, '2026-12-06T12:00', [['Pasta', 'Tatlı', 1, 900]], { currency: 'EUR' });
    const a = await ask('Kategori cirosu', B.token, B);
    expect(a.table.columns[0]).toBe('İşletme');
    expect(a.table.rows).toHaveLength(2);
    expect(a.table.rows).toContainEqual([expect.any(String), 'Yiyecek', 1, tl(12_000), '%100']);
    expect(a.table.rows).toContainEqual(['Berlin Kafe', 'Tatlı', 1, money(900, 'EUR'), '%100']);
    expect(a.content).toContain('para birimleri toplanmadı');
    const profit = await ask('Bu ay net kâr', B.token, B);
    expect(profit.table.rows.filter((r: string[]) => r[1] === 'Ciro').map((r: string[]) => r[2]).sort()).toEqual([money(900, 'EUR'), tl(12_000)].sort());
  });

  it('yorum isteği önceki yanıtın dönemini kullanır; kişi adları modele gitmez', async () => {
    const provider = app.get<FakeAiProvider>(AI_PROVIDER);
    const first = (await api().post('/ai/ask').send({ text: 'Geçen ay kategori ciroları' }).expect(200)).body;
    const next = await api().post('/ai/ask').send({ text: 'Bunu yorumla', conversationId: first.conversation.id }).expect(200);
    expect(next.body.credits).toBeGreaterThan(0);
    expect(provider.calls.at(-1)?.context).toMatchObject({ tool: 'sales_by_category', text: expect.stringContaining('Geçen ay (1 Kasım 2026 – 30 Kasım 2026)') });

    for (const text of ['Bu ay garson satışları', 'Bu ay mola süreleri']) {
      const conv = (await api().post('/ai/ask').send({ text }).expect(200)).body.conversation.id;
      await api().post('/ai/ask').send({ text: 'Bunu yorumla', conversationId: conv }).expect(200);
      expect(provider.calls.at(-1)?.context).toBeNull();
      expect(JSON.stringify(provider.calls.at(-1))).not.toMatch(/Ayla|Bora|Ayşe|Burak/);
    }
    await api().post('/ai/ask').send({ text: 'Bu ay garson satışları', attachment: { name: 'not.txt', text: 'kısa not' } }).expect(200);
    expect(JSON.stringify(provider.calls.at(-1))).not.toMatch(/Ayla|Bora/);
  });

  it('dış asistan dönem verebilir; okunamayan dönem varsayılana düşmez', async () => {
    const { token } = (await api().post('/ai/connections').send({ name: 'Rapor', days: 30 }).expect(201)).body;
    const rpc = async (method: string, params?: object) =>
      (await request(app.getHttpServer()).post('/mcp').set('Authorization', `Bearer ${token}`).send({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }).expect(200)).body.result;
    const tools = (await rpc('tools/list')).tools as { name: string; inputSchema: { properties: Record<string, unknown> } }[];
    expect(tools.find((t) => t.name === 'net_profit')?.inputSchema.properties.period).toBeDefined();
    // Kişi adı taşıyan raporlar dış asistana açılmaz.
    expect(tools.map((t) => t.name)).not.toEqual(expect.arrayContaining(['staff_sales']));
    expect(tools.map((t) => t.name)).not.toEqual(expect.arrayContaining(['staff_breaks']));
    const closed = await request(app.getHttpServer()).post('/mcp').set('Authorization', `Bearer ${token}`).send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'staff_sales', arguments: {} } }).expect(200);
    expect(closed.body.error.code).toBe(-32602);
    const nov = await rpc('tools/call', { name: 'sales_by_category', arguments: { period: 'geçen ay' } });
    expect(nov.structuredContent.data).toMatchObject({ ...NOVEMBER, unit: 'minor', results: [{ currency: 'TRY', revenue: 139_900 }] });
    const bad = await rpc('tools/call', { name: 'sales_by_category', arguments: { period: 'geçen yıl' } });
    expect(bad.structuredContent.text).toContain('dönemi okuyamadım');
    expect(bad.structuredContent.data).toBeNull();
  });

  // ---- Kapsam, para birimi ve eksik kayıt durumları ----

  const own = (account: SignedUp) => ({
    ask: (body: string | Record<string, unknown>) => ask(body, account.token, account),
    panel: (path: string, query: Record<string, string>) => panel(path, query, account.token, account),
    api: () => api(account.token, account),
  });
  async function account(name: string, modules = ['AI', 'FINANCE']) {
    const x = await signup(app, name);
    for (const m of modules) await api(x.token, x).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    return x;
  }
  const branchOf = async (x: SignedUp, businessId: string, name: string) => (await own(x).api().post('/branches').send({ businessId, name }).expect(201)).body.id as string;
  async function expense(x: SignedUp, businessId: string, branchId: string, day: string, amount: number) {
    const category = randomUUID();
    await db.query("INSERT INTO expense_categories(id,account_id,business_id,name,updated_at) VALUES ($1,$2,$3,$4,now())", [category, x.accountId, businessId, `Gider ${category.slice(0, 6)}`]);
    await db.query("INSERT INTO expenses(id,account_id,business_id,branch_id,category_id,business_date,amount,payment_method,created_by_name,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,'CASH','Test',now())", [randomUUID(), x.accountId, businessId, branchId, category, day, amount]);
  }
  /** Ürün satırı gelmeyen fiş. */
  async function bareReceipt(x: SignedUp, businessId: string, branchId: string, at: string, total: number, staff: string) {
    await sale(x, businessId, branchId, at, [], { staff });
    await db.query('UPDATE sales SET total=$2 WHERE account_id=$1 AND total=0', [x.accountId, total]);
  }

  it('arşivdeki işletmenin başka para birimindeki gideri toplama katılmaz', async () => {
    const x = await account('Arşiv Lokanta');
    await sale(x, x.businessId, x.branchId, '2026-11-05T12:00', [['Çorba', 'Yiyecek', 1, 10_000]]);
    const euro = (await own(x).api().post('/businesses').send({ name: 'Berlin Kafe' }).expect(201)).body.id;
    const mitte = await branchOf(x, euro, 'Mitte');
    await db.query("UPDATE businesses SET currency='EUR' WHERE id=$1", [euro]);
    await expense(x, euro, mitte, '2026-11-06', 7_000);
    const check = async () => {
      const profit = await own(x).ask('Geçen ay net kâr');
      expect(profit.table.rows).toContainEqual(['Berlin Kafe', 'Tahmini net kâr', money(-7_000, 'EUR')]);
      expect(profit.table.rows).toContainEqual(['Arşiv Lokanta', 'Tahmini net kâr', tl(10_000)]);
      const both = await own(x).ask('Geçen ayın gelir gideri');
      expect(both.content).toContain(`Gider ${money(7_000, 'EUR')}`);
      expect(both.content).not.toContain(tl(7_000));
    };
    await check();
    await db.query('UPDATE businesses SET archived_at=now() WHERE id=$1', [euro]);
    await check();
    // Dönemde kaydı olmayan arşiv, tek para birimli yanıtı bölmez.
    const december = await own(x).ask('Bu ay net kâr');
    expect(december.content).not.toContain('para birimleri');
    expect(december.content).not.toContain('Berlin');
  });

  it('gece yarısından sonra adı yazılan şubenin kendi iş günü kullanılır', async () => {
    const x = await account('Gece Kafe');
    const moda = await branchOf(x, x.businessId, 'Moda');
    await db.query('UPDATE branches SET day_cutoff_hour=5 WHERE id=$1', [moda]);
    await sale(x, x.businessId, moda, '2027-01-01T01:30', [['Pide', 'Yiyecek', 1, 20_000]]);
    await sale(x, x.businessId, x.branchId, '2027-01-01T00:30', [['Çay', 'İçecek', 1, 3_000]]);
    clock = new Date('2027-01-01T02:00:00+03:00');
    try {
      const day = { from: '2026-12-31', to: '2026-12-31', branchId: moda };
      const panelRows = (await own(x).panel('/sales-reports/sell-counts', { groupBy: 'category', ...day })).rows;
      expect(panelRows.map((r: any) => r.revenue)).toEqual([20_000]);
      const today = await own(x).ask('Moda şubesinde bugün kategori cirosu');
      expect(today.table.rows).toEqual([['Yiyecek', 1, tl(20_000), '%100']]);
      expect(today.content).toContain('Moda · Bugün (31 Aralık 2026)');
      expect((await own(x).ask('Moda şubesinde bu ay kategori cirosu')).content).toContain('1 Aralık 2026 – 31 Aralık 2026');
      expect((await own(x).ask('Moda şubesinde bu ay net kâr')).content).toContain(`Ciro ${tl(20_000)}`);
      expect((await own(x).ask('Moda şubesinde bugün kategori cirosu')).content).not.toContain('iş günü hâlâ');
      // Bütün şubeler: öne geçen güne bakılır, geride kalan gün söylenir.
      const all = await own(x).ask('Bugün kategori cirosu');
      expect(all.table.rows).toEqual([['İçecek', 1, tl(3_000), '%100']]);
      expect(all.content).toContain('Bazı şubelerde iş günü hâlâ 31 Aralık 2026');
    } finally {
      clock = NOW;
    }
  });

  it('ürün bilgisi gelmeyen fiş kategori ve personel yanıtında söylenir', async () => {
    const x = await account('Eksik Fiş');
    await sale(x, x.businessId, x.branchId, '2026-12-05T12:00', [['Çorba', 'Yiyecek', 1, 10_000]], { staff: 'Garson Ali' });
    await bareReceipt(x, x.businessId, x.branchId, '2026-12-06T12:00', 90_000, 'Garson Veli');
    await db.query('UPDATE sales SET service_charge=500, total=total+500 WHERE account_id=$1 AND total=10000', [x.accountId]);
    const r = await own(x).panel('/sales-reports/staff-matrix', { groupBy: 'product', measure: 'revenue', ...DECEMBER });
    expect(r.sections[0].rows.find((row: any) => row.name === 'Fiş ile kalemler arasındaki fark').value).toBe(90_000);
    const category = await own(x).ask('Bu ay kategori cirosu');
    expect(category.content).toContain(`Fiş toplamı ${tl(100_500)}; fark: servis ücreti ${tl(500)}, ürün bilgisi gelmeyen fişler ve fiş indirimleri ${tl(90_000)}`);
    expect((await own(x).ask('Bu ay garson satışları')).content).toContain(`Ürün bilgisi gelmeyen fişler ve fiş indirimleri (${tl(90_000)}) kişilere yazılmadı`);
  });

  it('iade satıştan fazlaysa anlamsız pay yazılmaz', async () => {
    const x = await account('İade Kafe');
    await sale(x, x.businessId, x.branchId, '2026-12-05T12:00', [['Çay', 'İçecek', 1, 3_000], ['Su', 'İkramlık', 1, 0]], { staff: 'Garson Ali' });
    await sale(x, x.businessId, x.branchId, '2026-12-06T12:00', [['Pide', 'Yiyecek', 1, 30_000]], { type: 'RETURN', staff: 'Garson Veli' });
    for (const q of ['Bu ay kategori cirosu', 'Bu ay garson satışları']) {
      const a = await own(x).ask(q);
      expect(a.table.rows.map((row: string[]) => row.at(-1))).toEqual(a.table.rows.map(() => '—'));
      expect(a.content).not.toContain('%');
      expect(a.content).toContain('pay hesaplanmadı');
    }
  });

  it('satışı ve iadesi eşit dönemin cirosu sıfırdır, "kayıt yok" değildir', async () => {
    const x = await account('Sıfır Kafe');
    await sale(x, x.businessId, x.branchId, '2026-12-05T12:00', [['Çay', 'İçecek', 1, 10_000]]);
    await sale(x, x.businessId, x.branchId, '2026-12-05T13:00', [['Çay', 'İçecek', 1, 10_000]], { type: 'RETURN' });
    const a = await own(x).ask('Bu ay net kâr');
    expect(a.content).toContain(`Ciro ${tl(0)}`);
    expect(a.content).not.toContain('girilmiş ciro ya da gider yok');
    await expense(x, x.businessId, x.branchId, '2026-12-06', 2_500);
    const b = await own(x).ask('Bu ay net kâr');
    expect(b.table.rows).toContainEqual(['Ciro', tl(0)]);
    expect(b.content).not.toContain('Kayıtlı ciro yok');
  });

  it('şube değişimi, raporun başka günlerle karşılaştırdığını söyler', async () => {
    const a = await ask('Şube ciroları geçen aya göre');
    expect(a.content).toContain('"Önceki dönem" sütunu hemen önceki 21 günü alır');
    const week = await ask('Geçen hafta şubelerin cirosu arttı mı?');
    expect(week.content).not.toContain('sütunu');
    // Aynı günlere bakan dönemde yüzde raporun yüzdesidir.
    const r = await panel('/sales-reports/branches', { from: '2026-12-14', to: '2026-12-20' });
    expect(week.table.rows.map((row: string[]) => row[3]).sort()).toEqual(r.rows.map((row: any) => (row.change === null ? '—' : signed(row.change))).sort());
  });

  it('stok zayisi yalnız hem satışı hem stoku görülebilen şubelerden sayılır', async () => {
    const waste = ['Stokta girilen zayi (maliyet)', 1, tl(4_000)];
    const labels = (a: any) => a.table.rows.map((row: string[]) => row[0]);
    const both = (sales: string, stock: string) => [{ permission: 'AI_USE', scope: 'ACCOUNT' }, { permission: 'SALES_VIEW', scope: sales }, { permission: 'STOCK_VIEW', scope: stock }];
    const stockOnly = (await member('Stok Kadıköy', both('ACCOUNT', 'BRANCH'), kadikoy)).token;
    await api(stockOnly).get('/stock/wastes').query({ branchId: A.branchId }).expect(403);
    const merkez = await ask('Merkez şubesinde bu ay zayi ne kadar?', stockOnly);
    expect(merkez.content).toContain('Stokta girilen zayi, stok yetkisi ya da modülü olmadığı için eklenmedi');
    expect(merkez.content).not.toContain('zayi kaydı yok.');
    expect(labels(merkez)).not.toContain(waste[0]);
    expect(merkez.sources.map((x: any) => x.label)).not.toContain('Stok zayi');
    const all = await ask('Bu ay zayi ne kadar?', stockOnly);
    expect(all.content).toContain('Görebildiğiniz stoklarda zayi kaydı yok.');
    expect(all.content).toContain('yalnız stokunu görebildiğiniz şubeleri kapsar');
    // Satışı yalnız Kadıköy'de görülen kişiye Merkez'in stok zayisi karışmaz.
    const salesOnly = (await member('Satış Kadıköy', both('BRANCH', 'ACCOUNT'), kadikoy)).token;
    const mixed = await ask('Bu ay zayi ne kadar?', salesOnly);
    expect(mixed.table.rows).toContainEqual(['Stokta girilen zayi (maliyet)', 0, '—']);
    expect(JSON.stringify(mixed)).not.toContain(tl(4_000));
    expect((await ask('Merkez şubesinde bu ay zayi ne kadar?')).table.rows).toContainEqual(waste);
    // Stok modülü Merkez'de kapalıysa hesap sahibine de "kayıt yok" denmez.
    const path = `/modules/branches/${A.branchId}/policy`;
    await api().put(path).send({ revision: (await panel(path, {})).revision, blocked: ['STOCK'] }).expect(200);
    try {
      expect((await ask('Merkez şubesinde bu ay zayi ne kadar?')).content).toContain('modülü olmadığı için eklenmedi');
    } finally {
      await api().put(path).send({ revision: (await panel(path, {})).revision, blocked: [] }).expect(200);
    }
  });

  it('dış bağlantının izinli grupları dışındaki stok verisi iptal yanıtına girmez', async () => {
    const call = async (categories: string[], args = {}) => {
      const { token } = (await api().post('/ai/connections').send({ name: `Grup ${categories.join()}`, days: 30, ...(categories.length ? { categories } : {}) }).expect(201)).body;
      return (await request(app.getHttpServer()).post('/mcp').set('Authorization', `Bearer ${token}`).send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'cancellations', arguments: args } }).expect(200)).body.result;
    };
    const sales = await call(['SALES']);
    expect(sales.structuredContent.text).toContain('izinli grupları dışında');
    expect(JSON.stringify(sales)).not.toMatch(/Stokta girilen zayi \(maliyet\)|stockWaste|stok\/zayi/);
    expect(sales.structuredContent.data.results[0].cancelledCount).toBe(1);
    for (const open of [[], ['SALES', 'OPERATIONS']]) expect((await call(open)).structuredContent.data.results[0]).toMatchObject({ stockWasteCount: 1, stockWasteCost: 4_000 });
  });

  it('görülemeyen ya da olmayan bir ad yazılınca başka yerin rakamı verilmez', async () => {
    const figures = /\d+,\d\d TL/;
    // Asistan izni yalnız Merkez'de olan kişi Kadıköy'ü adıyla sorar.
    for (const q of ['Kadıköy bu ay kategori cirosu', "Kadıköy'de bu ay kategori cirosu", 'Kadıköy şube kategori cirosu', 'Kadıköy şubemizde net kâr', "Kadıköy'ün bu ay net kârı"]) {
      const a = await ask(q, narrow);
      expect([q, a.table ?? null, a.content]).toEqual([q, null, expect.stringContaining('bulamadım')]);
      expect(a.content).toContain('Kadıköy');
      expect(a.content).not.toMatch(figures);
    }
    // Hiç olmayan ad: rapor çalışmaz.
    const res = (await api().post('/ai/ask').send({ text: 'Moda bu ay net kâr' }).expect(200)).body.messages[1];
    expect([res.intent, res.table ?? null]).not.toContain('net_profit');
    expect(res.content).not.toMatch(figures);
    expect((await ask('Moda şubemizde bu ay net kâr')).content).toContain('bulamadım');
    expect((await ask({ tool: 'net_profit', text: 'Kadıköy hariç net kâr' })).content).toContain('dışarıda bırakarak');
    // Hesap sahibi: asistanın kapalı olduğu şube.
    const path = `/modules/branches/${A.branchId}/policy`;
    await api().put(path).send({ revision: (await panel(path, {})).revision, blocked: ['AI'] }).expect(200);
    try {
      for (const q of ['Merkez bu ay net kâr', 'Merkez bu ay kategori cirosu']) expect([q, (await ask(q)).content]).toEqual([q, expect.stringContaining('bulamadım')]);
      expect((await ask('Bu ay net kâr')).content).toContain('Kadıköy · Bu ay');
    } finally {
      await api().put(path).send({ revision: (await panel(path, {})).revision, blocked: [] }).expect(200);
    }
    // Dış asistan: dönem metninde fazladan kalan ad.
    const { token } = (await api(narrow).post('/ai/connections').send({ name: 'Dar', days: 30 }).expect(201)).body;
    const mcp = async (period: string) => (await request(app.getHttpServer()).post('/mcp').set('Authorization', `Bearer ${token}`).send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'net_profit', arguments: { period } } }).expect(200)).body.result;
    const hidden = await mcp('kadıköy bu ay');
    expect(hidden.isError).toBe(true);
    expect(hidden.structuredContent).toMatchObject({ text: expect.stringContaining('bulamadım'), data: null });
    expect((await mcp('merkez bu ay')).structuredContent.data.results[0].revenue).toBe(75_000);
  });

  it('yanıt hangi şubeleri kapsadığını söyler; şube ve işletme adıyla sorulabilir', async () => {
    expect((await ask('Bu ay net kâr')).content).toMatch(/^Tüm şubeler · Bu ay/);
    expect((await ask('Bu ay net kâr', narrow)).content).toMatch(/^Merkez · Bu ay/);
    const plain = await ask("Kadıköy'de bu ay kategori cirosu");
    expect(plain.content).toMatch(/^Kadıköy · Bu ay/);
    expect(plain.table.rows).toEqual(await expected.sales_by_category({ ...DECEMBER, branchId: kadikoy }));

    const x = await account('Lezzet Dünyası');
    const second = (await own(x).api().post('/businesses').send({ name: 'Deniz Büfe' }).expect(201)).body.id;
    const [sahil, liman] = [await branchOf(x, second, 'Sahil'), await branchOf(x, second, 'Liman')];
    await sale(x, x.businessId, x.branchId, '2026-12-05T12:00', [['Çorba', 'Yiyecek', 1, 10_000]]);
    await sale(x, second, sahil, '2026-12-05T12:00', [['Tost', 'Yiyecek', 1, 2_000]]);
    await sale(x, second, liman, '2026-12-05T18:00', [['Ayran', 'İçecek', 1, 1_000]]);
    const profit = await own(x).ask('Deniz Büfe işletmesinin net kârı');
    expect(profit.content).toMatch(/^Deniz Büfe · Bu ay/);
    expect(profit.table.rows).toContainEqual(['Ciro', tl(3_000)]);
    expect(profit.sources[0].label).toContain('(bütün işletmeler)');
    const r = await own(x).panel('/finance/reports/profit', { groupBy: 'month', ...DECEMBER, businessId: second });
    expect(r.total.revenue).toBe(3_000);
    expect((await own(x).ask('Deniz Büfe en yoğun saat')).table.rows).toEqual([['12:00', 1, '%50'], ['18:00', 1, '%50']]);
    expect((await own(x).ask('Lezzet Dünyası kategori cirosu')).table.rows).toEqual([['Yiyecek', 1, tl(10_000), '%100']]);
    expect((await own(x).ask('Lezzet Dünyası Sahil şubesinde kategori cirosu')).content).toContain('bu işletmede bulamadım');
  });

  it('çok işletmeli, çok para birimli hesapta yanıt ve rapor sayısı sınırlıdır', async () => {
    const x = await account('Zincir');
    await sale(x, x.businessId, x.branchId, '2026-12-05T12:00', [['Çorba', 'Yiyecek', 1, 10_000]]);
    for (let i = 0; i < 13; i++) {
      const [business, branch] = [randomUUID(), randomUUID()];
      await db.query("INSERT INTO businesses(id,account_id,name,currency,updated_at) VALUES ($1,$2,$3,$4,now())", [business, x.accountId, `Dükkan ${i + 1}`, i % 2 ? 'EUR' : 'TRY']);
      await db.query('INSERT INTO branches(id,account_id,business_id,name,updated_at) VALUES ($1,$2,$3,$4,now())', [branch, x.accountId, business, `Yer ${i + 1}`]);
    }
    const spy = jest.spyOn(app.get(FinanceReportsService), 'profit');
    const a = await own(x).ask('Bu ay net kâr');
    expect(spy).toHaveBeenCalledTimes(10);
    spy.mockRestore();
    expect(a.content).toContain('4 işletme daha var');
    // Kaydı olan işletme sınırın dışında kalmaz.
    expect(a.table.rows).toContainEqual(['Zincir', 'Ciro', tl(10_000)]);
    expect(a.table.rows.length).toBeLessThanOrEqual(100);
  });

  it('saatin geri alındığı 62 günlük mola sorusu hata değil açıklama döndürür', async () => {
    const x = await account('Berlin Mola');
    await db.query("UPDATE businesses SET timezone='Europe/Berlin' WHERE id=$1", [x.businessId]);
    await db.query("UPDATE branches SET timezone='Europe/Berlin' WHERE id=$1", [x.branchId]);
    clock = new Date('2026-11-15T12:00:00+01:00');
    try {
      expect((await own(x).ask('Son 62 gün mola süreleri')).content).toContain('en fazla 62 günlük');
      expect((await own(x).ask('Son 60 gün mola süreleri')).content).toContain('mola kaydı yok');
    } finally {
      clock = NOW;
    }
  });

  // ---- Eksik kapsam, arşiv, para birimi ve kaynak bağlantıları ----

  const perms = (scope: string, ...keys: string[]) => keys.map((permission) => ({ permission, scope }));
  const setPolicy = async (x: SignedUp, branchId: string, blocked: string[]) => {
    const path = `/modules/branches/${branchId}/policy`;
    await own(x).api().put(path).send({ revision: (await own(x).panel(path, {})).revision, blocked }).expect(200);
  };
  const businessOf = async (x: SignedUp, name: string, currency = 'TRY') => {
    const id = (await own(x).api().post('/businesses').send({ name }).expect(201)).body.id as string;
    if (currency !== 'TRY') await db.query('UPDATE businesses SET currency=$2 WHERE id=$1', [id, currency]);
    return id;
  };
  /** Kategorisi verilen tek satırlı satış. */
  const sold = (x: SignedUp, businessId: string, branchId: string, at: string, category: string, total: number, opts = {}) => sale(x, businessId, branchId, at, [[`Ürün ${category}`, category, 1, total]], opts);

  it('adı yazılan işletmenin görülmeyen şubesi varsa söylenir', async () => {
    const x = await account('Kısmi Dünya');
    const deniz = await businessOf(x, 'Deniz Büfe');
    const [sahil, liman] = [await branchOf(x, deniz, 'Sahil'), await branchOf(x, deniz, 'Liman')];
    await sold(x, x.businessId, x.branchId, '2026-12-05T12:00', 'Yiyecek', 10_000);
    await sold(x, deniz, sahil, '2026-12-05T12:00', 'Yiyecek', 2_000);
    await sold(x, deniz, liman, '2026-12-05T12:00', 'Yiyecek', 7_000);
    const { token } = await member('Kısmi', perms('BRANCH', 'AI_USE', 'SALES_VIEW', 'FINANCE_VIEW'), [x.branchId, sahil], x);
    const check = async (who: string) => {
      const category = await ask('Deniz Büfe işletmesinde bu ay kategori cirosu', who, x);
      expect(category.content).toMatch(/^Deniz Büfe \(görebildiğiniz şubeler\) · Bu ay/);
      expect(category.table.rows).toEqual([['Yiyecek', 1, tl(2_000), '%100']]);
      expect((await ask('Deniz Büfe işletmesinin net kârı', who, x)).content).toMatch(/^Deniz Büfe \(görebildiğiniz şubeler\) · /);
      const all = await ask('Bu ay kategori cirosu', who, x);
      expect(all.content).toMatch(/^Görebildiğiniz şubeler · /);
      expect(all.table.rows).toEqual([['Yiyecek', 2, tl(12_000), '%100']]);
      // Panel raporu, asistanın görmediği şubeyi de gösterebilir.
      expect(all.sources[0].label).toBe('Satış sayıları · Kategori (panelde görebildiğiniz bütün şubeler)');
    };
    await check(token);
    await setPolicy(x, liman, ['AI']);
    try {
      await check(x.token);
    } finally {
      await setPolicy(x, liman, []);
    }
    const whole = await own(x).ask('Deniz Büfe işletmesinde bu ay kategori cirosu');
    expect(whole.content).toMatch(/^Deniz Büfe · Bu ay/);
    expect(whole.table.rows).toEqual([['Yiyecek', 2, tl(9_000), '%100']]);
    expect((await own(x).ask('Bu ay kategori cirosu')).sources[0].label).toBe('Satış sayıları · Kategori');
  });

  it('arşivdeki şubenin personel maliyeti bilinmiyorsa marj verilmez', async () => {
    const x = await account('Arşiv Kâr');
    const old = await branchOf(x, x.businessId, 'Kapanan');
    await sold(x, x.businessId, old, '2026-11-05T12:00', 'Yiyecek', 100_000);
    await expense(x, x.businessId, old, '2026-11-06', 10_000);
    const { membershipId } = await member('Eski Usta', perms('OWN', 'ATTENDANCE_VIEW'), old, x);
    await worked(membershipId, old, '2026-11-10', '09:00', '14:00', [], x);
    await db.query("INSERT INTO member_pay_rates(id,account_id,membership_id,pay_type,amount,effective_from,updated_at) VALUES ($1,$2,$3,'HOURLY',10000,'2026-01-01',now())", [randomUUID(), x.accountId, membershipId]);
    const before = await own(x).ask('Geçen ay net kâr');
    expect(before.content).toContain(`Tahmini net kâr ${tl(40_000)}, kâr marjı %40`);
    expect(before.table.rows).toContainEqual(['Personel maliyeti', tl(50_000)]);
    const file = async () => (await api(x.token, x).get('/finance/reports/profit/export').query({ groupBy: 'month', format: 'csv', ...NOVEMBER }).expect(200)).text;
    expect(await file()).toMatch(/40;"?Eksiksiz/);
    await db.query('UPDATE branches SET archived_at=now() WHERE id=$1', [old]);
    expect(await file()).toContain('Eksik; gerçek kâr daha düşük olabilir');
    for (const q of ['Geçen ay net kâr', 'Kapanan şubesinde geçen ay net kâr']) {
      const a = await own(x).ask(q);
      expect(a.content).toContain('Personel maliyeti eksik');
      expect(a.content).not.toMatch(/kâr marjı %|Personel maliyeti kaydı yok/);
      expect(a.table.rows).toEqual(expect.arrayContaining([['Personel maliyeti', 'Eksik hesaplandı'], ['Kâr marjı', '—']]));
    }
    const status = async (range: Record<string, string>) => (await own(x).panel('/finance/reports/profit', { groupBy: 'month', ...range })).staffCostStatus;
    // Arşivde o dönem çalışılmadıysa eksik yoktur.
    expect([await status(NOVEMBER), await status(DECEMBER)]).toEqual(['PARTIAL', 'OK']);
  });

  it('hesap çapında ve şube düzeyinde iki izni olan kişi hesabın bütün şubelerini görür', async () => {
    const x = await account('Çift İzin');
    const second = await branchOf(x, x.businessId, 'İkinci');
    for (const b of [x.branchId, second]) {
      await db.query("INSERT INTO open_shifts(id,account_id,branch_id,starts_at,ends_at,created_by_id,updated_at) VALUES ($1,$2,$3,'2026-12-23T09:00:00','2026-12-23T15:00:00',$4,now())", [randomUUID(), x.accountId, b, randomUUID()]);
    }
    for (const [view, manage, count] of [['ACCOUNT', 'BRANCH', 2], ['BRANCH', 'ACCOUNT', 2], ['BRANCH', 'BRANCH', 1]] as const) {
      const { token } = await member(`Vardiya ${view} ${manage}`, [...perms('ACCOUNT', 'AI_USE'), ...perms(view, 'SHIFT_VIEW'), ...perms(manage, 'SHIFT_MANAGE')], x.branchId, x);
      expect([view, manage, (await ask('Boşta kalan açık vardiyalar hangileri?', token, x)).content]).toEqual([view, manage, expect.stringContaining(`Önümüzdeki 7 günde ${count} açık vardiya`)]);
    }
  });

  it('bir işletmenin satışlarında iki para birimi varsa o işletmeye rakam verilmez', async () => {
    const x = await account('Karma');
    const duz = await businessOf(x, 'Düz');
    const branch = await branchOf(x, duz, 'Düz Şube');
    await sold(x, x.businessId, x.branchId, '2026-12-05T12:00', 'Yiyecek', 11_000);
    await sold(x, x.businessId, x.branchId, '2026-12-05T13:00', 'Yiyecek', 8_000, { currency: 'EUR' });
    await sold(x, duz, branch, '2026-12-05T12:00', 'İçecek', 5_000);
    const a = await own(x).ask('Bu ay kategori cirosu');
    expect(a.table.rows).toEqual([['Düz', 'İçecek', 1, tl(5_000), '%100']]);
    expect(a.content).toContain('Karma işletmesinde birden fazla para birimi olduğu için rakam verilmedi');
    expect(a.content).not.toMatch(/190,00|110,00|80,00/);
  });

  it('dönemi, etkin şubelerin iş günü belirler; bitmiş dönemde de geride kalan gün söylenir', async () => {
    const x = await account('Geç Kapanan');
    await db.query('UPDATE branches SET day_cutoff_hour=5 WHERE id=$1', [x.branchId]);
    const old = await branchOf(x, x.businessId, 'Eski');
    await db.query('UPDATE branches SET archived_at=now() WHERE id=$1', [old]);
    await sold(x, x.businessId, x.branchId, '2026-12-31T20:00', 'Yiyecek', 4_000);
    clock = new Date('2027-01-01T02:00:00+03:00');
    try {
      const today = await own(x).ask('Bugün kategori cirosu');
      expect(today.content).toContain('Bugün (31 Aralık 2026)');
      expect(today.content).not.toContain('iş günü hâlâ');
      expect(today.table.rows).toEqual([['Yiyecek', 1, tl(4_000), '%100']]);
      await branchOf(x, x.businessId, 'Erken');
      for (const q of ['Dün kategori cirosu', 'Geçen ay kategori cirosu']) expect([q, (await own(x).ask(q)).content]).toEqual([q, expect.stringContaining('iş günü hâlâ 31 Aralık 2026')]);
      expect((await own(x).ask('Geçen hafta kategori cirosu')).content).not.toContain('iş günü hâlâ');
    } finally {
      clock = NOW;
    }
  });

  it('arşivdeki işletmenin sabit maliyeti, diğer ödemesi ve elle girilen cirosu kendi para biriminde kalır', async () => {
    const x = await account('Etkin Lokanta');
    await sold(x, x.businessId, x.branchId, '2026-11-05T12:00', 'Yiyecek', 10_000);
    const place = async (name: string) => {
      const business = await businessOf(x, name, 'EUR');
      return { business, branch: await branchOf(x, business, `${name} Şube`) };
    };
    const [kira, odeme, elle] = [await place('Kira Kafe'), await place('Ödeme Kafe'), await place('Elle Kafe')];
    await fixedCost(x, kira.business, kira.branch, '2026-11-07', 3_000);
    await db.query("INSERT INTO other_payments(id,account_id,business_id,branch_id,direction,business_date,description,payment_method,amount,status,created_by_name,updated_at) VALUES ($1,$2,$3,$4,'PAYMENT','2026-11-08','Test','CASH',2000,'APPROVED','Test',now())", [randomUUID(), x.accountId, odeme.business, odeme.branch]);
    await db.query("INSERT INTO manual_revenues(id,account_id,business_id,branch_id,business_date,total,entered_by_name,updated_at) VALUES ($1,$2,$3,$4,'2026-11-09',4000,'Test',now())", [randomUUID(), x.accountId, elle.business, elle.branch]);
    await db.query("UPDATE businesses SET archived_at=now() WHERE account_id=$1 AND currency='EUR'", [x.accountId]);
    const rows = (await own(x).ask('Geçen ay net kâr')).table.rows;
    for (const row of [
      ['Etkin Lokanta', 'Tahmini net kâr', tl(10_000)], ['Kira Kafe', 'Sabit maliyetler', money(3_000, 'EUR')], ['Ödeme Kafe', 'Diğer ödemeler', money(2_000, 'EUR')], ['Elle Kafe', 'Ciro', money(4_000, 'EUR')],
    ]) expect(rows).toContainEqual(row);
  });
  async function fixedCost(x: SignedUp, businessId: string, branchId: string, day: string, amount: number) {
    const [category, cost] = [randomUUID(), randomUUID()];
    await db.query("INSERT INTO expense_categories(id,account_id,business_id,name,updated_at) VALUES ($1,$2,$3,'Kira',now())", [category, x.accountId, businessId]);
    await db.query("INSERT INTO recurring_costs(id,account_id,business_id,branch_id,category_id,name,amount,schedule,start_date,created_by_name,updated_at) VALUES ($1,$2,$3,$4,$5,'Kira',$6,'NONE','2026-01-01','Test',now())", [cost, x.accountId, businessId, branchId, category, amount]);
    await db.query('INSERT INTO recurring_cost_occurrences(id,account_id,business_id,branch_id,recurring_cost_id,due_date,amount,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,now())', [randomUUID(), x.accountId, businessId, branchId, cost, day, amount]);
  }

  it('ödenmemiş sabit maliyet ve ciro dışı satır söylenir', async () => {
    const x = await account('Kira Bekleyen');
    await sold(x, x.businessId, x.branchId, '2026-12-05T12:00', 'Yiyecek', 10_000);
    await db.query("INSERT INTO sale_items(id,account_id,sale_id,name,category,quantity,unit_price,total,non_revenue) SELECT $1,account_id,id,'Depozito','Diğer',1,2000,2000,true FROM sales WHERE account_id=$2", [randomUUID(), x.accountId]);
    await db.query('UPDATE sales SET total=12000, non_revenue_total=2000 WHERE account_id=$1', [x.accountId]);
    await fixedCost(x, x.businessId, x.branchId, '2026-12-07', 3_000);
    const category = await own(x).ask('Bu ay kategori cirosu');
    expect(category.content).toContain(`Ürün satış tutarı ${tl(10_000)}`);
    expect(category.content).toContain(`Fiş toplamı ${tl(12_000)}; fark: ciro dışı satırlar ${tl(2_000)}.`);
    expect((await own(x).ask('Bu ay net kâr')).content).toContain(`Sabit maliyetlerin ${tl(3_000)} tutarı henüz ödenmedi`);
  });

  it('yalnız önceki dönemde satan şube ve eksi ciro karşılaştırmada kalır', async () => {
    const x = await account('Değişen');
    const [eski, iade] = [await branchOf(x, x.businessId, 'Eski'), await branchOf(x, x.businessId, 'İadeli')];
    await sold(x, x.businessId, x.branchId, '2026-12-05T12:00', 'Yiyecek', 3_000);
    await sold(x, x.businessId, eski, '2026-11-10T12:00', 'Yiyecek', 6_000);
    await sold(x, x.businessId, iade, '2026-11-10T12:00', 'Yiyecek', 10_000, { type: 'RETURN' });
    await sold(x, x.businessId, iade, '2026-12-05T12:00', 'Yiyecek', 5_000);
    // Arşivdeki şube bu dönemin raporunda satır olarak gelmez; önceki dönemin satışı yine de sayılır.
    await db.query('UPDATE branches SET archived_at=now() WHERE id=$1', [eski]);
    const a = await own(x).ask('Şube ciroları geçen aya göre');
    expect(a.table.rows).toHaveLength(3);
    expect(a.table.rows).toContainEqual(['Değişen · Eski', 'Satış yok', tl(6_000), '-%100']);
    // -100,00 TL'den 50,00 TL'ye: artış %150.
    expect(a.table.rows).toContainEqual(['Değişen · İadeli', tl(5_000), tl(-10_000), '+%150']);
    expect(a.content).toContain(`Net ciro ${tl(8_000)}`);
  });

  it('iptal edilen stok zayisi sayılmaz', async () => {
    const row = async () => (await ask('Bu ay zayi ne kadar?')).table.rows[4];
    expect(await row()).toEqual(['Stokta girilen zayi (maliyet)', 1, tl(4_000)]);
    await db.query("UPDATE stock_wastes SET status='CANCELLED' WHERE account_id=$1", [A.accountId]);
    try {
      expect(await row()).toEqual(['Stokta girilen zayi (maliyet)', 0, '—']);
    } finally {
      await db.query("UPDATE stock_wastes SET status='ACTIVE' WHERE account_id=$1", [A.accountId]);
    }
  });

  it('kaynak bağlantısı yanıttaki şube ve dönemi açar, açamadığını etikette söyler', async () => {
    const source = (a: any, label: string) => a.sources.find((x: any) => x.label.startsWith(label));
    const branch = new URL((await ask("Kadıköy'de bu ay kategori cirosu")).sources[0].path, 'http://x');
    expect(Object.fromEntries(branch.searchParams)).toEqual({ groupBy: 'category', ...DECEMBER, branchId: kadikoy });
    // Finans raporları sayfası bu ayla açılır.
    expect((await ask('Bu ay net kâr')).sources[0]).toEqual({ label: 'Finans raporları · Tahmini kâr', path: '/panel/finans/raporlar' });
    expect((await ask('Geçen ay net kâr')).sources[0].label).toBe('Finans raporları · Tahmini kâr (dönemi sayfada seçin)');
    expect((await ask('Son 6 ayın gelir gideri')).sources[0].label).toContain('dönemi sayfada seçin');
    // Asistanda tek şube gören kişi, sayfayı da o şubeyle açar.
    expect((await ask('Bu ay net kâr', narrow)).sources[0]).toEqual({ label: 'Finans raporları · Tahmini kâr', path: `/panel/finans/raporlar?sube=${A.branchId}` });
    expect(source(await ask('Geçen ay zayi ne kadar?'), 'Stok zayi')).toEqual({ label: 'Stok zayi', path: '/panel/stok/zayi?bas=2026-11-01&bit=2026-11-30' });
    expect(source(await ask('Merkez şubesinde bu ay zayi ne kadar?'), 'Stok zayi').path).toBe(`/panel/stok/zayi?bas=2026-12-01&bit=2026-12-21&sube=${A.branchId}`);
  });

  it('arşivdeki adaşı değil etkin şube okunur; ücreti eksik kişi yalnız kendi şubesinde söylenir', async () => {
    const x = await account('Adaş');
    const old = await branchOf(x, x.businessId, 'Moda');
    await sold(x, x.businessId, old, '2026-12-05T12:00', 'Eski', 9_000);
    await db.query('UPDATE branches SET archived_at=now() WHERE id=$1', [old]);
    const moda = await branchOf(x, x.businessId, 'Moda');
    await sold(x, x.businessId, moda, '2026-12-05T12:00', 'Yeni', 1_000);
    expect((await own(x).ask('Moda şubesinde bu ay kategori cirosu')).table?.rows).toEqual([['Yeni', 1, tl(1_000), '%100']]);

    expect((await ask('Merkez şubesinde bu ay net kâr')).content).not.toContain('ücreti girilmediği');
    expect((await ask('Kadıköy şubesinde bu ay net kâr')).content).toContain('1 kişinin ücreti girilmediği');
  });

  it('kesilen tablo söylenir; saatlerin hepsi gösterilir', async () => {
    const x = await account('Uzun Gün');
    for (let i = 0; i < 18; i++) await sold(x, x.businessId, x.branchId, `2026-12-05T${String(i + 6).padStart(2, '0')}:10`, `Kategori ${i + 1}`, 1_000 * (i + 1));
    const hours = await own(x).ask('Bu ay en yoğun saatler');
    expect(hours.content).toContain('Toplam 18 fiş');
    expect(hours.table.rows).toHaveLength(18);
    expect(hours.table.rows.reduce((a: number, r: number[]) => a + r[1], 0)).toBe(18);
    const categories = await own(x).ask('Bu ay kategori cirosu');
    expect(categories.table.rows).toHaveLength(15);
    expect(categories.table.rows[0]).toEqual(['Kategori 18', 1, tl(18_000), '%10,5']);
    expect(categories.content).toContain('ilk 15 satır');
    expect((await ask('Bu ay kategori cirosu')).content).not.toContain('ilk 15 satır');
  });

  it('mola sınırına ulaşılınca toplamın eksik olduğu söylenir', async () => {
    const x = await account('Çok Mola');
    const { membershipId } = await member('Sık Molacı', perms('OWN', 'ATTENDANCE_VIEW'), x.branchId, x);
    const record = await worked(membershipId, x.branchId, '2026-12-10', '09:00', '17:00', [], x);
    const add = (from: number, to: number) =>
      db.query("INSERT INTO attendance_breaks(id,account_id,attendance_record_id,membership_id,started_at,ended_at,paid,limit_minutes,updated_at) SELECT gen_random_uuid(),$1,$2,$3,'2026-12-10T06:00:00'::timestamp+i*interval '10 seconds','2026-12-10T06:00:05'::timestamp+i*interval '10 seconds',true,30,now() FROM generate_series($4::int,$5::int) i", [x.accountId, record, membershipId, from, to]);
    await add(1, 1_999);
    expect((await own(x).ask('Bu ay mola süreleri')).content).not.toContain('Yalnız son');
    await add(2_000, 2_001);
    expect((await own(x).ask('Bu ay mola süreleri')).content).toContain('Yalnız son 2.000 mola sayıldı');
  });

  it('dış bağlantıya Personel grubu verilmediyse personel maliyeti net kâr yanıtına girmez', async () => {
    const call = async (categories: string[], name = 'net_profit') => {
      const { connection, token } = (await api().post('/ai/connections').send({ name: `Kâr ${name} ${categories.join()}`, days: 30, categories }).expect(201)).body;
      const out = (await request(app.getHttpServer()).post('/mcp').set('Authorization', `Bearer ${token}`).send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }).expect(200)).body.result.structuredContent;
      // Açık bağlantı sayısı sınırlıdır.
      await api().post(`/ai/connections/${connection.id}/revoke`).expect(200);
      return out;
    };
    const finance = await call(['FINANCE']);
    expect(finance.text).toContain('Personel maliyeti, bu bağlantının izinli grupları dışında');
    expect(finance.text).not.toContain('kâr marjı %');
    // 900,00 ciro - 250,00 gider; personel maliyeti (75,00) sızmaz.
    expect(finance.data.results[0]).toMatchObject({ revenue: 90_000, expenses: 25_000, staffCost: null, marginPct: null, staffWithoutRate: null, profit: 65_000 });
    expect(secretScan(finance)).not.toMatch(/7500|75,00|57500|575,00/);
    expect((await call(['FINANCE', 'STAFF'])).data.results[0]).toMatchObject({ staffCost: 7_500, profit: 57_500, marginPct: null, staffWithoutRate: 1 });
    // Farkın nedeninde de öyle.
    const why = await call(['FINANCE'], 'profit_why');
    expect(why.data.results[0]).toMatchObject({ profit: 65_000, hints: { staff: 'EXCLUDED' } });
    expect(why.text).toContain('Personel maliyeti kıyasa girmedi.');
    expect(secretScan(why)).not.toMatch(/7500|75,00|57500|575,00/);
    const shops = await call(['FINANCE'], 'branch_profit');
    expect(shops.data.results[0].branches.every((b: any) => b.staffStatus === 'EXCLUDED' && b.marginPct === null)).toBe(true);
    // Kâr yalnız ciro eksi giderdir; personel tutarı ne kârda ne maliyette görünür.
    expect(shops.data.results[0].branches.map((b: any) => [b.revenue, b.cost, b.profit])).toEqual([[75_000, 20_000, 55_000], [15_000, 5_000, 10_000]]);
    expect(shops.data.results[0].branches[0]).not.toHaveProperty('staffCost');
    const need = await call(['FINANCE'], 'break_even');
    expect(need.data.results[0].staffStatus).toBe('EXCLUDED');
    expect(secretScan(need)).not.toMatch(/7500|75,00/);
    expect((await call(['FINANCE', 'STAFF'], 'profit_why')).data.results[0]).toMatchObject({ profit: 57_500 });
    // Satış grubu verilmemiş bağlantı personel maliyetini alır, ciroya oranını almaz.
    const labor = (await call(['STAFF'], 'labor_cost')).data.results[0];
    expect(labor.cost).toBeGreaterThan(0);
    expect(labor.ratioPct).toBeNull();
    expect((await call(['STAFF', 'SALES'], 'labor_cost')).data.results[0].ratioPct).toBeGreaterThan(0);
    expect((await call(['OPERATIONS'], 'stock_value')).data.results[0].value).toBe(36_000);
  });

  it('görülmeyen şubenin adı gündelik bir sözcükse de başka şubenin rakamı verilmez', async () => {
    const x = await account('Sıradan Adlar');
    await sold(x, x.businessId, x.branchId, '2026-12-05T12:00', 'Yiyecek', 10_000);
    for (const name of ['Büyük', 'Genel', 'Toplam']) await branchOf(x, x.businessId, name);
    const { token } = await member('Merkezci', perms('BRANCH', 'AI_USE', 'SALES_VIEW'), x.branchId, x);
    for (const name of ['Büyük', 'Genel', 'Toplam']) {
      const a = await ask(`${name} şubesinde bu ay kategori cirosu`, token, x);
      expect([name, a.table ?? null, a.content]).toEqual([name, null, expect.stringContaining(`"${name}" adını`)]);
      expect(a.content).not.toMatch(/\d+,\d\d TL/);
      // Şubeyi gören kişi için ad tanınır.
      expect((await own(x).ask(`${name} şubesinde bu ay kategori cirosu`)).content).toContain(`${name} · Bu ay`);
    }
    expect((await ask('Bu şubede bu ay kategori cirosu', token, x)).content).toContain(tl(10_000));
  });
});
