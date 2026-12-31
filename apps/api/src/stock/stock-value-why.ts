/**
 * "Stok değeri neden değişti?" (saf mantık): seçilen günden bugüne stok
 * değerinin farkını alış, satış, zayi, sayım, transfer, üretim, elle düzeltme
 * ve alış fiyatının değişmesine ayırır. Etkilerin toplamı her zaman farka
 * eşittir (docs/sozlesme/stok-degeri-neden-degisti.md).
 *
 * Miktar değişimi bugünkü alış fiyatıyla, fiyat değişimi başta eldeki miktarla
 * çarpılır: "elinizdeki mal zamlandı" ile "daha çok mal aldınız" karışmaz.
 */
import type { MovementType } from './stock';
import type { unitView } from './stock-common';

type Unit = ReturnType<typeof unitView>;

export type StockValueEffectKey = 'purchase' | 'sale' | 'waste' | 'count' | 'transfer' | 'production' | 'adjustment' | 'price' | 'costGap';

export const STOCK_VALUE_GROUP: Record<MovementType, StockValueEffectKey> = {
  PURCHASE: 'purchase',
  PURCHASE_REVERSAL: 'purchase',
  SALE: 'sale',
  SALE_REVERSAL: 'sale',
  WASTE: 'waste',
  WASTE_REVERSAL: 'waste',
  COUNT_CORRECTION: 'count',
  TRANSFER_OUT: 'transfer',
  TRANSFER_IN: 'transfer',
  TRANSFER_REVERSAL: 'transfer',
  PRODUCTION_CONSUME: 'production',
  PRODUCTION_OUTPUT: 'production',
  PRODUCTION_REVERSAL: 'production',
  OPENING: 'adjustment',
  ADJUSTMENT: 'adjustment',
  RESET: 'adjustment',
};

const ORDER: StockValueEffectKey[] = ['purchase', 'sale', 'waste', 'count', 'transfer', 'production', 'adjustment', 'price', 'costGap'];
export const WHY_PRODUCTS = 6;

export interface StockValueInput {
  productId: string;
  productName: string;
  unit: Unit;
  displayUnit: Unit | null;
  /** Bugünkü miktar ve stok birimi başına fiyat (kuruş). */
  quantity: number;
  cost: number | null;
  /** Sayfada yazan bugünkü değer; verilmezse miktar ile fiyattan hesaplanır. */
  value?: number | null;
  /** Başlangıç gününün sonundaki fiyat; bulunamadıysa boş. */
  costBefore: number | null;
  /** Başlangıç gününden sonraki net miktar, türüne göre. */
  moved: { type: MovementType; quantity: number }[];
}

export interface StockValueProduct {
  productId: string;
  productName: string;
  unit: Unit;
  displayUnit: Unit | null;
  before: { quantity: number; cost: number | null; value: number };
  after: { quantity: number; cost: number | null; value: number };
  diff: number;
  cause: StockValueEffectKey;
}

export interface StockValueWhy {
  before: number;
  after: number;
  diff: number;
  effects: { key: StockValueEffectKey; effect: number; products: number }[];
  products: { items: StockValueProduct[]; rest: { count: number; diff: number } };
  /** Eldeki malının fiyatı bilinmediği için değeri hesaba girmeyen ürünler. */
  unpriced: number;
}

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const worth = (quantity: number, cost: number | null) => (cost === null ? 0 : Math.round(quantity * cost));

export function productEffects(p: StockValueInput): { row: StockValueProduct; effects: Map<StockValueEffectKey, number> } {
  const start = r4(p.quantity - p.moved.reduce((a, m) => a + m.quantity, 0));
  const before = worth(start, p.costBefore);
  const after = p.value ?? worth(p.quantity, p.cost);
  const diff = after - before;
  const effects = new Map<StockValueEffectKey, number>();
  const put = (k: StockValueEffectKey, n: number) => {
    if (n) effects.set(k, (effects.get(k) ?? 0) + n);
  };
  // Başta eldeki malın fiyatı (ya da şimdiki fiyat) bilinmiyorsa fark zam ya da alış gibi gösterilmez.
  if (p.cost === null || (p.costBefore === null && start !== 0)) put('costGap', diff);
  else {
    const net = new Map<StockValueEffectKey, number>();
    for (const m of p.moved) net.set(STOCK_VALUE_GROUP[m.type], (net.get(STOCK_VALUE_GROUP[m.type]) ?? 0) + m.quantity);
    for (const [k, q] of net) put(k, Math.round(q * p.cost));
    if (start !== 0) put('price', Math.round(start * (p.cost - p.costBefore!)));
    const left = diff - [...effects.values()].reduce((a, b) => a + b, 0);
    const top = [...effects.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
    put(top?.[0] ?? 'price', left);
  }
  // Ürünün nedeni, farkla aynı yöndeki en büyük etkidir.
  const cause = [...effects.entries()].filter(([, n]) => Math.sign(n) === Math.sign(diff)).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0]?.[0] ?? 'price';
  return { row: { productId: p.productId, productName: p.productName, unit: p.unit, displayUnit: p.displayUnit, before: { quantity: start, cost: p.costBefore, value: before }, after: { quantity: p.quantity, cost: p.cost, value: after }, diff, cause }, effects };
}

export function stockValueWhy(items: StockValueInput[]): StockValueWhy {
  const sums = new Map<StockValueEffectKey, { effect: number; products: number }>();
  const rows: StockValueProduct[] = [];
  for (const p of items) {
    const { row, effects } = productEffects(p);
    rows.push(row);
    for (const [k, n] of effects) {
      const s = sums.get(k) ?? { effect: 0, products: 0 };
      sums.set(k, { effect: s.effect + n, products: s.products + 1 });
    }
  }
  const total = (side: 'before' | 'after') => rows.reduce((a, r) => a + r[side].value, 0);
  const ranked = rows.filter((r) => r.diff).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.productName.localeCompare(b.productName, 'tr'));
  const rest = ranked.slice(WHY_PRODUCTS);
  return {
    before: total('before'),
    after: total('after'),
    diff: total('after') - total('before'),
    effects: ORDER.flatMap((key) => (sums.get(key)?.effect ? [{ key, ...sums.get(key)! }] : [])),
    products: { items: ranked.slice(0, WHY_PRODUCTS), rest: { count: rest.length, diff: rest.reduce((a, r) => a + r.diff, 0) } },
    unpriced: items.filter((p) => p.cost === null && p.quantity !== 0).length,
  };
}
