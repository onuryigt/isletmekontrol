import { PayRateIn, RateBook } from '../payroll/cost';
import { daysBetween, DEFAULT_TIMESHEET_SETTINGS, isoWeekday } from '../timesheet/timesheet';
import { accrualParts, ConditionsFor, defaultConditions, EstimateDayIn, estimatePerson } from './pay-estimate';

const M = 'm1';
const coef = { overtimeRatePct: 150, restDayRatePct: 150, holidayRatePct: 200 };
const cond = defaultConditions(DEFAULT_TIMESHEET_SETTINGS);

/** Kasım 2026 (30 gün); pazar hafta tatili, hafta içi 8 saat çalışma. */
function month(over: Record<string, Partial<EstimateDayIn>> = {}): EstimateDayIn[] {
  return daysBetween('2026-11-01', '2026-11-30').map((day) => {
    const rest = isoWeekday(day) === 7;
    const base: EstimateDayIn = {
      day,
      status: rest ? 'REST' : 'WORK',
      netMinutes: rest ? 0 : 480,
      regularMinutes: rest ? 0 : 480,
      overtimeMinutes: 0,
      restDayWorkMinutes: 0,
      holidayWorkMinutes: 0,
      leaveType: null,
      restDay: rest,
      holiday: null,
      open: false,
      plannedMinutes: rest ? 0 : 480,
      approvedOvertimeMinutes: 0,
      pendingOvertimeMinutes: 0,
    };
    return { ...base, ...over[day] };
  });
}

const rate = (r: Partial<PayRateIn>): PayRateIn => ({ membershipId: M, payType: 'MONTHLY', amount: 30_000_00, monthlyHours: 225, effectiveFrom: new Date('2026-01-01T00:00:00Z'), ...r });

