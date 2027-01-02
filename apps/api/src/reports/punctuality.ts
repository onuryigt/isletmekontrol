/**
 * Vardiya ile giriş-çıkış kayıtlarının eşleştirilmesi (saf mantık).
 *
 * Bir vardiya için, aynı kişinin vardiya başlangıcından en fazla
 * `EARLY_WINDOW` önce ile vardiya bitişi arasında açılmış giriş kayıtlarına,
 * bir de vardiya başlarken hâlâ süren kayda bakılır (şube fark etmez):
 *  - kayıt yoksa ve kişi o gün onaylı izindeyse: İZİNLİ
 *  - saatlik izin vardiyanın başına ya da sonuna denk gelirse o saat beklenmez, gerisi beklenir
 *  - kayıt yoksa, vardiya bittiyse: GELMEDİ (devamsızlık)
 *  - kayıt yoksa, vardiya sürüyorsa: henüz gelmedi (sayılmaz)
 *  - ilk giriş başlangıçtan `graceMinutes` dakikadan fazla sonraysa: GEÇ
 *  - son çıkış bitişten `graceMinutes` dakikadan fazla önceyse: ERKEN ÇIKIŞ
 */
import { breakMinutesWithin, type BreakIn } from '../workforce/breaks';
import { countedEnd } from '../workforce/open-record';

export const EARLY_WINDOW_MS = 3 * 3_600_000;
/**
 * Dönemin son gününde başlayan vardiyaya ertesi gün (gece yarısından sonra) girilebilir. Girişler dönem
 * sonundan bu kadar sonrasına kadar okunur, yoksa gelen kişi "gelmedi" sayılır; vardiyaya ait olmayanı
 * `evaluateShift` eler. Bir vardiya en çok bir gün sürer.
 */
export const LATE_WINDOW_MS = 24 * 3_600_000;
/** Vardiya başlamadan açılıp içine süren kayıt da okunsun: kayıtlar dönem başından bu kadar öncesinden alınır. */
export const recordsFrom = (periodStart: Date) => new Date(periodStart.getTime() - 24 * 3_600_000);
export const recordsUntil = (periodEnd: Date) => new Date(periodEnd.getTime() + LATE_WINDOW_MS);

export interface Span {
  from: Date;
  to: Date;
}
/** Kişinin vardiyadaki izni: bütün gün (`true`), yok (`false`) ya da saatlik izinlerin aralıkları. */
export type Away = boolean | readonly Span[];

/** Vardiyanın başında ya da sonunda izinden geriye bu kadar ya da daha az kalan süre beklenmez (izin en geç 23.59'a yazılır). */
const LEFTOVER_MS = 15 * 60_000;

/**
 * Kişinin beklendiği aralık: vardiyanın başına ya da sonuna denk gelen saatlik izin düşülür, ortadaki izin
 * aralığı değiştirmez. İzin vardiyanın tamamını kaplıyorsa null. Tam gün izin aralığı değiştirmez.
 */
export function expectedSpan(s: { startsAt: Date; endsAt: Date }, away: Away): { startsAt: Date; endsAt: Date } | null {
  if (typeof away === 'boolean' || !away.length) return { startsAt: s.startsAt, endsAt: s.endsAt };
  let start = s.startsAt.getTime();
  let end = s.endsAt.getTime();
  for (const w of [...away].sort((a, b) => a.from.getTime() - b.from.getTime())) {
    if (w.from.getTime() <= start + LEFTOVER_MS && w.to.getTime() > start) start = w.to.getTime();
  }
  for (const w of [...away].sort((a, b) => b.to.getTime() - a.to.getTime())) {
    if (w.to.getTime() >= end - LEFTOVER_MS && w.from.getTime() < end) end = w.from.getTime();
  }
  const trimmed = start > s.startsAt.getTime() || end < s.endsAt.getTime();
  if (trimmed && end - start <= LEFTOVER_MS) return null;
  return { startsAt: new Date(start), endsAt: new Date(end) };
}

/** Vardiyada hiç beklenmiyor mu: tam gün izinli ya da saatlik izni vardiyanın tamamını kaplıyor. */
export const fullyAway = (s: { startsAt: Date; endsAt: Date }, away: Away): boolean => away === true || expectedSpan(s, away) === null;

export type ShiftOutcome = 'ON_TIME' | 'LATE' | 'ABSENT' | 'ON_LEAVE' | 'PENDING';

