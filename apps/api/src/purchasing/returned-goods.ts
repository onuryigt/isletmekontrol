/**
 * Mal girişinin sonradan geri giden miktarı: asıl faturaya bağlı iade ve
 * teslimde geri çevrilip düşülen mal. Faturaya bağlanmamış iadenin hangi
 * girişten olduğu bilinmez, sayılmaz.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { REFUSED } from './unbacked-receipts';

export interface EnteredLine {
  id: string;
  entryId: string;
  productId: string;
  quantity: number;
  cost: number;
}

export interface Returned {
  /** Malın girmiş olabileceği girişler. */
  entryIds: string[];
  productId: string;
  quantity: number;
  cost: number | null;
}

/** Geri giden miktar, fiyatı en yakın satırdan başlayarak düşülür; satırın miktarını aşmaz. */
export function shareReturned(lines: readonly EnteredLine[], returned: readonly Returned[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of returned) {
    let left = r.quantity;
    const gap = (l: EnteredLine) => (r.cost === null ? 0 : Math.abs(l.cost - r.cost));
    for (const l of lines.filter((x) => x.productId === r.productId && r.entryIds.includes(x.entryId)).sort((a, b) => gap(a) - gap(b))) {
      const part = Math.min(left, l.quantity - (out.get(l.id) ?? 0));
      if (part <= 0) continue;
      out.set(l.id, (out.get(l.id) ?? 0) + part);
      left -= part;
    }
  }
  return out;
}

/** Satır başına geri giden miktar (stok birimi). */
export async function returnedOf(tx: Tx, entryIds: string[]): Promise<Map<string, number>> {
  if (!entryIds.length) return new Map();
  const [entries, receipts] = await Promise.all([
    tx.stockEntry.findMany({ where: { id: { in: entryIds }, invoiceId: { not: null } }, select: { invoiceId: true } }),
    tx.purchaseReceipt.findMany({ where: { stockEntryId: { in: entryIds }, status: 'ACTIVE' }, select: { orderId: true } }),
  ]);
  // Siparişle girmiş malın faturası siparişe bağlıdır.
  const byOrder = { where: { orderId: { in: [...new Set(receipts.map((r) => r.orderId))] } }, select: { orderId: true, invoiceId: true } };
  const links = receipts.length ? [...(await tx.purchaseInvoiceLineLink.findMany(byOrder)), ...(await tx.purchaseInvoiceMatch.findMany(byOrder)), ...(await tx.purchaseInvoiceStockGuard.findMany(byOrder))] : [];
  const invoices = [...new Set([...entries.map((e) => e.invoiceId!), ...links.map((l) => l.invoiceId)])];
  type Row = { source: string; product_id: string; cost: number | null; quantity: number };
  const [back, refused] = await Promise.all([
    invoices.length
      ? tx.$queryRaw<Row[]>(Prisma.sql`
          SELECT source, product_id, cost, -quantity AS quantity FROM (
            SELECT i.return_of_id::text AS source, m.product_id::text AS product_id, m.unit_cost::float8 AS cost, SUM(m.quantity)::float8 AS quantity,
              -- Onayı kaldırılıp fiyatı değişen iadenin çıkışı eski, geri girişi yeni fiyatlıdır: mal gerçekte gitmemiştir.
              SUM(SUM(m.quantity)) OVER (PARTITION BY i.id, m.product_id) AS net
            FROM ledger_invoices i JOIN stock_movements m ON m.source_type = 'INVOICE' AND m.source_id = i.id
            WHERE i.return_of_id = ANY(${invoices}::uuid[]) GROUP BY i.id, m.product_id, m.unit_cost
          ) x WHERE quantity < 0 AND net < 0`)
      : [],
    tx.$queryRaw<Row[]>(Prisma.sql`
      SELECT o.source_id::text AS source, m.product_id::text AS product_id, m.unit_cost::float8 AS cost, -SUM(m.quantity)::float8 AS quantity
      FROM stock_movements o JOIN stock_movements m ON m.origin_id = o.id AND m.source_type = ${REFUSED}
      WHERE o.source_type = 'STOCK_ENTRY' AND o.source_id = ANY(${entryIds}::uuid[]) GROUP BY 1, 2, 3 HAVING SUM(m.quantity) < 0`),
  ]);
  const returned: Returned[] = refused.map((r) => ({ entryIds: [r.source], productId: r.product_id, quantity: r.quantity, cost: r.cost }));
  if (back.length) {
    const originals = [...new Set(back.map((b) => b.source))];
    const orders = [...new Set(links.filter((l) => originals.includes(l.invoiceId)).map((l) => l.orderId))];
    const [own, delivered] = await Promise.all([
      tx.stockEntry.findMany({ where: { invoiceId: { in: originals }, status: 'ACTIVE' }, select: { id: true, invoiceId: true } }),
      orders.length ? tx.purchaseReceipt.findMany({ where: { orderId: { in: orders }, status: 'ACTIVE', stockEntryId: { not: null } }, select: { orderId: true, stockEntryId: true } }) : [],
    ]);
    for (const b of back) {
      const linked = new Set(links.filter((l) => l.invoiceId === b.source).map((l) => l.orderId));
      const from = [...own.filter((e) => e.invoiceId === b.source).map((e) => e.id), ...delivered.filter((d) => linked.has(d.orderId)).map((d) => d.stockEntryId!)];
      returned.push({ entryIds: from, productId: b.product_id, quantity: b.quantity, cost: b.cost });
    }
  }
  if (!returned.length) return new Map();
  const lines = await tx.stockEntryLine.findMany({ where: { entryId: { in: [...new Set(returned.flatMap((r) => r.entryIds))] } }, select: { id: true, entryId: true, productId: true, baseQuantity: true, baseCost: true } });
  return shareReturned(lines.map((l) => ({ id: l.id, entryId: l.entryId, productId: l.productId, quantity: Number(l.baseQuantity), cost: Number(l.baseCost ?? 0) })), returned);
}
