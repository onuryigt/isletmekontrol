import { ExpenseBudgetsService } from '../src/finance/expense-budgets.service';
import { type MerkezKit, merkezKit } from './merkez-kit';

/** Gider kalemine aylık bütçe (docs/sozlesme/gider-butcesi.md). Saat ayın ortasına kurulur: sonuç koşulan güne bağlı olmasın. */
describe('Gider bütçesi', () => {
  let k: MerkezKit;
  let svc: ExpenseBudgetsService;
  let mudur: { token: string };
  let personel: { token: string };
  const kalem: Record<string, string> = {};
  const now = new Date();
  // Geçen ayın 15'i "bugün": giderler gelecekte kalmasın.
  const ay = (back: number, day: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1 - back, day)).toISOString().slice(0, 10);

  const gider = async (ad: string, amount: number, day: string, branchId = k.A.branchId) =>
    (await k.api(k.A).post('/finance/expenses').send({ branchId, categoryId: kalem[ad], businessDate: day, amount, paymentMethod: 'BANK_TRANSFER' }).expect(201)).body.id as string;
  const liste = async (p: { token: string } = k.A, branchId = k.A.branchId) => (await k.api(p).get('/finance/expense-budgets').query({ branchId }).expect(200)).body.branches[0];
  const bul = async (ad: string) => (await liste()).items.find((i: { name: string }) => i.name === ad);
  const yaz = (items: [string, number | null][], p: { token: string } = k.A, branchId = k.A.branchId) =>
    k.api(p).put('/finance/expense-budgets').send({ branchId, items: items.map(([ad, amount]) => ({ categoryId: kalem[ad], amount })) });
  const denetle = async () => (await svc.runChecks()).filter((r) => r.branchId === k.A.branchId);

  beforeAll(async () => {
    k = await merkezKit('Gider Bütçesi');
    svc = k.app.get(ExpenseBudgetsService);
    svc.now = () => new Date(`${ay(0, 15)}T10:00:00.000Z`);
    await k.api(k.A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    mudur = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
    personel = await k.davet('Personel', 'Ali', [{ branchId: k.A.branchId }]);
    for (const name of ['Ambalaj', 'Aidat', 'Bakım']) kalem[name] = (await k.api(k.A).post('/finance/categories').send({ businessId: k.A.businessId, name }).expect(201)).body.id;
    for (const back of [1, 2, 3]) for (const d of [3, 8, 20, 25]) await gider('Ambalaj', 10_000, ay(back, d));
  });
  afterAll(async () => {
    // Sabit maliyet üretimi bütün hesapları dolaşır: açık kalan, başka dosyanın sayısını değiştirir.
    await k.db.query('UPDATE recurring_costs SET archived_at = now() WHERE account_id = $1', [k.A.accountId]);
    await k.kapat();
  });

  it('bütçesiz kalem alışılan tutarla gelir; bütçe yazılınca harcanan, kalan ve ay sonu hesaplanır', async () => {
    await gider('Ambalaj', 15_000, ay(0, 5));
    expect(await bul('Ambalaj')).toEqual({ categoryId: kalem.Ambalaj, name: 'Ambalaj', amount: null, spent: 15_000, planned: 0, usual: 40_000, expected: 40_000, left: null, state: null, sure: false });
    const res = (await yaz([['Ambalaj', 30_000]]).expect(200)).body.branches[0];
    expect(res).toMatchObject({ month: ay(0, 1), canManage: true });
    expect(res.items.find((i: { name: string }) => i.name === 'Ambalaj')).toMatchObject({ amount: 30_000, left: 15_000, expected: 40_000, state: 'WILL', sure: false });
    expect((await k.izler('finance.expense_budgets_saved')).map((i) => i.meta)).toEqual([{ changed: 1 }]);
  });

  it('günü gelecek sabit ödeme bütçeyi aşıyorsa kesin söylenir; ödenince iki kez sayılmaz', async () => {
    await yaz([['Aidat', 20_000]]).expect(200);
    const cost = (await k.api(k.A).post('/finance/recurring-costs').send({ branchId: k.A.branchId, categoryId: kalem.Aidat, name: 'Site aidatı', amount: 25_000, schedule: 'MONTHLY', monthDays: [20], startDate: ay(0, 1) }).expect(201)).body.id;
    await k.db.query(`INSERT INTO recurring_cost_occurrences (id, account_id, business_id, branch_id, recurring_cost_id, due_date, amount, updated_at)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, id, $2::date, amount, now() FROM recurring_costs WHERE id = $1 ON CONFLICT DO NOTHING`, [cost, ay(0, 20)]);
    expect(await bul('Aidat')).toMatchObject({ spent: 0, planned: 25_000, expected: 25_000, state: 'WILL', sure: true });
  });

  it('aşılacak ve aşıldı ayda birer kez yazılır; bütçe değişirse yeniden', async () => {
    expect((await denetle()).map((r) => r.items.sort())).toEqual([['Aidat', 'Ambalaj']]);
    expect(await denetle()).toEqual([]);
    await gider('Ambalaj', 16_000, ay(0, 14));
    expect((await denetle()).map((r) => r.items)).toEqual([['Ambalaj']]);
    expect(await denetle()).toEqual([]);
    const n = await k.bildirimler(k.A, 'FINANCE_EXPENSE_BUDGET');
    expect(n.map((x) => x.replace(/^[^:]+: /, '')).sort()).toEqual(['2 gider kaleminin bütçesi aşıldı ya da aşılacak', 'Ambalaj bütçesi aşıldı']);
    await yaz([['Ambalaj', 30_500]]).expect(200);
    expect((await denetle()).map((r) => r.items)).toEqual([['Ambalaj']]);

    // Sabit ödeme yapılınca beklenenden harcanana geçer; aynı tutar iki kez sayılmaz.
    const [occ] = (await k.db.query(`SELECT o.id FROM recurring_cost_occurrences o JOIN recurring_costs c ON c.id = o.recurring_cost_id WHERE c.category_id = $1 AND o.due_date = $2::date`, [kalem.Aidat, ay(0, 20)])).rows;
    await k.api(k.A).post(`/finance/recurring-costs/occurrences/${occ.id}/pay`).send({ paidDate: ay(0, 15) }).expect(200);
    expect(await bul('Aidat')).toMatchObject({ spent: 25_000, planned: 0, expected: 25_000, state: 'OVER' });
  });

  it('bu ayın bütçesi değişince geçen ayınki kalır; kaldırılan kalem bütçesiz görünür ve yeni ayda da öyledir', async () => {
    await yaz([['Bakım', 5_000]]).expect(200);
    const simdi = svc.now;
    svc.now = () => new Date(`${ay(-1, 1)}T10:00:00.000Z`);
    expect(await bul('Bakım')).toMatchObject({ amount: 5_000, spent: 0, state: 'OK' });
    await yaz([['Bakım', null]]).expect(200);
    expect(await bul('Bakım')).toMatchObject({ amount: null, state: null });
    svc.now = simdi;
    expect(await bul('Bakım')).toMatchObject({ amount: 5_000 });
  });

  it('yetki: şube müdürü yalnız kendi şubesini görür, personel göremez; yabancı kategori ve çift satır reddedilir', async () => {
    await k.api(mudur).get('/finance/expense-budgets').query({ branchId: k.A.branchId }).expect(403);
    expect((await k.api(mudur).get('/finance/expense-budgets').expect(200)).body.branches.map((b: { branchId: string }) => b.branchId)).toEqual([k.sube2]);
    await yaz([['Bakım', 1_000]], mudur).expect(403);
    await k.api(personel).get('/finance/expense-budgets').expect(403);
    await yaz([['Bakım', 1_000], ['Bakım', 2_000]]).expect(400);
    await yaz([['Bakım', 0]]).expect(400);
    await k.api(k.A).put('/finance/expense-budgets').send({ branchId: k.A.branchId, items: [{ categoryId: k.A.branchId, amount: 100 }] }).expect(400);
  });
});
