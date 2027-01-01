import { Prisma } from '@prisma/client';
import { idList } from '../db/id-list';
import { LOT_BLOCKED } from './stock-out-reasons';
import { auditMany } from '../audit/audit';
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

/**
 * Koşula uyan satırları siler ve açılışı işlem kaydına yazar; dönen: silinen satır sayısı. Koşul kilitten sonra yeniden sınanır.
 * Kaydı olmayan açılış, kaçan satış hesabında ürünü haftalarca kapalı gösterirdi. Parti engelinin kapanışı yazılmaz, açılışı da yazılmaz.
 */
export async function removeStockOuts(tx: Tx, accountId: string, where: Prisma.PosStockOutWhereInput, from: 'day_end' | 'catalog' | 'launch' | 'lot', by?: string): Promise<number> {
  const ids = (await tx.posStockOut.findMany({ where, select: { id: true } })).map((r) => r.id);
  if (!ids.length) return 0;
  await lockStockOuts(tx, ids);
  const still = { AND: [where, { id: { in: ids } }] };
  const rows = await tx.posStockOut.findMany({ where: still, select: { branchId: true, menuItemId: true, optionId: true, name: true, reason: true } });
  const { count } = await tx.posStockOut.deleteMany({ where: still });
  await auditMany(tx, { accountId }, rows.filter((r) => r.reason !== LOT_BLOCKED).map((r) => ({
    action: 'pos.stock_back',
    entityType: r.menuItemId ? 'PosMenuItem' : 'PosOption',
    entityId: r.menuItemId ?? r.optionId!,
    meta: { branchId: r.branchId, name: r.name, from, ...(by ? { by } : {}) },
  })));
  return count;
}
