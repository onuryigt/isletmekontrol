/**
 * Tarih ve süre biçimleri. Ekranlar cihazın yerel saatini kullanır; sunucu
 * her şeyi UTC saklar.
 */
import type { LeaveStatus, LeaveType, ShiftRequestStatus, ShiftRequestType } from '../api/types';
import { dateFormat, numberFormat, t, tx, signMark } from '../i18n';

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

// Biçimler etkin panel dilinin yerel ayarını izler (Türkçede "Pzt 15 Ara").
export const fmtDay = (value: string | Date) => dateFormat({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(value));
export const fmtLongDay = (value: string | Date) => dateFormat({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(value));
export const fmtDateTime = (value: string | Date) => `${fmtDay(value)} ${timeOf(value)}`;

/** Takvim gününü saat dilimi kaydırmadan, zaman damgasını cihazın yerel gününde gösterir. */
export function fmtDate(day: string): string {
  if (typeof day !== 'string') return '–';
  const calendar = /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(day);
  if (!calendar) return '–';
  const [, year, month, date, time] = calendar;
  const local = new Date(Number(year), Number(month) - 1, Number(date));
  if (dayKey(local) !== day.slice(0, 10)) return '–';
  const value = time ? new Date(day) : local;
  if (!Number.isFinite(value.getTime())) return '–';
  return dateFormat({ day: 'numeric', month: 'short', year: 'numeric' }).format(value);
}

export function minutesBetween(a: string | Date, b: string | Date): number {
  return Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000));
}

export function fmtDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return t('{h} sa {m} dk', { h, m });
  if (h) return t('{h} sa', { h });
  return t('{m} dk', { m });
}

/** Vardiya saatleri: bitiş başlangıçtan önceyse ertesi güne sarkar. */
export function shiftTimes(day: string, start: string, end: string): { startsAt: Date; endsAt: Date } {
  const startsAt = combine(day, start);
  let endsAt = combine(day, end);
  if (endsAt <= startsAt) endsAt = addDays(endsAt, 1);
  return { startsAt, endsAt };
}

export const LEAVE_TYPE_LABEL: Record<LeaveType, string> = {
  ANNUAL: tx('Yıllık izin'),
  SICK: tx('Hastalık / rapor'),
  EXCUSE: tx('Mazeret izni'),
  UNPAID: tx('Ücretsiz izin'),
  OTHER: tx('Diğer'),
};

export const LEAVE_STATUS: Record<LeaveStatus, { label: string; color: 'warning' | 'success' | 'error' | 'default' }> = {
  PENDING: { label: tx('Bekliyor'), color: 'warning' },
  APPROVED: { label: tx('Onaylandı'), color: 'success' },
  REJECTED: { label: tx('Reddedildi'), color: 'error' },
  CANCELLED: { label: tx('Geri çekildi'), color: 'default' },
};

export const SHIFT_REQUEST_TYPE_LABEL: Record<ShiftRequestType, string> = {
  CHANGE: tx('Saat değişikliği'),
  SWAP: tx('Takas'),
  HANDOVER: tx('Devir|vardiya'),
};

export const SHIFT_REQUEST_STATUS: Record<ShiftRequestStatus, { label: string; color: 'warning' | 'success' | 'error' | 'default' }> = {
  PENDING_PEER: { label: tx('İş arkadaşının yanıtı bekleniyor'), color: 'warning' },
  PENDING: { label: tx('Yönetici onayı bekleniyor'), color: 'warning' },
  APPROVED: { label: tx('Onaylandı'), color: 'success' },
  REJECTED: { label: tx('Reddedildi'), color: 'error' },
  DECLINED: { label: tx('Kabul edilmedi'), color: 'error' },
  CANCELLED: { label: tx('Geri çekildi'), color: 'default' },
  EXPIRED: { label: tx('Süresi doldu'), color: 'default' },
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

// Eski yanıtlarda tutarlar TL. Satışlarda kaydedilmiş kodu kullan, kur çevrimi yapma.
function money(kurus: number, currency: string | null | undefined, digits: 0 | 2): string {
  const code = currency ?? 'TRY';
  const amount = digits ? kurus / 100 : Math.round(kurus / 100);
  const precision = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  if (/^[A-Z]{3}$/.test(code)) {
    try {
      return numberFormat({ style: 'currency', currency: code, currencyDisplay: code === 'TRY' ? 'narrowSymbol' : 'symbol', ...precision }).format(amount);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return (numberFormat(precision).format(amount) + ' ' + code).trim();
}

export const fmtMoney = (kurus: number, currency?: string | null) => money(kurus, currency, 2);

export function recordedCurrency(currency?: string | null): string | null {
  return typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : null;
}

/** Geçmiş fişte satış birimi bulunmuyorsa bugünkü birimi veya TL varsayma. */
export function fmtRecordedMoney(kurus: number, currency?: string | null) {
  const code = recordedCurrency(currency);
  return code
    ? fmtMoney(kurus, code)
    : numberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(kurus / 100);
}

/** Değişim yüzdesi, Türkçe yazımla: "+%12,5", "-%3"; önceki dönem boşsa tire. */
export function fmtChange(pct: number | null | undefined): string {
  return fmtSignedPct(pct);
}

/** Kuruş → "₺186.420" (büyük rakamlar ve özetler için, kuruşsuz). */
export const fmtMoneyWhole = (kurus: number, currency?: string | null) => money(kurus, currency, 0);


/** Sayı, seçilen dilin yazımıyla: "1.234,5" (tr), "1,234.5" (en). */
export const fmtNumber = (n: number, digits = 2) => numberFormat({ maximumFractionDigits: digits }).format(n);

/** Yüzdeyi orana çevirir; yuvarlama bölmeden önce yapılır, yoksa 4,85 "%4,8" olur. */
export const pctFraction = (pct: number, digits = 1) => Number(new Intl.NumberFormat('en-US', { maximumFractionDigits: digits, useGrouping: false }).format(pct)) / 100;

/** Yüzde, seçilen dilin yazımıyla: "%23,3" (tr), "23.3%" (en). */
export function fmtPct(pct: number, digits = 1): string {
  const s = numberFormat({ style: 'percent', maximumFractionDigits: digits }).format(pctFraction(Math.abs(pct), digits));
  return `${pct < 0 ? signMark('-') : ''}${s}`;
}

/** İşaretli yüzde: "+%8,4", "-%3"; önceki dönem boşsa tire. */
export function fmtSignedPct(pct: number | null | undefined, digits = 1): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '–';
  return `${pct > 0 ? signMark('+') : ''}${fmtPct(pct, digits)}`;
}

export function fmtMoneyCompact(amount: number, currency?: string | null) {
  const code = currency ?? 'TRY';
  if (!/^[A-Z]{3}$/.test(code)) return fmtMoneyWhole(amount, code);
  try {
    return numberFormat({ style: 'currency', currency: code, currencyDisplay: code === 'TRY' ? 'narrowSymbol' : 'symbol', notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(amount / 100);
  } catch {
    return fmtMoneyWhole(amount, code);
  }
}
