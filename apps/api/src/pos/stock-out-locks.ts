import { Prisma } from '@prisma/client';
import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';

/**
 * Toplu silinecek "tükendi" ve "kalan adet" satırlarını satışla aynı sırada kilitler (`lockCounters`:
 * şube içinde ürün kimliği). Silme kendi başına satırları rastgele sırada alır ve aynı anda iki ürünlü
 * bir siparişle karşılıklı beklerdi.
 */
export const lockStockOuts = (tx: Tx, ids: string[]) =>
  ids.length < 2
    ? Promise.resolve([])
    : tx.$queryRaw(Prisma.sql`SELECT t.id FROM ${idList(ids)} JOIN pos_stock_outs t ON t.id = w.id ORDER BY t.branch_id, t.menu_item_id, t.id FOR UPDATE OF t`);

/** Koşula uyan satırları siler; dönen: silinen satır sayısı. Koşul kilitten sonra yeniden sınanır. */
export async function removeStockOuts(tx: Tx, where: Prisma.PosStockOutWhereInput): Promise<number> {
  const ids = (await tx.posStockOut.findMany({ where, select: { id: true } })).map((r) => r.id);
  if (!ids.length) return 0;
  await lockStockOuts(tx, ids);
  return (await tx.posStockOut.deleteMany({ where: { AND: [where, { id: { in: ids } }] } })).count;
}
