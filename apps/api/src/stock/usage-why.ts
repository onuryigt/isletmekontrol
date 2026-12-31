/**
 * "Tüketim neden değişti?" (saf mantık): malzemenin gerçek kullanımı ile hemen
 * önceki eşit uzunluktaki dönemin farkı satılan adede, bir adette kullanılan
 * miktara, zayiye ve sayım farkına ayrılır (docs/sozlesme/tuketim-neden-degisti.md).
 * Miktarlar stok biriminin on binde biri olarak tam sayıdır; parçaların
 * toplamı farka tam eşittir.
 */
export const USAGE_WHY_ROWS = 6;

export interface UsageProduct {
  key: string;
  /** Malzeme düşmemiş satışlar da içindedir. */
  soldQuantity: number;
  quantity: number;
}

export interface UsageSide {
  products: UsageProduct[];
  /** Ürüne bağlanamayan satış düşümü. */
  unmatched: number;
  waste: number;
  count: number;
}

export interface UsageWhyRow {
  key: string;
  before: { soldQuantity: number; quantity: number };
  after: { soldQuantity: number; quantity: number };
  diff: number;
  soldEffect: number;
  perItemEffect: number;
}

/** Bir adedin farkı bundan azsa yuvarlamadır (stok biriminin on binde biri). */
const SAME_PER_ITEM = 0.01;

const recipeOf = (s: UsageSide) => s.products.reduce((a, p) => a + p.quantity, s.unmatched);

export function usageWhy(before: UsageSide, after: UsageSide) {
  const keys = new Set([...before.products, ...after.products].map((p) => p.key));
  const of = (s: UsageSide, key: string) => {
    const p = s.products.find((x) => x.key === key);
    return { soldQuantity: p?.soldQuantity ?? 0, quantity: p?.quantity ?? 0 };
  };
  const rows: UsageWhyRow[] = [...keys].map((key) => {
    const [b, a] = [of(before, key), of(after, key)];
    const diff = a.quantity - b.quantity;
    let perItemEffect = 0;
    // İki dönemde de satılmış üründe bir adetlik fark bugünkü adetle çarpılır; gerisi adettendir.
    // Bir dönemde hiç düşmediyse malzeme reçeteye eklenmiş ya da çıkarılmıştır.
    if (b.soldQuantity > 0 && a.soldQuantity > 0 && b.quantity >= 0 && a.quantity >= 0) {
      const [pb, pa] = [b.quantity / b.soldQuantity, a.quantity / a.soldQuantity];
      if (Math.abs(pa - pb) > pb * SAME_PER_ITEM) perItemEffect = Math.round((pa - pb) * a.soldQuantity);
    }
    return { key, before: b, after: a, diff, soldEffect: diff - perItemEffect, perItemEffect };
  });
  const changed = rows.filter((r) => r.diff !== 0 || r.perItemEffect !== 0).sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff) || x.key.localeCompare(y.key));
  const sum = (k: 'soldEffect' | 'perItemEffect' | 'diff', list = rows) => list.reduce((s, r) => s + r[k], 0);
  const side = (s: UsageSide) => ({ recipe: recipeOf(s), waste: s.waste, count: s.count, actual: recipeOf(s) + s.waste + s.count });
  const [b, a] = [side(before), side(after)];
  return {
    before: b,
    after: a,
    diff: a.actual - b.actual,
    effects: { sold: sum('soldEffect'), perItem: sum('perItemEffect'), unmatched: after.unmatched - before.unmatched, waste: a.waste - b.waste, count: a.count - b.count },
    items: changed.slice(0, USAGE_WHY_ROWS),
    rest: { count: Math.max(0, changed.length - USAGE_WHY_ROWS), diff: sum('diff', changed.slice(USAGE_WHY_ROWS)) },
  };
}
