import { advanceBasis, type AdvancePayment, monthEnd, previousMonthEnd, wageMonth } from './advance-basis';

const pay = (category: string, amount: number, day: string, periodEnd: string | null = null): AdvancePayment => ({ category, amount, day, periodEnd });

describe('avans dayanağı', () => {
  it('ay sonları', () => {
    expect([monthEnd('2028-02-10'), previousMonthEnd('2027-01-05'), previousMonthEnd('2027-03-31')]).toEqual(['2028-02-29', '2026-12-31', '2027-02-28']);
  });
  it('dönemi yazılmamış maaş ayın 25\'inden önce ödendiyse önceki ayındır; avans verildiği ayındır', () => {
    expect(wageMonth(pay('SALARY', 1, '2027-01-05'))).toBe('2026-12');
    expect(wageMonth(pay('SALARY', 1, '2026-12-28'))).toBe('2026-12');
    expect(wageMonth(pay('SALARY', 1, '2027-01-28', '2026-12-31'))).toBe('2026-12');
    expect(wageMonth(pay('ADVANCE', 1, '2027-01-05'))).toBe('2027-01');
  });
  it('geçen ayın maaşı ödendiyse yalnız bu ay sayılır', () => {
    const r = advanceBasis('2026-12-15', { current: 1_500, previous: 3_000 }, [pay('SALARY', 2_600, '2026-12-05'), pay('ADVANCE', 400, '2026-12-10'), pay('ADVANCE', 300, '2026-11-20'), pay('TRAVEL', 90, '2026-12-11')]);
    expect(r).toEqual({ current: { from: '2026-12-01', to: '2026-12-15', earned: 1_500, advances: 400, paid: 0 }, previous: null, available: 1_100 });
  });
  it('geçen ayın maaşı yazılmamışsa o aydan kalan eklenir; bu ayın maaşı ödendiyse düşülür', () => {
    const open = advanceBasis('2027-01-02', { current: 200, previous: 3_000 }, [pay('ADVANCE', 500, '2026-12-20')]);
    expect(open).toMatchObject({ previous: { from: '2026-12-01', to: '2026-12-31', earned: 3_000, advances: 500 }, available: 2_700 });
    const done = advanceBasis('2026-12-30', { current: 2_900, previous: 3_000 }, [pay('SALARY', 3_000, '2026-12-28'), pay('SALARY', 3_000, '2026-12-05')]);
    expect(done).toMatchObject({ current: { paid: 3_000 }, previous: null, available: 0 });
  });
});
