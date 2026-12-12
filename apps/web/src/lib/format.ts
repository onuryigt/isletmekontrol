/**
 * Tarih ve süre biçimleri. Ekranlar cihazın yerel saatini kullanır; sunucu
 * her şeyi UTC saklar.
 */
import type { LeaveStatus, LeaveType, ShiftRequestStatus, ShiftRequestType } from '../api/types';

const pad = (n: number) => String(n).padStart(2, '0');

/** Yerel gün anahtarı: "YYYY-MM-DD". */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** Haftanın pazartesisi, yerel gece yarısı. */
export function startOfWeek(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7;
  return addDays(x, -dow);
}

/** "YYYY-MM-DD" + "SS:DD" → yerel an. */
export function combine(day: string, time: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}

export function timeOf(value: string | Date): string {
  const d = new Date(value);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const dayFmt = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', day: 'numeric', month: 'short' });
const longDayFmt = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
const dateFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });

export const fmtDay = (value: string | Date) => dayFmt.format(new Date(value));
export const fmtLongDay = (value: string | Date) => longDayFmt.format(new Date(value));
export const fmtDateTime = (value: string | Date) => `${fmtDay(value)} ${timeOf(value)}`;

/** "YYYY-MM-DD" (takvim günü, saat dilimsiz) → "12 Ara 2026". */
export function fmtDate(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return dateFmt.format(new Date(y, m - 1, d));
}

export function minutesBetween(a: string | Date, b: string | Date): number {
  return Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000));
}

export function fmtDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h} sa ${m} dk`;
  if (h) return `${h} sa`;
  return `${m} dk`;
}

/** Vardiya saatleri: bitiş başlangıçtan önceyse ertesi güne sarkar. */
export function shiftTimes(day: string, start: string, end: string): { startsAt: Date; endsAt: Date } {
  const startsAt = combine(day, start);
  let endsAt = combine(day, end);
  if (endsAt <= startsAt) endsAt = addDays(endsAt, 1);
  return { startsAt, endsAt };
}

export const LEAVE_TYPE_LABEL: Record<LeaveType, string> = {
  ANNUAL: 'Yıllık izin',
  SICK: 'Hastalık / rapor',
  EXCUSE: 'Mazeret izni',
  UNPAID: 'Ücretsiz izin',
  OTHER: 'Diğer',
};

export const LEAVE_STATUS: Record<LeaveStatus, { label: string; color: 'warning' | 'success' | 'error' | 'default' }> = {
  PENDING: { label: 'Bekliyor', color: 'warning' },
  APPROVED: { label: 'Onaylandı', color: 'success' },
  REJECTED: { label: 'Reddedildi', color: 'error' },
  CANCELLED: { label: 'Geri çekildi', color: 'default' },
};

export const SHIFT_REQUEST_TYPE_LABEL: Record<ShiftRequestType, string> = {
  CHANGE: 'Saat değişikliği',
  SWAP: 'Takas',
  HANDOVER: 'Devir',
};

export const SHIFT_REQUEST_STATUS: Record<ShiftRequestStatus, { label: string; color: 'warning' | 'success' | 'error' | 'default' }> = {
  PENDING_PEER: { label: 'İş arkadaşının yanıtı bekleniyor', color: 'warning' },
  PENDING: { label: 'Yönetici onayı bekleniyor', color: 'warning' },
  APPROVED: { label: 'Onaylandı', color: 'success' },
  REJECTED: { label: 'Reddedildi', color: 'error' },
  DECLINED: { label: 'Kabul edilmedi', color: 'error' },
  CANCELLED: { label: 'Geri çekildi', color: 'default' },
  EXPIRED: { label: 'Süresi doldu', color: 'default' },
};

/** "Pzt 15 Ara 09:00–17:00" (bitiş ertesi güne sarkarsa yine yalnız saat). */
export function fmtShiftRange(s: { startsAt: string; endsAt: string }): string {
  return `${fmtDay(s.startsAt)} ${timeOf(s.startsAt)}–${timeOf(s.endsAt)}`;
}

/** Vardiyam ekranının ve talep ekranının ortak aralığı: bugünden 14 gün. */
export function upcomingRange(now = new Date()): { from: string; to: string } {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return { from: start.toISOString(), to: addDays(start, 14).toISOString() };
}

const moneyFmt = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Kuruş → "₺1.234,50". */
export const fmtMoney = (kurus: number) => moneyFmt.format(kurus / 100);

/** Değişim yüzdesi, Türkçe yazımla: "+%12,5", "-%3"; önceki dönem boşsa tire. */
export function fmtChange(pct: number | null | undefined): string {
  return fmtSignedPct(pct);
}

const moneyWholeFmt = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', minimumFractionDigits: 0, maximumFractionDigits: 0 });
/** Kuruş → "₺186.420" (büyük rakamlar ve özetler için, kuruşsuz). */
export const fmtMoneyWhole = (kurus: number) => moneyWholeFmt.format(Math.round(kurus / 100));

/** Yüzde, Türkçe yazımla: "%23,3". */
export function fmtPct(pct: number, digits = 1): string {
  const s = Math.abs(pct).toLocaleString('tr-TR', { maximumFractionDigits: digits });
  return `${pct < 0 ? '-' : ''}%${s}`;
}

/** İşaretli yüzde: "+%8,4", "-%3"; önceki dönem boşsa tire. */
export function fmtSignedPct(pct: number | null | undefined, digits = 1): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '–';
  return `${pct > 0 ? '+' : ''}${fmtPct(pct, digits)}`;
}
