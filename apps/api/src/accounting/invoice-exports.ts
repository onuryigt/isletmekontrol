/**
 * Belgenin muhasebeye geçme işareti. Belge muhasebe dosyasına girince işaretlenir;
 * işaret, fişi oluşturan alanların özetini ve belgenin o andaki onay zamanını taşır.
 *
 * Onaylı belge ancak onayı kaldırılarak ya da iptalle değişir; ikisi de onay
 * zamanını değiştirir. Onay yeniden verilince içerik aynıysa işaret yenilenir
 * (`keepExportMark`), farklıysa belge "yeniden aktarılmalı" görünür.
 */
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

import type { Tx } from '../db/prisma.service';

/** NONE: hiç geçmedi, EXPORTED: geçti, CHANGED: geçtikten sonra değişti, REMOVED: geçtikten sonra onayı kalktı ya da iptal edildi. */
export type ExportState = 'NONE' | 'EXPORTED' | 'CHANGED' | 'REMOVED';
export const EXPORTED_KINDS = ['SALES', 'PURCHASE', 'PAYMENT', 'COLLECTION'] as const;

export function exportState(invoice: { status: string; decidedAt: Date | null }, mark: { approvedAt: Date | null } | null | undefined): ExportState {
  if (!mark) return 'NONE';
  if (invoice.status !== 'APPROVED') return 'REMOVED';
  return invoice.decidedAt?.getTime() === mark.approvedAt?.getTime() ? 'EXPORTED' : 'CHANGED';
}

/** Geçtikten sonra değişen, onayı kalkan ya da iptal edilen belgelerin kimlikleri. */
export async function changedAfterExport(tx: Tx, branchIds: readonly string[]): Promise<string[]> {
  if (!branchIds.length) return [];
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT i."id" FROM "ledger_invoice_exports" e JOIN "ledger_invoices" i ON i."id" = e."invoice_id"
    WHERE i."branch_id" = ANY(${branchIds}::uuid[]) AND i."deleted_at" IS NULL
      AND (i."status" <> 'APPROVED' OR i."decided_at" IS DISTINCT FROM e."approved_at")`);
  return rows.map((r) => r.id);
}

const CHUNK = 1000;

/** Muhasebe fişini oluşturan alanların özeti (belge ve kalem etiketleri hesap kodunu belirler). */
export async function invoiceFingerprints(tx: Tx, ids: readonly string[]): Promise<Map<string, { fingerprint: string; approvedAt: Date | null }>> {
  const out = new Map<string, { fingerprint: string; approvedAt: Date | null }>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const rows = await tx.ledgerInvoice.findMany({
      where: { id: { in: ids.slice(i, i + CHUNK) } },
      select: {
        id: true, decidedAt: true, kind: true, isReturn: true, documentNo: true, documentDate: true, partyId: true, counterBranchId: true, branchId: true, paymentMethod: true, expenseCategoryId: true,
        shipping: true, shippingVat: true, shippingVatRate: true, grandTotal: true, settlementDiscount: true,
        lines: { select: { id: true, productName: true, base: true, otv: true, vat: true, vatRate: true, withheld: true, stockProductId: true }, orderBy: { sortOrder: 'asc' } },
      },
    });
    const owners = rows.flatMap((r) => [r.id, ...r.lines.map((l) => l.id)]);
    const tags = new Map<string, string[]>();
    for (let j = 0; j < owners.length; j += CHUNK * 5)
      for (const l of await tx.ledgerTagLink.findMany({ where: { ownerType: { in: ['INVOICE', 'INVOICE_LINE'] }, ownerId: { in: owners.slice(j, j + CHUNK * 5) } }, select: { ownerId: true, tagId: true } })) tags.set(l.ownerId, [...(tags.get(l.ownerId) ?? []), l.tagId]);
    const tagsOf = (id: string) => (tags.get(id) ?? []).sort();
    for (const { id, decidedAt, lines, ...head } of rows) {
      const content = [head.kind, head.isReturn, head.documentNo, head.documentDate.toISOString(), head.partyId, head.counterBranchId, head.branchId, head.paymentMethod, head.expenseCategoryId, head.shipping, head.shippingVat, head.shippingVatRate, head.grandTotal, head.settlementDiscount, tagsOf(id), lines.map((l) => [l.productName, l.base, l.otv, l.vat, l.vatRate, l.stockProductId, tagsOf(l.id), ...(l.withheld ? [l.withheld] : [])])];
      out.set(id, { fingerprint: createHash('sha256').update(JSON.stringify(content)).digest('hex'), approvedAt: decidedAt });
    }
  }
  return out;
}

/** Onayı yeniden verilen belge aktarıldığı gibiyse geçmiş sayılmaya devam eder. */
export async function keepExportMark(tx: Tx, invoiceId: string): Promise<void> {
  const mark = await tx.ledgerInvoiceExport.findUnique({ where: { invoiceId }, select: { fingerprint: true } });
  if (!mark) return;
  const now = (await invoiceFingerprints(tx, [invoiceId])).get(invoiceId);
  if (now?.fingerprint === mark.fingerprint) await tx.ledgerInvoiceExport.update({ where: { invoiceId }, data: { approvedAt: now.approvedAt } });
}
