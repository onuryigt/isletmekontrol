/**
 * Zamdan etkilenen ürünler (docs/sozlesme/zamdan-etkilenenler.md).
 *
 * Bugünkü reçete iki kez hesaplanır: malzemenin dönem başındaki fiyatıyla ve
 * bugünkü fiyatıyla. Aradaki fark yalnız fiyattan gelir, reçete değişikliği
 * karışmaz. Yalnız okur; hiçbir fiyatı değiştirmez.
 */
import { Prisma } from '@prisma/client';

import { addDays } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { costOnDay, loadCostHistory } from './cost-on-day';
import { type Dec, dec } from './stock';
import { vatOf } from '../pos/money';
import { isBranchPrice } from '../pos/price-change-id';
import { type CostLookup, profitOf, recipeCost } from './stock-calc';
import { dbDay, unitMap } from './stock-common';
import { loadRecipeData, recipeIngredients, recipeSalePrices, saleTaxRates, toShape } from './stock-recipe-data';

/** Kayıp tahmini hep son 30 günün satışıyla yapılır: "ayda yaklaşık". */
export const SOLD_DAYS = 30;
const CAUSES = 3;

export interface PriceRiseCause { productId: string; name: string; unit: string; before: number; after: number; effect: number }
export interface PriceRiseRow {
  /** Bir adetten dönem başındaki kadar kazandıran KDV dahil fiyat (kuruş): kaybı kapatır. */
  suggestedPrice: number;
  /** Dönem başındaki marj yüzdesini de geri getiren fiyat; eskiden de kâr yoksa null. */
  marginPrice: number | null;
  recipeId: string; name: string; category: string | null;
  /** Kasadaki menü ürünü; fiyat taslağına bununla yazılır. */
  itemId: string | null;
  /** Kaç şubede ayrı fiyatı var; taslak yalnız merkez fiyatını değiştirir. */
  branchPrices: number;
  /** Açık fiyat taslağında bu ürüne yazılmış merkez fiyatı. */
  draftPrice: number | null;
  costBefore: number; costNow: number;
  priceBefore: number; priceNow: number;
  marginBefore: number; marginNow: number;
  /** Bir adette azalan kâr. */
  drop: number;
  sold: number;
  /** Son 30 günde satılan adetle aylık kayıp. */
  loss: number;
  causes: PriceRiseCause[];
}
export interface PriceRises { from: string; soldDays: number; items: PriceRiseRow[]; loss: number; covered: number; unknown: number; materials: { productId: string; name: string; unit: string; before: number; after: number; pct: number; products: number }[] }

/**
 * Maliyet hangi oranda arttıysa fiyat da o oranda artarsa marj aynı kalır. Yüzde
 * üzerinden gidilmez: yuvarlanmış %96,4, ucuz üründe fiyatı liralarca oynatır.
 */
export function priceForOldMargin(priceBefore: number, costBefore: number, costNow: number, roundTo: number): number | null {
  return costBefore > 0 ? Math.ceil((priceBefore * costNow) / costBefore / roundTo) * roundTo : null;
}

/** KDV'siz `net` kuruşu bırakan en düşük KDV dahil fiyat, `roundTo` katına yukarı. */
export function priceForOldProfit(net: number, taxRateBp: number, roundTo: number): number {
  let price = Math.ceil(Math.floor(net * (1 + taxRateBp / 10_000)) / roundTo) * roundTo;
  while (price - vatOf(price, taxRateBp) < net) price += roundTo;
  return price;
}

/**
 * Dönem başındaki merkez fiyatı. Şubenin kendi fiyatının konması ya da
 * kaldırılması (`isBranchPrice`) ve adisyonda elle değişen fiyat merkezi
 * değiştirmez, okunmaz. Eski kayıtlarda bu işaret yoktur: yalnız son
 * değişikliği bugünkü fiyata varan şubenin geçmişine bakılır.
 */
