import { budgetResult, type BudgetFacts, median, monthStart, noticeLevel, type PastMonth } from './expense-budgets';

const month = (over: Partial<PastMonth> = {}): PastMonth => ({ total: 1000, free: 1000, freeDays: 10, freeAfter: 500, payments: [], ...over });
const facts = (over: Partial<BudgetFacts> = {}): BudgetFacts => ({ amount: 1000, spent: 400, free: 400, payments: [400], planned: 0, plannedFixed: 0, past: [month(), month(), month()], ...over });
const both = (f: BudgetFacts) => [budgetResult(f).state, budgetResult(f).expected, noticeLevel(f, budgetResult(f))];

describe('gider bütçesi', () => {
  it('harcanan, kalan günlerin alışılan gideri ve ay sonu', () => {
    expect(budgetResult(facts())).toEqual({ usual: 1000, expected: 900, left: 600, state: 'OK', sure: false });
    expect(both(facts({ spent: 700, free: 700 }))).toEqual(['WILL', 1200, 1]);
    expect(both(facts({ spent: 1001, free: 1001 }))).toEqual(['OVER', 1501, 2]);
    expect(budgetResult(facts({ spent: 1000, free: 1000, past: [] }))).toMatchObject({ state: 'OK', left: 0 });
  });

  it('tahmin bütçeyi az geçerse söylenmez; yarısı harcanmadan tahminle bildirim gitmez', () => {
    expect(both(facts({ spent: 540, free: 540 }))).toEqual(['OK', 1040, 0]);
    expect(both(facts({ amount: 500, spent: 100, free: 100 }))).toEqual(['WILL', 600, 0]);
  });

  it('günü belli sabit ödeme tahmin değildir', () => {
    const f = facts({ spent: 0, free: 0, planned: 1200, plannedFixed: 1200, past: [] });
    expect(budgetResult(f)).toEqual({ usual: null, expected: 1200, left: 1000, state: 'WILL', sure: true });
    expect(noticeLevel(f, budgetResult(f))).toBe(1);
    expect(budgetResult({ ...f, plannedFixed: 0 })).toMatchObject({ state: 'WILL', sure: false });
  });

  it('ayda bir ödenen kalem erken ödendiyse ikinci kez beklenmez, ödenmediyse beklenir', () => {
    const past = [1, 2, 3].map(() => month({ freeDays: 1, freeAfter: 1000, payments: [1000] }));
    expect(budgetResult(facts({ spent: 1000, free: 1000, payments: [1000], past })).expected).toBe(1000);
    expect(budgetResult(facts({ spent: 0, free: 0, payments: [], past })).expected).toBe(1000);
    // Elle yazılırken sabit maliyete taşındı: yalnız bir kez beklenir.
    expect(budgetResult(facts({ spent: 0, free: 0, payments: [], planned: 1000, past })).expected).toBe(1000);
  });

  it('ayda birkaç kez ödenen kalemde günü kayan fatura ikinci kez beklenmez, geciken maaş unutulmaz', () => {
    const bills = [1, 2, 3].map(() => month({ total: 46_000, free: 46_000, freeDays: 4, freeAfter: 30_000, payments: [16_000, 10_000, 15_000, 5_000] }));
    expect(both(facts({ amount: 50_000, spent: 46_000, free: 46_000, payments: [15_000, 16_000, 5_000, 10_000], past: bills }))).toEqual(['OK', 46_000, 0]);
    const wages = [1, 2, 3].map(() => month({ total: 180_000, free: 180_000, freeDays: 1, freeAfter: 180_000, payments: [180_000] }));
    expect(budgetResult(facts({ spent: 180_000, free: 180_000, payments: [180_000], past: wages })).expected).toBe(180_000);
    expect(budgetResult(facts({ spent: 0, free: 0, payments: [], past: wages.map((m) => ({ ...m, freeAfter: 0 })) })).expected).toBe(180_000);
  });

  it('ucuz geçen ayda eksik tutar ödenmemiş fatura sanılmaz; pahalı geçen ayda uyarı aşılmadan gelir', () => {
    // Dört fatura, ayda 46.000; her biri 11.500.
    const past = [1, 2, 3].map(() => month({ total: 46_000, free: 46_000, freeDays: 4, freeAfter: 23_000, payments: Array(4).fill(11_500) }));
    const on = (amount: number, free: number, count: number, over: Partial<BudgetFacts> = {}) => both(facts({ amount, spent: free, free, payments: Array(count).fill(free / count), past, ...over }));
    expect(on(43_000, 19_000, 2)).toEqual(['OK', 42_000, 0]);
    expect(on(43_000, 28_500, 3)).toEqual(['OK', 40_000, 0]);
    expect(on(43_000, 38_000, 4)).toEqual(['OK', 38_000, 0]);
    expect(on(44_000, 28_000, 2)).toEqual(['WILL', 51_000, 1]);
    // Kalemde her ay aynı sabit ödeme de varsa pahalı ay yine görülür; bu ay sabite taşınan tutar iki kez beklenmez.
    const withFixed = past.map((m) => ({ ...m, total: m.total + 10_000 }));
    expect(on(54_000, 28_000, 2, { spent: 38_000, past: withFixed })).toEqual(['WILL', 61_000, 1]);
    expect(on(60_000, 11_500, 1, { planned: 11_500 })).toEqual(['OK', 46_000, 0]);
  });

  it('kalan ödemeler tutarına göre eşlenir: aynı gün ödenen iki fatura ve küçük ek ödemeler yanıltmaz', () => {
    const past = [1, 2, 3].map(() => month({ total: 40_000, free: 40_000, freeDays: 4, freeAfter: 37_000, payments: [2_000, 3_000, 25_000, 10_000] }));
    const on = (payments: number[]) => { const spent = payments.reduce((a, b) => a + b, 0); return budgetResult(facts({ amount: 45_000, spent, free: spent, payments, past })).expected; };
    expect(on([2_000, 25_000])).toBe(40_000);
    expect(on([2_000, 3_000, 500, 500])).toBe(41_000 - 1_000);
    // İki fatura tek kayda yazıldı.
    expect(on([35_000])).toBe(35_000 + 15_000);
    expect(on([5_000])).toBe(40_000);
  });

  it('sabit maliyetten ödenen tutar alışılan gidere bir daha eklenmez', () => {
    const past = [1, 2, 3].map(() => month({ free: 0, freeDays: 0, freeAfter: 0 }));
    expect(budgetResult(facts({ spent: 1000, free: 0, payments: [], past }))).toMatchObject({ expected: 1000, state: 'OK', usual: 1000 });
  });

  it('bir aylık geçmişle tahmin yapılmaz; bütçesiz kalemde durum yok', () => {
    expect(budgetResult(facts({ past: [month()] }))).toMatchObject({ usual: null, expected: 400 });
    expect(budgetResult(facts({ amount: null }))).toMatchObject({ state: null, left: null, usual: 1000 });
  });

  it('ortanca ve ay başı', () => {
    expect([median([3, 1, 2]), median([1, 4])]).toEqual([2, 3]);
    expect([monthStart('2027-01-31'), monthStart('2027-01-31', 1), monthStart('2027-01-01', 3)]).toEqual(['2027-01-01', '2026-12-01', '2026-10-01']);
  });
});
