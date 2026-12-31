/**
 * Stok 2 (50. aşama): reçete verisinin okunması. Maliyet hesabı, satıştan
 * düşüm ve raporlar aynı yükleyiciyi kullanır: işletmenin ürün kartları
 * (maliyetleriyle), yarı mamul reçeteleri ve menü reçeteleri bir kez okunur.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { CUSTOM_KEY_LIKE, isCustomItem } from '../pos/custom-item';
import { FEE_KEY, isFeeItem } from '../pos/delivery-fee';
import { convertQuantity, Dec, dec, type UnitRef } from './stock';
import { Consumption, consumeMenu, consumeOption, CostInfo, CostLookup, grossQuantity, RecipeShape, SemiLookup } from './stock-calc';
import { trMatch } from '../db/tr-search';
import { tmsg } from '../i18n/msg';
import { isModuleEnabled } from '../modules/module-state';

export const RECIPE_INCLUDE = {
  groups: { orderBy: { sortOrder: 'asc' }, include: { options: { orderBy: { sortOrder: 'asc' } } } },
  lines: { orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.StockRecipeInclude;

export type RecipeRow = Prisma.StockRecipeGetPayload<{ include: typeof RECIPE_INCLUDE }>;

/** Reçetenin stoktan düşmeyen maliyet kalemleri (kuruş, verim miktarı için). */
export interface ExtraCosts {
  laborCost: number;
  packagingCost: number;
  otherCost: number;
  transferCost: number;
}

/** Transfer kaleminden önce yazılmış sürümde o kalem yoktur: 0 sayılır. */
export const extraCostsOf = ({ laborCost, packagingCost, otherCost, transferCost = 0 }: Omit<ExtraCosts, 'transferCost'> & { transferCost?: number }): ExtraCosts => ({ laborCost, packagingCost, otherCost, transferCost });
export const extraCostOf = (e: ExtraCosts): Dec => dec(e.laborCost + e.packagingCost + e.otherCost + (e.transferCost ?? 0));
/** İstekte verilmeyen kalem kayıtlı değerinde kalır (bu alanları bilmeyen ekran onları silmez). */
export const mergeExtraCosts = (input: Partial<ExtraCosts>, stored: ExtraCosts): ExtraCosts => ({
  laborCost: input.laborCost ?? stored.laborCost,
  packagingCost: input.packagingCost ?? stored.packagingCost,
  otherCost: input.otherCost ?? stored.otherCost,
  transferCost: input.transferCost ?? stored.transferCost,
});

/** Satırın firesi: yüzde ya da satırın birimiyle miktar; en çok biri doludur. */
export interface LineWaste {
  wastePercent: Dec;
  wasteQuantity: Dec;
}

/** Fire dahil, stok birimiyle miktar. */
export const grossBase = (l: { quantity: Dec | number | string; wastePercent?: Dec | number | string; wasteQuantity?: Dec | number | string }, from: UnitRef, to: UnitRef): Dec =>
  grossQuantity(convertQuantity(dec(l.quantity).add(dec(l.wasteQuantity ?? 0)), from, to), dec(l.wastePercent ?? 0));

/**
 * Fire verilmeyen satır, reçetede aynı anahtarlı satırın firesini korur (aynı malzeme birden çok satırdaysa sırayla).
 * Miktarla fireyi bilmeyen ekran yüzdeyi 0 yollar: miktar korunur; satırın birimi değiştiyse çevrilir.
 */
export function wasteKeeper(stored: Iterable<LineWaste & { key: string; unitId: string }>, units: ReadonlyMap<string, UnitRef>): (key: string, line: { unitId: string; wastePercent?: number | null; wasteQuantity?: number | null }) => LineWaste {
  const left = new Map<string, (LineWaste & { unitId: string })[]>();
  for (const s of stored) left.set(s.key, [...(left.get(s.key) ?? []), s]);
  const none = dec(0);
  return (key, line) => {
    const kept = left.get(key)?.shift();
    if (line.wasteQuantity && line.wastePercent) throw new BadRequestException(tmsg('Fireyi ya yüzde ya da miktar olarak girin; ikisi birlikte olmaz.'));
    if (line.wasteQuantity) return { wastePercent: none, wasteQuantity: dec(line.wasteQuantity) };
    if (line.wastePercent) return { wastePercent: dec(line.wastePercent), wasteQuantity: none };
    if (kept?.wasteQuantity.gt(0) && line.wasteQuantity === undefined) {
      const [from, to] = [units.get(kept.unitId), units.get(line.unitId)];
      return { wastePercent: none, wasteQuantity: kept.unitId === line.unitId ? kept.wasteQuantity : from && to && from.family === to.family ? convertQuantity(kept.wasteQuantity, from, to) : none };
    }
    return { wastePercent: dec(line.wastePercent ?? kept?.wastePercent ?? 0), wasteQuantity: none };
  };
}

