/**
 * İzin bakiyesi, iş günü sayımı ve çalışma koşulları (40. aşama, saf mantık:
 * veritabanına dokunmaz).
 *
 * Varsayılanlar İş Kanunu'ndaki asgari süreleri esas alır ve hesap ayarıyla
 * değiştirilebilir. Bu bir hesap yardımıdır, hukuki danışmanlık değildir.
 *
 * İzin yılı işe giriş yıldönümünde başlar. k. izin yılı (k ≥ 1), işe
 * girişten k yıl sonra başlayıp bir yıl sürer ve hakkı kıdeme göre belirlenir:
 * 1-5 yıl (5 dahil) 14 gün, 5'ten fazla 15'ten az 20 gün, 15 yıl ve üstü 26
 * gün; 18 yaş ve altı ile 50 yaş ve üstü için en az 20 gün. 0. izin yılı
 * (ilk yıl) hak doğmadan geçer; bu yılda kullanılan izin "avans" sayılır ve
 * sonraki yıla eksi devreder.
 */

export const LEAVE_TYPE_KEYS = ['ANNUAL', 'SICK', 'EXCUSE', 'UNPAID', 'OTHER'] as const;
export type LeaveTypeKey = (typeof LEAVE_TYPE_KEYS)[number];

export interface LeaveTypeConfig {
  /** Ücretli izin günü ücretten kesilmez. */
  paid: boolean;
  /** Yıllık izin bakiyesinden düşer. */
  deductsBalance: boolean;
  /** Personel kendisi talep edebilir. */
  requestable: boolean;
}

/**
 * Varsayılan tür ayarları. Raporlu gün işveren için ücretsiz sayılır (geçici
 * iş göremezlik ödeneğini SGK öder); mazeret izni (evlilik, doğum, ölüm gibi)
 * ücretlidir. Hepsi hesap ayarıyla değişir.
 */
export const DEFAULT_LEAVE_TYPES: Record<LeaveTypeKey, LeaveTypeConfig> = {
  ANNUAL: { paid: true, deductsBalance: true, requestable: true },
  EXCUSE: { paid: true, deductsBalance: false, requestable: true },
  SICK: { paid: false, deductsBalance: false, requestable: true },
  UNPAID: { paid: false, deductsBalance: false, requestable: true },
  OTHER: { paid: false, deductsBalance: false, requestable: true },
};

export interface LeavePolicyValue {
  daysTier1: number;
  daysTier2: number;
  daysTier3: number;
  minDaysYoungOld: number;
  waitFirstYear: boolean;
  maxCarryDays: number | null;
  excludeHolidays: boolean;
  defaultWeeklyDays: number;
  defaultDailyMinutes: number;
  defaultPaidWeeklyOff: boolean;
}

export const DEFAULT_LEAVE_POLICY: LeavePolicyValue = {
  daysTier1: 14,
  daysTier2: 20,
  daysTier3: 26,
  minDaysYoungOld: 20,
  waitFirstYear: true,
  maxCarryDays: null,
  excludeHolidays: true,
  defaultWeeklyDays: 6,
  defaultDailyMinutes: 450,
  defaultPaidWeeklyOff: true,
};

/** Yaş sınırları (kanunda sabit): bu yaş ve altı genç, bu yaş ve üstü yaşlı. */
export const YOUNG_AGE = 18;
export const OLD_AGE = 50;

export interface WorkConditionVersion {
  id?: string;
  effectiveFrom: string;
  weeklyDays: number;
  dailyMinutes: number;
  paidWeeklyOff: boolean;
  annualLeaveDays: number | null;
  overtimeRatePct: number | null;
  note?: string | null;
}

export interface WorkConditionValue {
  weeklyDays: number;
  dailyMinutes: number;
  paidWeeklyOff: boolean;
  /** Kişiye özel yıllık izin günü; null: kıdeme göre. */
  annualLeaveDays: number | null;
  /** Kişiye özel fazla mesai katsayısı (yüzde); null: işletme ayarı. */
  overtimeRatePct: number | null;
  /** 'person': kişinin sürümü; 'default': hesabın varsayılanı. */
  source: 'person' | 'default';
  effectiveFrom: string | null;
  versionId: string | null;
}

const DAY_MS = 86_400_000;
export const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** ISO haftanın günü: 1 pazartesi … 7 pazar. */
export function weekdayOf(day: string): number {
  const dow = dayDate(day).getUTCDay();
  return dow === 0 ? 7 : dow;
}

