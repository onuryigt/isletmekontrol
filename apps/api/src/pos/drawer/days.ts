/** İş gününün durumu. Finans ve modül ayarları da kullanır; satış ekranının geri kalanına bağlı değildir. */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';

/** Gün sonu alındı mı. Kural veritabanındadır; satış kapısı da aynısını kullanır. */
export async function isDayClosed(tx: Tx, accountId: string, branchId: string, day: string) {
  const [row] = await tx.$queryRaw<{ closed: boolean }[]>(Prisma.sql`SELECT pos_day_closed(${accountId}::uuid, ${branchId}::uuid, ${day}::date) AS closed`);
  return row.closed;
}

/**
 * Kasası sayılmış ama gün sonu alınmamış iş günleri. Şube ya da satış ekranı
 * modülü bu günler bitmeden kapatılmaz. `branchIds` boşsa hesabın bütün şubeleri.
 */
export async function unfinishedDays(tx: Tx, accountId: string, branchIds?: string[]) {
  if (branchIds && !branchIds.length) return [];
  const rows = await tx.$queryRaw<{ branchId: string; businessDate: Date }[]>(Prisma.sql`
    SELECT DISTINCT o.branch_id AS "branchId", o.business_date AS "businessDate"
    FROM pos_drawer_sessions o
    WHERE o.account_id = ${accountId}::uuid AND o.closed_at IS NOT NULL
      ${branchIds ? Prisma.sql`AND o.branch_id = ANY(${branchIds}::uuid[])` : Prisma.empty}
      AND NOT pos_day_closed(o.account_id, o.branch_id, o.business_date)
    ORDER BY 2, 1
  `);
  return rows.map(r => ({ branchId: r.branchId, businessDate: r.businessDate.toISOString().slice(0, 10) }));
}

/**
 * Sayılmış kasanın gideri, gün sonu alınana dek değişmez: kasa farkı o giderle
 * hesaplandı. Kapanmış günde bugünkü kapanış kuralı geçerlidir.
 */
export async function assertExpenseTillOpen(tx: Tx, e: { id: string; accountId: string; branchId: string }) {
  // Sayım aynı kilidi tek başına alır; gider sayımın ortasında değişmez.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${'pos-kasa:' + e.branchId},0))`;
  const [row] = await tx.$queryRaw<{ blocked: boolean }[]>(Prisma.sql`
    SELECT EXISTS (SELECT FROM expenses x JOIN pos_drawer_sessions o ON o.id = x.drawer_session_id AND o.account_id = x.account_id
      WHERE x.account_id = ${e.accountId}::uuid AND x.id = ${e.id}::uuid AND o.closed_at IS NOT NULL
        AND NOT pos_day_closed(o.account_id, o.branch_id, o.business_date)) AS blocked`);
  if (row.blocked) throw new ConflictException({ statusCode: 409, code: 'TILL_CLOSED', message: tmsg('Bu giderin kasası sayılıp kapandı. Gider artık değiştirilemez.') });
}
