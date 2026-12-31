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

/**
 * Girişi unutup çıkarken okutmuş kişinin tek kaydı: okuttuğu an çıkıştır.
 * `before`: bu girişten önce, aynı vardiyada yaptığı kasa işlemleri.
 */
export function suggestSwapped(shift: { startsAt: Date; endsAt: Date }, clockIn: Date, before: Till | null): Suggestion | null {
  if (!before || before.count < TILL_MIN) return null;
  const inAt = before.first < shift.startsAt ? before.first : shift.startsAt;
  if (inAt >= clockIn || clockIn.getTime() - inAt.getTime() > MAX_SUGGEST_MS) return null;
  const near = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) <= NEAR_MS;
  return { inAt, outAt: clockIn, sure: near(before.first, shift.startsAt) && near(clockIn, shift.endsAt) && near(before.last, clockIn) };
}

/** Aynısı, vardiyanın başı bilinmiyorken: başlangıç kasadaki ilk işlemdir; saat yöneticiye sordurulur. */
export function guessSwapped(clockIn: Date, before: Till): Suggestion | null {
  if (before.count < TILL_MIN || clockIn.getTime() - before.first.getTime() > MAX_SUGGEST_MS || clockIn.getTime() - before.last.getTime() > NEAR_MS) return null;
  return { inAt: before.first, outAt: clockIn, sure: false };
}

/** Giriş vardiyanın sonuna mı denk geliyor: bitişe en çok 90 dakika kala ve vardiyanın ikinci yarısında. */
export const lateIn = (shift: { startsAt: Date; endsAt: Date }, clockIn: Date) =>
  clockIn.getTime() >= Math.max(shift.endsAt.getTime() - NEAR_MS, (shift.startsAt.getTime() + shift.endsAt.getTime()) / 2);

/** Vardiya biteli bir buçuk saat olmadıysa kişi hâlâ çalışıyor olabilir: öneri çıkmaz. */
export const settled = (endsAt: Date, now: Date) => now.getTime() - endsAt.getTime() >= NEAR_MS;

/** Okutma, kişinin alıştığı giriş saatlerinden birine yakın mı: kapanmış kayıtların en az beşte biri iki saat içinde. */
export function usualEntry(clockIn: Date, entries: Date[]): boolean {
  const DAY_MS = 86_400_000;
  const near = entries.filter((e) => {
    const d = Math.abs(clockIn.getTime() - e.getTime()) % DAY_MS;
    return Math.min(d, DAY_MS - d) <= 2 * 3_600_000;
  }).length;
  return near >= 2 && near * 5 >= entries.length;
}

/** Kişinin alıştığı çalışma süresi (dakika): en az beş kapanmış kaydın ortancası. */
export function habitMinutes(lengths: number[]): number | null {
  if (lengths.length < 5) return null;
  const s = [...lengths].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
}
