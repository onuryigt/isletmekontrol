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

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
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

const tl = (minor: number) => money(minor, 'TRY');
const pct = (v: number) => `%${v.toLocaleString('tr-TR')}`;
const signed = (v: number) => `${v > 0 ? '+' : ''}${v.toLocaleString('tr-TR')}%`;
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

  const api = (token = A.token, account = A) => as(app, token, account.accountId);
  const panel = async (path: string, query: Record<string, string>, token = A.token, account = A) => (await api(token, account).get(path).query(query).expect(200)).body;
  const ask = async (body: string | Record<string, unknown>, token = A.token, account = A) => {
    const res = await api(token, account).post('/ai/ask').send(typeof body === 'string' ? { text: body } : body).expect(200);
    expect(res.body.credits).toBe(0);
    return res.body.messages[1];
  };

  async function member(name: string, permissions: { permission: string; scope: string }[], branchId: string) {
    const role = (await api().post('/roles').send({ name: `Rol ${name}`, permissions }).expect(201)).body;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('rapor'), roleId: role.id, units: [{ branchId }] }).expect(201);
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

  async function worked(membershipId: string, branchId: string, day: string, from: string, to: string, breaks: { from: string; to: string; paid: boolean; limit: number }[]) {
    const ist = (hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString().slice(0, 19);
    const id = randomUUID();
    await db.query('INSERT INTO attendance_records(id,account_id,branch_id,membership_id,clock_in_at,clock_out_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,now())', [id, A.accountId, branchId, membershipId, ist(from), ist(to)]);
    for (const b of breaks) {
      await db.query('INSERT INTO attendance_breaks(id,account_id,attendance_record_id,membership_id,started_at,ended_at,paid,limit_minutes,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())', [randomUUID(), A.accountId, id, membershipId, ist(b.from), ist(b.to), b.paid, b.limit]);
    }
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
    A = await signup(app, 'Rapor Kafe');
    B = await signup(app, 'Öbür Lokanta');
    for (const m of ['AI', 'FINANCE', 'STOCK']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    for (const m of ['AI', 'FINANCE']) await api(B.token, B).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kadikoy = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;

    const wide = ['SALES_VIEW', 'ATTENDANCE_VIEW', 'FINANCE_VIEW'].map((permission) => ({ permission, scope: 'ACCOUNT' }));
    narrow = (await member('Dar Yönetici', [...wide, { permission: 'AI_USE', scope: 'BRANCH' }], A.branchId)).token;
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
    expect(a.content).toContain('+125%');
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
    expect(r.total).toMatchObject({ revenue: 90_000, expenses: 25_000, staffCost: 7_500, profit: 57_500, marginPct: 63.9 });
    expect(a.table.rows).toEqual(expect.arrayContaining([
      ['Ciro', tl(r.total.revenue)], ['Giderler', tl(r.total.expenses)], ['Personel maliyeti', tl(r.total.staffCost)], ['Tahmini net kâr', tl(r.total.profit)], ['Kâr marjı', pct(r.total.marginPct)],
    ]));
    expect(a.content).toContain(`Tahmini net kâr ${tl(57_500)}, kâr marjı %63,9`);
    expect(a.content).toContain('1 kişinin ücreti girilmediği');
    expect(a.content).toContain(DEC_TEXT);
    const nov = await ask('Geçen ay net kâr ne kadar?');
    expect(nov.content).toContain('kâr güvenilir değil');
    expect(nov.table.rows).toContainEqual(['Giderler', 'Kayıt yok']);
    expect((await ask('Mayıs ayında net kâr')).content).toContain('kâr hesaplanamıyor');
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
      expect(a.content).toContain(t.key === 'income_expense' ? '1 Temmuz 2026 – 21 Aralık 2026' : DEC_TEXT);
    }
  });

  it('okunamayan dönem için başka dönemin rakamı verilmez', async () => {
    for (const text of ['Geçen yıl kategori cirosu', '15 Aralık garson satışları', 'Hafta sonu en yoğun saat']) {
      const res = await api().post('/ai/ask').send({ text }).expect(200);
      expect(REPORTS.map((t) => t.key)).not.toContain(res.body.messages[1].intent);
      expect(res.body.messages[1].table ?? null).toBeNull();
    }
    const a = await ask({ tool: 'sales_by_category', text: '15 Aralık kategori cirosu' });
    expect(a.content).toContain('dönemi okuyamadım');
    expect(a.table ?? null).toBeNull();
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
});
