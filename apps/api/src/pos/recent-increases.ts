/**
 * Toplu zam ön izlemesinde uyarı: son 7 günde fiyatı zaten artmış ürünler.
 * Kaydı engellemez. Karşılaştırma net farkladır: geri alınan zam sayılmaz.
 */
import { Prisma } from '@prisma/client';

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
  if (!defaults.length && !branches.length) return [];
  const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000);
  // Ürün adı ve şubenin kendi fiyatı ayrı okunur: istatistiği güncellenmemiş hesapta birleştirme her ürün için bütün geçmişi tarayabilirdi.
  const rows = await tx.$queryRaw<(Omit<RecentIncrease, 'name'> & { branchId: string })[]>(Prisma.sql`
    SELECT * FROM (
      SELECT split_part(c.external_id, ':', 2) AS "itemId", c.branch_id AS "branchId",
        (array_agg(c.old_price ORDER BY c.changed_at, c.created_at))[1] AS "oldPrice",
        (array_agg(c.new_price ORDER BY c.changed_at DESC, c.created_at DESC))[1] AS "newPrice",
        max(c.changed_at) FILTER (WHERE c.new_price > c.old_price) AS "changedAt",
        (array_agg(c.changed_by_name ORDER BY c.changed_at DESC, c.created_at DESC) FILTER (WHERE c.new_price > c.old_price))[1] AS "changedByName"
      FROM sale_price_changes c JOIN branches b ON b.id = c.branch_id AND b.archived_at IS NULL
      WHERE c.account_id = ${scope.accountId}::uuid AND b.business_id = ${scope.businessId}::uuid
        AND c.changed_at >= ${since}::timestamp AND c.changed_at <= ${now}::timestamp AND c.external_id LIKE 'pos:%'
      GROUP BY 1, 2
    ) h WHERE h."newPrice" > h."oldPrice"`);
  const key = (r: { itemId: string; branchId: string | null }) => `${r.itemId}:${r.branchId}`;
  const wanted = new Set(branches.map(key));
  const central = new Set(defaults);
  const found = rows.filter((r) => wanted.has(key(r)) || central.has(r.itemId));
  const ids = [...new Set(found.map((r) => r.itemId))];
  const nameOf = new Map((await tx.posMenuItem.findMany({ where: { businessId: scope.businessId, id: { in: ids } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
  const own = new Set((await tx.posMenuItemPrice.findMany({ where: { itemId: { in: ids.filter((id) => central.has(id)) }, price: { not: null } }, select: { itemId: true, branchId: true } })).map(key));
  const list = found.map((r) => ({ ...r, name: nameOf.get(r.itemId) ?? '' })).sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime() || a.name.localeCompare(b.name, 'tr'));
  const out: RecentIncrease[] = [];
  for (const r of list) {
    if (wanted.has(key(r))) out.push(r);
    else if (!own.has(key(r)) && central.delete(r.itemId)) out.push({ ...r, branchId: null }); // ürün başına en yeni artış bir kez
  }
  return out;
}
