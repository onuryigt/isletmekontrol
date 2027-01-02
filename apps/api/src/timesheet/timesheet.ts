/**
 * Puantaj ve fazla mesai hesabı (30. aşama, saf mantık: veritabanına dokunmaz).
 *
 * Bir kişinin her günü için:
 *  - net çalışma: o gün (şubenin saat diliminde giriş yaptığı gün) açılan
 *    kayıtların giriş-çıkış süresi eksi ücretsiz molaları (29. aşama).
 *    Gece yarısını geçen kayıt girişin yapıldığı güne yazılır.
 *  - durum: çalıştı, izinli, devamsız (planlı vardiyasına gelmedi),
 *    resmi tatil, hafta tatili ya da boş.
 *
 * Fazla mesai yalnızca olağan günlerde hesaplanır. Resmi tatilde ve kişinin
 * hafta tatili gününde yapılan çalışma ayrı sütunlarda gösterilir; normal
 * saate ya da fazla mesaiye eklenmez.
 *
 * Olağan günde:
 *  1. Günlük sınır varsa, günün sınırı aşan kısmı fazla mesaidir.
 *  2. Kalan (günlük fazla mesai dışındaki) süreler pazartesi başlayan hafta
 *     içinde gün gün toplanır; haftalık sınırı aşan kısım, aşmanın olduğu
 *     güne fazla mesai olarak yazılır. Böylece aynı dakika iki kez sayılmaz
 *     ve ay sınırına denk gelen haftalarda fazla mesai, sınırın aşıldığı
 *     günün ayına düşer.
 */

export const DAY_MS = 86_400_000;

/** Hafta tatili günü: 1 pazartesi … 7 pazar. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface TimesheetSettingsValue {
  /** Günlük normal çalışma (dakika); null: günlük sınır yok. */
  dailyLimitMinutes: number | null;
  /** Haftalık normal çalışma (dakika); null: haftalık sınır yok. */
  weeklyLimitMinutes: number | null;
  /** İşletmenin hafta tatili günü; null: yok. */
  weeklyRestDay: number | null;
  /** Katsayılar yüzde olarak (150 = 1,5). */
  overtimeRatePct: number;
  restDayRatePct: number;
  holidayRatePct: number;
}

export const DEFAULT_TIMESHEET_SETTINGS: TimesheetSettingsValue = {
  dailyLimitMinutes: null,
  weeklyLimitMinutes: 45 * 60,
  weeklyRestDay: 7,
  overtimeRatePct: 150,
  restDayRatePct: 150,
  holidayRatePct: 200,
};

/** Puantaj aralığı en fazla bu kadar gün olabilir. */
export const MAX_TIMESHEET_DAYS = 62;

export type DayStatus = 'WORK' | 'LEAVE' | 'ABSENT' | 'HOLIDAY' | 'REST' | 'NONE';

export interface DayCell {
  day: string;
  status: DayStatus;
  /** Net çalışma (dakika). */
  netMinutes: number;
  /** Olağan günde normal sayılan kısım. */
  regularMinutes: number;
  /** Olağan günde fazla mesai. */
  overtimeMinutes: number;
  /** Hafta tatili gününde çalışma. */
  restDayWorkMinutes: number;
  /** Resmi tatilde çalışma. */
  holidayWorkMinutes: number;
  /** Onaylı izin türü (çalıştığı gün de izinliyse yine yazılır). */
  leaveType: string | null;
  /** İzin türü ücretli mi (40. aşama, hesap ayarı); izin yoksa null. */
  leavePaid: boolean | null;
  /** Hafta tatili bu haftada değişken işaretle mi belirlendi? */
  weeklyOffMarked: boolean;
  /** Gün kişinin hafta tatili mi? */
  restDay: boolean;
  /** Gün resmi tatil mi? (adı) */
  holiday: string | null;
  /** O gün açık (çıkış yapılmamış) kayıt var mı? */
  open: boolean;
}

export interface PersonTotals {
  workedDays: number;
  netMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  restDayWorkMinutes: number;
  holidayWorkMinutes: number;
  leaveDays: number;
  leaveDaysByType: Record<string, number>;
  /** 40. aşama: ücretli ve ücretsiz izin günleri (türün hesap ayarına göre). */
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  restDays: number;
  holidayDays: number;
  openDays: number;
  /** Katsayılı toplam: normal + fazla mesai×k + hafta tatili×k + resmi tatil×k (dakika). */
  weightedMinutes: number;
}