export function toShape(r: RecipeRow): RecipeShape {
  return {
    id: r.id,
    yieldQuantity: r.yieldQuantity.gt(0) ? r.yieldQuantity : new Prisma.Decimal(1),
    explodeOnSale: r.explodeOnSale,
    extraCost: extraCostOf(r),
    lines: r.lines.map((l) => ({ productId: l.productId, baseQuantity: l.baseQuantity, optionId: l.optionId })),
    groups: r.groups.map((g) => ({
      id: g.id,
      name: g.name,
      required: g.required,
      options: g.options.map((o) => ({ id: o.id, name: o.name, isDefault: o.isDefault, saleKey: o.saleKey })),
    })),
  };
}

export interface ProductCostRow {
  id: string;
  name: string;
  code: string;
  type: string;
  unitId: string;
  categoryId: string;
  lastCost: Dec | null;
  archivedAt: Date | null;
}

export interface RecipeData {
  products: Map<string, ProductCostRow>;
  /** Yarı mamul kartı → reçetesi (arşivdekiler hariç). */
  semiByProduct: Map<string, RecipeRow>;
  /** Menü reçeteleri (kasadaki ürün anahtarıyla; arşivdekiler hariç). */
  menuByKey: Map<string, RecipeRow>;
  /** Kasadan ayrı satır olarak gelen opsiyonlar: satış anahtarı → (reçete, opsiyon). */
  optionsByKey: Map<string, { recipe: RecipeRow; optionId: string }[]>;
  lookup: CostLookup;
  semi: SemiLookup;
}

