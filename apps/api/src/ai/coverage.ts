import { createHash } from 'node:crypto';

import { LEDGER_READERS } from '../finance/ledger-common';

/**
 * Yorumlanabilen günlük yanıtların okuduğu şubeler: izinler ve arşivdeki
 * şubenin sayılıp sayılmadığı. Ciro ve dönem raporları kapsamını kendisi saklar (report-answers.ts).
 */
export const COVERAGE: Record<string, { perms: string[]; archived: boolean }> = {
  ...Object.fromEntries(['top_products_today', 'covers_today', 'payments_today'].map((k) => [k, { perms: ['SALES_VIEW'], archived: false }])),
  expenses_month: { perms: ['FINANCE_VIEW', 'FINANCE_MANAGE'], archived: true },
  overdue_invoices: { perms: [...LEDGER_READERS], archived: true },
  daily_priorities: {
    perms: ['SALES_VIEW', 'ATTENDANCE_VIEW', 'ATTENDANCE_MANAGE', 'STOCK_VIEW', 'TASK_VIEW', 'LEAVE_APPROVE', 'SHIFT_MANAGE', ...LEDGER_READERS],
    archived: false,
  },
};
export const UNITS_CHANGED = 'Önceki yanıtın kapsadığı şubeler değişti.';
/** Şube kümesinin özeti; sıra önemsizdir. */
export const unitsOf = (ids: string[]) => createHash('sha256').update([...ids].sort().join()).digest('hex').slice(0, 16);
