/**
 * Alış kaydedilmeden önce fiyatın etkisi (docs/sozlesme/alis-fiyati-etkisi.md).
 *
 * Bugünkü reçete iki kez hesaplanır: malzemenin kayıtlı son alış fiyatıyla ve
 * yazılan fiyatla. Yalnız okur; giriş kaydedilmeden hiçbir şey değişmez.
 */
import type { Tx } from '../db/prisma.service';
import { loadPriceBook, priceIn } from '../purchasing/supplier-prices';
import { baseCostOf, type Dec, dec, nameKey } from './stock';
import { type CostLookup, profitOf, recipeCost } from './stock-calc';
import { iso, unitMap } from './stock-common';
import { menuSales, SOLD_DAYS } from './stock-price-rises';
import { loadRecipeData, recipeIngredients, toShape } from './stock-recipe-data';

const SHOWN = 20;

export interface PriceEffectInput {
  businessId: string;
  entryDate?: string;
  supplierId?: string;
  supplierName?: string;
  lines: { productId: string; unitId: string; unitPrice: number }[];
}
export interface PriceEffectMaterial {
  productId: string; name: string; unit: string;
  /** Kayıtlı son alış ve yazılan fiyat, stok birimi başına kuruş. */
  before: number; after: number; pct: number;
  /** Maliyeti değişen menü ürünü sayısı. */
  products: number;
  /** Kartta daha yeni tarihli alış var: bu giriş son alış fiyatını değiştirmez. */
  older: boolean;
  /** Bu tedarikçinin fiyat listesindeki daha düşük fiyat. */
  agreed: number | null;
  /** Fiyat listesinde yazılandan ucuza veren başka tedarikçi. */
  cheaper: { supplierName: string; price: number } | null;
}
export interface PriceEffectRow {
  recipeId: string; name: string;
  costBefore: number; costNow: number; price: number; marginBefore: number; marginNow: number;
  /** Bir adette kâr farkı (kuruş); eksi azalma. */
  diff: number;
  sold: number;
  /** Son 30 günde satılan adetle aylık fark. */
  monthly: number;
  /** Bu fiyatla ürün zararına satılır (önceden kâr bırakıyordu). */
  loss: boolean;
}
export interface PriceEffect {
  soldDays: number;
  materials: PriceEffectMaterial[];
  /** Aylık etkisi büyük olan önce, en çok 20 ürün. */
  items: PriceEffectRow[];
  count: number;
  /** Bütün ürünlerin aylık farkı. */
  monthly: number;
  losing: number;
  /** Maliyeti ya da fiyatı eksik olduğu için hesaplanamayan ürün. */
  unknown: number;
  /** Kayıtlı alış fiyatı olmayan malzemeler: kıyaslanacak fiyat yok. */
  first: string[];
}