/** İşletmenin reçete ve maliyet verisi. */
export async function loadRecipeData(tx: Tx, businessId: string): Promise<RecipeData> {
  const [products, recipes] = await Promise.all([
    tx.stockProduct.findMany({ where: { businessId }, select: { id: true, name: true, code: true, type: true, unitId: true, categoryId: true, lastCost: true, archivedAt: true } }),
    // Aynı seçenek birden çok reçetedeyse ilk yazılan reçete geçerlidir: sıra sabittir, sonuç okumadan okumaya değişmez.
    tx.stockRecipe.findMany({ where: { businessId, archivedAt: null }, include: RECIPE_INCLUDE, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
  ]);
  const productMap = new Map(products.map((p) => [p.id, p]));
  const semiByProduct = new Map<string, RecipeRow>();
  const menuByKey = new Map<string, RecipeRow>();
  const optionsByKey = new Map<string, { recipe: RecipeRow; optionId: string }[]>();
  for (const r of recipes) {
    if (r.kind === 'SEMI' && r.stockProductId) semiByProduct.set(r.stockProductId, r);
    if (r.kind === 'MENU' && r.productKey) menuByKey.set(r.productKey, r);
    if (r.kind === 'MENU' && !r.ignored) {
      for (const g of r.groups)
        for (const o of g.options) {
          if (!o.saleKey) continue;
          const list = optionsByKey.get(o.saleKey) ?? [];
          list.push({ recipe: r, optionId: o.id });
          optionsByKey.set(o.saleKey, list);
        }
    }
  }
  const shapes = new Map<string, RecipeShape>();
  const shapeOf = (r: RecipeRow) => {
    let s = shapes.get(r.id);
    if (!s) shapes.set(r.id, (s = toShape(r)));
    return s;
  };
  const lookup: CostLookup = (id) => {
    const p = productMap.get(id);
    if (!p) return undefined;
    const r = semiByProduct.get(id);
    const info: CostInfo = { name: p.name, unitCost: p.lastCost && p.lastCost.gt(0) ? p.lastCost : null, recipe: r && r.lines.length ? shapeOf(r) : null };
    return info;
  };
  const semi: SemiLookup = (id) => {
    const r = semiByProduct.get(id);
    return r ? shapeOf(r) : null;
  };
  return { products: productMap, semiByProduct, menuByKey, optionsByKey, lookup, semi };
}

/** Reçetelerin yarı mamuller dahil bütün malzemeleri. */
export function recipeIngredients(recipes: Iterable<RecipeRow>, semiByProduct: RecipeData['semiByProduct']): Set<string> {
  const out = new Set<string>();
  const walk = (r: RecipeRow) => {
    for (const l of r.lines) {
      if (out.has(l.productId)) continue;
      out.add(l.productId);
      const semi = semiByProduct.get(l.productId);
      if (semi) walk(semi);
    }
  };
  for (const r of recipes) walk(r);
  return out;
}

export type ItemConsumptionStatus = 'DEDUCTED' | 'OPTION' | 'NO_RECIPE' | 'IGNORED' | 'SKIPPED';

/** Fişteki ana ürünlerin seçilmiş opsiyonları (kasadan ayrı satır olarak gelenler). `keys`: fişin ürün anahtarları. */
export function chosenOptions(keys: ReadonlySet<string>, optionsByKey: RecipeData['optionsByKey']): Set<string> {
  const chosen = new Set<string>();
  for (const k of keys) for (const o of optionsByKey.get(k) ?? []) if (o.recipe.productKey && keys.has(o.recipe.productKey)) chosen.add(o.optionId);
  return chosen;
}

export type SaleRecipe = { status: 'DEDUCTED'; recipe: RecipeRow } | { status: 'OPTION'; recipe: RecipeRow; optionId: string } | { status: 'IGNORED' | 'NO_RECIPE' };

/** Satılan satırın reçetesi: kendi menü reçetesi, yoksa (öncelikle fişteki bir ürünün) seçeneği. Stok düşümü ve maliyet ortak kullanır. */
export function saleRecipe(productKey: string, keys: ReadonlySet<string>, data: Pick<RecipeData, 'menuByKey' | 'optionsByKey'>): SaleRecipe {
  const recipe = data.menuByKey.get(productKey);
  if (recipe?.ignored) return { status: 'IGNORED' };
  if (recipe && recipe.lines.length) return { status: 'DEDUCTED', recipe };
  const options = data.optionsByKey.get(productKey);
  if (options?.length) return { status: 'OPTION', ...(options.find((o) => o.recipe.productKey && keys.has(o.recipe.productKey)) ?? options[0]) };
  return { status: 'NO_RECIPE' };
}

/**
 * Satış satırlarının reçeteye göre tüketimi (satıştan düşüm ve POS ikram
 * maliyeti ortak kullanır): menü reçetesi × adet (zorunlu grupta kasadan
 * seçim gelmediyse varsayılan seçim), kasadan ayrı satır olarak gelen
 * opsiyon kendi reçete satırlarıyla. Porsiyonu olan kalemde (1,5 porsiyon)
 * reçete o kadar katlanır. Miktarlar pozitif, stok birimiyle.
 */
export function itemsConsumption(
  items: { productKey: string | null; quantity: Dec; portionMilli?: number | null }[],
  data: Pick<RecipeData, 'menuByKey' | 'optionsByKey' | 'semi'>,
  shape: (r: RecipeRow) => RecipeShape = toShape,
): { out: Consumption; statuses: { status: ItemConsumptionStatus; recipeId?: string }[] } {
  const out = new Consumption();
  const keys = new Set(items.map((i) => i.productKey).filter((k): k is string => !!k));
  const chosen = chosenOptions(keys, data.optionsByKey);
  const statuses = items.map((item): { status: ItemConsumptionStatus; recipeId?: string } => {
    const qty = item.portionMilli ? item.quantity.abs().mul(item.portionMilli).div(1000) : item.quantity.abs();
    if (!item.productKey || isFeeItem(item) || isCustomItem(item) || qty.isZero()) return { status: 'SKIPPED' };
    const source = saleRecipe(item.productKey, keys, data);
    if (!('recipe' in source)) return { status: source.status };
    if (source.status === 'OPTION') consumeOption(out, shape(source.recipe), source.optionId, qty, data.semi);
    else consumeMenu(out, shape(source.recipe), qty, chosen, data.semi);
    return { status: source.status, recipeId: source.recipe.id };
  });
  return { out, statuses };
}

/** Yarı mamul reçetesinde döngü var mı: `productId` kendi reçetesine (dolaylı) giriyor mu? */
export function createsCycle(productId: string, lineProductIds: string[], semiByProduct: Map<string, RecipeRow>, depth = 0): boolean {
  if (depth > 8) return true;
  for (const id of lineProductIds) {
    if (id === productId) return true;
    const r = semiByProduct.get(id);
    if (r && createsCycle(productId, r.lines.map((l) => l.productId), semiByProduct, depth + 1)) return true;
  }
  return false;
}

/** Satış ürünü: son 90 günde kasadan gelen ürün anahtarları. Teslimat ücreti ürün değildir, reçete ve ürün eşlemesi istemez. */
export interface SaleProductRow {
  key: string;
  name: string;
  category: string | null;
  price: number;
  quantity: number;
  lastSoldAt: Date;
}

/** Bir porsiyonun satış fiyatı (`si`): 1,5 porsiyon satılan kalemin fiyatı bir porsiyona indirilir, reçete maliyetiyle öyle kıyaslanır. */
const PORTION_PRICE = Prisma.sql`CASE WHEN si."portion_milli" IS NULL THEN si."unit_price" ELSE ROUND(si."unit_price" * 1000.0 / si."portion_milli")::int END`;

export async function saleProducts(tx: Tx, businessId: string, days = 90, q?: string): Promise<SaleProductRow[]> {
  const since = new Date(Date.now() - days * 86_400_000);
  const text = q?.trim();
  const rows = await tx.$queryRaw<{ key: string; name: string; category: string | null; price: number; quantity: Prisma.Decimal; last: Date }[]>(Prisma.sql`
    SELECT si."product_key" AS key,
           (array_agg(si."name" ORDER BY s."sold_at" DESC))[1] AS name,
           (array_agg(si."category" ORDER BY s."sold_at" DESC))[1] AS category,
           (array_agg(${PORTION_PRICE} ORDER BY s."sold_at" DESC))[1] AS price,
           SUM(si."quantity") AS quantity,
           MAX(s."sold_at") AS last
    FROM "sale_items" si
    JOIN "sales" s ON s."id" = si."sale_id"
    WHERE s."business_id" = ${businessId}::uuid
      AND s."sold_at" >= ${since}
      AND s."status" = 'COMPLETED' AND s."type" = 'SALE'
      AND si."product_key" IS NOT NULL AND si."product_key" <> ${FEE_KEY} AND si."product_key" NOT LIKE ${CUSTOM_KEY_LIKE}
      ${text ? Prisma.sql`AND ${trMatch(Prisma.sql`si."name"`, text)}` : Prisma.empty}
    GROUP BY si."product_key"
    ORDER BY SUM(si."quantity") DESC
    LIMIT 3000`);
  return rows.map((r) => ({ key: r.key, name: r.name, category: r.category, price: Number(r.price), quantity: Number(r.quantity), lastSoldAt: r.last }));
}

export interface MenuProductRow {
  key: string;
  name: string;
  category: string | null;
  /** Menüdeki fiyat; açık fiyatlı üründe girilmemişse null. */
  price: number | null;
}

/**
 * Kasa menüsündeki etkin ürünler: satılmadan da reçetesi yazılabilsin.
 * Menü ürünü (SET) girmez, stoğu bileşenlerinden düşer. Satış ekranı modülü
 * kapalıysa boştur.
 */
export async function menuProducts(tx: Tx, businessId: string): Promise<MenuProductRow[]> {
  if (!(await isModuleEnabled(tx, 'POS'))) return [];
  const rows = await tx.posMenuItem.findMany({
    where: { businessId, kind: 'ITEM', active: true, archivedAt: null },
    select: { productKey: true, name: true, price: true, menuCategory: { select: { name: true } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return rows.map((r) => ({ key: r.productKey, name: r.name, category: r.menuCategory?.name ?? null, price: r.price || null }));
}

/** Reçete satış fiyatı: son satıştaki fiyat, hiç satılmadıysa menüdeki fiyat. */
export async function recipeSalePrices(tx: Tx, businessId: string, keys: string[]): Promise<Map<string, number>> {
  const out = await lastSalePrices(tx, businessId, keys);
  const rest = keys.filter((k) => !out.has(k));
  if (!rest.length || !(await isModuleEnabled(tx, 'POS'))) return out;
  const items = await tx.posMenuItem.findMany({ where: { businessId, productKey: { in: rest }, active: true, archivedAt: null, price: { gt: 0 } }, select: { productKey: true, price: true } });
  for (const i of items) out.set(i.productKey, i.price);
  return out;
}

/** Kasadaki son satış fiyatları (kuruş, KDV dahil): ürün anahtarı → fiyat. */
async function lastSalePrices(tx: Tx, businessId: string, keys: string[]): Promise<Map<string, number>> {
  if (!keys.length) return new Map();
  const rows = await tx.$queryRaw<{ key: string; price: number }[]>(Prisma.sql`
    SELECT DISTINCT ON (si."product_key") si."product_key" AS key, ${PORTION_PRICE} AS price
    FROM "sale_items" si
    JOIN "sales" s ON s."id" = si."sale_id"
    WHERE s."business_id" = ${businessId}::uuid
      AND s."status" = 'COMPLETED' AND s."type" = 'SALE' AND si."treat" = false AND si."unit_price" > 0
      AND si."product_key" IN (${Prisma.join(keys)})
    ORDER BY si."product_key", s."sold_at" DESC`);
  return new Map(rows.map((r) => [r.key, Number(r.price)]));
}

/**
 * Satış ürünlerinin KDV oranı (on binde): menü kataloğundaki oran; katalogda
 * yoksa son satışında bilinen oran. İkisi de yoksa anahtar haritada bulunmaz.
 */
export async function saleTaxRates(tx: Tx, businessId: string, keys: string[]): Promise<Map<string, number>> {
  if (!keys.length) return new Map();
  const items = await tx.posMenuItem.findMany({ where: { businessId, productKey: { in: keys } }, select: { productKey: true, taxRateBp: true } });
  const out = new Map(items.map((i) => [i.productKey, i.taxRateBp]));
  const rest = keys.filter((k) => !out.has(k));
  if (!rest.length) return out;
  const rows = await tx.$queryRaw<{ key: string; rate: number }[]>(Prisma.sql`
    SELECT DISTINCT ON (si."product_key") si."product_key" AS key, si."tax_rate_bp" AS rate
    FROM "sale_items" si
    JOIN "sales" s ON s."id" = si."sale_id"
    WHERE s."business_id" = ${businessId}::uuid AND s."status" = 'COMPLETED' AND si."tax_rate_bp" IS NOT NULL
      AND si."product_key" IN (${Prisma.join(rest)})
    ORDER BY si."product_key", s."sold_at" DESC`);
  for (const r of rows) out.set(r.key, Number(r.rate));
  return out;
}

/** Birimi ürün kartıyla bağdaşmayan reçete satırı. */
export interface RecipeUnitIssue {
  recipeId: string;
  recipeName: string;
  recipeKind: string;
  optionName: string | null;
  productId: string;
  productName: string;
  /** Satıra girilen miktar ve birim. */
  quantity: number;
  unit: string;
  stockUnit: string;
  /** FAMILY: birim stok birimine çevrilemez (ör. ml ile kg). AMOUNT: çevrilir ama stoktan düşen miktar eski birimde kalmıştır. */
  reason: 'FAMILY' | 'AMOUNT';
}

/** Düşülen miktarın yuvarlama payını aşan en küçük sapması. */
const DRIFT = 0.05;

/**
 * Satırın düşülen miktarı girilen miktar ve birimle hâlâ tutuyor mu. Kartın stok
 * birimi değişince satırlar yeniden hesaplanır (`rebaseRecipes`); bu denetim
 * başka aileye geçen birimi ve eskiden kalmış bozuk satırı gösterir.
 */
export function unitIssueOf(line: { quantity: Dec; baseQuantity: Dec } & LineWaste, from: UnitRef, to: UnitRef): RecipeUnitIssue['reason'] | null {
  if (from.family !== to.family) return 'FAMILY';
  const expected = grossBase(line, from, to);
  const off = line.baseQuantity.sub(expected).abs();
  // Miktar da çevrilmiş miktar da 4 basamağa yuvarlanır.
  const rounding = grossQuantity(dec(from.ratio).div(dec(to.ratio)).add(1).mul(0.0001), line.wastePercent);
  return off.gt(rounding) && off.gt(expected.mul(DRIFT)) ? 'AMOUNT' : null;
}

type SuspectLine = { quantity: Dec; base: Dec; waste: Dec; waste_quantity: Dec; recipe_id: string; recipe: string; kind: string; option: string | null; product_id: string; product: string;
  f_family: UnitRef['family']; f_ratio: Dec; f_abbr: string; t_family: UnitRef['family']; t_ratio: Dec; t_abbr: string };

/** İşletmenin stoktan düşen reçetelerinde birimi bağdaşmayan satırlar, reçete adıyla sıralı. */
export async function recipeUnitIssues(tx: Tx, businessId: string): Promise<RecipeUnitIssue[]> {
  // Binlerce reçetenin satırı belleğe taşınmasın: açıkça tutan satır sorguda elenir (`unitIssueOf`tan gevşek), kararı `unitIssueOf` verir.
  const suspects = await tx.$queryRaw<SuspectLine[]>(Prisma.sql`
    SELECT l.quantity, l.base_quantity AS base, l.waste_percent AS waste, l.waste_quantity, r.id::text AS recipe_id, r.name AS recipe, r.kind::text AS kind, o.name AS option,
      p.id::text AS product_id, p.name AS product, f.family::text AS f_family, f.ratio AS f_ratio, f.abbreviation AS f_abbr, t.family::text AS t_family, t.ratio AS t_ratio, t.abbreviation AS t_abbr
    FROM stock_recipes r JOIN stock_recipe_lines l ON l.recipe_id = r.id JOIN stock_products p ON p.id = l.product_id
      JOIN stock_units f ON f.id = l.unit_id JOIN stock_units t ON t.id = p.unit_id LEFT JOIN stock_recipe_options o ON o.id = l.option_id
      CROSS JOIN LATERAL (SELECT (l.quantity + l.waste_quantity) * f.ratio / t.ratio / (1 - l.waste_percent / 100) AS expected) x
    WHERE r.business_id = ${businessId}::uuid AND r.archived_at IS NULL AND NOT r.ignored
      AND (f.family <> t.family OR ABS(l.base_quantity - x.expected) > x.expected * ${DRIFT / 3}::numeric)
    ORDER BY l.sort_order, l.id`);
  const out = suspects.flatMap((l): RecipeUnitIssue[] => {
    const reason = unitIssueOf({ quantity: l.quantity, baseQuantity: l.base, wastePercent: l.waste, wasteQuantity: l.waste_quantity }, { family: l.f_family, ratio: l.f_ratio }, { family: l.t_family, ratio: l.t_ratio });
    return reason ? [{
      recipeId: l.recipe_id, recipeName: l.recipe, recipeKind: l.kind, optionName: l.option, productId: l.product_id, productName: l.product,
      quantity: Number(l.quantity), unit: l.f_abbr, stockUnit: l.t_abbr, reason,
    }] : [];
  });
  return out.sort((a, b) => a.recipeName.localeCompare(b.recipeName, 'tr') || a.recipeId.localeCompare(b.recipeId) || (a.optionName ?? '').localeCompare(b.optionName ?? '', 'tr'));
}

/** Reçete satırının kayıtlı hâli; aynı satırı yeniden yazmaya yeter. */
export interface RecipeLineState { productId: string; quantity: number; unitId: string; wastePercent: number; wasteQuantity: number }
export const recipeLineOf = (l: { productId: string; quantity: unknown; unitId: string; wastePercent: unknown; wasteQuantity: unknown }): RecipeLineState =>
  ({ productId: l.productId, quantity: Number(l.quantity), unitId: l.unitId, wastePercent: Number(l.wastePercent), wasteQuantity: Number(l.wasteQuantity) });
const lineText = (l: RecipeLineState) => [l.productId, l.quantity, l.unitId, l.wastePercent, l.wasteQuantity].join('|');
/** Ana malzemede eklenen, çıkan ve miktarı değişenler: "Kıyma 200 g → 250 g; Tuz eklendi (5 g)". Fire ayrı yazılır. */
export function lineChanges(before: RecipeLineState[], after: RecipeLineState[], product: (id: string) => string, unit: (id: string) => string): string[] {
  const byProduct = (list: RecipeLineState[]) => {
    const out = new Map<string, string[]>();
    for (const l of list) out.set(l.productId, [...(out.get(l.productId) ?? []), `${l.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 6 })} ${unit(l.unitId)}`]);
    return new Map([...out].map(([id, q]) => [id, q.sort().join(' + ')]));
  };
  const was = byProduct(before);
  const is = byProduct(after);
  return [
    ...[...is].flatMap(([id, q]) => (!was.has(id) ? [`${product(id)} eklendi (${q})`] : was.get(id) !== q ? [`${product(id)} ${was.get(id)} → ${q}`] : [])),
    ...[...was].flatMap(([id, q]) => (is.has(id) ? [] : [`${product(id)} çıkarıldı (${q})`])),
  ];
}
/** Sıra fark etmez. */
export const sameLines = (a: RecipeLineState[], b: RecipeLineState[]) => a.map(lineText).sort().join() === b.map(lineText).sort().join();
