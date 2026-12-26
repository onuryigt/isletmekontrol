/**
 * Stok 2 (50. aşama): saf hesaplar. Reçete maliyeti (ana reçete + zorunlu
 * opsiyonlar, aralık), satışın reçeteye göre hammaddelere açılması, sayım
 * farkı ve transfer satırı tutarı. Veritabanına dokunmaz.
 *
 * Bütün miktarlar ürünün stok birimiyle, maliyetler stok birimi başına
 * kuruşla (ondalıklı) hesaplanır; ekrana giden tutarlar kuruşa yuvarlanır.
 */
import { vatOf } from '../pos/money';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';

import { Dec, dec, roundQty, ZERO } from './stock';

/** Yarı mamul reçetesi en çok bu derinliğe kadar açılır (döngü koruması). */
export const MAX_RECIPE_DEPTH = 5;
export const MAX_RECIPE_LINES = 60;
export const MAX_RECIPE_GROUPS = 12;
export const MAX_GROUP_OPTIONS = 30;

export interface RecipeLineShape {
  productId: string;
  /** Stok birimiyle, fire dahil (brüt) miktar. */
  baseQuantity: Dec;
  optionId: string | null;
}

export interface RecipeOptionShape {
  id: string;
  name: string;
  isDefault: boolean;
  saleKey: string | null;
}

export interface RecipeGroupShape {
  id: string;
  name: string;
  required: boolean;
  options: RecipeOptionShape[];
}

export interface RecipeShape {
  id: string;
  /** Yarı mamulde reçetenin bir seferde verdiği miktar; menüde 1. */
  yieldQuantity: Dec;
  explodeOnSale: boolean;
  lines: RecipeLineShape[];
  groups: RecipeGroupShape[];
  /** İşçilik, paketleme ve diğer kalemler (kuruş, verim miktarı için). Stoktan düşmez. */
  extraCost?: Dec;
}

export interface CostInfo {
  name: string;
  /** Stok birimi başına kuruş; bilinmiyorsa null. */
  unitCost: Dec | null;
  /** Kartın yarı mamul reçetesi varsa. */
  recipe: RecipeShape | null;
}

export type CostLookup = (productId: string) => CostInfo | undefined;

const kurus = (d: Dec) => Number(d.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP));

/** Fireli (brüt) miktar: net ÷ (1 − fire). Fire 0 ise miktar aynen döner. */
export function grossQuantity(net: Dec, wastePercent: Dec | number): Dec {
  const waste = dec(wastePercent);
  return waste.isZero() ? net : net.mul(100).div(dec(100).sub(waste)).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
}

/** Satırların maliyeti (kuruş, ondalıklı). Maliyeti bilinmeyen kartlar `missing`e yazılır. */
function linesCost(lines: RecipeLineShape[], lookup: CostLookup, missing: Set<string>, depth: number, seen: Set<string>): Dec {
  let sum = ZERO;
  for (const l of lines) {
    const unit = unitCostOf(l.productId, lookup, missing, depth, seen);
    if (unit) sum = sum.add(l.baseQuantity.mul(unit));
  }
  return sum;
}

/**
 * Kartın birim maliyeti. Yarı mamulün reçetesi varsa reçeteden (ana reçete +
 * zorunlu grupların varsayılanı, verimine bölünmüş) hesaplanır; reçete eksik
 * kalırsa kartın kendi maliyetine düşülür.
 */
export function unitCostOf(productId: string, lookup: CostLookup, missing: Set<string> = new Set(), depth = 0, seen: Set<string> = new Set()): Dec | null {
  const info = lookup(productId);
  if (!info) return null;
  if (info.recipe && depth < MAX_RECIPE_DEPTH && !seen.has(productId)) {
    const inner = new Set<string>();
    const next = new Set(seen).add(productId);
    const base = linesCost(info.recipe.lines.filter((l) => !l.optionId), lookup, inner, depth + 1, next);
    let extra = ZERO;
    for (const g of info.recipe.groups.filter((x) => x.required)) {
      const pick = defaultOption(g);
      if (pick) extra = extra.add(linesCost(info.recipe.lines.filter((l) => l.optionId === pick.id), lookup, inner, depth + 1, next));
    }
    if (!inner.size && info.recipe.lines.length) return base.add(extra).add(info.recipe.extraCost ?? ZERO).div(info.recipe.yieldQuantity);
    if (info.unitCost) return info.unitCost;
    for (const m of inner) missing.add(m);
    return null;
  }
  if (!info.unitCost) {
    missing.add(info.name);
    return null;
  }
  return info.unitCost;
}

/** Zorunlu grubun maliyete giren seçimi: varsayılan, yoksa ilk seçenek. */
export function defaultOption(g: RecipeGroupShape): RecipeOptionShape | undefined {
  return g.options.find((o) => o.isDefault) ?? g.options[0];
}

