/**
 * Kişi bazında tahmini maaş (46. aşama, saf mantık: veritabanına dokunmaz).
 *
 * Bu bir **işletme tahminidir, resmi bordro değildir**: vergi, SGK primi ve
 * yasal kesintiler hesaplanmaz. Tutar, kişinin o gün geçerli ücret kaydındaki
 * (8. aşama) tutar üzerinden hesaplanır; ücret kaydı işverene toplam maliyet
 * olarak girildiyse sonuç da öyledir.
 *
 * Girdi puantajın (30. aşama) gün hücreleridir: durum (çalıştı, izinli,
 * devamsız, resmi tatil, hafta tatili), net çalışma, olağan süre, sınırı aşan
 * süre, tatilde çalışma. Fazla mesai varsayılan olarak 41. aşamada yöneticinin
 * **onayladığı** kayıtlardan gelir.
 *
 * Kurallar:
 *  - Aylık ücret: her gün o ayın gün sayısına bölünen günlük pay kadar
 *    "taban" yazılır (ay içinde ücret değişirse gün gün o gün geçerli olan).
 *    Devamsız gün ve ücretsiz izin günü günlük pay kadar kesilir. Hafta
 *    tatili, resmi tatil ve ücretli izin maaşa dahildir.
 *  - Saatlik ücret: olağan süre × saat ücreti. Ücretli izin günü, çalışılan
 *    haftadaki hafta tatili ve çalışılmayan resmi tatil günlük olağan süre
 *    kadar ödenir.
 *  - Fazla mesai: süre × saat ücreti × fazla mesai katsayısı (aylıkta saat
 *    ücreti = aylık / aylık saat).
 *  - Hafta tatilinde ve resmi tatilde çalışma: süre × saat ücreti × ilgili
 *    katsayı (aylık ücrette maaşın üstüne ek).
 *  - O gün geçerli ücret kaydı yoksa gün fiyatlanamaz ve tutara girmez; işe
 *    girişten önceki ve ayrılıştan sonraki günler de girmez.
 *
 * Çalışma koşulları (günlük olağan süre, hangi iznin ücretli olduğu, tatil
 * ücreti) tek bir işlevden okunur: `ConditionsFor`. Bugün işletmenin puantaj
 * ayarından türetilir (`defaultConditions`); kişiye özel çalışma koşulları ve
 * izin türlerinin ücretli/ücretsiz ayarı geldiğinde yalnızca bu işlev
 * değiştirilir, hesap aynı kalır.
 *
 * Tutarlar kuruş. Ara toplamlar kesirli tutulur, bileşenler sonda yuvarlanır.
 */
import { tmsg } from '../i18n/msg';
import { hourlyCost, PayRateIn, RateBook } from '../payroll/cost';
import { DayCell, dayDate, isoWeekday, mondayOf, TimesheetSettingsValue } from '../timesheet/timesheet';

export type OvertimeMode = 'APPROVED' | 'TIMESHEET' | 'NONE';
export const OVERTIME_MODES: readonly OvertimeMode[] = ['APPROVED', 'TIMESHEET', 'NONE'];
export const OVERTIME_MODE_LABEL: Record<OvertimeMode, string> = {
  APPROVED: tmsg('Onaylı fazla mesai'),
  TIMESHEET: tmsg('Puantajda sınırı aşan süre'),
  NONE: tmsg('Fazla mesai hariç'),
};

/** Bir kişinin bir günündeki çalışma koşulları. */
export interface WorkingConditions {
  /** Günlük olağan çalışma (dakika): ücretli izin ve tatil gününün karşılığı (saatlik ücrette). */
  dailyMinutes: number;
  /** Ücretli sayılan izin türleri; diğerleri aylık ücretten günlük pay kadar kesilir. */
  paidLeaveTypes: ReadonlySet<string>;
  /** Saatlik ücrette hafta tatili ödenir mi (o hafta en az bir gün çalıştıysa). */
  paidRestDay: boolean;
  /** Saatlik ücrette çalışılmayan resmi tatil ödenir mi (o hafta en az bir gün çalıştıysa). */
  paidHoliday: boolean;
}

/** Çalışma koşullarının tek giriş noktası (40. aşamanın takılacağı yer). */
export type ConditionsFor = (membershipId: string, day: string) => WorkingConditions;

/** Varsayılan ücretli izin türleri: yıllık, mazeret ve diğer. Ücretsiz izin ve rapor kesilir. */
export const DEFAULT_PAID_LEAVE_TYPES: readonly string[] = ['ANNUAL', 'EXCUSE', 'OTHER'];

