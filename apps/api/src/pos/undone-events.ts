/**
 * Geri alınan iptal ve zayi. Olay günlükten silinmez, yanına UNDO_REMOVE yazılır; toplam ve sınır
 * hesapları geri alınan olayı bu küme ile dışarıda bırakır.
 */
import type { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { MOVE_UNDO_MS } from './ops-policy';

/** `to`: olayların okunduğu aralığın sonu. Geri alma, aralık bittikten sonra da gelebilir. */
export async function undoneEvents(tx: Tx, where: Prisma.PosTicketEventWhereInput, from: Date, to?: Date): Promise<Set<string>> {
  const rows = await tx.posTicketEvent.findMany({
    where: { ...where, type: 'UNDO_REMOVE', createdAt: { gte: from, ...(to && { lt: new Date(to.getTime() + MOVE_UNDO_MS) }) } },
    select: { payload: true },
  });
  return new Set(rows.flatMap((r) => (r.payload as { eventId?: string } | null)?.eventId ?? []));
}