export interface RecipeCost {
  /** Kuruş: ana reçete + zorunlu grupların varsayılan seçimi + ek kalemler. */
  cost: number;
  /** En ucuz ve en pahalı seçimlerle aralık. İsteğe bağlı gruplar yalnızca üst sınırı artırır. */
  min: number;
  max: number;
  /** Yalnız ana malzemeler. */
  base: number;
  /** İşçilik, paketleme ve diğer kalemler; `cost`, `min` ve `max` bunu içerir. */
  extraCost: number;
  /** Maliyeti bilinmeyen kartlar varsa maliyet eksiktir (yaklaşık). */
  incomplete: boolean;
  missing: string[];
  /** Ana reçete satırlarının maliyeti (kuruş, satır sırasıyla; bilinmiyorsa null). */
  lineCosts: (number | null)[];
  /** Opsiyon başına maliyet (kuruş). */
  optionCosts: Record<string, number>;
}

/**
 * Reçete maliyeti. Ürün maliyeti = ana reçete + zorunlu opsiyon gruplarının
 * varsayılan seçimi. Aralık: zorunlu grupların en ucuz ve en pahalı seçimi;
 * isteğe bağlı grupların en pahalı seçimi yalnızca üst sınıra eklenir.
 */
export function recipeCost(recipe: RecipeShape, lookup: CostLookup): RecipeCost {
  const missing = new Set<string>();
  const mainLines = recipe.lines.filter((l) => !l.optionId);
  const lineCosts = mainLines.map((l) => {
    const unit = unitCostOf(l.productId, lookup, missing);
    return unit ? kurus(l.baseQuantity.mul(unit)) : null;
  });
  const base = linesCost(mainLines, lookup, missing, 0, new Set());
  const optionCosts: Record<string, number> = {};
  const extraCost = recipe.extraCost ?? ZERO;
  let cost = base.add(extraCost);
  let min = cost;
  let max = cost;
  for (const g of recipe.groups) {
    const costs = g.options.map((o) => {
      const c = linesCost(
        recipe.lines.filter((l) => l.optionId === o.id),
        lookup,
        g.required ? missing : new Set(),
        0,
        new Set(),
      );
      optionCosts[o.id] = kurus(c);
      return c;
    });
    if (!costs.length) continue;
    const lo = costs.reduce((a, b) => (b.lt(a) ? b : a));
    const hi = costs.reduce((a, b) => (b.gt(a) ? b : a));
    if (g.required) {
      const pick = defaultOption(g)!;
      cost = cost.add(costs[g.options.indexOf(pick)]);
      min = min.add(lo);
      max = max.add(hi);
    } else {
      max = max.add(hi);
    }
  }
  return { cost: kurus(cost), min: kurus(min), max: kurus(max), base: kurus(base), extraCost: kurus(extraCost), incomplete: missing.size > 0, missing: [...missing].sort(), lineCosts, optionCosts };
}

/** Satılan bir adedin yuvarlanmamış maliyeti (kuruş). */
export interface SaleUnitCost {
  /** Bir malzemenin bile fiyatı bilinmiyorsa null. */
  cost: Dec | null;
  /** Fiyatı bilinmeyen malzemeler. */
  missing: string[];
  /** Hesaba giren hiçbir malzeme satırı yok: reçete bu satış için boş. */
  empty: boolean;
}

function saleLinesCost(lines: RecipeLineShape[], lookup: CostLookup, replaced: boolean): SaleUnitCost {
  const missing = new Set<string>();
  let cost = ZERO;
  let known = true;
  for (const l of lines) {
    const unit = unitCostOf(l.productId, lookup, missing);
    if (unit) cost = cost.add(l.baseQuantity.mul(unit));
    else known = false;
  }
  return { cost: known ? cost : null, missing: [...missing].sort((a, b) => a.localeCompare(b, 'tr')), empty: !lines.length && !replaced };
}

/**
 * Menü ürününün satıştaki maliyeti; `consumeMenu` ile aynı seçim kuralı: zorunlu
 * grupta fişte ayrı satır olarak seçilen seçenek varsa varsayılan sayılmaz (seçilenin
 * maliyeti kendi satırındadır). Varsayılan olmayan seçeneğin eksik fiyatı ürünü eksik yapmaz.
 */