export function mondayOf(day: string): string {
  return isoDay(new Date(dayDate(day).getTime() - (weekdayOf(day) - 1) * DAY_MS));
}

export function addDays(day: string, n: number): string {
  return isoDay(new Date(dayDate(day).getTime() + n * DAY_MS));
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = dayDate(from).getTime(); t <= dayDate(to).getTime(); t += DAY_MS) out.push(isoDay(new Date(t)));
  return out;
}

/** O gün geçerli koşul: geçerlilik günü o günden önce ya da o gün olan en yeni sürüm. */
export function conditionOn(versions: readonly WorkConditionVersion[], day: string, policy: LeavePolicyValue): WorkConditionValue {
  let best: WorkConditionVersion | null = null;
  for (const v of versions) {
    if (v.effectiveFrom <= day && (!best || v.effectiveFrom > best.effectiveFrom)) best = v;
  }
  if (!best) {
    return {
      weeklyDays: policy.defaultWeeklyDays,
      dailyMinutes: policy.defaultDailyMinutes,
      paidWeeklyOff: policy.defaultPaidWeeklyOff,
      annualLeaveDays: null,
      overtimeRatePct: null,
      source: 'default',
      effectiveFrom: null,
      versionId: null,
    };
  }
  return {
    weeklyDays: best.weeklyDays,
    dailyMinutes: best.dailyMinutes,
    paidWeeklyOff: best.paidWeeklyOff,
    annualLeaveDays: best.annualLeaveDays,
    overtimeRatePct: best.overtimeRatePct,
    source: 'person',
    effectiveFrom: best.effectiveFrom,
    versionId: best.id ?? null,
  };
}

/**
 * Haftalık izin günleri. Haftada `weeklyDays` gün çalışan kişinin 7 − gün
 * kadar izin günü vardır; ilki hafta tatili günüdür (`restDay`, yoksa pazar),
 * diğerleri ondan geriye doğru sayılır (5 gün çalışan, pazar tatilli kişi:
 * cumartesi ve pazar).
 */
export function offWeekdays(weeklyDays: number, restDay: number | null): number[] {
  const count = Math.max(0, Math.min(7, 7 - weeklyDays));
  const first = restDay && restDay >= 1 && restDay <= 7 ? restDay : 7;
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(((first - 1 - i + 7) % 7) + 1);
  return out;
}

export type OffReason = 'REST' | 'WEEKLY_OFF' | 'HOLIDAY';

export interface DayCalendar {
  /** Kişinin izin haftalık günleri. */
  offWeekdays: readonly number[];
  /** Değişken hafta tatili işaretli günler. İşaretli haftada sabit gün yerine bunlar sayılır. */
  weeklyOffMarks: ReadonlySet<string>;
  /** Resmi tatiller: gün → ad. */
  holidays: ReadonlyMap<string, string>;
  /** Resmi tatiller iş gününden düşülür mü? */
  excludeHolidays: boolean;
}

/** Bir haftada işaretli hafta tatili var mı? */
function weekHasMark(marks: ReadonlySet<string>, day: string): boolean {
  if (marks.size === 0) return false;
  const monday = mondayOf(day);
  for (let i = 0; i < 7; i++) if (marks.has(addDays(monday, i))) return true;
  return false;
}

/** Gün kişi için izin günü mü (hafta tatili ya da resmi tatil)? Değilse null. */
export function offReason(day: string, cal: DayCalendar): OffReason | null {
  if (cal.excludeHolidays && cal.holidays.has(day)) return 'HOLIDAY';
  if (weekHasMark(cal.weeklyOffMarks, day)) return cal.weeklyOffMarks.has(day) ? 'WEEKLY_OFF' : null;
  return cal.offWeekdays.includes(weekdayOf(day)) ? 'REST' : null;
}

export interface WorkDayCount {
  calendarDays: number;
  workDays: number;
  offDays: { day: string; reason: OffReason; name?: string }[];
}

/** İzin süresi: aralıktaki günler eksi hafta tatili ve resmi tatiller. */
export function countWorkDays(from: string, to: string, cal: DayCalendar): WorkDayCount {
  const days = eachDay(from, to);
  const offDays: WorkDayCount['offDays'] = [];
  for (const d of days) {
    const reason = offReason(d, cal);
    if (reason) offDays.push(reason === 'HOLIDAY' ? { day: d, reason, name: cal.holidays.get(d) } : { day: d, reason });
  }
  return { calendarDays: days.length, workDays: days.length - offDays.length, offDays };
}

