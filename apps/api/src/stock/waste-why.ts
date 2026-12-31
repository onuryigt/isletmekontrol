/**
 * "Zayi neden değişti?" (saf mantık): dönemin zayi tutarı ile hemen önceki eşit
 * uzunluktaki dönemin farkı ürüne, nedene ve şubeye ayrılır; ayrıca farkın ne
 * kadarının miktardan, ne kadarının alış fiyatından geldiği yazılır
 * (docs/sozlesme/zayi-neden-degisti.md). Her kırılımın toplamı farka eşittir.
 */
export const WHY_ROWS = 6;
/** Tek gün dönemin en az bu kadarıysa ayrıca söylenir. */
const BIG_DAY_SHARE = 0.4;

export interface WasteWhyRow {
  productId: string;
  reasonId: string;
  branchId: string;
  day: string;
  quantity: number;
  /** Alış fiyatı yoksa boş. */
  cost: number | null;
  count: number;
}

export interface Side {
  quantity: number;
  cost: number;
  count: number;
}

export interface WhyGroup {
  key: string;
  before: Side;
  after: Side;
  diff: number;
}

const side = (): Side => ({ quantity: 0, cost: 0, count: 0 });
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

function groupDiff(before: WasteWhyRow[], after: WasteWhyRow[], keyOf: (r: WasteWhyRow) => string): WhyGroup[] {
  const m = new Map<string, WhyGroup>();
  for (const [name, rows] of [['before', before], ['after', after]] as const)
    for (const r of rows) {
      const key = keyOf(r);
      const g = m.get(key) ?? { key, before: side(), after: side(), diff: 0 };
      g[name].quantity = r4(g[name].quantity + r.quantity);
      g[name].cost += r.cost ?? 0;
      g[name].count += r.count;
      m.set(key, g);
    }
  return [...m.values()]
    .map((g) => ({ ...g, diff: g.after.cost - g.before.cost }))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.key.localeCompare(b.key));
}

/** Tutarı değişen satırlar; miktarı ve fiyatı ters yönde değişip eşitlenen satır listede yer tutmaz. */
const top = (all: WhyGroup[]) => {
  const rows = all.filter((g) => g.diff !== 0);
  return { items: rows.slice(0, WHY_ROWS), rest: { count: Math.max(0, rows.length - WHY_ROWS), diff: rows.slice(WHY_ROWS).reduce((s, r) => s + r.diff, 0) } };
};

export function wasteWhy(beforeAll: WasteWhyRow[], afterAll: WasteWhyRow[]) {
  const priced = (rows: WasteWhyRow[]) => rows.filter((r) => r.cost !== null);
  const [b, a] = [priced(beforeAll), priced(afterAll)];
  const sum = (rows: WasteWhyRow[]) => rows.reduce((s, r) => s + (r.cost ?? 0), 0);
  const count = (rows: WasteWhyRow[]) => rows.reduce((s, r) => s + r.count, 0);
  const products = groupDiff(b, a, (r) => r.productId);
  // İki dönemde de zayi olan üründe fiyat farkı bugünkü miktarla çarpılır; gerisi miktardan gelir.
  const price = products.reduce((s, p) => s + (p.before.quantity > 0 && p.after.quantity > 0 ? Math.round(p.after.cost - (p.before.cost / p.before.quantity) * p.after.quantity) : 0), 0);
  const [before, after] = [sum(b), sum(a)];
  const days = new Map<string, number>();
  for (const r of a) days.set(r.day, (days.get(r.day) ?? 0) + (r.cost ?? 0));
  const big = days.size > 1 ? [...days].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0] : undefined;
  return {
    before: { cost: before, count: count(beforeAll) },
    after: { cost: after, count: count(afterAll) },
    diff: after - before,
    quantityEffect: after - before - price,
    priceEffect: price,
    /** Alış fiyatı olmadığı için tutara girmeyen kayıt, iki dönemde. */
    unpriced: { before: count(beforeAll) - count(b), after: count(afterAll) - count(a) },
    products: top(products),
    reasons: top(groupDiff(b, a, (r) => r.reasonId)),
    branches: top(groupDiff(b, a, (r) => r.branchId)),
    bigDay: big && big[1] >= after * BIG_DAY_SHARE ? { day: big[0], cost: big[1] } : null,
  };
}