export interface ShiftIn {
  id: string;
  membershipId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface RecordIn {
  membershipId: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  /** Çıkışı unutulmuş, sistem kapatmış: `clockOutAt` gerçek çıkış değildir. */
  clockOutMissing?: boolean;
  /** Kaydın molaları (29. aşama). Verilirse ücretsiz olanlar süreden düşülür. */
  breaks?: readonly BreakIn[];
}

export interface ShiftResult {
  shiftId: string;
  outcome: ShiftOutcome;
  lateMinutes: number;
  earlyLeave: boolean;
  earlyLeaveMinutes: number;
  firstClockIn: Date | null;
  lastClockOut: Date | null;
}

/**
 * Çıkışı girilmemiş kayıt, girişten bu kadar sonra başlayan vardiyaya taşınmaz: günlük çalışma 11 saati
 * aşamaz, yani akşamki çıkışını unutan kişi sabahki vardiyasına gelmiş sayılmaz.
 */
const OPEN_CARRY_MS = 11 * 3_600_000;
/** Önceki vardiyasından birkaç dakika geç çıkan, ardından başlayan vardiyaya gelmiş sayılmaz. */
const OVERSTAY_MS = 15 * 60_000;

/**
 * Kayıt bu vardiyaya gelindiğini gösteriyor mu: en çok 3 saat önce ya da vardiya sırasında girilmiş, veya
 * daha önce girilip vardiya başladığında hâlâ içeride (içerideki kişi başkasının yerine yazılınca böyle olur).
 * İkincisi ancak vardiya başlayınca bilinir: sabah giren kişi akşamki vardiyasına şimdiden gelmiş değildir.
 */
export function cameToShift(s: Pick<ShiftIn, 'membershipId' | 'startsAt' | 'endsAt'>, r: Pick<RecordIn, 'membershipId' | 'clockInAt' | 'clockOutAt' | 'clockOutMissing'>, now: Date): boolean {
  if (r.membershipId !== s.membershipId || r.clockInAt >= s.endsAt) return false;
  const start = s.startsAt.getTime();
  const entered = r.clockInAt.getTime();
  if (entered >= start - EARLY_WINDOW_MS) return true;
  if (start > now.getTime()) return false;
  return r.clockOutAt && !r.clockOutMissing ? r.clockOutAt.getTime() >= start + OVERSTAY_MS : entered + OPEN_CARRY_MS > start;
}

export function evaluateShift(
  shift: ShiftIn,
  records: RecordIn[],
  opts: { graceMinutes: number; now: Date; onLeave: Away },
): ShiftResult {
  const mine = records
    .filter((r) => cameToShift(shift, r, opts.now))
    .sort((a, b) => a.clockInAt.getTime() - b.clockInAt.getTime());
  const base = { shiftId: shift.id, lateMinutes: 0, earlyLeave: false, earlyLeaveMinutes: 0, firstClockIn: null, lastClockOut: null };
  // Kaydın hangi vardiyaya ait olduğu asıl saatlere, geç ve erken beklenen saatlere göredir.
  const span = expectedSpan(shift, opts.onLeave);
  if (mine.length === 0) {
    if (opts.onLeave === true || !span) return { ...base, outcome: 'ON_LEAVE' };
    if (span.endsAt.getTime() <= opts.now.getTime()) return { ...base, outcome: 'ABSENT' };
    return { ...base, outcome: 'PENDING' };
  }
  const grace = opts.graceMinutes * 60_000;
  const first = mine[0].clockInAt;
  const lateMs = span ? first.getTime() - span.startsAt.getTime() : 0;
  const late = lateMs > grace;
  const outs = mine.map((r) => (r.clockOutMissing ? null : r.clockOutAt)).filter((d): d is Date => d !== null);
  // Çıkışı bilinmeyen kayıttan erken çıkış çıkarılmaz.
  const stillOpen = mine.some((r) => r.clockOutAt === null || r.clockOutMissing);
  const lastOut = outs.length ? new Date(Math.max(...outs.map((d) => d.getTime()))) : null;
  const earlyMs = span && !stillOpen && lastOut ? span.endsAt.getTime() - lastOut.getTime() : 0;
  const early = earlyMs > grace && shift.endsAt.getTime() <= opts.now.getTime();
  return {
    shiftId: shift.id,
    outcome: late ? 'LATE' : 'ON_TIME',
    lateMinutes: late ? Math.round(lateMs / 60_000) : 0,
    earlyLeave: early,
    earlyLeaveMinutes: early ? Math.round(earlyMs / 60_000) : 0,
    firstClockIn: first,
    lastClockOut: lastOut,
  };
}

/**
 * Bir kaydın verilen aralık içinde kalan net çalışma süresi (dakika). Açık
 * kayıt `now`a kadar sayılır; çıkışı unutulmuş kayıt (14 saat) sayılmaz. Kaydın ücretsiz molaları (29. aşama) düşülür.
 */
export function workedMinutesWithin(r: RecordIn, start: Date, end: Date, now: Date): number {
  const s = Math.max(r.clockInAt.getTime(), start.getTime());
  const e = Math.min(countedEnd(r, now).getTime(), end.getTime());
  if (e <= s) return 0;
  const gross = Math.round((e - s) / 60_000);
  if (!r.breaks?.length) return gross;
  const unpaid = breakMinutesWithin(r.breaks, new Date(s), new Date(e), now, { onlyUnpaid: true });
  return Math.max(0, gross - unpaid);
}

/** Aralık içinde kalan ücretsiz mola süresi (dakika). */
export function unpaidBreakMinutesWithin(r: RecordIn, start: Date, end: Date, now: Date): number {
  if (!r.breaks?.length) return 0;
  const s = Math.max(r.clockInAt.getTime(), start.getTime());
  const e = Math.min(countedEnd(r, now).getTime(), end.getTime());
  if (e <= s) return 0;
  return breakMinutesWithin(r.breaks, new Date(s), new Date(e), now, { onlyUnpaid: true });
}
