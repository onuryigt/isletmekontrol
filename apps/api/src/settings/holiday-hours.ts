/**
 * Resmi tatil ve özel günlerin şube çalışma saatlerine uygulanması (saf mantık).
 *
 * Tatil listesi işletmenindir (`business_holidays`, puantaj ve izin hesabıyla
 * ortak). Şube "resmi tatillerde kapalıyız" derse listedeki her gün kendiliğinden
 * kapalı sayılır. Tek tek günler için şube istisnası yazılır: "bu tatilde
 * açığız" (isteğe bağlı özel saatle) ya da "bu gün kapalıyız". İstisna tatil
 * dışındaki bir gün için de yazılabilir (özel gün: arife, etkinlik, tadilat).
 *
 * Sıra: şube istisnası > tatil kuralı > haftalık saat.
 */
import { addDays } from '../common/clock';
import type { WorkingDay } from './working-hours';

export interface SpecialDay {
  /** YYYY-MM-DD */
  date: string;
  open: boolean;
  /** Boşsa haftalık saat kullanılır. */
  openMinute: number | null;
  closeMinute: number | null;
  note?: string | null;
}

export type DaySource = 'WEEK' | 'HOLIDAY_CLOSED' | 'SPECIAL_OPEN' | 'SPECIAL_CLOSED' | 'ALWAYS';

export interface ResolvedDay {
  date: string;
  weekday: number;
  closed: boolean;
  openMinute: number;
  closeMinute: number;
  source: DaySource;
  holidayName: string | null;
  note: string | null;
}

export interface HolidayCalendar {
  /** Haftalık saatler; boşsa şube saat tanımlamamıştır (her an açık sayılır). */
  week: WorkingDay[];
  /** Tatil günleri: gün → ad. */
  holidays: ReadonlyMap<string, string>;
  /** Şube istisnaları: gün → istisna. */
  specials: ReadonlyMap<string, SpecialDay>;
  /** Resmi tatillerde kendiliğinden kapalı mı? */
  closedOnHolidays: boolean;
}

/** Pazartesi = 0 … Pazar = 6. */
export function weekdayIndex(day: string): number {
  return (new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % 7;
}

const ALL_DAY = { closed: false, openMinute: 0, closeMinute: 0 };

/** Bir günün geçerli saati ve nedeni. */
export function resolveDay(date: string, cal: HolidayCalendar): ResolvedDay {
  const weekday = weekdayIndex(date);
  const configured = cal.week.length > 0;
  const base = cal.week.find((d) => d.weekday === weekday) ?? (configured ? { ...ALL_DAY, closed: true } : ALL_DAY);
  const holidayName = cal.holidays.get(date) ?? null;
  const special = cal.specials.get(date);
  const out = (closed: boolean, openMinute: number, closeMinute: number, source: DaySource): ResolvedDay => ({
    date, weekday, closed, openMinute, closeMinute, source, holidayName, note: special?.note ?? null,
  });
  if (special) {
    if (!special.open) return out(true, base.openMinute, base.closeMinute, 'SPECIAL_CLOSED');
    const open = special.openMinute ?? base.openMinute;
    const close = special.closeMinute ?? base.closeMinute;
    return out(false, open, close, 'SPECIAL_OPEN');
  }
  if (holidayName && cal.closedOnHolidays) return out(true, base.openMinute, base.closeMinute, 'HOLIDAY_CLOSED');
  if (!configured) return out(false, 0, 0, 'ALWAYS');
  return out(base.closed, base.openMinute, base.closeMinute, 'WEEK');
}

/** Gün haftalık düzenden farklı mı (tatil ya da istisna yüzünden)? */
export function overridden(day: ResolvedDay): boolean {
  return day.source === 'HOLIDAY_CLOSED' || day.source === 'SPECIAL_OPEN' || day.source === 'SPECIAL_CLOSED';
}

/**
 * "Şu an açık mı" hesabına verilecek hafta: bugünün ve dünün (gece yarısını
 * geçen saat için) yerine tatil/istisna uygulanmış saatleri koyar. İkisi de
 * değişmiyorsa hafta olduğu gibi döner (boş hafta = her an açık).
 */
export function effectiveWeek(today: string, cal: HolidayCalendar): WorkingDay[] {
  const days = [addDays(today, -1), today].map((d) => resolveDay(d, cal));
  if (!days.some(overridden)) return cal.week;
  const week: WorkingDay[] = cal.week.length
    ? cal.week.map((d) => ({ ...d }))
    : Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: false, openMinute: 0, closeMinute: 1439 }));
  for (const d of days) {
    const i = week.findIndex((w) => w.weekday === d.weekday);
    const entry = { weekday: d.weekday, closed: d.closed, openMinute: d.openMinute, closeMinute: d.closeMinute };
    // Saat tanımsız şubede istisna saatsizse gün boyu açıktır.
    if (!d.closed && d.openMinute === d.closeMinute) Object.assign(entry, { openMinute: 0, closeMinute: 1439 });
    if (i >= 0) week[i] = entry;
    else week.push(entry);
  }
  return week;
}

/** Tatil ve istisna günleri (bugünden itibaren), geçerli saatleriyle. */
export function upcomingDays(from: string, until: string, cal: HolidayCalendar): ResolvedDay[] {
  const dates = new Set<string>();
  for (const d of cal.holidays.keys()) if (d >= from && d <= until) dates.add(d);
  for (const d of cal.specials.keys()) if (d >= from && d <= until) dates.add(d);
  return [...dates].sort().map((d) => resolveDay(d, cal));
}
