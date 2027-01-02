import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { priceVersioningOn } from './price-versions.service';

/** Fiyatın oturduğunu söylemek için: yeterli satış, ayrı gün ve ilk satıştan sonuncuya kadar geçen süre. */
const MIN_SALES = 20, MIN_DAYS = 10, MIN_SPAN = 21, MOST = 10;

/** Bir şubede, bir günde aynı fiyatla yazılan satışlar. */
export interface PriceDay { key: string; branchId: string; day: string; price: number; sales: number }
export interface SteadyPrice { itemId: string; name: string; price: number; sales: number; days: number; /** Başka fiyattan satılan. */ others: number }

const top = (rows: PriceDay[]) => {
  const n = new Map<number, number>();
  for (const r of rows) n.set(r.price, (n.get(r.price) ?? 0) + r.sales);
  return [...n].reduce((a, b) => (b[1] > a[1] ? b : a));
};

/**
 * Saf hesap: fiyatı satışta sorulan ama hep aynı yazılan ürünler. Satışların en az %95'i aynı fiyattan olmalı,
 * her şube aynı fiyatı yazmalı ve sattığı son gün başka fiyat yazmamış olmalı (fiyat yeni değişmiş olabilir).
 */
export function steadyPrices(rows: PriceDay[], items: { id: string; name: string; productKey: string; keptPrice: number | null }[]): SteadyPrice[] {
  const byKey = new Map<string, PriceDay[]>();
  for (const r of rows) { const list = byKey.get(r.key); if (list) list.push(r); else byKey.set(r.key, [r]); }
  return items.flatMap((item) => {
    const list = byKey.get(item.productKey);
    if (!list) return [];
    const days = [...new Set(list.map((r) => r.day))].sort(), last = days[days.length - 1];
    const sales = list.reduce((n, r) => n + r.sales, 0), [price, times] = top(list);
    if (sales < MIN_SALES || days.length < MIN_DAYS || (Date.parse(last) - Date.parse(days[0])) / 86_400_000 < MIN_SPAN) return [];
    if (times * 20 < sales * 19 || price === item.keptPrice) return [];
    const moved = (branchId: string) => {
      const own = list.filter((r) => r.branchId === branchId), end = own.reduce((d, r) => (r.day > d ? r.day : d), '');
      return top(own)[0] !== price || own.some((r) => r.day === end && r.price !== price);
    };
    if ([...new Set(list.map((r) => r.branchId))].some(moved)) return [];
    return [{ itemId: item.id, name: item.name, price, sales, days: days.length, others: sales - times }];
  }).sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name, 'tr')).slice(0, MOST);
}

/**
 * Fiyatı sabitlenince kasada tek bir fiyattan satılacak ürünler. Seçenekli ürün, şubede, fiyat listesinde ya da
 * satış kanalında ayrı fiyatı olan ve ileri tarihli fiyatı bekleyen ürün alınmaz: kasadaki fiyat önerilen fiyat olmazdı.
 */
export async function steadyCandidates(tx: Tx, businessId: string) {
  const items = await tx.posMenuItem.findMany({
    where: { businessId, archivedAt: null, active: true, openPrice: true, kind: 'ITEM', optionGroups: { none: {} }, prices: { none: { price: { not: null } } }, priceSchedules: { none: { appliedAt: null, cancelledAt: null } } },
    select: { id: true, name: true, productKey: true, price: true, keptPrice: true },
  });
  if (!items.length) return [];
  const own = { where: { target: { in: items.map((i) => `item:${i.id}`) } }, select: { target: true } };
  const taken = new Set([...(await tx.posPriceListPrice.findMany(own)), ...(await tx.posChannelPrice.findMany(own))].map((l) => l.target));
  return items.filter((i) => !taken.has(`item:${i.id}`));
}

/** Fiyat versiyonu açıkken yeni fiyat taslağa düşer, ürün eski fiyattan satılırdı: yalnız fiyatı zaten aynı olan önerilir. */
export async function applicable(tx: Tx, businessId: string, found: SteadyPrice[], items: { id: string; price: number }[]) {
  if (!found.length || !(await priceVersioningOn(tx, businessId))) return found;
  const now = new Map(items.map((i) => [i.id, i.price]));
  return found.filter((f) => now.get(f.itemId) === f.price);
}

export const priceDays = (day: Prisma.Sql, scope: Prisma.Sql, keys: string[]) => Prisma.sql`
  SELECT i.product_key AS key, s.branch_id AS "branchId", ${day} AS day, i.unit_price AS price, count(DISTINCT s.id)::int AS sales
  FROM sale_items i JOIN sales s ON s.id = i.sale_id
  WHERE ${scope} AND s.type <> 'RETURN' AND i.unit_price > 0 AND NOT i.treat AND NOT i.in_bundle AND i.product_key = ANY(${keys})
  GROUP BY i.product_key, s.branch_id, 3, i.unit_price`;