export interface PersonInput {
  /** Kişinin hafta tatili günü (kişi ayarı ya da işletme ayarı); null: yok. */
  restDay: number | null;
  /** Gün → net dakika. */
  netByDay: ReadonlyMap<string, number>;
  /** Açık kaydı olan günler. */
  openDays: ReadonlySet<string>;
  /** Gün → onaylı izin türü. */
  leaveByDay: ReadonlyMap<string, string>;
  /** Günün yalnız bir bölümünde izinli olunan günler: gün izinli sayılmaz. */
  partialLeaveDays?: ReadonlySet<string>;
  /** Planlı vardiyasına gelmediği günler (izinli günler hariç). */
  absentDays: ReadonlySet<string>;
  /** Ücretli izin türleri (40. aşama). Verilmezse bütün izinler ücretli sayılır. */
  paidLeaveTypes?: ReadonlySet<string>;
  /** Değişken hafta tatili işaretleri: işaretli haftada sabit gün yerine bunlar. */
  weeklyOffMarks?: ReadonlySet<string>;
  /** Kişiye özel fazla mesai katsayısı (yüzde); null ya da yoksa işletme ayarı. */
  overtimeRatePct?: number | null;
}

/** "YYYY-MM-DD" → UTC gece yarısı. */
export const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** ISO haftanın günü: 1 pazartesi … 7 pazar. */
export function isoWeekday(day: string): IsoWeekday {
  const dow = dayDate(day).getUTCDay();
  return (dow === 0 ? 7 : dow) as IsoWeekday;
}

/** Günün içinde bulunduğu haftanın pazartesisi. */
export function mondayOf(day: string): string {
  return isoDay(new Date(dayDate(day).getTime() - (isoWeekday(day) - 1) * DAY_MS));
}

/** from..to (dahil) günleri. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = dayDate(from).getTime(); t <= dayDate(to).getTime(); t += DAY_MS) out.push(isoDay(new Date(t)));
  return out;
}

/**
 * Hesap için gereken genişletilmiş aralık: haftalık sınır doğru çalışsın
 * diye ilk günün pazartesisinden başlar. (Son haftanın kalan günleri
 * gerekmez: fazla mesai aşmanın olduğu güne yazılır.)
 */
export function computeRange(from: string, to: string): { from: string; to: string } {
  return { from: mondayOf(from), to };
}

function emptyTotals(): PersonTotals {
  return {
    workedDays: 0,
    netMinutes: 0,
    regularMinutes: 0,
    overtimeMinutes: 0,
    restDayWorkMinutes: 0,
    holidayWorkMinutes: 0,
    leaveDays: 0,
    leaveDaysByType: {},
    paidLeaveDays: 0,
    unpaidLeaveDays: 0,
    absentDays: 0,
    restDays: 0,
    holidayDays: 0,
    openDays: 0,
    weightedMinutes: 0,
  };
}

/**
 * Bir kişinin puantajı. `from`..`to` raporun günleri; hesap `from`un
 * haftasının pazartesisinden başlar ama yalnızca aralıktaki günler döner.
 */
