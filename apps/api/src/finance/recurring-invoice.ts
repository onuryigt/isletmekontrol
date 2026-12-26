/**
 * Günü gelen sabit maliyetin taslak faturası.
 *
 * Bir kalemin en çok bir faturası olur: kalem satırı kilitlenir, fatura ve bağı
 * aynı işlemde yazılır. Silinen ya da iptal edilen faturanın bağı durur; zamanlanmış
 * iş onun yerine yenisini açmaz (isteyen elle açar).
 *
 * Fatura onaylanınca kalem kapanır ve faturanın gideri kaleme bağlanır; onay
 * kalkınca kalem yeniden bekler. Böylece aynı kira hem fatura hem "ödendi" kaydı
 * olarak iki kez gider yazılmaz.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { assertPeriodOpen } from '../accounting/period-lock';
import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { assertVatOpen } from './controls/controls.service';
import { dayOf } from './finance';
import { businessToday, dbDate, FinBranch } from './finance-common';
import { computeInvoice } from './ledger';
import { copyTags } from './ledger-common';

export const LINKED_INVOICE = { select: { id: true, documentNo: true, status: true, grandTotal: true, deletedAt: true } } satisfies Prisma.LedgerInvoiceDefaultArgs;
type LinkedInvoice = Prisma.LedgerInvoiceGetPayload<typeof LINKED_INVOICE>;

/** Kalemin yürürlükteki faturası (silinmiş ve iptal edilmiş sayılmaz). */
export const liveInvoice = <T extends Pick<LinkedInvoice, 'status' | 'deletedAt'>>(i: T | null | undefined): T | null => (i && !i.deletedAt && i.status !== 'CANCELLED' ? i : null);

const lockedDay = async (tx: Tx, businessId: string, day: string) => {
  try {
    await assertPeriodOpen(tx, businessId, day);
    await assertVatOpen(tx, businessId, day);
    return false;
  } catch (e) {
    if (e instanceof ConflictException) return true;
    throw e;
  }
};

/**
 * Kalemlere taslak fatura açar. `force`: silinmiş ya da iptal edilmiş faturanın yerine de açar (elle istek).
 * Dönen değer açılan fatura sayısıdır.
 */
export async function openInvoices(tx: Tx, branch: FinBranch, occurrenceIds: string[], now: Date, force = false): Promise<number> {
  if (!occurrenceIds.length) return 0;
  const ids = [...occurrenceIds].sort();
  await tx.$queryRaw`SELECT 1 FROM recurring_cost_occurrences WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
  const rows = await tx.recurringCostOccurrence.findMany({
    where: { id: { in: ids }, branchId: branch.id, status: 'PENDING', ...(force ? {} : { invoiceId: null }) },
    include: { invoice: LINKED_INVOICE, recurringCost: { include: { supplier: { select: { id: true, name: true, isSupplier: true, archivedAt: true } } } } },
    orderBy: { dueDate: 'asc' },
  });
  const today = businessToday(branch, now);
  let opened = 0;
  for (const o of rows) {
    const c = o.recurringCost;
    if (!c.supplier?.isSupplier || c.supplier.archivedAt || liveInvoice(o.invoice)) continue;
    const due = dayOf(o.dueDate);
    // İleri tarihli belge girilemez; kapanmış döneme de yazılmaz.
    const day = due > today || (await lockedDay(tx, o.businessId, due)) ? today : due;
    const line = { quantity: 1, unitPrice: o.amount, vatRate: c.invoiceVatRate ?? 0, vatIncluded: true };
    const { lines, vatBreakdown, ...head } = computeInvoice([line], { discount: 0, shipping: 0, shippingVatRate: 0, rounding: 0 });
    // Aynı kalemin silinen faturasının yerine açılan belge de ayrı numara taşır.
    const count = o.invoiceId ? await tx.ledgerInvoice.count({ where: { businessId: o.businessId, documentNo: { startsWith: `SBT-${due.replace(/-/g, '')}-${o.id.slice(0, 6).toUpperCase()}` } } }) : 0;
    const documentNo = `SBT-${due.replace(/-/g, '')}-${o.id.slice(0, 6).toUpperCase()}${count ? `-${count + 1}` : ''}`;
    const inv = await tx.ledgerInvoice.create({
      data: {
        accountId: o.accountId,
        businessId: o.businessId,
        branchId: o.branchId,
        kind: 'PURCHASE',
        status: 'DRAFT',
        partyType: 'SUPPLIER',
        partyId: c.supplier.id,
        documentNo,
        documentDate: dbDate(day),
        dueDate: dbDate(due < day ? day : due),
        description: c.name,
        expenseCategoryId: c.categoryId,
        subtotal: head.subtotal,
        lineDiscountTotal: head.lineDiscountTotal,
        discount: head.discount,
        otvTotal: head.otvTotal,
        shipping: head.shipping,
        shippingVatRate: 0,
        shippingVat: head.shippingVat,
        vatTotal: head.vatTotal,
        rounding: head.rounding,
        grandTotal: head.grandTotal,
        settlementDiscount: 0,
        vatBreakdown: vatBreakdown as unknown as Prisma.InputJsonValue,
        createdById: c.createdById,
        createdByName: c.createdByName,
      },
    });
    await tx.ledgerInvoiceLine.create({ data: { accountId: o.accountId, invoiceId: inv.id, sortOrder: 0, productName: c.name, quantity: 1, unit: 'Adet', unitPrice: o.amount, vatIncluded: true, vatRate: line.vatRate, ...lines[0] } });
    await copyTags(tx, o.accountId, { type: 'RECURRING_COST', id: c.id }, { type: 'INVOICE', id: inv.id });
    await tx.recurringCostOccurrence.update({ where: { id: o.id }, data: { invoiceId: inv.id } });
    await audit(tx, { accountId: o.accountId }, { action: 'finance.recurring_invoiced', entityType: 'RECURRING_COST', entityId: c.id, meta: { occurrenceId: o.id, name: c.name, branchName: branch.name, dueDate: due, invoiceId: inv.id, documentNo, grandTotal: inv.grandTotal } });
    opened += 1;
  }
  return opened;
}

/** Fatura onaylandı: bağlı kalem kapanır, faturanın gideri kaleme bağlanır. */
export async function settleOccurrence(tx: Tx, invoiceId: string, by: { id: string | null; name: string; at: Date }): Promise<void> {
  const o = await tx.recurringCostOccurrence.findUnique({ where: { invoiceId }, select: { id: true } });
  if (!o) return;
  await tx.$queryRaw`SELECT 1 FROM recurring_cost_occurrences WHERE id = ${o.id}::uuid FOR UPDATE`;
  const expense = await tx.expense.findUnique({ where: { invoiceId }, select: { id: true, deletedAt: true } });
  await tx.recurringCostOccurrence.updateMany({ where: { id: o.id, status: 'PENDING' }, data: { status: 'PAID', expenseId: expense && !expense.deletedAt ? expense.id : null, decidedAt: by.at, decidedById: by.id, decidedByName: by.name } });
}

/** Faturanın onayı kalktı ya da iptal edildi: kalem yeniden bekler. */
export async function reopenOccurrence(tx: Tx, invoiceId: string): Promise<void> {
  await tx.recurringCostOccurrence.updateMany({ where: { invoiceId, status: 'PAID' }, data: { status: 'PENDING', expenseId: null, decidedAt: null, decidedById: null, decidedByName: null } });
}
