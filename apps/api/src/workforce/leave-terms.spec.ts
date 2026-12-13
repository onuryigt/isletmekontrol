import {
  anniversary,
  completedYears,
  conditionOn,
  countWorkDays,
  DEFAULT_LEAVE_POLICY,
  hourlyFraction,
  leaveBalance,
  legalDays,
  offReason,
  offWeekdays,
  parseClock,
} from './leave-terms';

const P = DEFAULT_LEAVE_POLICY;
const cal = (over: Partial<Parameters<typeof countWorkDays>[2]> = {}) => ({
  offWeekdays: [7],
  weeklyOffMarks: new Set<string>(),
  holidays: new Map<string, string>(),
  excludeHolidays: true,
  ...over,
});

describe('kıdem ve kanuni hak', () => {
  it('1-5 yıl 14, 6-14 yıl 20, 15 ve üstü 26 gün; ilk yıl hak yok', () => {
    expect([0, 1, 5, 6, 14, 15, 30].map((y) => legalDays(y, 30, P))).toEqual([0, 14, 14, 20, 20, 26, 26]);
  });
  it('18 yaş ve altı ile 50 yaş ve üstü en az 20 gün', () => {
    expect(legalDays(2, 18, P)).toBe(20);
    expect(legalDays(2, 19, P)).toBe(14);
    expect(legalDays(2, 50, P)).toBe(20);
    expect(legalDays(20, 55, P)).toBe(26);
  });
  it('yıldönümü ve tamamlanan yıl', () => {
    expect(anniversary('2020-03-15', 3)).toBe('2023-03-15');
    expect(completedYears('2020-03-15', '2023-03-14')).toBe(2);
    expect(completedYears('2020-03-15', '2023-03-15')).toBe(3);
    expect(completedYears('2020-03-15', '2019-01-01')).toBe(-1);
  });
});

describe('iş günü sayımı', () => {
  it('haftada 6 gün: pazar düşülür; 5 gün: cumartesi ve pazar', () => {
    expect(offWeekdays(6, null)).toEqual([7]);
    expect(offWeekdays(5, 7)).toEqual([7, 6]);
    expect(offWeekdays(5, 2)).toEqual([2, 1]);
    expect(offWeekdays(7, 7)).toEqual([]);
  });
  it('pazartesi-pazar arası 7 gün, pazar hafta tatili: 6 iş günü', () => {
    const r = countWorkDays('2026-12-14', '2026-12-20', cal());
    expect(r).toMatchObject({ calendarDays: 7, workDays: 6 });
    expect(r.offDays).toEqual([{ day: '2026-12-20', reason: 'REST' }]);
  });
  it('resmi tatil düşülür; ayar kapalıysa düşülmez', () => {
    const holidays = new Map([['2026-12-16', 'Bayram']]);
    expect(countWorkDays('2026-12-14', '2026-12-20', cal({ holidays })).workDays).toBe(5);
    expect(countWorkDays('2026-12-14', '2026-12-20', cal({ holidays, excludeHolidays: false })).workDays).toBe(6);
  });
  it('değişken hafta tatili: işaretli haftada sabit gün yerine işaretli gün', () => {
    const marks = new Set(['2026-12-16']);
    expect(offReason('2026-12-20', cal({ weeklyOffMarks: marks }))).toBeNull();
    expect(offReason('2026-12-16', cal({ weeklyOffMarks: marks }))).toBe('WEEKLY_OFF');
    // Sonraki hafta işaret yok: pazar yine hafta tatili.
    expect(offReason('2026-12-27', cal({ weeklyOffMarks: marks }))).toBe('REST');
  });
  it('saatlik izin günün kesri', () => {
    expect(hourlyFraction(9 * 60, 12 * 60, 450)).toBe(0.4);
    expect(hourlyFraction(0, 1440, 450)).toBe(1);
    expect(parseClock('09:30')).toBe(570);
    expect(parseClock('25:00')).toBeNull();
  });
});

