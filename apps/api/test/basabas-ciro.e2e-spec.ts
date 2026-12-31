/** Başabaş ciro (docs/sozlesme/basabas-ciro.md). Bugün 16 Haziran 2026; örnek aylar mart, nisan ve mayıs. */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { AccessService } from '../src/access/access.service';
import { FinanceReportsService } from '../src/finance/finance-reports.service';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

describe('başabaş ciro', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  const cats: Record<string, string> = {};
  const api = (p = A) => as(app, p.token, p.accountId);
  const get = async (q = '', p = A) => (await api(p).get(`/finance/reports/break-even${q}`).expect(200)).body;
  const insert = async (table: string, cols: Record<string, unknown>, own = A) => {
    const all: Record<string, unknown> = { id: randomUUID(), account_id: own.accountId, business_id: own.businessId, updated_at: new Date(), ...cols };
    await db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => '$' + (i + 1)).join(', ')})`, Object.values(all));
    return all.id as string;
  };

  beforeAll(async () => {
    app = await createTestApp();
    app.get(FinanceReportsService).now = () => new Date('2026-06-16T15:00:00Z');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Başabaş Kafe');
    B = await signup(app, 'Öbür Kafe');
    for (const x of [A, B]) await api(x).put('/modules/FINANCE').send({ enabled: true }).expect(200);

    const source = await insert('sales_sources', { name: 'Kasa', kind: 'FILE' });
    const sale = async (day: string, total: number) => {
      const id = randomUUID();
      await insert('sales', { id, branch_id: A.branchId, source_id: source, external_id: id, sold_at: `${day}T09:00:00`, type: 'SALE', status: 'COMPLETED', total });
    };
    // Mart gideri girilmemiş: örnek olamaz.
    await sale('2026-03-10', 5_000_000);
    await sale('2026-04-10', 1_000_000);
    await sale('2026-05-25', 1_000_000);
    await sale('2026-06-05', 300_000);
    await sale('2026-06-16', 100_000);

    cats.et = await insert('expense_categories', { name: 'Et', system_key: 'SUPPLIES' });
    cats.elektrik = await insert('expense_categories', { name: 'Elektrik', system_key: 'UTILITIES' });
    cats.dolap = await insert('expense_categories', { name: 'Yeni dolap' });
    const spend = (day: string, category: string, amount: number) =>
      insert('expenses', { branch_id: A.branchId, category_id: category, business_date: day, amount, payment_method: 'CASH', created_by_name: 'Test' });
    await spend('2026-04-05', cats.et, 300_000);
    await spend('2026-05-05', cats.et, 500_000);
    await spend('2026-04-07', cats.elektrik, 40_000);
    await spend('2026-05-07', cats.elektrik, 60_000);
    await spend('2026-05-08', cats.dolap, 400_000);

    // Kiranın gideri iki kez sayılmaz; nisan kirası bu ayın yükü değildir.
    const rent = await insert('recurring_costs', { branch_id: A.branchId, category_id: cats.elektrik, name: 'Kira', amount: 200_000, schedule: 'MONTHLY', month_days: [1], start_date: '2026-01-01', created_by_name: 'Test' });
    const paid = await spend('2026-06-01', cats.elektrik, 210_000);
    const due = (day: string, amount: number, over: object) => insert('recurring_cost_occurrences', { branch_id: A.branchId, recurring_cost_id: rent, due_date: day, amount, ...over });
    await due('2026-04-01', 190_000, { status: 'PENDING' });
    await due('2026-06-01', 200_000, { status: 'PAID', expense_id: paid });
    await due('2026-06-28', 40_000, { status: 'PENDING' });
    await due('2026-06-29', 90_000, { status: 'SKIPPED' });
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('gider payı gideri girilmiş tam aylardan, sabit yük bu aydan gelir', async () => {
    const r = await get();
    expect(r).toMatchObject({ status: 'OK', currency: 'TRY', today: '2026-06-16', month: { from: '2026-06-01', to: '2026-06-30' }, revenue: 400_000, staffStatus: 'NONE' });
    expect(r.basis).toMatchObject({ partial: false, revenue: 2_000_000, variable: 1_200_000 });
    expect(r.basis.months.map((m: any) => m.key)).toEqual(['2026-04', '2026-05']);
    expect(r.fixed).toEqual({ recurring: 250_000, expenses: 50_000, staff: 0, total: 300_000, pending: 40_000, moved: 0 });
    // %60'ı gidere gidiyor: 300.000 / 0,4.
    expect(r.result).toMatchObject({ variablePct: 60, breakEven: 750_000, reached: false, daysLeft: 15, perDay: 30_000 });
    expect(r.categories.map((c: any) => [c.name, c.behavior, c.monthly, c.canManage])).toEqual([['Et', 'VARIABLE', 400_000, true], ['Yeni dolap', 'VARIABLE', 200_000, true], ['Elektrik', 'FIXED', 50_000, true]]);
  });

  it('kapanmış şubenin satışı ve gideri hesaba girmez', async () => {
    const before = await get();
    const kapali = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kapanan' }).expect(201)).body.id;
    const source = await insert('sales_sources', { name: 'Eski kasa', kind: 'FILE' });
    for (const day of ['2026-05-20', '2026-06-10']) {
      const id = randomUUID();
      await insert('sales', { id, branch_id: kapali, source_id: source, external_id: id, sold_at: `${day}T09:00:00`, type: 'SALE', status: 'COMPLETED', total: 3_000_000 });
      await insert('expenses', { branch_id: kapali, category_id: cats.elektrik, business_date: day, amount: 700_000, payment_method: 'CASH', created_by_name: 'Test' });
    }
    expect((await get()).revenue).toBe(before.revenue + 3_000_000);
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [kapali]);
    expect(await get()).toEqual(before);
  });

  it('bir kerelik gider hesaptan çıkarılır; seçim kaydedilir ve işlem kaydına yazılır', async () => {
    await api().patch(`/finance/categories/${cats.dolap}`).send({ costBehavior: 'BIR_KERE' }).expect(400);
    await api().patch(`/finance/categories/${cats.dolap}`).send({ costBehavior: 'IGNORE' }).expect(200);
    const r = await get(`?branchId=${A.branchId}`);
    expect(r.basis.variable).toBe(800_000);
    expect(r.result).toMatchObject({ variablePct: 40, breakEven: 500_000 });
    expect(r.categories.find((c: any) => c.id === cats.dolap)).toMatchObject({ behavior: 'IGNORE', monthly: 200_000 });
    const { rows } = await db.query(`SELECT meta FROM audit_logs WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1`, [cats.dolap]);
    expect(rows[0].meta).toMatchObject({ name: 'Yeni dolap', costBehavior: 'IGNORE', previousCostBehavior: 'VARIABLE' });
  });

  it('gider cirodan çoksa ve örnek ay yoksa sayı uydurulmaz', async () => {
    await db.query(`UPDATE expenses SET amount = 1700000 WHERE category_id = $1 AND business_date = '2026-05-05'`, [cats.et]);
    expect(await get()).toMatchObject({ status: 'NO_MARGIN', result: null });
    await db.query(`UPDATE expense_categories SET cost_behavior = 'FIXED' WHERE id = $1`, [cats.et]);
    expect(await get()).toMatchObject({ status: 'NO_EXPENSES', result: null });
    expect(await get('', B)).toMatchObject({ status: 'NO_REVENUE', result: null, categories: [] });
  });

  it('tam ayı olmayan yeni işletmede iki haftası dolmuş ay örnek olur', async () => {
    const own = { branch_id: B.branchId };
    const source = await insert('sales_sources', { name: 'Kasa', kind: 'FILE' }, B);
    const id = randomUUID();
    await insert('sales', { ...own, id, source_id: source, external_id: id, sold_at: '2026-06-08T09:00:00', type: 'SALE', status: 'COMPLETED', total: 400_000 }, B);
    // Satışın ilk günü ayın 2'si: 16 Haziran'da on beşinci gündür.
    const first = randomUUID();
    await insert('sales', { ...own, id: first, source_id: source, external_id: first, sold_at: '2026-06-02T09:00:00', type: 'SALE', status: 'COMPLETED', total: 100_000 }, B);
    const cat = await insert('expense_categories', { name: 'Et' }, B);
    const rent = await insert('expense_categories', { name: 'Kira', system_key: 'RENT' }, B);
    const spend = (category: string, amount: number) => insert('expenses', { ...own, category_id: category, business_date: '2026-06-08', amount, payment_method: 'CASH', created_by_name: 'Test' }, B);
    await spend(cat, 250_000);
    await spend(rent, 100_000);
    const r = await get('', B);
    expect(r.basis).toMatchObject({ partial: true, revenue: 500_000, variable: 250_000 });
    expect(r).toMatchObject({ status: 'OK', fixed: { total: 100_000 }, result: { breakEven: 200_000, reached: true, day: '2026-06-08', perDay: 0 } });
    const reports = app.get(FinanceReportsService);
    const now = reports.now;
    reports.now = () => new Date('2026-06-12T15:00:00Z');
    expect(await get('', B)).toMatchObject({ status: 'NO_REVENUE', basis: { partial: false } });
    reports.now = now;
  });

  /** Denetimin iki örneği: 25 Kasım'da açılan işletme ve elle yazılan kiranın sabit maliyete geçmesi. */
  const newShop = async (name: string) => {
    const p = await signup(app, name);
    await api(p).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const source = await insert('sales_sources', { name: 'Kasa', kind: 'FILE' }, p);
    const cat = async (key: string) => insert('expense_categories', { name: key, system_key: key }, p);
    return {
      p,
      et: await cat('SUPPLIES'), kira: await cat('RENT'),
      sale: async (day: string, total: number) => {
        const id = randomUUID();
        await insert('sales', { id, branch_id: p.branchId, source_id: source, external_id: id, sold_at: `${day}T09:00:00`, type: 'SALE', status: 'COMPLETED', total }, p);
      },
      spend: (day: string, category: string, amount: number) => insert('expenses', { branch_id: p.branchId, category_id: category, business_date: day, amount, payment_method: 'CASH', created_by_name: 'Test' }, p),
      rent: async (category: string, dues: [string, number][]) => {
        const id = await insert('recurring_costs', { branch_id: p.branchId, category_id: category, name: 'Kira', amount: dues[0][1], schedule: 'MONTHLY', month_days: [1], start_date: dues[0][0], created_by_name: 'Test' }, p);
        for (const [day, amount] of dues) await insert('recurring_cost_occurrences', { branch_id: p.branchId, recurring_cost_id: id, due_date: day, amount, status: 'PENDING' }, p);
      },
    };
  };
  const at = async <T>(iso: string, work: () => Promise<T>) => {
    const reports = app.get(FinanceReportsService);
    const now = reports.now;
    reports.now = () => new Date(iso);
    try { return await work(); } finally { reports.now = now; }
  };

  it('ay ortasında başlayan işletmede yarım ay örnek alınmaz', async () => {
    const s = await newShop('Yeni Açılan');
    await s.sale('2026-11-25', 1_000_000);
    await s.spend('2026-11-26', s.et, 350_000);
    await s.rent(s.kira, [['2026-12-01', 3_000_000]]);
    await s.sale('2026-12-01', 4_000_000);
    expect(await at('2026-12-05T15:00:00Z', () => get('', s.p))).toMatchObject({ status: 'NO_FULL_MONTH', result: null, basis: { months: [] } });
    // İki hafta dolunca aralığın kendisi örnek olur; kasım yine sayılmaz.
    await s.spend('2026-12-02', s.et, 2_000_000);
    expect(await at('2026-12-16T15:00:00Z', () => get('', s.p))).toMatchObject({ status: 'OK', basis: { partial: true, revenue: 4_000_000, variable: 2_000_000 }, result: { breakEven: 6_000_000 } });
    // Ayın ilk günlerinde başlayan işletmenin o ayı tamdır.
    await s.sale('2026-11-03', 1_000_000);
    expect(await at('2026-12-05T15:00:00Z', () => get('', s.p))).toMatchObject({ status: 'OK', basis: { partial: false, revenue: 2_000_000, variable: 350_000 } });
  });

  it('elle yazılan kira sabit maliyete geçince iki kez sayılmaz', async () => {
    const s = await newShop('Kirayı Taşıyan');
    for (const m of ['10', '11']) {
      await s.sale(`2026-${m}-02`, 10_000_000);
      await s.spend(`2026-${m}-03`, s.et, 4_000_000);
      await s.spend(`2026-${m}-01`, s.kira, 6_000_000);
    }
    await s.spend('2026-11-09', s.kira, 1_000_000);
    const before = await at('2026-12-05T15:00:00Z', () => get('', s.p));
    expect(before.fixed).toMatchObject({ recurring: 0, expenses: 6_500_000, moved: 0, total: 6_500_000 });
    await s.rent(s.kira, [['2026-12-01', 6_000_000], ['2027-01-01', 6_000_000]]);
    const after = await at('2026-12-05T15:00:00Z', () => get('', s.p));
    // Kasımın ek 10.000 lirası hâlâ elle giderdir: aylık ortalaması 5.000.
    expect(after.fixed).toMatchObject({ recurring: 6_000_000, expenses: 500_000, moved: 6_000_000, total: 6_500_000 });
    expect(after.result.breakEven).toBe(before.result.breakEven);
    expect(after.categories.find((c: any) => c.id === s.kira)).toMatchObject({ monthly: 500_000 });
  });

  it('eski yanıt yeniden kurulurken o yanıtın günü esas alınır', async () => {
    const s = await newShop('Yılbaşı');
    await s.sale('2026-11-02', 1_000_000);
    await s.spend('2026-11-03', s.et, 400_000);
    await s.rent(s.kira, [['2026-12-01', 600_000], ['2027-01-01', 900_000]]);
    const reports = app.get(FinanceReportsService);
    const { rows } = await db.query('SELECT user_id FROM memberships WHERE account_id = $1 LIMIT 1', [s.p.accountId]);
    const loaded = await app.get(AccessService).load(rows[0].user_id, s.p.accountId);
    if (!loaded.ok) throw new Error('yetki okunamadı');
    const read = (until?: string) => at('2027-01-01T15:00:00Z', () => reports.breakEven(loaded.access, {}, true, until));
    expect(await read()).toMatchObject({ month: { from: '2027-01-01' }, fixed: { recurring: 900_000 } });
    expect(await read('2026-12-31')).toMatchObject({ today: '2026-12-31', month: { from: '2026-12-01', to: '2026-12-31' }, fixed: { recurring: 600_000 }, result: { breakEven: 1_000_000 } });
  });

  it('başka hesap göremez ve değiştiremez', async () => {
    await api(B).get(`/finance/reports/break-even?branchId=${A.branchId}`).expect(404);
    await api(B).patch(`/finance/categories/${cats.et}`).send({ costBehavior: 'FIXED' }).expect(404);
  });
});