export async function priceEffect(tx: Tx, input: PriceEffectInput, today: string): Promise<PriceEffect> {
  const { businessId } = input;
  const units = await unitMap(tx);
  const cards = new Map((await tx.stockProduct.findMany({ where: { businessId, id: { in: [...new Set(input.lines.map((l) => l.productId))] } }, select: { id: true, name: true, unitId: true, lastCost: true, lastCostAt: true } })).map((p) => [p.id, p]));
  const day = input.entryDate ?? today;

  // Aynı ürün iki satırdaysa kayıtta olduğu gibi sondaki fiyat geçer.
  const typed = new Map<string, Dec>();
  for (const l of input.lines) {
    const p = cards.get(l.productId);
    const [from, to] = [units.get(l.unitId), p && units.get(p.unitId)];
    if (p && from && to && from.family === to.family) typed.set(p.id, baseCostOf(dec(l.unitPrice), from, to, p.lastCost));
  }
  const changed = [...typed].flatMap(([id, after]) => {
    const p = cards.get(id)!;
    return p.lastCost?.gt(0) && !after.eq(p.lastCost) ? [{ p, before: p.lastCost, after, older: !!p.lastCostAt && iso(p.lastCostAt) > day }] : [];
  });
  const first = [...typed.keys()].filter((id) => !cards.get(id)!.lastCost?.gt(0)).map((id) => cards.get(id)!.name);
  const empty: PriceEffect = { soldDays: SOLD_DAYS, materials: [], items: [], count: 0, monthly: 0, losing: 0, unknown: 0, first };
  if (!changed.length) return empty;

  const data = await loadRecipeData(tx, businessId);
  const fresh = new Map(changed.filter((c) => !c.older).map((c) => [c.p.id, c.after]));
  const withNew: CostLookup = (id) => {
    const info = data.lookup(id);
    const cost = fresh.get(id);
    return info && cost ? { ...info, unitCost: cost.gt(0) ? cost : null } : info;
  };
  const moved = [...data.menuByKey.values()].filter((r) => !r.ignored && r.lines.length).flatMap((r) => {
    const used = recipeIngredients([r], data.semiByProduct);
    if (![...fresh.keys()].some((id) => used.has(id))) return [];
    const shape = toShape(r);
    const before = recipeCost(shape, data.lookup);
    const now = recipeCost(shape, withNew);
    return before.incomplete || now.cost !== before.cost ? [{ r, used, before, now }] : [];
  });

  const items: PriceEffectRow[] = [];
  let unknown = 0;
  if (moved.length) {
    const { priceOf, rates, sold } = await menuSales(tx, businessId, moved.map((m) => m.r), today);
    for (const { r, before, now } of moved) {
      const price = priceOf(r);
      const rate = rates.get(r.productKey!) ?? null;
      const was = profitOf(price, before.cost, rate);
      const is = profitOf(price, now.cost, rate);
      if (before.incomplete || now.incomplete || !price || rate === null || was.grossProfit === null || is.grossProfit === null) { unknown++; continue; }
      const diff = is.grossProfit - was.grossProfit;
      const qty = sold.get(r.productKey!) ?? 0;
      items.push({ recipeId: r.id, name: r.name, costBefore: before.cost, costNow: now.cost, price, marginBefore: was.margin!, marginNow: is.margin!, diff, sold: qty, monthly: Math.round(diff * qty), loss: is.grossProfit < 0 && was.grossProfit >= 0 });
    }
  }
  items.sort((a, b) => Number(b.loss) - Number(a.loss) || Math.abs(b.monthly) - Math.abs(a.monthly) || Math.abs(b.diff) - Math.abs(a.diff) || a.name.localeCompare(b.name, 'tr'));

  const suppliers = await tx.ledgerParty.findMany({ where: { businessId, isSupplier: true, archivedAt: null }, select: { id: true, name: true } });
  const nameOf = new Map(suppliers.map((s) => [s.id, s.name]));
  const own = input.supplierId ?? (input.supplierName?.trim() ? suppliers.find((s) => nameKey(s.name) === nameKey(input.supplierName!))?.id : undefined);
  const book = await loadPriceBook(tx, { businessIds: [businessId], productIds: changed.map((c) => c.p.id) });
  const materials = changed.map(({ p, before, after, older }): PriceEffectMaterial => {
    // Yalnız zamda aranır: fiyat düştüyse uyarılacak bir şey yoktur.
    const offers = after.gt(before) ? book.offers(p.id, day).flatMap((o) => {
      const price = priceIn(o, units, p.unitId);
      return price?.gt(0) && price.lt(after) && nameOf.has(o.supplierId) ? [{ supplierId: o.supplierId, price }] : [];
    }) : [];
    const best = offers.filter((o) => o.supplierId !== own).sort((a, b) => a.price.cmp(b.price))[0];
    const mine = offers.find((o) => o.supplierId === own);
    return {
      productId: p.id, name: p.name, unit: units.get(p.unitId)?.abbreviation ?? '', before: Number(before), after: Number(after),
      pct: Number(after.sub(before).div(before).mul(100).toDecimalPlaces(1)), products: older ? 0 : moved.filter((m) => m.used.has(p.id)).length, older,
      agreed: mine ? Number(mine.price) : null, cheaper: best ? { supplierName: nameOf.get(best.supplierId)!, price: Number(best.price) } : null,
    };
  }).sort((a, b) => b.products - a.products || Math.abs(b.pct) - Math.abs(a.pct));

  return { soldDays: SOLD_DAYS, materials, items: items.slice(0, SHOWN), count: items.length, monthly: items.reduce((s, i) => s + i.monthly, 0), losing: items.filter((i) => i.loss).length, unknown, first };
}