describe('çalışma koşulu sürümleri', () => {
  const versions = [
    { effectiveFrom: '2026-01-01', weeklyDays: 6, dailyMinutes: 450, paidWeeklyOff: true, annualLeaveDays: null, overtimeRatePct: null },
    { effectiveFrom: '2026-07-01', weeklyDays: 5, dailyMinutes: 540, paidWeeklyOff: true, annualLeaveDays: 18, overtimeRatePct: 200 },
  ];
  it('o gün geçerli en yeni sürüm; öncesinde varsayılan', () => {
    expect(conditionOn(versions, '2025-12-31', P)).toMatchObject({ source: 'default', weeklyDays: 6, dailyMinutes: 450 });
    expect(conditionOn(versions, '2026-06-30', P)).toMatchObject({ source: 'person', weeklyDays: 6 });
    expect(conditionOn(versions, '2026-07-01', P)).toMatchObject({ weeklyDays: 5, annualLeaveDays: 18, overtimeRatePct: 200 });
  });
});

describe('yıllık izin bakiyesi', () => {
  const base = { birthDate: '1995-05-05', policy: P, conditions: [], leaves: [], adjustments: [] };

  it('işe giriş tarihi yoksa hak hesaplanmaz', () => {
    const b = leaveBalance({ ...base, hiredOn: null, today: '2026-12-13' });
    expect(b.status).toBe('NO_HIRE_DATE');
    expect(b.current).toBeNull();
  });

  it('ilk yıl hak doğmaz; bir yıl dolunca 14 gün', () => {
    const first = leaveBalance({ ...base, hiredOn: '2026-03-01', today: '2026-12-13' });
    expect(first.current).toMatchObject({ index: 0, entitled: 0, remaining: 0 });
    expect(first.nextAccrual).toEqual({ date: '2027-03-01', days: 14 });
    const second = leaveBalance({ ...base, hiredOn: '2025-03-01', today: '2026-12-13' });
    expect(second.current).toMatchObject({ index: 1, entitled: 14, remaining: 14 });
  });

  it('kullanılmayan gün devreder; ilk yılda kullanılan avans eksi devreder', () => {
    const b = leaveBalance({
      ...base,
      hiredOn: '2023-01-10',
      today: '2026-12-13',
      leaves: [
        { startDate: '2023-06-01', workDays: 2, status: 'APPROVED' }, // ilk yıl: avans
        { startDate: '2024-05-01', workDays: 10, status: 'APPROVED' },
        { startDate: '2026-02-01', workDays: 5, status: 'APPROVED' },
        { startDate: '2026-12-20', workDays: 3, status: 'PENDING' },
      ],
      adjustments: [{ effectiveOn: '2025-02-01', days: 1.5 }],
    });
    // Yıl 0: -2; yıl 1 (2024-01-10): -2 + 14 - 10 = 2; yıl 2 (2025-01-10): 2 + 14 + 1,5 = 17,5; yıl 3: 17,5 + 14 - 5 = 26,5.
    expect(b.years.map((y) => y.remaining)).toEqual([-2, 2, 17.5, 26.5]);
    expect(b.current).toMatchObject({ index: 3, carriedIn: 17.5, used: 5, pending: 3 });
    expect(b.remainingAfterPending).toBe(23.5);
    expect(b.usedThisCalendarYear).toBe(5);
  });

  it('devir sınırı ve kişiye özel yıllık izin günü', () => {
    const b = leaveBalance({
      ...base,
      hiredOn: '2023-01-10',
      today: '2026-12-13',
      policy: { ...P, maxCarryDays: 5 },
      conditions: [{ effectiveFrom: '2025-01-01', weeklyDays: 6, dailyMinutes: 450, paidWeeklyOff: true, annualLeaveDays: 18, overtimeRatePct: null }],
    });
    expect(b.years[1]).toMatchObject({ entitled: 14, personal: false, remaining: 14 });
    expect(b.years[2]).toMatchObject({ carriedIn: 5, entitled: 18, personal: true, legalEntitled: 14 });
    expect(b.current!.carriedIn).toBe(5);
  });

  it('50 yaşını dolduran için hak 20 güne çıkar', () => {
    const b = leaveBalance({ ...base, birthDate: '1975-01-01', hiredOn: '2024-06-01', today: '2026-12-13' });
    expect(b.current).toMatchObject({ index: 2, entitled: 20 });
  });
});