export function priceAtStart(all: { branchId: string; externalId: string; oldPrice: number; newPrice: number }[], now: number): number {
  const changes = all.filter((c) => !isBranchPrice(c.externalId) && !c.externalId.startsWith('pos-line:'));
  const byBranch = new Map<string, { first: number; last: number }>();
  for (const c of changes) {
    const b = byBranch.get(c.branchId);
    byBranch.set(c.branchId, { first: b?.first ?? c.oldPrice, last: c.newPrice });
  }
  return [...byBranch.values()].find((b) => b.last === now)?.first ?? now;
}

/** Reçeteli ürünlerin bugünkü fiyatı, KDV oranı ve son `SOLD_DAYS` günde satılan adedi. */
export async function menuSales(tx: Tx, businessId: string, recipes: { productKey: string | null; salePrice: number | null }[], today: string) {
  const keys = recipes.map((r) => r.productKey!);
  const menu = await tx.posMenuItem.findMany({ where: { businessId, productKey: { in: keys }, archivedAt: null }, select: { id: true, productKey: true, price: true, prices: { where: { price: { not: null }, branch: { archivedAt: null } }, select: { price: true } } } });
  const itemOf = new Map(menu.map((m) => [m.productKey, m]));
  // Kasada gerçekten istenen fiyat önce gelir: menüde fiyat düzeltilince ürün listeden düşer. Menüde yoksa reçetedeki, o da yoksa son satışın fiyatı.
  const lastPrices = await recipeSalePrices(tx, businessId, keys.filter((k) => !itemOf.get(k)?.price));
  const rates = await saleTaxRates(tx, businessId, keys);
  const sold = new Map((await tx.$queryRaw<{ key: string; qty: number }[]>(Prisma.sql`
    SELECT si.product_key AS key, SUM(si.quantity * COALESCE(si.portion_milli, 1000) / 1000.0)::float8 AS qty
    FROM sale_items si JOIN sales s ON s.id = si.sale_id
    WHERE s.business_id = ${businessId}::uuid AND s.status = 'COMPLETED' AND s.type = 'SALE' AND si.treat = false
      AND s.business_date > ${addDays(today, -SOLD_DAYS)}::date AND si.product_key = ANY(${keys}::text[])
    GROUP BY 1`)).map((x) => [x.key, Number(x.qty)]));
  const priceOf = (r: { productKey: string | null; salePrice: number | null }): number | null => {
    const key = r.productKey ?? '';
    return itemOf.get(key)?.price || r.salePrice || lastPrices.get(key) || null;
  };
  return { menu, itemOf, priceOf, rates, sold };
}

