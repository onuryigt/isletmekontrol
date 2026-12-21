import { tmsg } from '../i18n/msg';
/**
 * İkinci onay (41. aşama): vardiyasına göre erken giriş, geç çıkış ya da
 * erken çıkış yapan çalışana "emin misiniz" diye sorulur. Geç çıkış fazla
 * mesai bildirimine dönüşebilir. Saf hesap; veritabanına dokunmaz.
 */

export type ConfirmKind = 'EARLY_IN' | 'LATE_OUT' | 'EARLY_OUT';

export interface ConfirmShift {
  id: string;
  startsAt: Date;
  endsAt: Date;
}

export interface ConfirmThresholds {
  earlyCheckInMinutes: number;
  lateCheckOutMinutes: number;
  earlyCheckOutMinutes: number;
}

export interface ConfirmNeed {
  kind: ConfirmKind;
  minutes: number;
  shift: ConfirmShift;
}

const MIN = 60_000;
/** Girişte bu kadar ilerideki vardiyaya bakılır; daha uzağı "bugünün vardiyası" sayılmaz. */
export const LOOKAHEAD_MS = 6 * 60 * MIN;

/** Girişte kişinin sıradaki (ya da sürmekte olan) vardiyası. */
export function shiftForClockIn(shifts: ConfirmShift[], now: Date): ConfirmShift | null {
  const t = now.getTime();
  return (
    shifts
      .filter((s) => s.endsAt.getTime() > t && s.startsAt.getTime() - t <= LOOKAHEAD_MS)
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0] ?? null
  );
}

/**
 * Çıkışta kaydın ait olduğu vardiya: çalışılan aralıkla en çok örtüşen;
 * örtüşen yoksa girişten sonra başlayacak ilk vardiya (erken gelip
 * vardiya başlamadan çıkan kişi).
 */
export function shiftForClockOut(shifts: ConfirmShift[], clockInAt: Date, now: Date): ConfirmShift | null {
  const a = clockInAt.getTime();
  const b = now.getTime();
  let best: ConfirmShift | null = null;
  let bestOverlap = 0;
  for (const s of shifts) {
    const overlap = Math.min(b, s.endsAt.getTime()) - Math.max(a, s.startsAt.getTime());
    if (overlap > bestOverlap) {
      best = s;
      bestOverlap = overlap;
    }
  }
  if (best) return best;
  return (
    shifts
      .filter((s) => s.startsAt.getTime() >= b && s.startsAt.getTime() - a <= LOOKAHEAD_MS)
      .sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime())[0] ?? null
  );
}

export function confirmForClockIn(shifts: ConfirmShift[], now: Date, t: ConfirmThresholds): ConfirmNeed | null {
  const shift = shiftForClockIn(shifts, now);
  if (!shift) return null;
  const early = Math.floor((shift.startsAt.getTime() - now.getTime()) / MIN);
  return early >= t.earlyCheckInMinutes ? { kind: 'EARLY_IN', minutes: early, shift } : null;
}

export function confirmForClockOut(shifts: ConfirmShift[], clockInAt: Date, now: Date, t: ConfirmThresholds): ConfirmNeed | null {
  const shift = shiftForClockOut(shifts, clockInAt, now);
  if (!shift) return null;
  const late = Math.floor((now.getTime() - shift.endsAt.getTime()) / MIN);
  if (late >= t.lateCheckOutMinutes) return { kind: 'LATE_OUT', minutes: late, shift };
  const early = Math.floor((shift.endsAt.getTime() - now.getTime()) / MIN);
  return early >= t.earlyCheckOutMinutes ? { kind: 'EARLY_OUT', minutes: early, shift } : null;
}

/** Vardiya bitişinden sonra çalışılan dakika (fazla mesai bildirimi için öneri). */
export function minutesAfterShift(shift: ConfirmShift, clockInAt: Date, clockOutAt: Date): number {
  const from = Math.max(shift.endsAt.getTime(), clockInAt.getTime());
  return Math.max(0, Math.floor((clockOutAt.getTime() - from) / MIN));
}

export function clockText(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(instant);
}

export function confirmMessage(need: ConfirmNeed, timeZone: string): string {
  if (need.kind === 'EARLY_IN') {
    return tmsg('Vardiyanızın başlangıcı {saat}. {dk} dk erken giriş yapıyorsunuz. Giriş kaydedilsin mi?', { saat: clockText(need.shift.startsAt, timeZone), dk: need.minutes });
  }
  if (need.kind === 'LATE_OUT') {
    return tmsg('Vardiyanızın bitişi {saat}. {dk} dk geç çıkıyorsunuz. Bu süreyi fazla mesai olarak bildirebilirsiniz.', { saat: clockText(need.shift.endsAt, timeZone), dk: need.minutes });
  }
  return tmsg('Vardiyanızın bitişi {saat}. {dk} dk erken çıkıyorsunuz. Çıkış kaydedilsin mi?', { saat: clockText(need.shift.endsAt, timeZone), dk: need.minutes });
}
