/** Kâr neden değişti (docs/sozlesme/kar-neden-degisti.md). Mart, şubat ile kıyaslanır. */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const MART = 'from=2026-03-01&to=2026-03-31';

describe('kâr neden değişti', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let ikinci: string;
  const api = (p = A) => as(app, p.token, p.accountId);
  const get = async (path: string) => (await api().get(`/finance/reports/${path}`).expect(200)).body;
  const insert = async (table: string, cols: Record<string, unknown>) => {
    const all: Record<string, unknown> = { id: randomUUID(), account_id: A.accountId, business_id: A.businessId, updated_at: new Date(), ...cols };
    const marks = Object.keys(all).map((_, i) => '$' + (i + 1));
    await db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${marks.join(', ')})`, Object.values(all));
    return all.id as string;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kâr Kafe');
    B = await signup(app, 'Öbür Kafe');
    for (const x of [A, B]) await api(x).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    ikinci = (await api().post('/branches').send({ businessId: A.businessId, name: 'İkinci' }).expect(201)).body.id;

    const source = await insert('sales_sources', { name: 'Kasa', kind: 'FILE' });
    const sale = async (day: string, total: number, branch = A.branchId) => {
      const id = randomUUID();
      await insert('sales', { id, branch_id: branch, source_id: source, external_id: id, sold_at: `${day}T09:00:00`, type: 'SALE', status: 'COMPLETED', total });
    };
    await sale('2026-02-10', 1_000_000);
    await sale('2026-03-10', 900_000);
    await sale('2026-03-11', 50_000, ikinci);

    const cat = async (name: string) => insert('expense_categories', { name });
    const [et, sut, kira] = [await cat('Et'), await cat('Süt'), await cat('Kira gideri')];
    const spend = (day: string, category: string, amount: number, over: object = {}) =>
      insert('expenses', { branch_id: A.branchId, category_id: category, business_date: day, amount, payment_method: 'CASH', created_by_name: 'Test', ...over });
    await spend('2026-02-05', et, 200_000);
    await spend('2026-02-06', sut, 50_000);
    await spend('2026-03-05', et, 320_000);
    await spend('2026-03-06', sut, 50_000);
    await spend('2026-03-07', et, 999_000, { deleted_at: new Date() });

    // Kira: şubatta 100.000 beklenip 110.000 ödendi, martta 150.000 bekliyor. Ödemenin gideri ayrıca sayılmaz.
    const rent = await insert('recurring_costs', { branch_id: A.branchId, category_id: kira, name: 'Dükkân kirası', amount: 150_000, schedule: 'MONTHLY', month_days: [1], start_date: '2026-01-01', created_by_name: 'Test' });
    const paid = await spend('2026-02-01', kira, 110_000);
    const due = (day: string, amount: number, over: object) => insert('recurring_cost_occurrences', { branch_id: A.branchId, recurring_cost_id: rent, due_date: day, amount, ...over });
    await due('2026-02-01', 100_000, { status: 'PAID', expense_id: paid });
    await due('2026-03-01', 150_000, { status: 'PENDING' });
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('fark tahmini kâr raporunun iki dönemidir; etkiler ve dökümler farkı kuruşu kuruşuna verir', async () => {
    const w = await get(`profit-why?${MART}`);
    expect(w).toMatchObject({ compare: 'previous', previous: { from: '2026-02-01', to: '2026-02-28' }, comparable: true, currency: 'TRY', running: false });
    const [now, old] = [await get(`profit?${MART}`), await get('profit?from=2026-02-01&to=2026-02-28')];
    const r = w.result;
    expect([r.after.profit, r.before.profit, r.diff]).toEqual([now.total.profit, old.total.profit, now.total.profit - old.total.profit]);
    expect(r.diff).toBe(-210_000);
    expect(r.effects.map((e: any) => [e.key, e.before, e.after, e.effect])).toEqual([
      ['expenses', 250_000, 370_000, -120_000], ['revenue', 1_000_000, 950_000, -50_000], ['fixedCosts', 110_000, 150_000, -40_000],
    ]);
    // Değişmeyen tür listede yer almaz.
    expect(r.categories).toEqual({ items: [{ key: expect.any(String), name: 'Et', before: 200_000, after: 320_000, diff: 120_000 }], rest: { count: 0, diff: 0 } });
    expect(r.fixedCosts.items).toEqual([{ key: expect.any(String), name: 'Dükkân kirası', before: 110_000, after: 150_000, diff: 40_000 }]);
    expect(r.hints).toMatchObject({ staff: 'OK', pendingFixedCosts: 150_000, noExpenses: { before: false, after: false } });
  });

  it('yayılan sabit maliyet dönem payıyla bölünür; toplam rapordakiyle aynıdır', async () => {
    const w = await get('profit-why?from=2026-03-01&to=2026-03-10&spread=true');
    const now = await get('profit?from=2026-03-01&to=2026-03-10&spread=true');
    expect(w.previous).toEqual({ from: '2026-02-01', to: '2026-02-10' });
    expect(w.result.after.profit).toBe(now.total.profit);
    const rent = w.result.fixedCosts.items[0];
    expect(rent.after).toBe(now.total.fixedCosts);
    expect(w.result.effects.find((e: any) => e.key === 'fixedCosts').effect).toBe(-(rent.after - rent.before));
  });

  it('şube süzülür, geçen yılla kıyaslanır; kaydı olmayan dönem söylenir', async () => {
    const one = await get(`profit-why?${MART}&branchId=${ikinci}`);
    expect(one.result).toMatchObject({ diff: 50_000, hints: { noRevenue: { before: true, after: false } }, categories: { items: [] } });
    const year = await get(`profit-why?${MART}&compare=lastYear`);
    expect(year.previous).toEqual({ from: '2025-03-01', to: '2025-03-31' });
    expect(year.result.before.profit).toBe(0);
    await api().get(`/finance/reports/profit-why?${MART}&compare=week`).expect(400);
  });

  it('şube şube kâr: satırların toplamı raporun toplamıdır, önceki dönem yanında gelir', async () => {
    const r = await get(`profit?${MART}&groupBy=branch`);
    const day = await get(`profit?${MART}`);
    expect(r.total).toEqual(day.total);
    expect(r.previous).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(r.rows.map((x: any) => [x.key, x.revenue, x.expenses, x.fixedCosts, x.profit, x.previousProfit, x.hasRevenue, x.staffStatus])).toEqual([
      [A.branchId, 900_000, 370_000, 150_000, 380_000, 640_000, true, 'OK'], [ikinci, 50_000, 0, 0, 50_000, null, true, 'OK'],
    ]);
    const why = await get(`profit-why?${MART}&branchId=${A.branchId}`);
    expect(why.result.diff).toBe(380_000 - 640_000);
    // Yayma, dönem dışına düşen payı hiçbir şubeye yazmaz.
    const half = await get('profit?from=2026-03-01&to=2026-03-10&spread=true&groupBy=branch');
    expect(half.total).toEqual((await get('profit?from=2026-03-01&to=2026-03-10&spread=true')).total);
    expect(half.rows.reduce((n: number, x: any) => n + x.profit, 0)).toBe(half.total.profit);
    const file = (await api().get(`/finance/reports/profit/export?${MART}&groupBy=branch&format=csv`).expect(200)).text;
    expect(file).toContain('Önceki dönem kârı');
    expect(file).toMatch(/İkinci/);
    await api().get(`/finance/reports/profit?${MART}&groupBy=kisi`).expect(400);
  });

  it('kira dönemlerden yalnız birine düşünce fark uyarısı gelir; yayınca ve ay başında gelmez', async () => {
    const mid = 'from=2026-03-02&to=2026-03-29&groupBy=branch';
    const flags = (r: any) => r.rows.map((x: any) => [x.key, x.fixedCosts, x.unevenFixedCosts]);
    const r = await get(`profit?${mid}`);
    expect(r.previous).toEqual({ from: '2026-02-02', to: '2026-03-01' });
    expect(flags(r)).toEqual([[A.branchId, 0, true], [ikinci, 0, false]]);
    expect(flags(await get(`profit?${mid}&spread=true`)).map((x: any) => x[2])).toEqual([false, false]);
    expect(flags(await get(`profit?${MART}&groupBy=branch`)).map((x: any) => x[2])).toEqual([false, false]);
    const file = async (q: string) => (await api().get(`/finance/reports/profit/export?${q}&format=csv`).expect(200)).text;
    expect((await file(mid)).match(/günlere yayarak yeniden bakın/g)).toHaveLength(1);
    expect(await file(`${mid}&spread=true`)).not.toContain('günlere yayarak yeniden bakın');
    expect(await file(MART)).not.toContain('Önceki dönem notu');
  });

  it('başka hesap görmez', async () => {
    const other = (await api(B).get(`/finance/reports/profit-why?${MART}`).expect(200)).body;
    expect(other.result.effects).toEqual([]);
    await as(app, B.token, A.accountId).get(`/finance/reports/profit-why?${MART}`).expect(403);
  });
});
