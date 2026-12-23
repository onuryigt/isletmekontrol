/**
 * Ürün maliyeti hesabının verisi. Raporun kendi süzgeciyle satış kalemlerini
 * (ürün, gün ve fişte seçilen seçeneklere göre toplanmış) okur; her birine satış
 * günündeki malzeme fiyatı ve bugünkü reçeteyle birim maliyet bulur.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { CostHistoryRow, costOnDay, loadCostHistory } from '../stock/cost-on-day';
import { dec } from '../stock/stock';
import { CostLookup, menuUnitCost, optionUnitCost } from '../stock/stock-calc';
import { chosenOptions, loadRecipeData, RecipeData, RecipeRow, saleRecipe, toShape } from '../stock/stock-recipe-data';
import { currencyCode } from './currency';
import type { CostPart, UnitCostResult } from './product-cost';

type Sql = Prisma.Sql;
const sql = Prisma.sql;

/**
 * Bir ürünün maliyetini fişteki hangi başka satırlar değiştirir: menü ürününde
 * zorunlu grubun seçeneği, birden çok reçetede geçen seçenekte ana ürün.
 * Yalnız bunlar fişten okunur; aynı işi gören anahtarlar tek anahtara iner.
 */
export interface CompanionRule {
  productKey: string;
  /** Fişte aranan anahtar ve onun yerine geçen (aynı sonucu veren) sıra. */
  links: { key: string; as: number }[];
  /** Sıradaki anahtarlar. */
  keys: string[];
  /** Yalnız ilk eşleşen etkili (seçeneğin ana ürünü). */
  first: boolean;
}

export function companionRules(data: Pick<RecipeData, 'menuByKey' | 'optionsByKey'>): CompanionRule[] {
  const out: CompanionRule[] = [];
  for (const [productKey, r] of data.menuByKey) {
    if (r.ignored || !r.lines.length) continue;
    const groups = new Map<string, number[]>();
    r.groups.forEach((g, i) => {
      if (g.required) for (const o of g.options) if (o.saleKey) groups.set(o.saleKey, [...(groups.get(o.saleKey) ?? []), i]);
    });
    if (!groups.size) continue;
    const keys: string[] = [];
    const same = new Map<string, number>();
    const links = [...groups].map(([key, filled]) => {
      const signature = filled.join();
      if (!same.has(signature)) same.set(signature, keys.push(key) - 1);
      return { key, as: same.get(signature)! };
    });
    out.push({ productKey, links, keys, first: false });
  }
  for (const [productKey, options] of data.optionsByKey) {
    const own = data.menuByKey.get(productKey);
    if (own && (own.ignored || own.lines.length)) continue;
    const keys = [...new Set(options.map((o) => o.recipe.productKey).filter((k): k is string => !!k))];
    if (options.length > 1 && keys.length) out.push({ productKey, links: keys.map((key, as) => ({ key, as })), keys, first: true });
  }
  return out;
}

/** Bir işletmenin birim maliyetleri. Malzeme fiyatı değişmeyen günlerin sonucu yeniden hesaplanmaz. */
export class UnitCosts {
  /** Ürün ve fişteki ilgili satırlar -> o birleşimin gün hesabı. */
  private readonly sources = new Map<string, (day: string) => UnitCostResult>();
  private readonly days = new Map<string, string[]>();

  constructor(
    private readonly data: Pick<RecipeData, 'menuByKey' | 'optionsByKey' | 'semiByProduct' | 'lookup'>,
    private readonly history: Map<string, CostHistoryRow[]>,
  ) {}