export async function priceRises(tx: Tx, businessId: string, today: string, days: number, roundTo = 100): Promise<PriceRises> {
  const from = addDays(today, -days);
  const data = await loadRecipeData(tx, businessId);
  const recipes = [...data.menuByKey.values()].filter((r) => !r.ignored && r.lines.length);
  const used = [...recipeIngredients(recipes, data.semiByProduct)];
  const history = await loadCostHistory(tx, businessId, used);
  const units = await unitMap(tx);

  const old = new Map<string, Dec>();
  for (const id of used) {
    const now = data.products.get(id)?.lastCost;
    // Malzeme dönem içinde ilk kez alındıysa ilk alış fiyatıyla kıyaslanır.
    const then = costOnDay(history.get(id), from) ?? history.get(id)?.[0].unitCost;
    if (now?.gt(0) && then && !dec(then).eq(now)) old.set(id, dec(then));
  }
  const empty: PriceRises = { from, soldDays: SOLD_DAYS, items: [], loss: 0, covered: 0, unknown: 0, materials: [] };
  if (![...old].some(([id, c]) => data.products.get(id)!.lastCost!.gt(c))) return empty;
  const withOld = (only?: string): CostLookup => (id) => {
    const info = data.lookup(id);
    const then = only && only !== id ? undefined : old.get(id);
    return info && then ? { ...info, unitCost: then } : info;
  };

  const risen = recipes.flatMap((r) => {
    const shape = toShape(r);
    const now = recipeCost(shape, data.lookup);
    const before = recipeCost(shape, withOld());
    return now.cost > before.cost ? [{ r, shape, now, before }] : [];
  });
  if (!risen.length) return empty;

  const keys = risen.map((x) => x.r.productKey!);
  const { menu, itemOf, priceOf, rates, sold } = await menuSales(tx, businessId, risen.map((x) => x.r), today);
  const changes = await tx.salePriceChange.findMany({ where: { businessId, productKey: { in: keys }, changedAt: { gte: dbDay(from) } }, orderBy: [{ changedAt: 'asc' }, { createdAt: 'asc' }], select: { productKey: true, branchId: true, externalId: true, oldPrice: true, newPrice: true } });

  // Açık taslakta zaten yazan fiyat: kişi, başkasının yazdığını bilmeden ezmesin.
  const drafts = new Map((await tx.posPriceVersionItem.findMany({
    where: { branchId: null, channel: null, itemId: { in: menu.map((m) => m.id) }, versionId: { in: (await tx.posPriceVersion.findMany({ where: { businessId, status: 'DRAFT' }, select: { id: true } })).map((v) => v.id) } },
    select: { itemId: true, newPrice: true },
  })).map((d) => [d.itemId, d.newPrice]));

  let covered = 0;
  let unknown = 0;
  const items: PriceRiseRow[] = [];
  for (const { r, shape, now, before } of risen) {
    const key = r.productKey!;
    const item = itemOf.get(key);
    const priceNow = priceOf(r);
    if (now.incomplete || !priceNow) { unknown++; continue; }
    // Fiyat indirildiyse indirimin payı zamma yazılmaz: kıyas bugünkü fiyattan başlar.
    const priceBefore = Math.min(priceAtStart(changes.filter((c) => c.productKey === key), priceNow), priceNow);
    const rate = rates.get(key) ?? null;
    const was = profitOf(priceBefore, before.cost, rate);
    const is = profitOf(priceNow, now.cost, rate);
    if (was.grossProfit === null || is.grossProfit === null) { unknown++; continue; }
    const drop = was.grossProfit - is.grossProfit;
    if (drop <= 0) { covered++; continue; }
    const causes = [...recipeIngredients([r], data.semiByProduct)].flatMap((id): PriceRiseCause[] => {
      const then = old.get(id);
      const p = data.products.get(id);
      const effect = then ? now.cost - recipeCost(shape, withOld(id)).cost : 0;
      return then && p?.lastCost && effect > 0 ? [{ productId: id, name: p.name, unit: units.get(p.unitId)?.abbreviation ?? '', before: Number(then), after: Number(p.lastCost), effect }] : [];
    }).sort((a, b) => b.effect - a.effect);
    const qty = sold.get(key) ?? 0;
    items.push({
      recipeId: r.id, name: r.name, category: r.category, itemId: item?.id ?? null, branchPrices: item?.prices.length ?? 0, draftPrice: (item && drafts.get(item.id)) ?? null,
      costBefore: before.cost, costNow: now.cost, priceBefore, priceNow, marginBefore: was.margin!, marginNow: is.margin!,
      drop, sold: qty, loss: Math.round(drop * qty), causes: causes.slice(0, CAUSES),
      suggestedPrice: priceForOldProfit(is.netPrice! + drop, rate!, roundTo), marginPrice: was.margin! >= 1 ? priceForOldMargin(priceBefore, before.cost, now.cost, roundTo) : null,
    });
  }
  items.sort((a, b) => b.loss - a.loss || b.drop - a.drop || a.name.localeCompare(b.name, 'tr'));

  const hit = new Map<string, number>();
  for (const x of risen) for (const id of recipeIngredients([x.r], data.semiByProduct)) hit.set(id, (hit.get(id) ?? 0) + 1);
  const materials = [...old].flatMap(([id, then]) => {
    const p = data.products.get(id)!;
    return p.lastCost!.gt(then) && hit.has(id) ? [{ productId: id, name: p.name, unit: units.get(p.unitId)?.abbreviation ?? '', before: Number(then), after: Number(p.lastCost), pct: Math.round(Number(p.lastCost!.sub(then).div(then)) * 1000) / 10, products: hit.get(id)! }] : [];
  }).sort((a, b) => b.products - a.products || b.pct - a.pct);
  return { from, soldDays: SOLD_DAYS, items, loss: items.reduce((s, i) => s + i.loss, 0), covered, unknown, materials };
}
