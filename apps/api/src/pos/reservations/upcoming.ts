import type { Tx } from '../../db/prisma.service';
import { LATE_AFTER, MAX_DURATION, minutesBetween, plus, UPCOMING } from './time';

export interface TableReservation {
  id: string;
  name: string;
  partySize: number;
  startsAt: Date;
  minutesUntil: number;
  late: boolean;
}
/** Kasa planı: her masanın sıradaki rezervasyonu. Telefon, not ve engel taşımaz; planı gören herkese açıktır. */
export async function upcomingByTable(tx: Tx, branchId: string, now: Date): Promise<Map<string, TableReservation>> {
  const rows = await tx.posReservation.findMany({
    where: { branchId, status: 'CONFIRMED', startsAt: { gt: plus(now, -MAX_DURATION), lte: plus(now, UPCOMING) }, endsAt: { gt: now } },
    select: { id: true, name: true, partySize: true, startsAt: true, tables: { select: { tableId: true } } }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  });
  const out = new Map<string, TableReservation>();
  for (const { tables, ...r } of rows) for (const { tableId } of tables) {
    if (!out.has(tableId)) out.set(tableId, { ...r, minutesUntil: minutesBetween(now, r.startsAt), late: now >= plus(r.startsAt, LATE_AFTER) });
  }
  return out;
}
