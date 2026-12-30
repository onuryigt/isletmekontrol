import { recordedClock, recordedDayShift } from '../common/clock';
import type { Tx } from '../db/prisma.service';

/**
 * Şubelerin süren iş günlerinin en ilerisi ("Bugün" düğmesi): 04.00'te kapanan
 * şubede gece 01.00'in "bugünü" takvimde dündür. Arşivdeki şube, tek kalan o
 * değilse günü belirlemez. Şube yoksa null.
 */
export async function latestBusinessDay(tx: Tx, branchIds: string[], now: Date): Promise<string | null> {
  if (!branchIds.length) return null;
  const rows = await tx.branch.findMany({
    where: { id: { in: branchIds } },
    select: { archivedAt: true, timezone: true, dayCutoffHour: true, salesTarget: { select: { openHour: true, closeHour: true } }, business: { select: { timezone: true, archivedAt: true } } },
  });
  const live = rows.filter((b) => !b.archivedAt && !b.business.archivedAt);
  const days = (live.length ? live : rows).map((b) => recordedClock(now, b.timezone ?? b.business.timezone, recordedDayShift(b.dayCutoffHour, b.salesTarget)).day);
  return days.sort().at(-1) ?? null;
}
