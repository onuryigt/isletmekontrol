import { advanceBasis, type AdvancePayment, monthEnd, paidOften, previousMonthEnd, wageMonth } from './advance-basis';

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
    const overtime = advanceBasis('2026-12-15', { current: 1_000, previous: 3_000 }, [pay('OVERTIME', 400, '2026-12-05')]);
    expect(overtime).toMatchObject({ previous: { earned: 3_000, paid: 400 }, available: 3_600 });
    const done = advanceBasis('2026-12-30', { current: 2_900, previous: 3_000 }, [pay('SALARY', 3_000, '2026-12-28'), pay('SALARY', 3_000, '2026-12-05')]);
    expect(done).toMatchObject({ current: { paid: 3_000 }, previous: null, available: 0 });
  });
  it('haftalık ödenen ve geçen ay çalışmamış kişinin ay başındaki maaşı bu ayındır', () => {
    const week = [pay('SALARY', 700, '2026-12-05'), pay('SALARY', 700, '2026-12-12')];
    expect(paidOften(week)).toBe(true);
    expect(paidOften([pay('SALARY', 2_000, '2026-12-05'), pay('SALARY', 700, '2026-12-12')])).toBe(false);
    const often = [pay('SALARY', 700, '2026-11-21'), pay('SALARY', 700, '2026-11-28'), ...week];
    expect(advanceBasis('2026-12-15', { current: 1_548, previous: 3_000 }, often)).toMatchObject({ current: { paid: 1_400 }, previous: null, available: 148 });
    expect(advanceBasis('2026-12-15', { current: 1_548, previous: null }, [week[0]])).toMatchObject({ current: { paid: 700 }, previous: null, available: 848 });
  });
  it('geçen ay hak edilenden fazla alınan avans bu aydan düşülür; maaş yazılsa da', () => {
    const over = [pay('ADVANCE', 3_600, '2026-11-20')];
    expect(advanceBasis('2026-12-10', { current: 967, previous: 3_000 }, over)).toMatchObject({ previous: { earned: 3_000, advances: 3_600 }, available: 367 });
    expect(advanceBasis('2026-12-10', { current: 967, previous: 3_000 }, [...over, pay('SALARY', 100, '2026-12-05')]).available).toBe(267);
    // Ücret kaydı olmayan ayın ne kazandırdığı bilinmez; borç çıkarılmaz.
    expect(advanceBasis('2026-12-10', { current: 967, previous: null }, over)).toMatchObject({ previous: null, available: 967 });
  });
});
