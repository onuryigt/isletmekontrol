/**
 * Rezervasyon saati (saf mantık). Kişi şubenin duvar saatini söyler; kayıt an olarak tutulur.
 * Gece yarısından sonraki rezervasyonun günü takvim günüdür (00:30 ertesi gündür); listede,
 * satıştaki gibi, önceki iş gününde görünür. Süre gerçek dakikadır: saat ileri ya da geri
 * alınan gecede bitiş saati kayar, masanın dolu kaldığı süre değişmez.
 */
import { addDays, localClock, parseHm, zonedInstant } from '../../common/clock';

export const MINUTE = 60_000;
/** Süre söylenmeyince masanın ayrıldığı süre (dakika). */
export const DEFAULT_DURATION = 120;
export const MAX_DURATION = 1440;
/** Bu kadar dakika gelmeyen misafir "gecikti" görünür. */
export const LATE_AFTER = 15;
/** Kasa planında masanın üstünde görünmeye başladığı süre (dakika). */
export const UPCOMING = 180;
/** Başlamasına bu kadar kalan rezervasyonun masası doluysa uyarılır (dakika). */
export const OCCUPIED_WARNING = 30;

/** Şubenin saatindeki an; o gün olmayan saat (ileri alınan saat) ya da bozuk gün için null. */
export function startOf(day: string, time: string, timeZone: string): Date | null {
  const minute = parseHm(time);
  if (minute === null || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || addDays(day, 0) !== day) return null;
  const at = zonedInstant(day, minute, timeZone);
  const back = localClock(at, timeZone);
  return back.day === day && back.minute === minute ? at : null;
}

export const plus = (at: Date, minutes: number) => new Date(at.getTime() + minutes * MINUTE);
export const minutesBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / MINUTE);

/** Anın iş günü; `dayShift`: iş gününün takvim gününden kayması (dakika). */
export function businessDayOf(at: Date, timeZone: string, dayShift = 0): string {
  const c = localClock(at, timeZone);
  return c.minute < dayShift ? addDays(c.day, -1) : c.day;
}
export const dayRange = (day: string, timeZone: string, dayShift = 0) => ({ from: zonedInstant(day, dayShift, timeZone), to: zonedInstant(addDays(day, 1), dayShift, timeZone) });
