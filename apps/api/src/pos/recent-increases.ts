/**
 * Toplu zam ön izlemesinde uyarı: son 7 günde fiyatı zaten artmış ürünler.
 * Kaydı engellemez. Karşılaştırma net farkladır: geri alınan zam sayılmaz.
 */
import { Prisma } from '@prisma/client';

import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';

export const RECENT_DAYS = 7;

export interface RecentIncrease {
  itemId: string;
  name: string;
  /** Şubenin kendi fiyatı değişecekse o şube; varsayılan fiyat değişecekse null. */
  branchId: string | null;
  /** Penceredeki ilk eski ve son yeni fiyat (kuruş). */
  oldPrice: number;
  newPrice: number;
  /** Son artışın anı ve yapan kişi. */
  changedAt: Date;
  changedByName: string | null;
}

/**
 * `defaults`: varsayılan fiyatı değişecek ürünler; yalnız kendi fiyatı olmayan
 * şubelerin geçmişine bakılır (kendi fiyatı olan şube bu değişiklikten
 * etkilenmez). `branches`: şube fiyatı değişecek ürünler.
 */
export async function recentIncreases(tx: Tx, scope: { accountId: string; businessId: string }, defaults: string[], branches: { itemId: string; branchId: string }[], now: Date): Promise<RecentIncrease[]> {
  const ids = [...new Set([...defaults, ...branches.map((b) => b.itemId)])];
  if (!ids.length) return [];
  const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000);
  const rows = await tx.$queryRaw<(RecentIncrease & { branchId: string; own: boolean })[]>(Prisma.sql`
    SELECT h.item AS "itemId", i.name, h.branch_id AS "branchId", h.old_price AS "oldPrice", h.new_price AS "newPrice", h.changed_at AS "changedAt", h.by_name AS "changedByName",
      EXISTS (SELECT 1 FROM pos_menu_item_prices p WHERE p.account_id = ${scope.accountId}::uuid AND p.item_id = i.id AND p.branch_id = h.branch_id AND p.price IS NOT NULL) AS own
    FROM (
      SELECT split_part(c.external_id, ':', 2) AS item, c.branch_id,
        (array_agg(c.old_price ORDER BY c.changed_at, c.created_at))[1] AS old_price,
        (array_agg(c.new_price ORDER BY c.changed_at DESC, c.created_at DESC))[1] AS new_price,
        max(c.changed_at) FILTER (WHERE c.new_price > c.old_price) AS changed_at,
        (array_agg(c.changed_by_name ORDER BY c.changed_at DESC, c.created_at DESC) FILTER (WHERE c.new_price > c.old_price))[1] AS by_name
      FROM sale_price_changes c JOIN branches b ON b.id = c.branch_id AND b.archived_at IS NULL
      WHERE c.account_id = ${scope.accountId}::uuid AND b.business_id = ${scope.businessId}::uuid
        AND c.changed_at >= ${since}::timestamp AND c.changed_at <= ${now}::timestamp AND c.external_id LIKE 'pos:%'
      GROUP BY 1, 2
    ) h
    JOIN (SELECT w.id FROM ${idList(ids)}) w ON w.id::text = h.item
    JOIN pos_menu_items i ON i.id = w.id AND i.account_id = ${scope.accountId}::uuid
    WHERE h.new_price > h.old_price
    ORDER BY h.changed_at DESC, i.name`);
  const wanted = new Set(branches.map((b) => `${b.itemId}:${b.branchId}`));
  const central = new Set(defaults);
  const out: RecentIncrease[] = [];
  for (const { own, ...r } of rows) {
    if (wanted.has(`${r.itemId}:${r.branchId}`)) out.push(r);
    else if (!own && central.delete(r.itemId)) out.push({ ...r, branchId: null }); // ürün başına en yeni artış bir kez
  }
  return out;
}
