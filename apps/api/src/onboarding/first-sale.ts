import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';

/** Daha eski ilk satış kutlanmaz: bu özellik gelmeden satış yapan işletmeye pencere çıkmaz. */
export const CELEBRATE_MS = 7 * 86_400_000;

/**
 * Hesabın ilk gerçek satışının kapanış zamanı. Sayılmayanlar: iptal edilen ve tamamı iade
 * edilen adisyon, kurulum sihirbazı sürerken (deneme satışı adımı geçilene kadar) yapılan satış.
 * Yarım bırakılan sihirbazda deneme dönemi son işlemden bir gün sonra biter.
 */
export async function findFirstSale(tx: Tx, accountId: string): Promise<Date | null> {
  const rows = await tx.$queryRaw<{ at: Date }[]>(Prisma.sql`
    SELECT t.closed_at AS at
    FROM pos_tickets t LEFT JOIN pos_setups s ON s.branch_id = t.branch_id
    WHERE t.account_id = ${accountId}::uuid AND t.status = 'PAID' AND t.closed_at IS NOT NULL
      AND t.total > 0 AND t.refunded_total < t.total
      AND (s.id IS NULL OR t.closed_at < s.created_at
        OR t.closed_at > COALESCE((s.steps->'TRIAL'->>'at')::timestamptz AT TIME ZONE 'UTC', s.finished_at, s.updated_at + interval '1 day'))
    ORDER BY t.closed_at LIMIT 1`);
  return rows[0]?.at ?? null;
}
