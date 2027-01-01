/**
 * Fiyatı satışta yazılan ürünün sık yazılan fiyatları: kasada düğme olur. Şubenin dün biten son 30 iş gününden;
 * pencere gün boyu sabittir, her satışta menü sürümü değişmez.
 */
import { Prisma } from '@prisma/client';

import { addDays, localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';

const DAYS = 30, MOST = 4, MIN_SALES = 2, TTL = 10 * 60_000;
const cache = new Map<string, { key: string; at: number; prices: Map<string, number[]> }>();

/** Ürün anahtarı → en sık yazılan fiyatlar, küçükten büyüğe (düğmelerin yeri sıklık değişince oynamasın). */
export async function frequentPrices(tx: Tx, ctx: { accountId: string; branchId: string; timezone: string }, productKeys: string[], now = new Date()): Promise<Map<string, number[]>> {
  if (!productKeys.length) return new Map();
  const day = localClock(now, ctx.timezone).day, key = `${day}:${[...productKeys].sort().join()}`;
  const hit = cache.get(ctx.branchId);
  if (hit && hit.key === key && now.getTime() - hit.at < TTL) return hit.prices;
  const from = addDays(day, -DAYS);
  const rows = await tx.$queryRaw<{ key: string; price: number; n: number }[]>(Prisma.sql`
    SELECT i.product_key AS key, i.unit_price AS price, COUNT(DISTINCT s.id)::int AS n
    FROM sales s JOIN sale_items i ON i.sale_id = s.id
    WHERE s.account_id = ${ctx.accountId}::uuid AND i.account_id = s.account_id
      AND s.branch_id = ${ctx.branchId}::uuid AND s.status = 'COMPLETED' AND s.type <> 'RETURN'
      AND s.sold_at >= ${from}::date - 2 AND s.sold_at < ${day}::date + 2
      AND COALESCE(s.business_date, ((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE ${ctx.timezone})::date) BETWEEN ${from}::date AND ${day}::date - 1
      AND i.product_key = ANY(${productKeys}) AND i.unit_price > 0 AND NOT i.treat
    GROUP BY i.product_key, i.unit_price HAVING COUNT(DISTINCT s.id) >= ${MIN_SALES}
    ORDER BY n DESC, i.unit_price`);
  const prices = new Map<string, number[]>();
  for (const r of rows) {
    const list = prices.get(r.key) ?? [];
    if (list.length < MOST) prices.set(r.key, [...list, r.price]);
  }
  for (const list of prices.values()) list.sort((a, b) => a - b);
  cache.set(ctx.branchId, { key, at: now.getTime(), prices });
  return prices;
}