export function menuUnitCost(recipe: RecipeShape, lookup: CostLookup, chosenOptionIds: ReadonlySet<string>): SaleUnitCost {
  const lines = recipe.lines.filter((l) => !l.optionId);
  let replaced = false;
  for (const g of recipe.groups.filter((x) => x.required)) {
    if (g.options.some((o) => chosenOptionIds.has(o.id))) {
      replaced = true;
      continue;
    }
    const pick = defaultOption(g);
    if (pick) lines.push(...recipe.lines.filter((l) => l.optionId === pick.id));
  }
  const sold = saleLinesCost(lines, lookup, replaced);
  return sold.cost && recipe.extraCost ? { ...sold, cost: sold.cost.add(recipe.extraCost) } : sold;
}

/** Ayrı satır olarak satılan seçeneğin maliyeti; `consumeOption` ile aynı satırlar. */
export const optionUnitCost = (recipe: RecipeShape, optionId: string, lookup: CostLookup): SaleUnitCost =>
  saleLinesCost(recipe.lines.filter((l) => l.optionId === optionId), lookup, false);

export interface Profit {
  /** KDV hariç satış fiyatı. */
  netPrice: number | null;
  grossProfit: number | null;
  margin: number | null;
  markup: number | null;
}

/**
 * Brüt kâr, marj ve maliyet üzerine kâr: her yerde KDV hariç fiyat üzerinden
 * (menü kataloğu ve satış raporuyla aynı kural; alış maliyeti de KDV
 * hariçtir). `salePrice` KDV dahildir. Oranı bilinmeyen üründe KDV ayrılamaz.
 * Fiyat yoksa ya da sıfırsa null.
 */
export function profitOf(salePrice: number | null, cost: number, taxRateBp: number | null): Profit {
  const netPrice = salePrice === null ? null : salePrice - vatOf(salePrice, taxRateBp ?? 0);
  if (netPrice === null || netPrice <= 0) return { netPrice: null, grossProfit: null, margin: null, markup: null };
  const grossProfit = netPrice - cost;
  return {
    netPrice,
    grossProfit,
    margin: Math.round((grossProfit / netPrice) * 1000) / 10,
    markup: cost > 0 ? Math.round((grossProfit / cost) * 1000) / 10 : null,
  };
}

export interface PriceSuggestion {
  /** KDV dahil önerilen fiyat (kuruş); önerilemiyorsa null. */
  suggestedPrice: number | null;
  /** COST: maliyeti eksik ya da yok. TAX: KDV oranı bilinmiyor. */
  suggestionBlocked: 'COST' | 'TAX' | null;
}

/**
 * Hedef marjı tutturan en düşük KDV dahil fiyat; `step` kuruşun katına
 * yukarı yuvarlanır. Yalnız öneridir, hiçbir fiyatı değiştirmez.
 */
export function suggestPrice(cost: { cost: number; incomplete: boolean }, taxRateBp: number | null, targetMargin: number, step = 1): PriceSuggestion {
  if (cost.incomplete || cost.cost <= 0) return { suggestedPrice: null, suggestionBlocked: 'COST' };
  if (taxRateBp === null) return { suggestedPrice: null, suggestionBlocked: 'TAX' };
  const reaches = (price: number) => {
    const net = price - vatOf(price, taxRateBp);
    return net > 0 && (net - cost.cost) * 100 >= targetMargin * net;
  };
  // Yuvarlamanın bir kuruş altından başlanır: sonuç hedefi tutturan en düşük fiyattır.
  const net = cost.cost / (1 - targetMargin / 100);
  let price = Math.max(1, Math.floor(net * (1 + taxRateBp / 10_000)) - 1);
  while (!reaches(price)) price++;
  price = Math.ceil(price / step) * step;
  while (!reaches(price)) price += step;
  return { suggestedPrice: price, suggestionBlocked: null };
}

// ---------------------------------------------------------------------------
// Satıştan düşüm
// ---------------------------------------------------------------------------

/** Kartlara düşülecek miktarları biriktirir. */
export class Consumption {
  readonly byProduct = new Map<string, Dec>();

  add(productId: string, quantity: Dec) {
    if (quantity.isZero()) return;
    this.byProduct.set(productId, (this.byProduct.get(productId) ?? ZERO).add(quantity));
  }

  rounded(): Map<string, Dec> {
    const out = new Map<string, Dec>();
    for (const [k, v] of this.byProduct) {
      const r = roundQty(v);
      if (!r.isZero()) out.set(k, r);
    }
    return out;
  }
}

/** Yarı mamul açılırken hangi reçetenin kullanılacağı. */
export type SemiLookup = (productId: string) => RecipeShape | null | undefined;

/**
 * Bir karttan `quantity` kadar tüketimi yazar. Satışta açılan yarı mamul
 * reçetesi varsa tüketim hammaddelerine dağılır (verime bölünerek).
 */
