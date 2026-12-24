/**
 * Kasa menüsünün "çok satanlar" sırası: şubenin dün biten son 30 iş gününde en
 * çok satan ürünler. Yalnız kimlik döner; adet ve ciro kasaya gitmez.
 *
 * Pencere gün boyu sabittir: her satışta sıra oynayıp menü sürümünü
 * değiştirmez. Sıra şube ve gün başına bir kez okunur.
 */
import { Prisma } from '@prisma/client';

import { addDays, localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';

export const TOP_SELLER_DAYS = 30;
export const TOP_SELLER_COUNT = 12;
/** Tükenen ve kapalı ürünler sonradan elenir; yedekli okunur. */
const READ = 100;
const TTL = 10 * 60_000;

const cache = new Map<string, { day: string; at: number; ids: string[] }>();

export async function topSellers(tx: Tx, ctx: { accountId: string; businessId: string; branchId: string; timezone: string }, now = new Date()): Promise<string[]> {
  const day = localClock(now, ctx.timezone).day;
  const hit = cache.get(ctx.branchId);
  if (hit && hit.day === day && now.getTime() - hit.at < TTL) return hit.ids;
  const from = addDays(day, -TOP_SELLER_DAYS);
  // Tartılı ürün kaç fişte geçtiğiyle sayılır: 0,3 kg'lık satış bir adettir.
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT m.id
    FROM sales s JOIN sale_items i ON i.sale_id = s.id JOIN pos_menu_items m ON m.business_id = s.business_id AND m.product_key = i.product_key
    WHERE s.account_id = ${ctx.accountId}::uuid AND i.account_id = s.account_id AND m.account_id = s.account_id
      AND s.branch_id = ${ctx.branchId}::uuid AND s.status = 'COMPLETED'
      AND s.sold_at >= ${from}::date - 2 AND s.sold_at < ${day}::date + 2
      AND COALESCE(s.business_date, ((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE ${ctx.timezone})::date) BETWEEN ${from}::date AND ${day}::date - 1
      AND m.archived_at IS NULL
    GROUP BY m.id
    HAVING SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END) > 0
    ORDER BY CASE WHEN m.sale_unit = 'KG' THEN COUNT(DISTINCT s.id) FILTER (WHERE s.type <> 'RETURN') ELSE SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END) END DESC, m.id
    LIMIT ${READ}`);
  const ids = rows.map((r) => r.id);
  cache.set(ctx.branchId, { day, at: now.getTime(), ids });
  return ids;
}

/** Şu an satılabilen ilk ürünler (tükenen ve paketten düşenler hariç). */
export function sellableTop(ids: string[], items: { id: string; soldOut: boolean }[]): string[] {
  const open = new Set(items.filter((i) => !i.soldOut).map((i) => i.id));
  return ids.filter((id) => open.has(id)).slice(0, TOP_SELLER_COUNT);
}
