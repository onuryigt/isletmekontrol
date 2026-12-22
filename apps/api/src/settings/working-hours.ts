/** Şube haftalık çalışma saatleri: varsayılanlar ve ciro hedefi saatine çeviri. */
import { MINUTES_PER_DAY, OpenSpanOn } from '../common/clock';
import { weekdayIndex } from './holiday-hours';

export interface WorkingDay {
  weekday: number;
  closed: boolean;
  openMinute: number;
  closeMinute: number;
}

export const WEEKDAY_LABELS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

/** Kayıt yoksa: ciro hedefinin saatleri, o da yoksa her gün 09:00-23:00. */
export function defaultWeek(target?: { openHour: number; closeHour: number } | null): WorkingDay[] {
  const open = (target?.openHour ?? 9) * 60;
  const close = ((target?.closeHour ?? 23) % 24) * 60;
  return Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: false, openMinute: open, closeMinute: close }));
}

/** Kapanış açılıştan küçük ya da eşitse şube gece yarısını geçer. */
export function crossesMidnightDay(d: WorkingDay): boolean {
  return !d.closed && d.closeMinute <= d.openMinute;
}

/** Haftalık saatlerin güne göre açılış-kapanış dakikaları; kapalı gün null. */
export function weekSpans(days: readonly WorkingDay[]): OpenSpanOn {
  const byWeekday = new Map(days.map((d) => [d.weekday, d]));
  return (day) => {
    const d = byWeekday.get(weekdayIndex(day));
    if (!d || d.closed) return null;
    return { open: d.openMinute, close: d.closeMinute + (crossesMidnightDay(d) ? MINUTES_PER_DAY : 0) };
  };
}

/**
 * Ciro hedefi tek bir açılış-kapanış saati tutar (tam saat). Haftanın en
 * sık görülen açık gün düzeni alınır; açılış aşağı, kapanış yukarı yuvarlanır.
 * Bütün günler kapalıysa null.
 */
export function targetHoursFromWeek(days: WorkingDay[]): { openHour: number; closeHour: number } | null {
  const open = days.filter((d) => !d.closed);
  if (!open.length) return null;
  const counts = new Map<string, { n: number; d: WorkingDay }>();
  for (const d of open) {
    const k = `${d.openMinute}-${d.closeMinute}`;
    const c = counts.get(k);
    counts.set(k, { n: (c?.n ?? 0) + 1, d: c?.d ?? d });
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n || a.d.weekday - b.d.weekday)[0].d;
  const openHour = Math.floor(best.openMinute / 60);
  let closeHour = Math.ceil(best.closeMinute / 60);
  if (closeHour === 0) closeHour = 24;
  if (closeHour === openHour) closeHour = (openHour + 1) % 24 || 24;
  return { openHour, closeHour: closeHour > 24 ? 24 : closeHour };
}

/**
 * İş günü kesim saati önerisi: gece yarısını geçen günlerin en geç kapanışı
 * (yukarı yuvarlanmış saat, en çok 12). Hiçbir gün geçmiyorsa null.
 */
export function suggestedCutoffHour(days: WorkingDay[]): number | null {
  const late = days.filter(crossesMidnightDay).map((d) => Math.ceil(d.closeMinute / 60));
  if (!late.length) return null;
  return Math.min(12, Math.max(...late));
}