/** Saatlik iznin gün karşılığı: süre ÷ günlük çalışma, en fazla 1, iki basamak. */
export function hourlyFraction(startMinute: number, endMinute: number, dailyMinutes: number): number {
  const minutes = Math.max(0, endMinute - startMinute);
  return round2(Math.min(1, minutes / Math.max(1, dailyMinutes)));
}

/** "09:30" → 570. Geçersizse null. */
export function parseClock(value: string | undefined | null): number | null {
  if (!value) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return h * 60 + min;
}

export const clockText = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// ---------------------------------------------------------------------------
// Yıllık izin hakkı ve bakiye
// ---------------------------------------------------------------------------

/** İşe girişin n. yıldönümü. 29 şubat girişi artık olmayan yıllarda 1 marta düşer. */
export function anniversary(hiredOn: string, years: number): string {
  const d = dayDate(hiredOn);
  return isoDay(new Date(Date.UTC(d.getUTCFullYear() + years, d.getUTCMonth(), d.getUTCDate())));
}

/** O güne kadar tamamlanan tam yıl. */
export function completedYears(from: string, day: string): number {
  if (day < from) return -1;
  const a = dayDate(from);
  const b = dayDate(day);
  let years = b.getUTCFullYear() - a.getUTCFullYear();
  if (anniversary(from, years) > day) years -= 1;
  return years;
}

/** Kıdeme ve yaşa göre kanuni (varsayılan) yıllık izin günü. */
export function legalDays(serviceYears: number, age: number | null, policy: LeavePolicyValue): number {
  if (serviceYears < 1) return 0;
  const base = serviceYears <= 5 ? policy.daysTier1 : serviceYears < 15 ? policy.daysTier2 : policy.daysTier3;
  if (age !== null && (age <= YOUNG_AGE || age >= OLD_AGE)) return Math.max(base, policy.minDaysYoungOld);
  return base;
}

export interface BalanceItem {
  /** İznin başladığı gün (bakiyede bu günün izin yılına yazılır). */
  startDate: string;
  workDays: number;
  status: 'APPROVED' | 'PENDING';
}

export interface BalanceAdjustmentItem {
  effectiveOn: string;
  days: number;
}

export interface BalanceInput {
  hiredOn: string | null;
  birthDate: string | null;
  today: string;
  policy: LeavePolicyValue;
  /** Kişinin çalışma koşulu sürümleri (kişiye özel yıllık izin günü için). */
  conditions: readonly WorkConditionVersion[];
  /** Yalnızca bakiyeden düşen türlerin onaylı ve bekleyen izinleri. */
  leaves: readonly BalanceItem[];
  adjustments: readonly BalanceAdjustmentItem[];
}

export interface LeaveYear {
  index: number;
  from: string;
  to: string;
  serviceYears: number;
  /** Bu yıl doğan hak. */
  entitled: number;
  /** Kanuni (varsayılan) hak; kişiye özel gün bunun altındaysa uyarı için. */
  legalEntitled: number;
  /** Kişiye özel yıllık izin günü uygulandı mı? */
  personal: boolean;
  /** 18 yaş altı / 50 yaş üstü en az gün kuralı hakkı artırdı mı? */
  ageMinimum: boolean;
  carriedIn: number;
  adjustments: number;
  used: number;
  pending: number;
  remaining: number;
}

export interface LeaveBalance {
  /** NO_HIRE_DATE: işe giriş tarihi yok, hak hesaplanamaz (yalnız kullanılan gün). */
  status: 'OK' | 'NO_HIRE_DATE';
  hiredOn: string | null;
  serviceYears: number | null;
  age: number | null;
  current: LeaveYear | null;
  years: LeaveYear[];
  /** Bir sonraki hak ediş günü ve gün sayısı. */
  nextAccrual: { date: string; days: number } | null;
  /** Bekleyenler onaylanırsa kalan. */
  remainingAfterPending: number | null;
  /** Takvim yılında kullanılan (işe giriş yoksa da hesaplanır). */
  usedThisCalendarYear: number;
  pendingTotal: number;
}

function ageOn(birthDate: string | null, day: string): number | null {
  if (!birthDate) return null;
  const y = completedYears(birthDate, day);
  return y < 0 ? null : y;
}