  /** Reçetelerin yarı mamuller dahil bütün malzemeleri. */
  static ingredients(recipes: Iterable<RecipeRow>, semiByProduct: RecipeData['semiByProduct']): Set<string> {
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

  /** Bu reçetenin maliyetinin değişebildiği günler, artan sırada. */
  private changes(recipe: RecipeRow): string[] {
    let list = this.days.get(recipe.id);
    if (!list) {
      const days = new Set<string>();
      for (const id of UnitCosts.ingredients([recipe], this.data.semiByProduct)) for (const h of this.history.get(id) ?? []) days.add(h.day);
      this.days.set(recipe.id, (list = [...days].sort()));
    }
    return list;
  }

  private lookupOn(day: string): CostLookup {
    return (id) => {
      const info = this.data.lookup(id);
      if (!info) return info;
      const dated = costOnDay(this.history.get(id), day);
      return dated === undefined ? info : { ...info, unitCost: dated === null ? null : dec(dated) };
    };
  }

  /** `companions`: fişte bulunan ilgili anahtarlar (bkz. `CompanionRule`). */
  of(productKey: string | null, companions: string[], day: string): UnitCostResult {
    if (!productKey) return { cost: null, reason: 'NO_PRODUCT_KEY' };
    const id = companions.length ? JSON.stringify([productKey, ...companions]) : productKey;
    let at = this.sources.get(id);
    if (!at) this.sources.set(id, (at = this.source(productKey, companions)));
    return at(day);
  }

  private source(productKey: string, companions: string[]): (day: string) => UnitCostResult {
    const keys = new Set([productKey, ...companions]);
    const source = saleRecipe(productKey, keys, this.data);
    if (!('recipe' in source)) {
      const none: UnitCostResult = { cost: null, reason: source.status };
      return () => none;
    }
    const days = this.changes(source.recipe);
    const shape = toShape(source.recipe);
    const chosen = chosenOptions(keys, this.data.optionsByKey);
    const cache = new Map<number, UnitCostResult>();
    return (day) => {
      let lo = 0;
      let hi = days.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (days[mid] <= day) lo = mid + 1;
        else hi = mid;
      }
      let out = cache.get(lo);
      if (!out) {
        const lookup = this.lookupOn(day);
        const c = source.status === 'OPTION' ? optionUnitCost(shape, source.optionId, lookup) : menuUnitCost(shape, lookup, chosen);
        out = c.empty ? { cost: null, reason: 'NO_RECIPE' } : c.cost ? { cost: c.cost } : { cost: null, reason: 'NO_PRICE', missing: c.missing };
        cache.set(lo, out);
      }
      return out;
    };
  }
}

export interface CostQuery {
  /** Rapor satırının adı. */
  label: Sql;
  /** `s`, `br`, `b` takma adlarıyla satışlar. */
  from: Sql;
  /** Raporun satır çoğaltan ek birleştirmesi (rapor grupları). */
  join?: Sql;
  /** Raporun satışlarını belirleyen koşul (şube, gün, fiş durumu). */
  sales: Sql;
  /** Raporun kalem süzgeçleri. */
  items: Sql;
  revenue: Sql;
  base: Sql;
}

interface PartRow {
  label: string;
  business_id: string;
  product_key: string | null;
  name: string;
  currency: string;
  day: string;
  treat: boolean;
  is_return: boolean;
  /** Kasadaki iadenin stoğa dönüp dönmediği; başka satırlarda boş. */
  restocked: boolean | null;
  taxed: boolean;
  companions: number[] | null;
  lines: number;
  quantity: number;
  revenue: number;
  base: number;
}

/**
 * Raporun satış kalemleri, birim maliyetleriyle. Silinen ve atık ürün satış
 * kalemi değildir; ciro dışı kalem de alınmaz. `currencyOf`: maliyetin birimi
 * (işletmenin bugünkü ayarı); satış başka birimdeyse maliyeti kullanılmaz.
 */
