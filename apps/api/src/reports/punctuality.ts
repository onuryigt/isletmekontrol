/**
 * Vardiya ile giriş-çıkış kayıtlarının eşleştirilmesi (saf mantık).
 *
 * Bir vardiya için, aynı kişinin vardiya başlangıcından en fazla
 * `EARLY_WINDOW` önce ile vardiya bitişi arasında açılmış giriş kayıtlarına
 * bakılır (şube fark etmez):
 *  - kayıt yoksa ve kişi o gün onaylı izindeyse: İZİNLİ
 *  - kayıt yoksa, vardiya bittiyse: GELMEDİ (devamsızlık)
 *  - kayıt yoksa, vardiya sürüyorsa: henüz gelmedi (sayılmaz)
 *  - ilk giriş başlangıçtan `graceMinutes` dakikadan fazla sonraysa: GEÇ
 *  - son çıkış bitişten `graceMinutes` dakikadan fazla önceyse: ERKEN ÇIKIŞ
 */
export const EARLY_WINDOW_MS = 3 * 3_600_000;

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

export function evaluateShift(
  shift: ShiftIn,
  records: RecordIn[],
  opts: { graceMinutes: number; now: Date; onLeave: boolean },
): ShiftResult {
  const windowStart = shift.startsAt.getTime() - EARLY_WINDOW_MS;
  const mine = records
    .filter(
      (r) =>
        r.membershipId === shift.membershipId &&
        r.clockInAt.getTime() >= windowStart &&
        r.clockInAt.getTime() < shift.endsAt.getTime(),
    )
    .sort((a, b) => a.clockInAt.getTime() - b.clockInAt.getTime());
  const base = { shiftId: shift.id, lateMinutes: 0, earlyLeave: false, earlyLeaveMinutes: 0, firstClockIn: null, lastClockOut: null };
  if (mine.length === 0) {
    if (opts.onLeave) return { ...base, outcome: 'ON_LEAVE' };
    if (shift.endsAt.getTime() <= opts.now.getTime()) return { ...base, outcome: 'ABSENT' };
    return { ...base, outcome: 'PENDING' };
  }
  const grace = opts.graceMinutes * 60_000;
  const first = mine[0].clockInAt;
  const lateMs = first.getTime() - shift.startsAt.getTime();
  const late = lateMs > grace;
  const outs = mine.map((r) => r.clockOutAt).filter((d): d is Date => d !== null);
  const stillOpen = mine.some((r) => r.clockOutAt === null);
  const lastOut = outs.length ? new Date(Math.max(...outs.map((d) => d.getTime()))) : null;
  const earlyMs = !stillOpen && lastOut ? shift.endsAt.getTime() - lastOut.getTime() : 0;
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

/** Bir kaydın verilen aralık içinde kalan çalışma süresi (dakika). Açık kayıt `now`a kadar sayılır. */
export function workedMinutesWithin(r: RecordIn, start: Date, end: Date, now: Date): number {
  const s = Math.max(r.clockInAt.getTime(), start.getTime());
  const e = Math.min((r.clockOutAt ?? now).getTime(), end.getTime());
  return e > s ? Math.round((e - s) / 60_000) : 0;
}