export function consume(out: Consumption, productId: string, quantity: Dec, semi: SemiLookup, depth = 0, seen: Set<string> = new Set()) {
  const recipe = semi(productId);
  if (recipe && recipe.explodeOnSale && recipe.lines.length && depth < MAX_RECIPE_DEPTH && !seen.has(productId)) {
    const factor = quantity.div(recipe.yieldQuantity);
    const next = new Set(seen).add(productId);
    for (const l of recipe.lines.filter((x) => !x.optionId)) consume(out, l.productId, l.baseQuantity.mul(factor), semi, depth + 1, next);
    for (const g of recipe.groups.filter((x) => x.required)) {
      const pick = defaultOption(g);
      if (pick) for (const l of recipe.lines.filter((x) => x.optionId === pick.id)) consume(out, l.productId, l.baseQuantity.mul(factor), semi, depth + 1, next);
    }
    return;
  }
  out.add(productId, quantity);
}

/**
 * Menü ürünü satışının tüketimi: ana reçete × adet; zorunlu grupta kasadan
 * seçim gelmediyse varsayılan seçimin satırları × adet. Kasadan ayrı satır
 * olarak gelen opsiyonlar `consumeOption` ile kendi adetleriyle yazılır.
 */
export function consumeMenu(out: Consumption, recipe: RecipeShape, quantity: Dec, chosenOptionIds: ReadonlySet<string>, semi: SemiLookup) {
  for (const l of recipe.lines.filter((x) => !x.optionId)) consume(out, l.productId, l.baseQuantity.mul(quantity), semi);
  for (const g of recipe.groups.filter((x) => x.required)) {
    if (g.options.some((o) => chosenOptionIds.has(o.id))) continue;
    const pick = defaultOption(g);
    if (pick) for (const l of recipe.lines.filter((x) => x.optionId === pick.id)) consume(out, l.productId, l.baseQuantity.mul(quantity), semi);
  }
}

export function consumeOption(out: Consumption, recipe: RecipeShape, optionId: string, quantity: Dec, semi: SemiLookup) {
  for (const l of recipe.lines.filter((x) => x.optionId === optionId)) consume(out, l.productId, l.baseQuantity.mul(quantity), semi);
}

export interface SaleContent {
  status: string;
  type: string;
  items: { productKey: string | null; quantity: Dec | number | string; treat: boolean; portionMilli?: number | null }[];
}

/** Fiş içeriğinin özeti: aynı içerik yeniden gelirse düşüm tekrar hesaplanmaz. */
export function saleContentHash(s: SaleContent): string {
  const items = s.items.map((i) => `${i.productKey ?? ''}|${dec(i.quantity).toFixed(3)}|${i.treat ? 1 : 0}${i.portionMilli ? `|${i.portionMilli}` : ''}`).sort();
  return createHash('sha256').update(JSON.stringify([s.status, s.type, items])).digest('hex').slice(0, 32);
}

/**
 * Yazılması gereken düzeltme: hedef tüketim ile şimdiye kadar yazılan
 * (işaretli, satışta eksi) hareketlerin farkı. Sonuç kart başına işaretli
 * miktardır: eksi ise daha çok düşülür, artı ise geri yazılır.
 */
export function deductionDelta(target: Map<string, Dec>, posted: Map<string, Dec>): Map<string, Dec> {
  const out = new Map<string, Dec>();
  for (const id of new Set([...target.keys(), ...posted.keys()])) {
    const want = (target.get(id) ?? ZERO).neg();
    const have = posted.get(id) ?? ZERO;
    const d = roundQty(want.sub(have));
    if (!d.isZero()) out.set(id, d);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sayım
// ---------------------------------------------------------------------------

export interface CountDiff {
  diff: Dec;
  /** Kuruş; maliyet bilinmiyorsa null. */
  amount: number | null;
  /** Yüzde (|fark| / beklenen); beklenen sıfırsa null. */
  errorRate: number | null;
}

export function countDiff(counted: Dec, expected: Dec, unitCost: Dec | null): CountDiff {
  const diff = roundQty(counted.sub(expected));
  return {
    diff,
    amount: unitCost ? kurus(diff.mul(unitCost)) : null,
    errorRate: expected.isZero() ? null : Math.round(Number(diff.abs().div(expected.abs()).mul(1000))) / 10,
  };
}

// ---------------------------------------------------------------------------
// Transfer
// ---------------------------------------------------------------------------

/** Satır tutarı: miktar × birim fiyat × (1 - indirim), kuruşa yuvarlanmış. */
export function transferLineTotal(quantity: Dec | number, unitPrice: Dec | number, discountBp: number): number {
  return kurus(dec(quantity).mul(unitPrice).mul(10_000 - discountBp).div(10_000));
}

/** Transfer belge numarası: TRF-YYYYAAGG-NNN. */
export function transferNo(day: string, seq: number): string {
  return `TRF-${day.replace(/-/g, '')}-${String(seq).padStart(3, '0')}`;
}