/**
 * İşletmenin puantaj ayarından türeyen koşullar: günlük olağan süre günlük
 * sınırdan, yoksa haftalık sınırın altıda birinden (45 saat → 7,5 saat),
 * o da yoksa 7,5 saatten gelir.
 */
export function defaultConditions(settings: Pick<TimesheetSettingsValue, 'dailyLimitMinutes' | 'weeklyLimitMinutes'>): ConditionsFor {
  const dailyMinutes = settings.dailyLimitMinutes ?? (settings.weeklyLimitMinutes ? Math.round(settings.weeklyLimitMinutes / 6) : 450);
  const value: WorkingConditions = { dailyMinutes, paidLeaveTypes: new Set(DEFAULT_PAID_LEAVE_TYPES), paidRestDay: true, paidHoliday: true };
  return () => value;
}

/** Hesaba giren gün: puantaj hücresi ve o günün planı ile onaylı fazla mesaisi. */
export interface EstimateDayIn extends Pick<
  DayCell,
  'day' | 'status' | 'netMinutes' | 'regularMinutes' | 'overtimeMinutes' | 'restDayWorkMinutes' | 'holidayWorkMinutes' | 'leaveType' | 'restDay' | 'holiday' | 'open'
> {
  /** Planlı vardiya süresi (dakika). */
  plannedMinutes: number;
  approvedOvertimeMinutes: number;
  pendingOvertimeMinutes: number;
}

export interface EstimatePersonIn {
  membershipId: string;
  /** İşe giriş ve ayrılış ("YYYY-MM-DD"); aralık dışındaki günler hesaba girmez. */
  hiredOn: string | null;
  leftOn: string | null;
  days: EstimateDayIn[];
}

export interface EstimateRates extends Pick<TimesheetSettingsValue, 'overtimeRatePct' | 'restDayRatePct' | 'holidayRatePct'> {}

export interface EstimateDay {
  day: string;
  weekday: number;
  status: DayCell['status'];
  leaveType: string | null;
  /** İzin ücretli mi (izinli günde). */
  leavePaid: boolean | null;
  holiday: string | null;
  restDay: boolean;
  open: boolean;
  plannedMinutes: number;
  netMinutes: number;
  regularMinutes: number;
  /** Ücrete giren fazla mesai (seçilen kaynağa göre). */
  overtimeMinutes: number;
  pendingOvertimeMinutes: number;
  restDayWorkMinutes: number;
  holidayWorkMinutes: number;
  /** Ücret kaydı yok: gün tutara girmedi. */
  unpriced: boolean;
  /** İşe girişten önce ya da ayrılıştan sonra. */
  outside: boolean;
  payType: PayRateIn['payType'] | null;
  /** Kuruş (yuvarlanmış): o günün payı. */
  base: number;
  deduction: number;
  overtimePay: number;
  /** Tatilde çalışma ve ücretli izin/tatil ödemesi. */
  extraPay: number;
  total: number;
  /** Günün kısa açıklaması (ör. "Devamsız: günlük pay kesildi"). */
  note: string | null;
}

export interface EstimateTotals {
  workedDays: number;
  plannedMinutes: number;
  netMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  pendingOvertimeMinutes: number;
  restDayWorkMinutes: number;
  holidayWorkMinutes: number;
  absentDays: number;
  unpaidLeaveDays: number;
  paidLeaveDays: number;
  /** Hafta tatili ve resmi tatil (çalışılmayan) günleri. */
  paidHolidayDays: number;
  unpricedDays: number;
  outsideDays: number;
  openDays: number;
  /** Kuruş. */
  base: number;
  absenceDeduction: number;
  unpaidLeaveDeduction: number;
  overtimePay: number;
  restDayWorkPay: number;
  holidayWorkPay: number;
  paidLeavePay: number;
  paidHolidayPay: number;
  total: number;
}

export interface EstimateResult {
  membershipId: string;
  /** Dönemde geçerli son ücret (yoksa null). */
  rate: { payType: PayRateIn['payType']; amount: number; monthlyHours: number; hourly: number; effectiveFrom: string } | null;
  /** Dönem içinde ücret değişti mi? */
  rateChanged: boolean;
  totals: EstimateTotals;
  days: EstimateDay[];
}

