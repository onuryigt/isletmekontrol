/**
 * Fişin görünüşü değişti: kasalar yazdırma paketini (`GET /pos/print/kit`) hemen
 * yeniler, kesintide eski fiş basılmaz. Haber işlem kaydedilince gider; işlem
 * geri alınırsa gitmez.
 */
import type { Tx } from '../../db/prisma.service';
import { onCommit } from '../../db/request-context';
import type { PosEventsService } from '../events.service';

/** `branchId` boşsa işletmenin bütün açık şubeleri. */
export async function printKitChanged(tx: Tx, events: PosEventsService, at: { businessId: string; branchId?: string | null }) {
  const ids = at.branchId ? [at.branchId] : (await tx.branch.findMany({ where: { businessId: at.businessId, archivedAt: null }, select: { id: true } })).map((b) => b.id);
  if (ids.length) onCommit(() => events.publish(ids, { type: 'settings' }));
}
