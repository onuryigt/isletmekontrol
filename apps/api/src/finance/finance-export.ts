import type { Tx } from '../db/prisma.service';
import { ledgerExport } from './ledger-export';

/**
 * Hesap verisi dışa aktarımına (gizlilik) giren gider ve kasa kayıtları.
 * Belgelerin dosyaları değil, kayıtları (tür, boyut, yükleyen) yer alır.
 */
export async function financeExport(tx: Tx) {
  const closings = await tx.cashClosing.findMany({ orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }] });
  const closingLines = await tx.cashClosingLine.findMany({ orderBy: [{ closingId: 'asc' }, { sortOrder: 'asc' }] });
  const linesByClosing = new Map<string, typeof closingLines>();
  for (const l of closingLines) linesByClosing.set(l.closingId, [...(linesByClosing.get(l.closingId) ?? []), l]);
  const documents = await tx.financeDocument.findMany({ orderBy: { createdAt: 'asc' } });
  return {
    expenseCategories: await tx.expenseCategory.findMany({ orderBy: [{ businessId: 'asc' }, { sortOrder: 'asc' }] }),
    expenseBudgets: await tx.expenseBudget.findMany({ orderBy: [{ branchId: 'asc' }, { fromMonth: 'asc' }] }),
    expenses: await tx.expense.findMany({ orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }] }),
    recurringCosts: await tx.recurringCost.findMany({ orderBy: { createdAt: 'asc' } }),
    recurringCostOccurrences: await tx.recurringCostOccurrence.findMany({ orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }] }),
    otherPayments: await tx.otherPayment.findMany({ orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }] }),
    closingPaymentLines: await tx.closingPaymentLine.findMany({ orderBy: [{ businessId: 'asc' }, { sortOrder: 'asc' }] }),
    cashClosings: closings.map((c) => ({ ...c, lines: linesByClosing.get(c.id) ?? [] })),
    manualRevenues: await tx.manualRevenue.findMany({ orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }] }),
    branchSettings: await tx.financeBranchSettings.findMany({ orderBy: { createdAt: 'asc' } }),
    closingReminders: await tx.cashClosingReminder.findMany({ orderBy: { createdAt: 'asc' } }),
    documents: documents.map(({ storageKey: _key, ...d }) => d),
    /** 48. aşama: cari kartlar, etiketler, KDV grupları, faturalar ve eşlemeler. */
    ledger: await ledgerExport(tx),
  };
}
