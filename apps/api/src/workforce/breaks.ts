/**
 * Mola hesapları (29. aşama, saf mantık: veritabanına dokunmaz).
 *
 * Bir mola bir giriş-çıkış kaydının içindedir. Ücretsiz molalar çalışma
 * süresinden düşülür; ücretli molalar düşülmez (çalışılmış sayılır).
 * Açık mola `now`a kadar sürüyor sayılır.
 */

import { countedEnd, isMissingClockOutRecord } from './open-record';

/** Türü olmayan (genel) mola ve sınırı girilmemiş tür için uzun mola sınırı. */
export const DEFAULT_BREAK_LIMIT_MINUTES = 30;
/** Bir mola en fazla bu kadar sürebilir (yönetici düzeltmesinde). */
export const MAX_BREAK_MINUTES = 600;
/** İşletme başına en fazla etkin mola türü. */
export const MAX_BREAK_TYPES = 20;

export interface BreakIn {
  startedAt: Date;
  endedAt: Date | null;
  paid: boolean;
}

export interface LimitedBreakIn extends BreakIn {
  limitMinutes: number;
}

/** Molanın şu ana kadarki süresi (dakika). */
export function breakMinutes(b: Pick<BreakIn, 'startedAt' | 'endedAt'>, now: Date): number {
  const end = (b.endedAt ?? now).getTime();
  return end > b.startedAt.getTime() ? Math.round((end - b.startedAt.getTime()) / 60_000) : 0;
}

/** Sınırı aştı mı? Açık mola da (sürüyorken) aşabilir. */
export function isLongBreak(b: Pick<LimitedBreakIn, 'startedAt' | 'endedAt' | 'limitMinutes'>, now: Date): boolean {
  return breakMinutes(b, now) > b.limitMinutes;
}

/**
 * Molaların verilen aralıkla kesişen kısmı (dakika, kesirli değil:
 * milisaniye toplanıp sonda yuvarlanır). `onlyUnpaid`: ücretli molalar
 * sayılmaz. Çakışan molalar bir kez sayılır.
 */
export function breakMinutesWithin(
  breaks: readonly BreakIn[],
  start: Date,
  end: Date,
  now: Date,
  opts: { onlyUnpaid?: boolean } = {},
): number {
  const parts: [number, number][] = [];
  for (const b of breaks) {
    if (opts.onlyUnpaid && b.paid) continue;
    const s = Math.max(b.startedAt.getTime(), start.getTime());
    const e = Math.min((b.endedAt ?? now).getTime(), end.getTime());
    if (e > s) parts.push([s, e]);
  }
  parts.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curS = -Infinity;
  let curE = -Infinity;
  for (const [s, e] of parts) {
    if (s > curE) {
      if (curE > curS) total += curE - curS;
      curS = s;
      curE = e;
    } else if (e > curE) {
      curE = e;
    }
  }
  if (curE > curS) total += curE - curS;
  return Math.round(total / 60_000);
}

/** Bir kaydın brüt, mola ve net süreleri (dakika). */
export function recordDurations(
  r: { clockInAt: Date; clockOutAt: Date | null; breaks?: readonly BreakIn[] },
  now: Date,
): { grossMinutes: number; breakMinutes: number; unpaidBreakMinutes: number; netMinutes: number; missingClockOut: boolean } {
  const end = countedEnd(r, now);
  const gross = end > r.clockInAt ? Math.round((end.getTime() - r.clockInAt.getTime()) / 60_000) : 0;
  const breaks = r.breaks ?? [];
  const all = breakMinutesWithin(breaks, r.clockInAt, end, now);
  const unpaid = breakMinutesWithin(breaks, r.clockInAt, end, now, { onlyUnpaid: true });
  return { grossMinutes: gross, breakMinutes: all, unpaidBreakMinutes: unpaid, netMinutes: Math.max(0, gross - unpaid), missingClockOut: isMissingClockOutRecord(r, now) };
}

/**
 * Kayıt saatleri değişince molaları kayda sığdırır: tamamen dışarıda
 * kalanlar silinir, taşanlar kırpılır, kayıt kapandıysa açık mola çıkışta
 * biter. Değişmeyenler listede yer almaz.
 */
export function fitBreaksToRecord<B extends { id: string; startedAt: Date; endedAt: Date | null }>(
  breaks: readonly B[],
  clockInAt: Date,
  clockOutAt: Date | null,
): { remove: string[]; update: { id: string; startedAt: Date; endedAt: Date | null }[] } {
  const remove: string[] = [];
  const update: { id: string; startedAt: Date; endedAt: Date | null }[] = [];
  const lo = clockInAt.getTime();
  const hi = clockOutAt ? clockOutAt.getTime() : Infinity;
  for (const b of breaks) {
    const s = Math.max(b.startedAt.getTime(), lo);
    const rawEnd = b.endedAt ? b.endedAt.getTime() : clockOutAt ? hi : null;
    const e = rawEnd === null ? null : Math.min(rawEnd, hi);
    if (s >= hi || (e !== null && e <= s)) {
      remove.push(b.id);
      continue;
    }
    const changed = s !== b.startedAt.getTime() || (e === null ? b.endedAt !== null : b.endedAt === null || e !== b.endedAt.getTime());
    if (changed) update.push({ id: b.id, startedAt: new Date(s), endedAt: e === null ? null : new Date(e) });
  }
  return { remove, update };
}

/** Süre hesabı için kayıtla birlikte okunan mola alanları (Prisma `select`). */
export const BREAK_SELECT = { select: { startedAt: true, endedAt: true, paid: true } } as const;
