/** Gelmeyenin yerine yazma kuralları: hangi saatten başlar, vardiya yerine yazılmaya açık mı. */
import { ConflictException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { cameToShift, recordsFrom } from '../reports/punctuality';

/** Yerine gelen çeyrek saat başında başlar; bundan az süre kaldıysa kimse çağrılmaz. */
export const COVER_STEP_MS = 15 * 60_000;
export const COVER_MIN_MS = 30 * 60_000;

export const coverStart = (now: Date) => new Date(Math.ceil(now.getTime() / COVER_STEP_MS) * COVER_STEP_MS);

/** Pencere açık kalıp saat geçtiyse geçmişe vardiya yazılmaz (ekran her dakika yenilenir). */
const START_SLACK_MS = 5 * 60_000;
export function assertCoverStart(start: Date, now: Date) {
  if (start.getTime() < now.getTime() - START_SLACK_MS) throw new ConflictException({ statusCode: 409, code: 'COVER_START_PAST', message: 'Seçilen başlangıç saati geçti. Saatler yenilendi, yeniden kaydedin.' });
}

interface Uncovered { id: string; membershipId: string; startsAt: Date; endsAt: Date }

/** Vardiya sürüyor, kişi hiç giriş yapmadı ve yerine kimse yazılmadı mı; değilse 409. */
export async function assertUncovered(tx: Tx, s: Uncovered, now: Date) {
  const closed = (code: string, message: string | ReturnType<typeof tmsg>) => new ConflictException({ statusCode: 409, code, message });
  if (now < s.startsAt) throw closed('SHIFT_NOT_STARTED', 'Vardiya daha başlamadı. Kişiyi vardiya planından değiştirin.');
  if (s.endsAt <= now) throw closed('SHIFT_ENDED', 'Vardiya bitti; yerine kişi yazılamaz.');
  const cover = await tx.shift.findUnique({ where: { coversShiftId: s.id }, select: { membership: { select: { user: { select: { fullName: true } } } } } });
  if (cover) throw closed('SHIFT_COVERED', tmsg('Bu vardiyanın yerine {kisi} yazılmış.', { kisi: cover.membership.user.fullName }));
  const records = await tx.attendanceRecord.findMany({ where: { membershipId: s.membershipId, clockInAt: { gte: recordsFrom(s.startsAt), lt: s.endsAt } }, select: { membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true } });
  if (records.some((r) => cameToShift(s, r, now))) throw closed('SHIFT_ATTENDED', 'Kişi bu arada giriş yaptı.');
}

/** Yerine yazılan vardiyadan listelere geçen bilgi. */
export const COVER_SELECT = { startsAt: true, endsAt: true, membership: { select: { user: { select: { fullName: true } } } } } as const;
export const coverView = (s: { startsAt: Date; endsAt: Date; membership: { user: { fullName: string } } } | null) =>
  s && { personName: s.membership.user.fullName, startsAt: s.startsAt, endsAt: s.endsAt };
