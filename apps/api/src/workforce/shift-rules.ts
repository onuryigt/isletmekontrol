/**
 * Vardiya kuralları: süre sınırı ve çakışma denetimi. Vardiya planlama
 * (ShiftsService) ile vardiya talepleri (ShiftRequestsService) aynı kuralları
 * kullanır.
 */
import { tmsg } from '../i18n/msg';
import { BadRequestException, ConflictException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { dayIn } from './dates';
import { leaveWindow } from './leave-rules';

export const MAX_SHIFT_HOURS = 24;

export function parseShiftTimes(startsAt: string, endsAt: string) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (end <= start) throw new BadRequestException('Vardiyanın bitişi başlangıcından sonra olmalı.');
  if (end.getTime() - start.getTime() > MAX_SHIFT_HOURS * 3_600_000) {
    throw new BadRequestException(tmsg('Bir vardiya en fazla {saat} saat olabilir.', { saat: MAX_SHIFT_HOURS }));
  }
  return { start, end };
}

/**
 * Aynı kişinin çakışan vardiyası ya da onaylı izni varsa nedenini verir, yoksa null.
 * `exceptIds`: denetimde sayılmayacak vardiyalar (düzenlenen ya da takas edilenler).
 */
export async function findShiftConflict(
  tx: Tx,
  membershipId: string,
  start: Date,
  end: Date,
  timeZone: string,
  exceptIds: string[] = [],
  /** Metinde kişinin adı (verilmezse "Bu kişi"). */
  person?: string,
): Promise<string | null> {
  const overlap = await tx.shift.findFirst({
    where: { membershipId, startsAt: { lt: end }, endsAt: { gt: start }, ...(exceptIds.length ? { id: { notIn: exceptIds } } : {}) },
  });
  if (overlap) {
    return person ? tmsg('{ad}: aynı saatlerde başka bir vardiyası var.', { ad: person }) : tmsg('Bu kişinin aynı saatlerde başka bir vardiyası var.');
  }
  const firstDay = new Date(`${dayIn(start, timeZone)}T00:00:00.000Z`);
  const lastDay = new Date(`${dayIn(new Date(end.getTime() - 1), timeZone)}T00:00:00.000Z`);
  const leaves = await tx.leaveRequest.findMany({
    where: { membershipId, status: 'APPROVED', startDate: { lte: lastDay }, endDate: { gte: firstDay } },
  });
  // Saatlik izin (40. aşama) yalnız kendi saatleriyle çakışan vardiyayı engeller.
  const leave = leaves.find((l) => {
    if (l.startMinute === null || l.endMinute === null) return true;
    const day = l.startDate.toISOString().slice(0, 10);
    const w = leaveWindow(day, day, { startMinute: l.startMinute, endMinute: l.endMinute }, timeZone);
    return start < w.to && end > w.from;
  });
  if (leave) {
    if (leave.startMinute !== null) return person ? tmsg('{ad}: bu saatlerde saatlik izinde.', { ad: person }) : tmsg('Bu kişi bu saatlerde saatlik izinde.');
    return person ? tmsg('{ad}: o tarihte onaylı izinde.', { ad: person }) : tmsg('Bu kişi o tarihte onaylı izinde.');
  }
  return null;
}

/** Çakışmayı kişinin kendisine söyler: "Aynı saatlerde başka bir vardiyanız var." */
export function ownConflictText(conflict: string): string {
  if (/vardiyası var/.test(conflict)) return tmsg('Aynı saatlerde başka bir vardiyanız var.');
  return /saatlik izinde/.test(conflict) ? tmsg('Bu saatlerde saatlik izindesiniz.') : tmsg('O tarihte onaylı izindesiniz.');
}

/** Aynı kişinin çakışan vardiyası ya da onaylı izni varsa 409. */
export async function assertNoShiftConflict(
  tx: Tx,
  membershipId: string,
  start: Date,
  end: Date,
  timeZone: string,
  exceptIds: string[] = [],
  person?: string,
) {
  const conflict = await findShiftConflict(tx, membershipId, start, end, timeZone, exceptIds, person);
  if (conflict) throw new ConflictException(conflict);
}
