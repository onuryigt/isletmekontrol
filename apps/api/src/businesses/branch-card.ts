/** Şube kartının ek bilgileri: son satış anı ve hesap sahibine sonraki ödeme tarihi. */
import { Prisma } from '@prisma/client';

import { Access, type BranchRef } from '../access/access';
import type { Tx } from '../db/prisma.service';

/** Şubenin son satışını, satışlarını ya da kasa raporunu görebilen görür. */
const seesSales = (access: Access, b: BranchRef) => access.coversBranch('SALES_VIEW', b) || access.coversBranch('POS_REPORTS_VIEW', b);

async function lastSales(tx: Tx, accountId: string, ids: string[], now: Date) {
  if (!ids.length) return new Map<string, Date>();
  // Şube başına dizinden tek satır; geçmişi uzun şubede de satış tablosu taranmaz.
  const rows = await tx.$queryRaw<{ id: string; soldAt: Date }[]>(Prisma.sql`
    SELECT b.id, l.sold_at AS "soldAt" FROM unnest(${ids}::uuid[]) AS b(id)
    CROSS JOIN LATERAL (
      SELECT s.sold_at FROM sales s
      WHERE s.branch_id = b.id AND s.account_id = ${accountId}::uuid AND s.status = 'COMPLETED'
        AND s.sold_at <= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      ORDER BY s.sold_at DESC LIMIT 1
    ) l`);
  return new Map(rows.map((r) => [r.id, r.soldAt]));
}

/** Yenilenecek aboneliğin tahsilat günü; abonelik yoksa ya da dönem sonunda bitiyorsa boş. */
async function nextPayment(tx: Tx, accountId: string) {
  const s = await tx.subscription.findUnique({ where: { accountId }, select: { status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true } });
  return s && s.status !== 'CANCELED' && !s.cancelAtPeriodEnd ? s.currentPeriodEnd : null;
}

/** Görme yetkisi olmayan alan yanıtta hiç bulunmaz; `null` "yok" demektir. */
export async function branchCards<T extends BranchRef>(tx: Tx, access: Access, branches: T[], now = new Date()) {
  const visible = branches.filter((b) => seesSales(access, b)).map((b) => b.id);
  const last = await lastSales(tx, access.accountId, visible, now);
  const seen = new Set(visible);
  const owner = access.isOwner ? { nextPaymentAt: await nextPayment(tx, access.accountId) } : {};
  return branches.map((b) => ({ ...b, ...(seen.has(b.id) ? { lastSaleAt: last.get(b.id) ?? null } : {}), ...owner }));
}