export async function loadCostParts(tx: Tx, q: CostQuery, businesses: { id: string; currency: string }[], reportCurrency: string | null): Promise<CostPart[]> {
  const recipes = new Map<string, RecipeData>();
  const rules = new Map<string, CompanionRule>();
  /** İşletme|ürün anahtarı -> fişte aranan anahtar -> sıra. */
  const links: Record<string, Record<string, number>> = {};
  for (const { id } of businesses) {
    const data = await loadRecipeData(tx, id);
    recipes.set(id, data);
    for (const r of companionRules(data)) {
      rules.set(`${id}|${r.productKey}`, r);
      links[`${id}|${r.productKey}`] = Object.fromEntries(r.links.map((l) => [l.key, l.as]));
    }
  }
  // Fişteki ilgili satırlar kalem süzgecinden bağımsız aranır: maliyet süzgece göre değişmez.
  // Yalnız kuralı olan satır kendi fişine bakar; süre satır sayısıyla orantılı kalır, plan tahminine bağlı değildir.
  const ruled = [...new Set([...rules.values()].map((r) => r.productKey))];
  const companions = ruled.length
    ? sql`CASE WHEN i.product_key = ANY(${ruled}::text[]) THEN ARRAY(
        SELECT (r.rule ->> o.product_key)::int
        FROM (SELECT (SELECT ${JSON.stringify(links)}::jsonb) -> (s.business_id::text || '|' || i.product_key) AS rule OFFSET 0) r
        JOIN sale_items o ON r.rule ? o.product_key
        WHERE o.account_id = s.account_id AND o.sale_id = s.id) END`
    : sql`NULL::int[]`;
  // Kasadaki iadede kasiyerin seçimi geçerlidir (stoğa alınmayan kalem 0 adettir); ayar kapalıyken atlanmış eski iade dönmemiştir.
  const restocked = sql`CASE WHEN s.type = 'RETURN' AND EXISTS (SELECT 1 FROM sales_sources o WHERE o.account_id = s.account_id AND o.id = s.source_id AND o.kind = 'POS')
    THEN NOT EXISTS (SELECT 1 FROM stock_sale_syncs y WHERE y.sale_id = s.id AND y.status = 'SKIPPED') END`;
  // Metinler bayt sırasıyla gruplanır (COLLATE "C"): bir yıllık satışta dil kurallı sıralama saniyeler ekliyor.
  const bytes = (x: Sql) => sql`(${x}) COLLATE "C"`;
  const rows = await tx.$queryRaw<PartRow[]>(sql`
    SELECT x.label, x.business_id::text AS business_id, x.product_key, MAX(x.name) AS name, UPPER(BTRIM(x.currency)) AS currency, x.day::text AS day, x.treat, x.is_return, x.restocked, x.taxed, x.companions,
      COUNT(*)::int AS lines, SUM(x.quantity)::float8 AS quantity, SUM(x.revenue)::float8 AS revenue, SUM(x.base)::float8 AS base
    FROM (
      SELECT ${bytes(q.label)} AS label, s.business_id, ${bytes(sql`s.currency`)} AS currency, s.business_date AS day, ${bytes(sql`i.product_key`)} AS product_key, i.name, i.treat, s.type = 'RETURN' AS is_return, ${restocked} AS restocked, i.tax_rate_bp IS NOT NULL AS taxed,
        ${companions} AS companions, i.quantity, ${q.revenue} AS revenue, ${q.base} AS base
      ${q.from} JOIN sale_items i ON i.account_id = s.account_id AND i.sale_id = s.id ${q.join ?? Prisma.empty}
      WHERE ${q.sales} AND ${q.items} AND NOT i.non_revenue
    ) x
    GROUP BY x.day, x.product_key, x.companions, x.label, x.business_id, x.currency, x.treat, x.is_return, x.restocked, x.taxed, CASE WHEN x.product_key IS NULL THEN x.name END`);

  const soldKeys = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!soldKeys.has(r.business_id)) soldKeys.set(r.business_id, new Set());
    if (r.product_key) soldKeys.get(r.business_id)!.add(r.product_key);
  }
  const settings = soldKeys.size ? await tx.stockSettings.findMany({ where: { businessId: { in: [...soldKeys.keys()] }, restockReturns: true }, select: { businessId: true } }) : [];
  const restock = new Set(settings.map((s) => s.businessId));
  const costs = new Map<string, UnitCosts>();
  for (const [id, keys] of soldKeys) {
    const data = recipes.get(id)!;
    const used = new Map<string, RecipeRow>();
    for (const k of keys) for (const r of [data.menuByKey.get(k), ...(data.optionsByKey.get(k) ?? []).map((o) => o.recipe)]) if (r) used.set(r.id, r);
    costs.set(id, new UnitCosts(data, await loadCostHistory(tx, id, [...UnitCosts.ingredients(used.values(), data.semiByProduct)])));
  }
  const currencyOf = new Map(businesses.map((b) => [b.id, currencyCode(b.currency)]));
  return rows.map((r) => {
    const rule = rules.get(`${r.business_id}|${r.product_key}`);
    const found = [...new Set(r.companions ?? [])].sort((a, z) => a - z).map((i) => rule!.keys[i]);
    const unit: UnitCostResult = (r.currency || reportCurrency) !== currencyOf.get(r.business_id)
      ? { cost: null, reason: 'OTHER_CURRENCY' }
      : costs.get(r.business_id)!.of(r.product_key, rule?.first ? found.slice(0, 1) : found, r.day);
    return {
      label: r.label, businessId: r.business_id, productKey: r.product_key, name: r.name, treat: r.treat, isReturn: r.is_return, taxed: r.taxed,
      lines: Number(r.lines), quantity: Number(r.quantity), revenue: Number(r.revenue), base: Number(r.base), unit, restock: r.restocked ?? restock.has(r.business_id),
    };
  });
}