const daysInMonth = (day: string) => {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

const zeroTotals = (): EstimateTotals => ({
  workedDays: 0,
  plannedMinutes: 0,
  netMinutes: 0,
  regularMinutes: 0,
  overtimeMinutes: 0,
  pendingOvertimeMinutes: 0,
  restDayWorkMinutes: 0,
  holidayWorkMinutes: 0,
  absentDays: 0,
  unpaidLeaveDays: 0,
  paidLeaveDays: 0,
  paidHolidayDays: 0,
  unpricedDays: 0,
  outsideDays: 0,
  openDays: 0,
  base: 0,
  absenceDeduction: 0,
  unpaidLeaveDeduction: 0,
  overtimePay: 0,
  restDayWorkPay: 0,
  holidayWorkPay: 0,
  paidLeavePay: 0,
  paidHolidayPay: 0,
  total: 0,
});

/** Bir kişinin dönem tahmini. Günler sıralı gelmelidir. */
export function estimatePerson(input: EstimatePersonIn, rates: RateBook, conditionsFor: ConditionsFor, coef: EstimateRates, mode: OvertimeMode): EstimateResult {
  const t = zeroTotals();
  // Kesirli toplamlar.
  const acc = { base: 0, absence: 0, unpaidLeave: 0, overtime: 0, restWork: 0, holidayWork: 0, paidLeave: 0, paidHoliday: 0 };
  // Saatlikte hafta tatili ve resmi tatil yalnızca o hafta çalışıldıysa ödenir.
  const workedWeeks = new Set(input.days.filter((d) => d.netMinutes > 0).map((d) => mondayOf(d.day)));
  const days: EstimateDay[] = [];
  let last: PayRateIn | null = null;
  const seenRates = new Set<string>();

  for (const d of input.days) {
    const cond = conditionsFor(input.membershipId, d.day);
    const otMinutes = mode === 'APPROVED' ? d.approvedOvertimeMinutes : mode === 'TIMESHEET' ? d.overtimeMinutes : 0;
    const outside = (input.hiredOn !== null && d.day < input.hiredOn) || (input.leftOn !== null && d.day > input.leftOn);
    const rate = outside ? null : rates.on(input.membershipId, dayDate(d.day));
    const leavePaid = d.status === 'LEAVE' && d.leaveType ? cond.paidLeaveTypes.has(d.leaveType) : null;
    const day: EstimateDay = {
      day: d.day,
      weekday: isoWeekday(d.day),
      status: d.status,
      leaveType: d.leaveType,
      leavePaid,
      holiday: d.holiday,
      restDay: d.restDay,
      open: d.open,
      plannedMinutes: d.plannedMinutes,
      netMinutes: d.netMinutes,
      regularMinutes: d.regularMinutes,
      overtimeMinutes: otMinutes,
      pendingOvertimeMinutes: d.pendingOvertimeMinutes,
      restDayWorkMinutes: d.restDayWorkMinutes,
      holidayWorkMinutes: d.holidayWorkMinutes,
      unpriced: !outside && !rate,
      outside,
      payType: rate?.payType ?? null,
      base: 0,
      deduction: 0,
      overtimePay: 0,
      extraPay: 0,
      total: 0,
      note: null,
    };
    days.push(day);

    t.plannedMinutes += d.plannedMinutes;
    t.netMinutes += d.netMinutes;
    if (d.open) t.openDays += 1;
    if (d.status === 'WORK') t.workedDays += 1;
    if (outside) {
      t.outsideDays += 1;
      day.note = input.hiredOn !== null && d.day < input.hiredOn ? 'İşe girişten önce' : 'Ayrılıştan sonra';
      continue;
    }
    if (!rate) {
      t.unpricedDays += 1;
      day.note = 'Bu gün için ücret kaydı yok: tutara girmedi';
      continue;
    }
    last = rate;
    seenRates.add(`${rate.payType}|${rate.amount}|${rate.monthlyHours}|${rate.effectiveFrom.getTime()}`);
    const hourly = hourlyCost(rate);
    let base = 0;
    let deduction = 0;
    let extra = 0;
    const notes: string[] = [];

    t.regularMinutes += d.regularMinutes;
    t.overtimeMinutes += otMinutes;
    t.pendingOvertimeMinutes += d.pendingOvertimeMinutes;
    t.restDayWorkMinutes += d.restDayWorkMinutes;
    t.holidayWorkMinutes += d.holidayWorkMinutes;

    if (rate.payType === 'MONTHLY') {
      const share = rate.amount / daysInMonth(d.day);
      base = share;
      if (d.status === 'ABSENT') {
        deduction = share;
        acc.absence += share;
        t.absentDays += 1;
        notes.push('Devamsız: günlük pay kesildi');
      } else if (d.status === 'LEAVE') {
        if (leavePaid) {
          t.paidLeaveDays += 1;
          notes.push('Ücretli izin: maaşa dahil');
        } else {
          deduction = share;
          acc.unpaidLeave += share;
          t.unpaidLeaveDays += 1;
          notes.push('Ücretsiz izin: günlük pay kesildi');
        }
      } else if (d.status === 'REST' || d.status === 'HOLIDAY') {
        t.paidHolidayDays += 1;
        notes.push(d.status === 'REST' ? 'Hafta tatili: maaşa dahil' : 'Resmi tatil: maaşa dahil');
      }
    } else {
      base = (d.regularMinutes / 60) * hourly;
      const dailyPay = (cond.dailyMinutes / 60) * hourly;
      if (d.status === 'ABSENT') {
        t.absentDays += 1;
        notes.push('Devamsız: çalışılmadığı için ödenmez');
      } else if (d.status === 'LEAVE') {
        if (leavePaid) {
          extra += dailyPay;
          acc.paidLeave += dailyPay;
          t.paidLeaveDays += 1;
          notes.push('Ücretli izin: günlük olağan süre kadar');
        } else {
          t.unpaidLeaveDays += 1;
          notes.push('Ücretsiz izin');
        }
      } else if ((d.status === 'REST' && cond.paidRestDay) || (d.status === 'HOLIDAY' && cond.paidHoliday)) {
        if (workedWeeks.has(mondayOf(d.day))) {
          extra += dailyPay;
          acc.paidHoliday += dailyPay;
          t.paidHolidayDays += 1;
          notes.push(d.status === 'REST' ? 'Ücretli hafta tatili' : 'Ücretli resmi tatil');
        } else notes.push('O hafta çalışılmadığı için tatil ücreti yok');
      }
    }
    acc.base += base;

    const otPay = (otMinutes / 60) * hourly * (coef.overtimeRatePct / 100);
    acc.overtime += otPay;
    if (otMinutes > 0) notes.push('Fazla mesai');
    const restPay = (d.restDayWorkMinutes / 60) * hourly * (coef.restDayRatePct / 100);
    const holidayPay = (d.holidayWorkMinutes / 60) * hourly * (coef.holidayRatePct / 100);
    acc.restWork += restPay;
    acc.holidayWork += holidayPay;
    if (restPay > 0) notes.push('Hafta tatilinde çalıştı');
    if (holidayPay > 0) notes.push('Resmi tatilde çalıştı');
    extra += restPay + holidayPay;

    day.base = Math.round(base);
    day.deduction = Math.round(deduction);
    day.overtimePay = Math.round(otPay);
    day.extraPay = Math.round(extra);
    day.total = day.base - day.deduction + day.overtimePay + day.extraPay;
    day.note = notes.length ? notes.join(' · ') : null;
  }

  t.base = Math.round(acc.base);
  t.absenceDeduction = Math.round(acc.absence);
  t.unpaidLeaveDeduction = Math.round(acc.unpaidLeave);
  t.overtimePay = Math.round(acc.overtime);
  t.restDayWorkPay = Math.round(acc.restWork);
  t.holidayWorkPay = Math.round(acc.holidayWork);
  t.paidLeavePay = Math.round(acc.paidLeave);
  t.paidHolidayPay = Math.round(acc.paidHoliday);
  t.total = t.base - t.absenceDeduction - t.unpaidLeaveDeduction + t.overtimePay + t.restDayWorkPay + t.holidayWorkPay + t.paidLeavePay + t.paidHolidayPay;

  return {
    membershipId: input.membershipId,
    rate: last
      ? {
          payType: last.payType,
          amount: last.amount,
          monthlyHours: last.monthlyHours,
          hourly: Math.round(hourlyCost(last)),
          effectiveFrom: last.effectiveFrom.toISOString().slice(0, 10),
        }
      : null,
    rateChanged: seenRates.size > 1,
    totals: t,
    days,
  };
}

/** Tahminin hak edişe çevrilecek parçaları: maaş (fazla mesai dışı her şey) ve fazla mesai. */
export function accrualParts(t: EstimateTotals): { salary: number; overtime: number } {
  const overtime = t.overtimePay;
  return { salary: t.total - overtime, overtime };
}
