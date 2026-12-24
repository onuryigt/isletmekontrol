import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { TAKEN_STATUSES } from './payments';

export interface TipDay {
  branchId: string;
  /** İş günü (YYYY-AA-GG). */
  businessDate: string;
  /** Tahsil edilen net bahşiş (kuruş). */
  amount: number;
  /** Nakit dışı alınan bahşiş: gün sonunda kasadan nakit çıkmış sayılır. */
  cashPayout: number;
}

/**
 * Şubelerin gün gün tahsil edilen net bahşişi: bahşiş raporuyla aynı ödemeler.
 * Bekleyen, başarısız ve silinen ödemenin bahşişi girmez.
 */
export async function tipDays(tx: Tx, s: { accountId: string; branchIds: string[]; from: string; to: string }): Promise<TipDay[]> {
  if (!s.branchIds.length) return [];
  return tx.$queryRaw<TipDay[]>(Prisma.sql`
    SELECT t.branch_id::text AS "branchId", to_char(t.business_date, 'YYYY-MM-DD') AS "businessDate",
      SUM(y.tip)::float8 AS amount, COALESCE(SUM(y.tip) FILTER (WHERE y.kind <> 'CASH'), 0)::float8 AS "cashPayout"
    FROM pos_tickets t JOIN pos_ticket_payments y ON y.ticket_id = t.id AND y.account_id = t.account_id
    WHERE t.account_id = ${s.accountId}::uuid AND t.branch_id = ANY(${s.branchIds}::uuid[])
      AND t.business_date BETWEEN ${s.from}::date AND ${s.to}::date
      AND y.status = ANY(${TAKEN_STATUSES}::text[]) AND y.tip > 0
    GROUP BY 1, 2 ORDER BY 2, 1`);
}
