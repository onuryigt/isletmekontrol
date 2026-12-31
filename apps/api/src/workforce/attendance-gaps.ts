/**
 * Tamamlanacak giriş çıkış kayıtları: saf mantık. Unutulan çıkışa ve kaydı
 * hiç açılmamış vardiyaya, dayanağıyla birlikte saat önerir. Dayanaklar
 * birbirini tutmuyorsa öneri "emin değil" olur; karar yöneticinindir.
 */
export interface Till {
  first: Date;
  last: Date;
  count: number;
}
export interface Suggestion {
  inAt: Date;
  outAt: Date;
  /** Dayanaklar birbirini tutuyor: tek dokunuşla yazılabilir. */
  sure: boolean;
}

/** Vardiya bitişi ile kasadaki son işlem arasında olağan sayılan süre. */
const NEAR_MS = 90 * 60_000;
export const MAX_SUGGEST_MS = 16 * 3_600_000;
/** Kasada tek işlem yanlış kişiyle yapılmış olabilir. */
const TILL_MIN = 2;

const later = (a: Date, b: Date) => (a > b ? a : b);

/**
 * Unutulan çıkış: vardiyanın bitişi, yoksa kişinin alıştığı çıkış; kasada daha
 * geç işlemi varsa o. `limit`: şimdi ya da kişinin sonraki girişi.
 */
export function suggestOut(inAt: Date, e: { shiftEnd: Date | null; habit: Date | null; till: Till | null; limit: Date }): Suggestion | null {
  const planned = e.shiftEnd ?? e.habit;
  const base = planned && planned > inAt ? planned : null;
  const last = e.till && e.till.last > inAt ? e.till.last : null;
  const outAt = base && last ? later(base, last) : (base ?? last);
  if (!outAt || outAt > e.limit || outAt.getTime() - inAt.getTime() > MAX_SUGGEST_MS) return null;
  return { inAt, outAt, sure: !!base && (!last || Math.abs(last.getTime() - base.getTime()) <= NEAR_MS) };
}

/** Kaydı olmayan vardiya: yalnız kasada işlem yapmış kişi için; yoksa gerçekten gelmemiş olabilir. */
export function suggestShift(shift: { startsAt: Date; endsAt: Date }, till: Till | null, limit: Date): Suggestion | null {
  if (!till || till.count < TILL_MIN) return null;
  const inAt = till.first < shift.startsAt ? till.first : shift.startsAt;
  const outAt = later(shift.endsAt, till.last);
  if (outAt > limit || outAt.getTime() - inAt.getTime() > MAX_SUGGEST_MS) return null;
  return { inAt, outAt, sure: Math.abs(till.first.getTime() - shift.startsAt.getTime()) <= NEAR_MS && Math.abs(till.last.getTime() - shift.endsAt.getTime()) <= NEAR_MS };
}

/** Kişinin alıştığı çalışma süresi (dakika): en az beş kapanmış kaydın ortancası. */
export function habitMinutes(lengths: number[]): number | null {
  if (lengths.length < 5) return null;
  const s = [...lengths].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
}
