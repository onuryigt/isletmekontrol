import type { Tx } from '../db/prisma.service';
import { iso } from '../stock/stock-common';

/** Ürünlerin son tedarikçisi: en son stok girişi ya da siparişi. */
export async function preferredSuppliers(tx: Tx, businessId: string, productIds: string[]) {
  const out = new Map<string, { supplierId: string; at: string }>();
  if (!productIds.length) return out;
  const keep = (productId: string, supplierId: string, day: Date) => {
    const at = iso(day);
    const cur = out.get(productId);
    if (!cur || cur.at < at) out.set(productId, { supplierId, at });
  };
  const entries = await tx.stockEntryLine.findMany({
    where: { productId: { in: productIds }, entry: { businessId, status: 'ACTIVE', supplierId: { not: null } } },
    select: { productId: true, entry: { select: { supplierId: true, entryDate: true } } },
    orderBy: { entry: { entryDate: 'desc' } },
    take: 5000,
  });
  for (const e of entries) keep(e.productId, e.entry.supplierId!, e.entry.entryDate);
  const orders = await tx.purchaseOrderLine.findMany({
    where: { productId: { in: productIds }, order: { businessId, status: { not: 'CANCELLED' } } },
    select: { productId: true, order: { select: { supplierId: true, orderDate: true } } },
    orderBy: { order: { orderDate: 'desc' } },
    take: 5000,
  });
  for (const o of orders) keep(o.productId, o.order.supplierId, o.order.orderDate);
  return out;
}
