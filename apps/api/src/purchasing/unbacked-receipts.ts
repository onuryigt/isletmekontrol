/**
 * Mal onaylı faturayla stoğa girdiyse teslim onu yeniden yazmaz (`stockSkipped`).
 * O fatura iptal edilince, silinince ya da siparişten ayrılınca stok girişi de
 * gider; oysa teslim alınan mal depodadır. Burada karşılığı kalmayan miktar
 * teslim adına, teslimin deposuna ve fiyatıyla yazılır.
 *
 * Onayı geçici kalkan (taslağa dönen) fatura için çağrılmaz: yeniden onayda mal
 * faturanın fiyatıyla döner.
 */
import type { Tx } from '../db/prisma.service';
import { convertQuantity, Dec, dec, ZERO } from '../stock/stock';
import type { StockEntriesService } from '../stock/stock-entries.service';
import type { LedgerActor } from '../stock/stock-ledger';
import { lockRows } from '../stock/stock-locks';
import { orderLineUnits } from './order-line-links';

const EPS = 1e-6;

/** Siparişe bütün olarak eşli ya da eşlemesi korumayla kaldırılmış fatura şu an stokta mı (bütün teslimleri karşılar). */
export async function wholeInvoiceStocked(tx: Tx, orderId: string): Promise<boolean> {
  const invoices = [
    ...(await tx.purchaseInvoiceMatch.findMany({ where: { orderId }, select: { invoiceId: true } })),
    ...(await tx.purchaseInvoiceStockGuard.findMany({ where: { orderId }, select: { invoiceId: true } })),
  ].map((m) => m.invoiceId);
  return invoices.length > 0 && (await tx.stockEntry.count({ where: { invoiceId: { in: invoices }, status: 'ACTIVE' } })) > 0;
}

/** Faturanın bağlı, eşli ya da korumalı olduğu siparişler. */
export async function ordersOfInvoice(tx: Tx, invoiceId: string): Promise<string[]> {
  const where = { where: { invoiceId }, select: { orderId: true } } as const;
  const rows = [...(await tx.purchaseInvoiceLineLink.findMany(where)), ...(await tx.purchaseInvoiceMatch.findMany(where)), ...(await tx.purchaseInvoiceStockGuard.findMany(where))];
  return [...new Set(rows.map((r) => r.orderId))];
}

/**
 * Siparişlerin teslimlerinde atlanmış ama artık hiçbir faturanın karşılamadığı
 * miktarı stoğa yazar; dönen: yazılan satır sayısı. Çağıran bağları ve faturanın
 * stok girişini önceden son hâline getirir.
 */
export async function enterUnbackedReceipts(tx: Tx, entries: StockEntriesService, who: LedgerActor, orderIds: readonly string[], reason: string): Promise<number> {
  const ids = [...new Set(orderIds)];
  if (!ids.length) return 0;
  await lockRows(tx, 'purchase_orders', ids);
  let written = 0;
  for (const orderId of ids.sort()) {
    const receipts = await tx.purchaseReceipt.findMany({ where: { orderId, status: 'ACTIVE' }, include: { lines: { orderBy: { id: 'asc' } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const missing = receipts.flatMap((receipt) => {
      // Satır bağlarından önceki kayıtlar: girişi olmayan teslimin tamamı faturayla girmişti.
      const all = !receipt.stockEntryId && receipt.lines.every((l) => l.stockSkipped.isZero());
      return receipt.lines.map((line) => ({ receipt, line, skipped: all ? line.quantity : line.stockSkipped })).filter((x) => x.skipped.gt(0));
    });
    if (!missing.length || (await wholeInvoiceStocked(tx, orderId))) continue;

    const units = await orderLineUnits(tx, missing.map((x) => x.line.orderLineId));
    const backed = new Map<string, Dec>();
    for (const l of await tx.purchaseInvoiceLineLink.findMany({ where: { orderId, stockedQuantity: { gt: 0 } }, select: { orderLineId: true, stockedQuantity: true } })) backed.set(l.orderLineId, (backed.get(l.orderLineId) ?? ZERO).add(l.stockedQuantity));
    // Faturayla karşılanan miktar son teslimlere sayılır; eksik, en eski teslimden yazılır.
    const enter: ((typeof missing)[number] & { quantity: Dec; left: Dec; unitId: string })[] = [];
    const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, select: { number: true, supplierId: true, lines: { select: { id: true, unitId: true } } } });
    for (const x of [...missing].reverse()) {
      const u = units.get(x.line.orderLineId);
      const unitId = order.lines.find((l) => l.id === x.line.orderLineId)?.unitId;
      if (!u || !unitId) continue;
      const base = convertQuantity(x.skipped, u.from, u.to);
      // Stok biriminde 0'a yuvarlanan miktar hiçbir yoldan stoğa yazılamaz.
      if (base.isZero()) continue;
      const have = backed.get(x.line.orderLineId) ?? ZERO;
      const covered = have.lt(base) ? have : base;
      backed.set(x.line.orderLineId, have.sub(covered));
      const quantity = covered.isZero() ? x.skipped : convertQuantity(base.sub(covered), u.to, u.from);
      if (quantity.gt(EPS)) enter.push({ ...x, quantity, left: covered.isZero() ? ZERO : x.skipped.sub(quantity), unitId });
    }
    if (!enter.length) continue;

    const supplier = await tx.ledgerParty.findUnique({ where: { id: order.supplierId }, select: { name: true } });
    for (const receipt of receipts) {
      const mine = enter.filter((x) => x.receipt.id === receipt.id);
      if (!mine.length) continue;
      const warehouse = await tx.stockWarehouse.findUniqueOrThrow({ where: { id: receipt.warehouseId }, select: { id: true, businessId: true } });
      const entry = await entries.createIn(tx, who, {
        warehouse,
        branchId: receipt.branchId,
        entryDate: receipt.receiptDate,
        supplierName: supplier?.name ?? null,
        supplierId: order.supplierId,
        note: `Sipariş S-${String(order.number).padStart(5, '0')} teslimi · ${reason}`,
        allowArchived: true,
        lines: mine.map((x) => ({ productId: x.line.productId, quantity: Number(x.quantity), unitId: x.unitId, unitPrice: x.line.exactUnitPrice ?? x.line.unitPrice })),
      });
      await tx.purchaseReceipt.update({ where: { id: receipt.id }, data: receipt.stockEntryId ? { lateEntryIds: { push: entry.id } } : { stockEntryId: entry.id } });
      for (const x of mine) await tx.purchaseReceiptLine.update({ where: { id: x.line.id }, data: { stockSkipped: x.left.lt(0) ? dec(0) : x.left } });
      written += mine.length;
    }
  }
  return written;
}