export function leaveBalance(input: BalanceInput): LeaveBalance {
  const { policy, today } = input;
  const calYear = today.slice(0, 4);
  const usedThisCalendarYear = round2(input.leaves.filter((l) => l.status === 'APPROVED' && l.startDate.slice(0, 4) === calYear).reduce((s, l) => s + l.workDays, 0));
  const pendingTotal = round2(input.leaves.filter((l) => l.status === 'PENDING').reduce((s, l) => s + l.workDays, 0));
  if (!input.hiredOn) {
    return {
      status: 'NO_HIRE_DATE',
      hiredOn: null,
      serviceYears: null,
      age: ageOn(input.birthDate, today),
      current: null,
      years: [],
      nextAccrual: null,
      remainingAfterPending: null,
      usedThisCalendarYear,
      pendingTotal,
    };
  }
  const hiredOn = input.hiredOn;
  const indexOf = (day: string) => Math.max(0, completedYears(hiredOn, day));
  const currentIndex = indexOf(today);
  const lastIndex = Math.max(
    currentIndex,
    ...input.leaves.map((l) => indexOf(l.startDate)),
    ...input.adjustments.map((a) => indexOf(a.effectiveOn)),
  );
  const years: LeaveYear[] = [];
  let carry = 0;
  for (let k = 0; k <= lastIndex; k++) {
    const from = anniversary(hiredOn, k);
    const to = addDays(anniversary(hiredOn, k + 1), -1);
    const age = ageOn(input.birthDate, from);
    const legal = k === 0 ? (policy.waitFirstYear ? 0 : legalDays(1, age, policy)) : legalDays(k, age, policy);
    const cond = conditionOn(input.conditions, from, policy);
    const personal = cond.annualLeaveDays !== null && !(k === 0 && policy.waitFirstYear);
    const entitled = personal ? cond.annualLeaveDays! : legal;
    const inYear = (day: string) => indexOf(day) === k;
    const used = input.leaves.filter((l) => l.status === 'APPROVED' && inYear(l.startDate)).reduce((s, l) => s + l.workDays, 0);
    const pending = input.leaves.filter((l) => l.status === 'PENDING' && inYear(l.startDate)).reduce((s, l) => s + l.workDays, 0);
    const adjustments = input.adjustments.filter((a) => inYear(a.effectiveOn)).reduce((s, a) => s + a.days, 0);
    const remaining = carry + entitled + adjustments - used;
    years.push({
      index: k,
      from,
      to,
      serviceYears: k,
      entitled,
      legalEntitled: legal,
      personal,
      ageMinimum: !personal && legal > (k === 0 ? (policy.waitFirstYear ? 0 : legalDays(1, null, policy)) : legalDays(k, null, policy)),
      carriedIn: round2(carry),
      adjustments: round2(adjustments),
      used: round2(used),
      pending: round2(pending),
      remaining: round2(remaining),
    });
    carry = policy.maxCarryDays !== null && remaining > policy.maxCarryDays ? policy.maxCarryDays : remaining;
  }
  const current = years[currentIndex];
  const nextFrom = anniversary(hiredOn, currentIndex + 1);
  const nextAge = ageOn(input.birthDate, nextFrom);
  const nextCond = conditionOn(input.conditions, nextFrom, policy);
  const nextDays = nextCond.annualLeaveDays ?? legalDays(currentIndex + 1, nextAge, policy);
  // Bekleyenler: bu ve sonraki yıllara düşen bekleyen talepler kalan haktan düşülür.
  const pendingFromNow = years.filter((y) => y.index >= currentIndex).reduce((s, y) => s + y.pending, 0);
  return {
    status: 'OK',
    hiredOn,
    serviceYears: completedYears(hiredOn, today) < 0 ? 0 : completedYears(hiredOn, today),
    age: ageOn(input.birthDate, today),
    current,
    years,
    nextAccrual: { date: nextFrom, days: nextDays },
    remainingAfterPending: round2(current.remaining - pendingFromNow),
    usedThisCalendarYear,
    pendingTotal,
  };
}

/**
 * Aynı güne iki izin düşerse hangisi sayılır (puantaj ve ödeme için):
 * raporlu > ücretsiz > mazeret > yıllık > diğer.
 */
export const LEAVE_PRECEDENCE: Record<string, number> = { SICK: 5, UNPAID: 4, EXCUSE: 3, ANNUAL: 2, OTHER: 1 };