export function personTimesheet(
  input: PersonInput,
  from: string,
  to: string,
  settings: TimesheetSettingsValue,
  holidays: ReadonlyMap<string, string>,
): { cells: DayCell[]; totals: PersonTotals } {
  const range = computeRange(from, to);
  const cells: DayCell[] = [];
  const totals = emptyTotals();
  let weekKey = '';
  let weekRegular = 0;
  let weekAssigned = 0;
  for (const day of daysBetween(range.from, range.to)) {
    const monday = mondayOf(day);
    if (monday !== weekKey) {
      weekKey = monday;
      weekRegular = 0;
      weekAssigned = 0;
    }
    const net = Math.max(0, Math.round(input.netByDay.get(day) ?? 0));
    const holiday = holidays.get(day) ?? null;
    const marks = input.weeklyOffMarks;
    const markedWeek = !!marks && marks.size > 0 && [0, 1, 2, 3, 4, 5, 6].some((i) => marks.has(isoDay(new Date(dayDate(monday).getTime() + i * DAY_MS))));
    const restDay = markedWeek
      ? marks!.has(day)
      : input.restDay !== null && input.restDay >= 1 && input.restDay <= 7 && isoWeekday(day) === input.restDay;
    const leaveType = input.leaveByDay.get(day) ?? null;
    const cell: DayCell = {
      day,
      status: 'NONE',
      netMinutes: net,
      regularMinutes: 0,
      overtimeMinutes: 0,
      restDayWorkMinutes: 0,
      holidayWorkMinutes: 0,
      leaveType,
      leavePaid: leaveType ? (input.paidLeaveTypes ? input.paidLeaveTypes.has(leaveType) : true) : null,
      weeklyOffMarked: markedWeek && restDay,
      restDay,
      holiday,
      open: input.openDays.has(day),
    };
    if (net > 0) {
      if (holiday) cell.holidayWorkMinutes = net;
      else if (restDay) cell.restDayWorkMinutes = net;
      else {
        const dailyOt = settings.dailyLimitMinutes !== null ? Math.max(0, net - settings.dailyLimitMinutes) : 0;
        weekRegular += net - dailyOt;
        let weeklyOt = 0;
        if (settings.weeklyLimitMinutes !== null) {
          const excess = Math.max(0, weekRegular - settings.weeklyLimitMinutes);
          weeklyOt = excess - weekAssigned;
          weekAssigned = excess;
        }
        cell.overtimeMinutes = dailyOt + weeklyOt;
        cell.regularMinutes = net - cell.overtimeMinutes;
      }
    }
    if (net > 0) cell.status = 'WORK';
    else if (cell.leaveType && !input.partialLeaveDays?.has(day)) cell.status = 'LEAVE';
    else if (input.absentDays.has(day)) cell.status = 'ABSENT';
    else if (holiday) cell.status = 'HOLIDAY';
    else if (restDay) cell.status = 'REST';

    if (day < from) continue;
    cells.push(cell);
    totals.netMinutes += cell.netMinutes;
    totals.regularMinutes += cell.regularMinutes;
    totals.overtimeMinutes += cell.overtimeMinutes;
    totals.restDayWorkMinutes += cell.restDayWorkMinutes;
    totals.holidayWorkMinutes += cell.holidayWorkMinutes;
    if (cell.open) totals.openDays += 1;
    switch (cell.status) {
      case 'WORK':
        totals.workedDays += 1;
        break;
      case 'LEAVE':
        totals.leaveDays += 1;
        totals.leaveDaysByType[cell.leaveType!] = (totals.leaveDaysByType[cell.leaveType!] ?? 0) + 1;
        if (cell.leavePaid) totals.paidLeaveDays += 1;
        else totals.unpaidLeaveDays += 1;
        break;
      case 'ABSENT':
        totals.absentDays += 1;
        break;
      case 'HOLIDAY':
        totals.holidayDays += 1;
        break;
      case 'REST':
        totals.restDays += 1;
        break;
    }
  }
  totals.weightedMinutes = Math.round(
    totals.regularMinutes +
      (totals.overtimeMinutes * (input.overtimeRatePct ?? settings.overtimeRatePct)) / 100 +
      (totals.restDayWorkMinutes * settings.restDayRatePct) / 100 +
      (totals.holidayWorkMinutes * settings.holidayRatePct) / 100,
  );
  return { cells, totals };
}

/** Puantaj tablosunda gün hücresinin kısa yazısı. */
export const STATUS_CODE: Record<DayStatus, string> = {
  WORK: '',
  LEAVE: 'İ',
  ABSENT: 'D',
  HOLIDAY: 'RT',
  REST: 'HT',
  NONE: '',
};

/** Saat:dakika ("7:30"); 0 ise boş. */
export function hm(minutes: number): string {
  if (!minutes) return '';
  const sign = minutes < 0 ? '-' : '';
  const m = Math.abs(minutes);
  return `${sign}${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** Hücrede gösterilecek metin: çalıştıysa net süre, değilse durum kodu. */
export function cellText(c: Pick<DayCell, 'status' | 'netMinutes'>): string {
  return c.status === 'WORK' ? hm(c.netMinutes) : STATUS_CODE[c.status];
}

/**
 * Türkiye'nin tarihi sabit resmi tatilleri. Dini bayramların günleri her yıl
 * değiştiği için listede yok; işletme kendisi ekler. Yarım günler (arife,
 * 28 Ekim öğleden sonra) da eklenmez.
 */
export const TURKEY_FIXED_HOLIDAYS: { monthDay: string; name: string }[] = [
  { monthDay: '01-01', name: 'Yılbaşı' },
  { monthDay: '04-23', name: 'Ulusal Egemenlik ve Çocuk Bayramı' },
  { monthDay: '05-01', name: 'Emek ve Dayanışma Günü' },
  { monthDay: '05-19', name: "Atatürk'ü Anma, Gençlik ve Spor Bayramı" },
  { monthDay: '07-15', name: 'Demokrasi ve Millî Birlik Günü' },
  { monthDay: '08-30', name: 'Zafer Bayramı' },
  { monthDay: '10-29', name: 'Cumhuriyet Bayramı' },
];
