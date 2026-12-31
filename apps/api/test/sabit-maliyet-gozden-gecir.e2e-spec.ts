/**
 * Gözden geçirilecek sabit maliyetler: ödemesi tanımdan ayrılan, artan ve
 * bitişi yaklaşan tanımlar; tutar düzeltilince uyarı kalkar.
 */
import { INestApplication } from '@nestjs/common';

import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

const day = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() + offset * 86_400_000));

describe('gözden geçirilecek sabit maliyetler', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let category: string;
  const { api } = posKit(() => app, () => A);
  const cost = async (extra: object) => (await api(A).post('/finance/recurring-costs').send({ branchId: A.branchId, categoryId: category, amount: 1_000, schedule: 'DAILY', startDate: day(-4), ...extra }).expect(201)).body;
  const pay = async (costId: string, amounts: number[]) => {
    const occ = (await api(A).get(`/finance/recurring-costs/${costId}`).expect(200)).body.occurrences.sort((a: any, b: any) => a.dueDate.localeCompare(b.dueDate));
    for (const [i, amount] of amounts.entries()) await api(A).post(`/finance/recurring-costs/occurrences/${occ[i].id}/pay`).send({ amount, paymentMethod: 'BANK_TRANSFER' }).expect(200);
    return occ;
  };
  const attention = async () => (await api(A).get('/finance/recurring-costs/attention').query({ branchId: A.branchId }).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Sabit Uyarı');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    category = (await api(A).post('/finance/categories').send({ businessId: A.businessId, name: 'Kira ve fatura' }).expect(201)).body.id;
  });
  afterAll(async () => {
    // Üretim bütün hesapları gezer: açık kalan günlük tanım, aynı veritabanındaki öteki dosyanın sayısını bozar.
    const { items } = (await api(A).get('/finance/recurring-costs').query({ branchId: A.branchId }).expect(200)).body;
    for (const c of items) await api(A).post(`/finance/recurring-costs/${c.id}/archive`).send({}).expect((r: any) => expect(r.status).toBeLessThan(300));
    await app.close();
  });

  it('gerçek ödeme tanımdan ayrılınca, artınca ve bitiş yaklaşınca söyler; düzeltilince susar', async () => {
    expect(await attention()).toEqual({ monthlyEffect: 0, items: [] });
    const kira = await cost({ name: 'Kira' });
    const elektrik = await cost({ name: 'Elektrik', amountType: 'VARIABLE' });
    await cost({ name: 'İnternet', endDate: day(20) });
    await cost({ name: 'Su' });
    const occ = await pay(kira.id, [1_000, 1_250]);
    await pay(elektrik.id, [1_000, 1_000, 1_000, 1_300]);

    const a = await attention();
    expect(a.items).toEqual([
      expect.objectContaining({ id: kira.id, drift: { planned: 1_000, actual: 1_250, payments: 1 }, rise: null, ending: null, monthlyEffect: 7_500, canManage: true }),
      expect.objectContaining({ id: elektrik.id, drift: { planned: 1_000, actual: 1_100, payments: 3 }, rise: { day: day(-1), amount: 1_300, average: 1_000, pct: 30, yearAgo: null }, monthlyEffect: 3_000 }),
      expect.objectContaining({ name: 'İnternet', drift: null, ending: { day: day(20), daysLeft: 20 }, monthlyEffect: 0 }),
    ]);
    expect(a.monthlyEffect).toBe(10_500);

    // Bu arada tutarı başkası değiştirdiyse üstüne yazılmaz.
    const stale = await api(A).patch(`/finance/recurring-costs/${kira.id}`).send({ amount: 1_250, expectedAmount: 900 }).expect(409);
    expect(stale.body.code).toBe('COST_AMOUNT_CHANGED');
    await api(A).patch(`/finance/recurring-costs/${kira.id}`).send({ amount: 1_250, expectedAmount: 1_000 }).expect(200);
    expect((await attention()).items.map((i: any) => i.name)).toEqual(['Elektrik', 'İnternet']);
    // Geri alınan ödemenin gideri silinir; o ödeme artık sayılmaz.
    await api(A).post(`/finance/recurring-costs/occurrences/${occ[1].id}/reset`).send({}).expect(200);
    expect((await attention()).items.map((i: any) => i.name)).toEqual(['Elektrik', 'İnternet']);
  });

  it('başka hesap göremez', async () => {
    const r = await api(B as any).get('/finance/recurring-costs/attention').query({ branchId: A.branchId });
    expect(r.status === 200 ? r.body.items : []).toEqual([]);
  });
});
