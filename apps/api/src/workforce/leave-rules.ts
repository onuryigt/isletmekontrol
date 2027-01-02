/** İzin kuralları: saatlik izin, izin çakışması ve izne düşen vardiyalar (40. aşama). */
import { BadRequestException } from '@nestjs/common';

import { zonedInstant } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import type { Away } from '../reports/punctuality';
import { dayIn } from './dates';
import { parseClock } from './leave-terms';

export interface LeaveHours {
  startMinute: number | null;
  endMinute: number | null;
}

/** Saatlik izin saatlerini doğrular: ikisi birlikte, tek gün, başlangıç bitişten önce. */
export function parseHours(startDate: string, endDate: string, startTime?: string, endTime?: string): LeaveHours {
  if (!startTime && !endTime) return { startMinute: null, endMinute: null };
  if (!startTime || !endTime) throw new BadRequestException('Saatlik izinde başlangıç ve bitiş saatini birlikte girin.');
  if (startDate !== endDate) throw new BadRequestException('Saatlik izin tek gün için girilir.');
  const s = parseClock(startTime);
  const e = parseClock(endTime);
  if (s === null || e === null) throw new BadRequestException('Saat geçersiz.');
  if (e <= s) throw new BadRequestException('İznin bitiş saati başlangıçtan sonra olmalı.');
  return { startMinute: s, endMinute: e };
}

const sameDayHours = (a: LeaveHours, b: LeaveHours) => a.startMinute !== null && b.startMinute !== null;

/** Kişinin aynı günlere düşen bekleyen ya da onaylı izni (saatlik izinler saat saat karşılaştırılır). */
export async function findLeaveOverlap(tx: Tx, membershipId: string, start: Date, end: Date, hours: LeaveHours, exceptId?: string) {
  const rows = await tx.leaveRequest.findMany({
    where: {
      membershipId,
      status: { in: ['PENDING', 'APPROVED'] },
      startDate: { lte: end },
      endDate: { gte: start },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    orderBy: { startDate: 'asc' },
  });
  return (
    rows.find((r) => {
      const other = { startMinute: r.startMinute, endMinute: r.endMinute };
      if (sameDayHours(hours, other)) return hours.startMinute! < other.endMinute! && other.startMinute! < hours.endMinute!;
      return true;
    }) ?? null
  );
}

/** İznin kapladığı zaman aralığı (kişinin saat diliminde). */
export function leaveWindow(startDay: string, endDay: string, hours: LeaveHours, timeZone: string): { from: Date; to: Date } {
  if (hours.startMinute !== null && hours.endMinute !== null) {
    return { from: zonedInstant(startDay, hours.startMinute, timeZone), to: zonedInstant(startDay, hours.endMinute, timeZone) };
  }
  return { from: zonedInstant(startDay, 0, timeZone), to: zonedInstant(endDay, 1440, timeZone) };
}

type LeaveSpan = { membershipId: string; startDate: Date; endDate: Date; startMinute?: number | null; endMinute?: number | null };

/** İzin, şubenin saatiyle bu zaman aralığına düşüyor mu? */
export function overlapsLeave(leave: Omit<LeaveSpan, 'membershipId'>, s: { startsAt: Date; endsAt: Date }, timeZone: string): boolean {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const w = leaveWindow(iso(leave.startDate), iso(leave.endDate), { startMinute: leave.startMinute ?? null, endMinute: leave.endMinute ?? null }, timeZone);
  return s.startsAt < w.to && s.endsAt > w.from;
}

/**
 * Kişinin bu vardiyadaki onaylı izni (şubenin saatiyle). Vardiyanın başladığı gün tam gün izinliyse `true`;
 * saatlik izin yalnız kendi saatlerini kaplar.
 */
export function awayFor(leaves: readonly LeaveSpan[], s: { membershipId: string; startsAt: Date; endsAt: Date }, timeZone: string): Away {
  const mine = leaves.filter((l) => l.membershipId === s.membershipId);
  if (!mine.length) return false;
  const day = dayIn(s.startsAt, timeZone);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const hourly = (l: LeaveSpan) => l.startMinute != null && l.endMinute != null;
  if (mine.some((l) => !hourly(l) && iso(l.startDate) <= day && iso(l.endDate) >= day)) return true;
  return mine.filter(hourly).map((l) => leaveWindow(iso(l.startDate), iso(l.startDate), { startMinute: l.startMinute!, endMinute: l.endMinute! }, timeZone));
}

/**
 * İzinle çakışan vardiyalar: her vardiya kendi şubesinin saatiyle karşılaştırılır (izin günü o şubenin günüdür);
 * vardiya yazarken uygulanan kuralın aynısı.
 */
export async function shiftsOverLeave(tx: Tx, leave: LeaveSpan) {
  const near = await tx.shift.findMany({
    // Şube saati bilinmeden UTC'ye göre geniş alınır.
    where: { membershipId: leave.membershipId, startsAt: { lt: new Date(leave.endDate.getTime() + 2 * 86_400_000) }, endsAt: { gt: new Date(leave.startDate.getTime() - 86_400_000) } },
    include: { branch: { select: { id: true, name: true, businessId: true, timezone: true, business: { select: { timezone: true } } } } },
    orderBy: { startsAt: 'asc' },
  });
  return near.flatMap((s) => {
    const timeZone = s.branch.timezone ?? s.branch.business.timezone;
    return overlapsLeave(leave, s, timeZone) ? [{ ...s, timeZone }] : [];
  });
}

/** İzin aralığına düşen vardiyalar. */
export async function shiftsInLeave(tx: Tx, membershipId: string, startDay: string, endDay: string, hours: LeaveHours, timeZone: string) {
  const w = leaveWindow(startDay, endDay, hours, timeZone);
  return tx.shift.findMany({
    where: { membershipId, startsAt: { lt: w.to }, endsAt: { gt: w.from } },
    include: { branch: { select: { id: true, name: true, businessId: true } } },
    orderBy: { startsAt: 'asc' },
  });
}
