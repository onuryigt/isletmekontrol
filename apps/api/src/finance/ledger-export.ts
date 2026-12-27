import type { Tx } from '../db/prisma.service';

/**
 * Hesap verisi dışa aktarımına (gizlilik) giren cari ve fatura kayıtları:
 * cari kartlar, etiketler ve takıldıkları kayıtlar, KDV grupları, belgeler
 * (kalemleriyle) ve ödeme eşlemeleri.
 */
export async function ledgerExport(tx: Tx) {
  const invoices = await tx.ledgerInvoice.findMany({ orderBy: [{ documentDate: 'asc' }, { createdAt: 'asc' }] });
  const lines = await tx.ledgerInvoiceLine.findMany({ orderBy: [{ invoiceId: 'asc' }, { sortOrder: 'asc' }] });
  const linesByInvoice = new Map<string, typeof lines>();
  for (const l of lines) linesByInvoice.set(l.invoiceId, [...(linesByInvoice.get(l.invoiceId) ?? []), l]);
  return {
    parties: await tx.ledgerParty.findMany({ orderBy: [{ businessId: 'asc' }, { name: 'asc' }] }),
    tags: await tx.ledgerTag.findMany({ orderBy: [{ businessId: 'asc' }, { name: 'asc' }] }),
    tagLinks: await tx.ledgerTagLink.findMany({ orderBy: { createdAt: 'asc' } }),
    vatGroups: await tx.vatGroup.findMany({ orderBy: [{ businessId: 'asc' }, { sortOrder: 'asc' }] }),
    invoices: invoices.map((i) => ({ ...i, lines: linesByInvoice.get(i.id) ?? [] })),
    disputes: await tx.ledgerInvoiceDispute.findMany({ orderBy: { createdAt: 'asc' } }),
    disputeMessages: await tx.ledgerDisputeMessage.findMany({ orderBy: { createdAt: 'asc' } }),
    /** İtiraz dosyalarının kayıtları; dosyanın kendisi yer almaz. */
    caseFiles: await tx.financeCaseFile.findMany({ omit: { storageKey: true }, orderBy: { createdAt: 'asc' } }),
    allocations: await tx.ledgerAllocation.findMany({ orderBy: { createdAt: 'asc' } }),
  };
}
