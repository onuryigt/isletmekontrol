/**
 * Haftalık özet (53. aşama): personel ve yöneticinin kendi haftası. Telefon
 * uygulamasındaki "Haftalık özetim" ile aynı uç (`GET /me/weekly-summary`).
 */
import { addDays, dayKey, fmtDuration } from '../../lib/format';
import { useAccountQuery } from '../../lib/queries';
import { dateFormat, t, signMark } from '../../i18n';

export interface WeeklySummary {
  weekStart: string;
  weekEnd: string;
  timeZone: string;
  complete: boolean;
  currentWeek: string;
  weeks: string[];
  shifts: { count: number; plannedMinutes: number } | null;
  attendance: null | {
    workedMinutes: number;
    daysWorked: number;
    records: number;
    missingClockOut: number;
    lateCount: number;
    lateMinutes: number;
    earlyLeaveCount: number;
    absentCount: number;
    onLeaveCount: number;
    onTimeCount: number;
    breakMinutes: number;
    breakCount: number;
    longBreaks: number;
  };
  previous: { workedMinutes: number; lateCount: number } | null;
  tasks: null | { assigned: number; completed: number; onTime: number; overdueOpen: number; completionRate: number | null; completedByMe: number; averageRating: number | null; ratedCount: number };
  days: { date: string; plannedMinutes: number | null; workedMinutes: number | null; late: boolean; absent: boolean; onLeave: boolean }[];
  bonus: { plans: { id: string; name: string; kindLabel: string; periodLabel: string; label: string; amount: number | null; points: number | null }[] } | null;
  hasActivity: boolean;
}

export const useWeeklySummary = (week: string | undefined) =>
  useAccountQuery<WeeklySummary>('weekly-summary', `/me/weekly-summary${week ? `?week=${encodeURIComponent(week)}` : ''}`, true, [week ?? 'last']);

export function localDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const shortFmt = { format: (d: Date | number) => dateFormat({ day: 'numeric', month: 'short' }).format(d) };
const weekdayFmt = { format: (d: Date | number) => dateFormat({ weekday: 'short' }).format(d) };

export const shortDay = (day: string) => shortFmt.format(localDay(day));
export const weekdayOf = (day: string) => weekdayFmt.format(localDay(day));

/** Hafta seçicideki ad: "Bu hafta", "Geçen hafta" ya da "7 Ara haftası". */
export function weekLabel(week: string, currentWeek: string): string {
  if (week === currentWeek) return t('Bu hafta');
  if (week === dayKey(addDays(localDay(currentWeek), -7))) return t('Geçen hafta');
  return t('{tarih} haftası', { tarih: shortDay(week) });
}

/** Önceki haftayla fark cümlesi; önceki hafta yoksa null. */
export function workedChange(now: number, before: number | null | undefined): string | null {
  if (before === null || before === undefined) return null;
  const diff = now - before;
  if (diff === 0) return t('Önceki haftayla aynı');
  return t('Önceki haftaya göre {deger}{sure}', { deger: signMark(diff > 0 ? '+' : '-'), sure: fmtDuration(Math.abs(diff)) });
}

export const isWeekParam = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
