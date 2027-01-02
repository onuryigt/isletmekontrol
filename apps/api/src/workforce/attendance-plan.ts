/**
 * Giriş-çıkış kayıtlarını planlanan vardiyalarla eşleştirir (saf mantık).
 *
 * Kural geç kalma raporu ve "Günün ekibi" ile aynıdır (reports/punctuality.ts):
 * bir kayıt, aynı kişinin başlangıcından en fazla 3 saat önce ile bitişi
 * arasında açılmışsa o vardiyaya aittir. İki vardiyaya uyan kayıt, başlangıcı
 * girişe en yakın olana yazılır. Vardiyanın ilk kaydı geç girişi, son kaydı
 * erken çıkışı taşır; ara kayıtlar yalnızca vardiyayı gösterir.
 */
import { type Away, cameToShift, EARLY_WINDOW_MS, expectedSpan } from '../reports/punctuality';

/** Geç giriş / erken çıkış toleransı (dakika): geç kalma raporunun varsayılanıyla aynı. */
export const PLAN_GRACE_MINUTES = 5;

export interface PlanShift {
  id: string;
  membershipId: string;
  branchId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface PlanRecord {
  id: string;
  membershipId: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  /** Çıkışı unutulmuş kayıt: erken çıkış hesaplanmaz. */
  missingClockOut: boolean;
}

export interface RecordPlan {
  shiftId: string;
  startsAt: Date;
  endsAt: Date;
  lateMinutes: number;
  earlyLeaveMinutes: number;
}

const inWindow = (s: PlanShift, at: Date) => at.getTime() >= s.startsAt.getTime() - EARLY_WINDOW_MS && at.getTime() < s.endsAt.getTime();

export function planForRecords(
  records: PlanRecord[],
  shifts: PlanShift[],
  opts: { graceMinutes: number; now: Date; away?(s: PlanShift): Away },
): Map<string, RecordPlan> {
  const byShift = new Map<string, PlanRecord[]>();
  for (const r of records) {
    let best: PlanShift | null = null;
    for (const s of shifts) {
      if (s.membershipId !== r.membershipId || !inWindow(s, r.clockInAt)) continue;
      const d = Math.abs(r.clockInAt.getTime() - s.startsAt.getTime());
      if (!best || d < Math.abs(r.clockInAt.getTime() - best.startsAt.getTime())) best = s;
    }
    if (best) byShift.set(best.id, [...(byShift.get(best.id) ?? []), r]);
  }
  const grace = opts.graceMinutes * 60_000;
  const out = new Map<string, RecordPlan>();
  for (const s of shifts) {
    const mine = (byShift.get(s.id) ?? []).sort((a, b) => a.clockInAt.getTime() - b.clockInAt.getTime());
    if (!mine.length) continue;
    const first = mine[0];
    const last = mine[mine.length - 1];
    const span = expectedSpan(s, opts.away?.(s) ?? false);
    const lateMs = span ? first.clockInAt.getTime() - span.startsAt.getTime() : 0;
    const closed = mine.every((r) => r.clockOutAt && !r.missingClockOut);
    const earlyMs = span && closed && s.endsAt.getTime() <= opts.now.getTime() ? span.endsAt.getTime() - last.clockOutAt!.getTime() : 0;
    for (const r of mine) {
      out.set(r.id, {
        shiftId: s.id,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        lateMinutes: r === first && lateMs > grace ? Math.round(lateMs / 60_000) : 0,
        earlyLeaveMinutes: r === last && earlyMs > grace ? Math.round(earlyMs / 60_000) : 0,
      });
    }
  }
  return out;
}

export type MissedState = 'ABSENT' | 'NOT_ARRIVED';

/**
 * Başlamış ama kişinin gelmediği vardiyalar (önceki kaydı sürüyorsa gelmiştir). Bitmişse ABSENT (gelmedi),
 * sürüyorsa ve tolerans geçtiyse NOT_ARRIVED (henüz gelmedi). Henüz
 * başlamamış ya da kişi o gün izinliyse dönmez; saatlik izinde vardiyanın izinden kalan kısmına bakılır.
 */
export function missedShifts(
  shifts: PlanShift[],
  records: (Pick<PlanRecord, 'membershipId' | 'clockInAt' | 'clockOutAt'> & { clockOutMissing?: boolean })[],
  opts: { graceMinutes: number; now: Date; onLeave(s: PlanShift): Away },
): { shift: PlanShift; state: MissedState }[] {
  const now = opts.now.getTime();
  const out: { shift: PlanShift; state: MissedState }[] = [];
  for (const s of shifts) {
    const away = opts.onLeave(s);
    const span = away === true ? null : expectedSpan(s, away);
    if (!span || span.startsAt.getTime() + opts.graceMinutes * 60_000 > now) continue;
    if (records.some((r) => cameToShift(s, r, opts.now))) continue;
    out.push({ shift: s, state: span.endsAt.getTime() <= now ? 'ABSENT' : 'NOT_ARRIVED' });
  }
  return out;
}
