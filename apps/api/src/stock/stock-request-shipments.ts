/**
 * Ürün talebinde kısmi sevk: her sevk bir transfer ve satır miktarlarıdır
 * (`stock_product_request_shipments`). Satırın sevk edilen miktarı
 * (`shipped_quantity`) sevklerin toplamıdır. Transfer iptal edilince o sevk
 * silinir, satır miktarları düşer ve talep durumu yeniden hesaplanır:
 * başka sevk kalmadıysa onaylı, kaldıysa kısmen sevk edildi.
 */
import type { Tx } from '../db/prisma.service';
import { dec, Dec, ZERO } from './stock';

export type ShipmentLine = { lineId: string; quantity: string };

export const shipmentLines = (json: unknown): ShipmentLine[] => (Array.isArray(json) ? (json as ShipmentLine[]) : []);

/** Satırın sevk edilmeyi bekleyen kalanı (satırın birimiyle). */
export const lineRemaining = (l: { quantity: Dec; approvedQuantity: Dec | null; shippedQuantity: Dec }): Dec => {
  const r = (l.approvedQuantity ?? l.quantity).sub(l.shippedQuantity);
  return r.isNegative() ? ZERO : r;
};

/** Yeniden açılan talep arşivde kalmaz: sevk bekleyen iş listede görünür. */
const REOPENED = { archivedAt: null, archivedByName: null };

/** Transfer iptalinde talepleri geri açar; etkilenen talep sayısını döner. */
export async function reopenRequestsForTransfer(tx: Tx, transferId: string): Promise<number> {
  const shipments = await tx.stockProductRequestShipment.findMany({ where: { transferId } });
  const touched = new Set<string>();
  for (const s of shipments) {
    for (const l of shipmentLines(s.lines)) {
      const line = await tx.stockProductRequestLine.findUnique({ where: { id: l.lineId }, select: { shippedQuantity: true } });
      if (!line) continue;
      const next = line.shippedQuantity.sub(dec(l.quantity));
      await tx.stockProductRequestLine.update({ where: { id: l.lineId }, data: { shippedQuantity: next.isNegative() ? ZERO : next } });
    }
    await tx.stockProductRequestShipment.delete({ where: { id: s.id } });
    touched.add(s.requestId);
  }
  for (const requestId of touched) {
    const rest = await tx.stockProductRequestShipment.findFirst({ where: { requestId }, orderBy: { createdAt: 'desc' }, select: { transferId: true } });
    await tx.stockProductRequest.update({ where: { id: requestId }, data: { ...(rest ? { status: 'PARTIAL', transferId: rest.transferId } : { status: 'APPROVED', transferId: null }), ...REOPENED } });
  }
  // Sevk kaydı olmayan eski (tam) sevkler.
  const legacy = await tx.stockProductRequest.findMany({ where: { transferId, status: 'SHIPPED', id: { notIn: [...touched] } }, select: { id: true } });
  if (legacy.length) {
    await tx.stockProductRequestLine.updateMany({ where: { requestId: { in: legacy.map((r) => r.id) } }, data: { shippedQuantity: ZERO } });
    await tx.stockProductRequest.updateMany({ where: { id: { in: legacy.map((r) => r.id) } }, data: { status: 'APPROVED', transferId: null, ...REOPENED } });
  }
  return touched.size + legacy.length;
}

/** Transferle sevk edilmiş talepler (kısmi sevkler dahil). */
export async function requestsOfTransfer(tx: Tx, transferId: string) {
  const ids = (await tx.stockProductRequestShipment.findMany({ where: { transferId }, select: { requestId: true } })).map((s) => s.requestId);
  return tx.stockProductRequest.findMany({ where: { OR: [{ transferId }, { id: { in: ids } }] }, select: { id: true, documentNo: true }, orderBy: { documentNo: 'asc' } });
}