describe('tahmini maaş', () => {
  it('aylık ücret: tam ayda taban maaşın kendisidir', () => {
    const r = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days: month() }, new RateBook([rate({})]), cond, coef, 'APPROVED');
    expect(r.totals.base).toBe(30_000_00);
    expect(r.totals.total).toBe(30_000_00);
    expect(r.totals.paidHolidayDays).toBe(5); // Kasım 2026'da 5 pazar
    expect(r.rate?.payType).toBe('MONTHLY');
  });

  it('aylık ücret: devamsız gün ve ücretsiz izin günlük pay kadar kesilir; ücretli izin kesilmez', () => {
    const days = month({
      '2026-11-03': { status: 'ABSENT', netMinutes: 0, regularMinutes: 0 },
      '2026-11-04': { status: 'LEAVE', leaveType: 'UNPAID', netMinutes: 0, regularMinutes: 0 },
      '2026-11-05': { status: 'LEAVE', leaveType: 'ANNUAL', netMinutes: 0, regularMinutes: 0 },
    });
    const r = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days }, new RateBook([rate({})]), cond, coef, 'APPROVED');
    expect(r.totals.absenceDeduction).toBe(1_000_00);
    expect(r.totals.unpaidLeaveDeduction).toBe(1_000_00);
    expect(r.totals.paidLeaveDays).toBe(1);
    expect(r.totals.total).toBe(28_000_00);
    expect(r.days.find((d) => d.day === '2026-11-03')!.deduction).toBe(1_000_00);
    expect(r.days.find((d) => d.day === '2026-11-05')!.leavePaid).toBe(true);
  });

  it('onaylı fazla mesai katsayıyla ödenir; bekleyen ödenmez ama gösterilir', () => {
    const days = month({ '2026-11-10': { approvedOvertimeMinutes: 120, pendingOvertimeMinutes: 30, overtimeMinutes: 200 } });
    const r = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days }, new RateBook([rate({})]), cond, coef, 'APPROVED');
    // Saat ücreti 30.000 / 225 = 133,33 TL; 2 saat × 1,5 = 400 TL.
    expect(r.totals.overtimePay).toBe(400_00);
    expect(r.totals.overtimeMinutes).toBe(120);
    expect(r.totals.pendingOvertimeMinutes).toBe(30);
    expect(accrualParts(r.totals)).toEqual({ salary: 30_000_00, overtime: 400_00 });
    const t = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days }, new RateBook([rate({})]), cond, coef, 'TIMESHEET');
    expect(t.totals.overtimeMinutes).toBe(200);
    const n = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days }, new RateBook([rate({})]), cond, coef, 'NONE');
    expect(n.totals.overtimePay).toBe(0);
  });

  it('saatlik ücret: olağan süre, ücretli hafta tatili ve resmi tatilde çalışma', () => {
    const days = month({ '2026-10-29': {}, '2026-11-02': { status: 'HOLIDAY', holiday: 'Deneme', netMinutes: 240, regularMinutes: 0, holidayWorkMinutes: 240 } });
    const r = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days }, new RateBook([rate({ payType: 'HOURLY', amount: 100_00 })]), cond, coef, 'APPROVED');
    // 24 iş günü (pazartesi-cumartesi, biri resmi tatil) × 8 saat × 100 TL = 19.200 TL olağan.
    expect(r.totals.base).toBe(19_200_00);
    // 4 saat × 100 × 2 = 800 TL resmi tatil çalışması.
    expect(r.totals.holidayWorkPay).toBe(800_00);
    // 5 pazar × 7,5 saat × 100 TL = 3.750 TL ücretli hafta tatili.
    expect(r.totals.paidHolidayPay).toBe(3_750_00);
    expect(r.totals.total).toBe(19_200_00 + 800_00 + 3_750_00);
  });

  it('saatlikte çalışılmayan haftanın tatili ödenmez', () => {
    const empty = month();
    for (const d of empty) {
      if (d.day <= '2026-11-08') Object.assign(d, { status: d.restDay ? 'REST' : 'NONE', netMinutes: 0, regularMinutes: 0 });
    }
    const r = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days: empty }, new RateBook([rate({ payType: 'HOURLY', amount: 100_00 })]), cond, coef, 'APPROVED');
    expect(r.totals.paidHolidayDays).toBe(3); // 1 ve 8 Kasım pazarları çalışılmayan haftalarda
  });

  it('ücret kaydı olmayan ve işe girişten önceki günler tutara girmez; ay içinde ücret değişimi gün gün uygulanır', () => {
    const book = new RateBook([rate({ effectiveFrom: new Date('2026-11-16T00:00:00Z') })]);
    const r = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days: month() }, book, cond, coef, 'APPROVED');
    expect(r.totals.unpricedDays).toBe(15);
    expect(r.totals.base).toBe(15_000_00);
    const h = estimatePerson({ membershipId: M, hiredOn: '2026-11-21', leftOn: null, days: month() }, new RateBook([rate({})]), cond, coef, 'APPROVED');
    expect(h.totals.outsideDays).toBe(20);
    expect(h.totals.base).toBe(10_000_00);
    const two = new RateBook([rate({}), rate({ amount: 33_000_00, effectiveFrom: new Date('2026-11-11T00:00:00Z') })]);
    const c = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days: month() }, two, cond, coef, 'APPROVED');
    expect(c.rateChanged).toBe(true);
    expect(c.totals.base).toBe(10 * 1_000_00 + 20 * 1_100_00);
    expect(c.rate?.amount).toBe(33_000_00);
  });

  it('çalışma koşulları tek işlevden okunur: izin türünün ücretli olup olmadığı değiştirilebilir', () => {
    const custom: ConditionsFor = () => ({ dailyMinutes: 480, paidLeaveTypes: new Set(['ANNUAL', 'UNPAID']), paidRestDay: false, paidHoliday: false });
    const days = month({ '2026-11-04': { status: 'LEAVE', leaveType: 'UNPAID', netMinutes: 0, regularMinutes: 0 } });
    const r = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days }, new RateBook([rate({})]), custom, coef, 'APPROVED');
    expect(r.totals.unpaidLeaveDeduction).toBe(0);
    const h = estimatePerson({ membershipId: M, hiredOn: null, leftOn: null, days: month() }, new RateBook([rate({ payType: 'HOURLY', amount: 100_00 })]), custom, coef, 'APPROVED');
    expect(h.totals.paidHolidayPay).toBe(0);
  });
});
