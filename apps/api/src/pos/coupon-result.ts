/** Tek kullanımlık kodların sonucu: kaçı kullanıldı, ne getirdi, kullanan üye ilk kez mi geldi ve sonra döndü mü. */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { SALE_MEMBER_ID, SALE_MEMBER_JOIN } from '../loyalty/sale-member';
import { COUPON_FROM, couponStatus } from './coupon-codes.service';

export interface CouponResult {
  made: number;
  /** Üyenin uygulamasına eklenen. */
  claimed: number;
  used: number;
  /** Kodun kullanıldığı hesapların tutarı ve kodun indirimi (kuruş); iade payı düşülmüş. */
  sales: number; discount: number; currency: string;
  /** Kodu kullanan, üyesi bilinen kişi. `first`: daha önce hiç gelmemişti. `back`: sonraki bir gün yeniden geldi. */
  members: number; first: number; back: number;
}

export async function couponResult(tx: Tx, p: { id: string; accountId: string; businessId: string; timezone: string }, batchId?: string): Promise<CouponResult> {
  const now = new Date(), local = (col: Prisma.Sql) => Prisma.sql`((${col} AT TIME ZONE 'UTC') AT TIME ZONE ${p.timezone})::date`;
  const [row] = await tx.$queryRaw<CouponResult[]>(Prisma.sql`
    WITH codes AS (
      SELECT c.id, c.member_id, c.claimed_at, t.sale_id, t.promo_notes, t.total, ${couponStatus(now)} AS status,
        GREATEST(0, 1 - COALESCE(t.refunded_total::numeric / NULLIF(t.total, 0), 0)) AS kept
      ${COUPON_FROM} WHERE c.account_id = ${p.accountId}::uuid AND c.promotion_id = ${p.id}::uuid ${batchId ? Prisma.sql`AND c.batch_id = ${batchId}::uuid` : Prisma.empty}
    ), used AS (SELECT * FROM codes WHERE status = 'USED'),
    visits AS MATERIALIZED (
      SELECT ${SALE_MEMBER_ID} AS member_id, s.id AS sale_id, s.business_date AS day FROM sales s ${SALE_MEMBER_JOIN}
      WHERE s.account_id = ${p.accountId}::uuid AND s.business_id = ${p.businessId}::uuid AND s.type = 'SALE' AND s.status = 'COMPLETED' AND EXISTS (SELECT 1 FROM used)
      UNION ALL
      SELECT l.member_id, NULL, ${local(Prisma.sql`l.created_at`)} FROM loyalty_transactions l
      WHERE l.account_id = ${p.accountId}::uuid AND l.business_id = ${p.businessId}::uuid AND l.kind = 'EARN' AND l.sale_id IS NULL AND l.reversed_at IS NULL AND EXISTS (SELECT 1 FROM used)
    ), who AS (
      SELECT COALESCE(v.member_id, u.member_id) AS id, min(s.business_date) AS day
      FROM used u JOIN sales s ON s.account_id = ${p.accountId}::uuid AND s.id = u.sale_id LEFT JOIN visits v ON v.sale_id = u.sale_id GROUP BY 1
    ), people AS (
      SELECT who.id, bool_or(v.day < who.day) AS before, bool_or(v.day > who.day) AS after
      FROM who JOIN loyalty_members m ON m.id = who.id AND m.account_id = ${p.accountId}::uuid LEFT JOIN visits v ON v.member_id = who.id GROUP BY 1
    )
    SELECT (SELECT count(*) FROM codes)::int AS made, (SELECT count(*) FROM codes WHERE claimed_at IS NOT NULL)::int AS claimed,
      (SELECT count(*) FROM used)::int AS used, (SELECT COALESCE(sum(round(total * kept)), 0) FROM used)::float8 AS sales,
      (SELECT COALESCE(sum(round((n->>'amount')::int * kept)), 0) FROM used
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(promo_notes) = 'array' THEN promo_notes ELSE '[]'::jsonb END) n
        WHERE n->>'applied' = 'true' AND n->>'promotionId' = ${p.id})::float8 AS discount,
      count(*)::int AS members, (count(*) FILTER (WHERE before IS NOT TRUE))::int AS first, (count(*) FILTER (WHERE after))::int AS back FROM people`);
  const { currency } = await tx.business.findUniqueOrThrow({ where: { id: p.businessId }, select: { currency: true } });
  return { ...row, currency };
}
