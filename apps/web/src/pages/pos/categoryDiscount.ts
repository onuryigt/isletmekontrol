import type { SalePackage, TicketLine } from '../../lib/pos';
import { discountPreview, type OpsDiscount } from '../../lib/posTicketOps';

export type DiscountMenu = {
  categories: Pick<SalePackage['categories'][number], 'id' | 'parentId'>[];
  items: Pick<SalePackage['items'][number], 'id' | 'categoryId'>[];
};

export function categoryIndex(menu?: DiscountMenu | null) {
  return {
    items: new Map(menu?.items.map(i => [i.id, i.categoryId])),
    parents: new Map(menu?.categories.map(c => [c.id, c.parentId])),
  };
}

type Row = Pick<TicketLine, 'menuItemId' | 'treat' | 'discount' | 'paidQuantity' | 'displayTotal' | 'total'>;

function categoryRate(index: ReturnType<typeof categoryIndex>, rates: Map<string, number>, line: Row, fallback: number) {
  if (line.menuItemId && !index.items.has(line.menuItemId)) return null;
  let id = line.menuItemId && index.items.get(line.menuItemId);
  const visited = new Set<string>();
  while (id && !rates.has(id)) {
    if (visited.has(id) || !index.parents.has(id)) return null;
    visited.add(id);
    id = index.parents.get(id);
  }
  return id ? rates.get(id)! : fallback;
}

// Nakitten vazgeçmek satır indirimini geri almaz. Yalnız sunucudan dönen
// indirim eşleşiyorsa ve yeni uygun satır yoksa aynı adımı geç.
export function categoryDiscountApplied(menu: DiscountMenu | null | undefined, lines: Row[], d: OpsDiscount) {
  if (!menu || !d.categoryRates?.length || d.type !== 'PERCENT') return false;
  const index = categoryIndex(menu);
  const rates = new Map(d.categoryRates.map(r => [r.categoryId, r.value]));
  let matched = false;
  for (const line of lines) {
    if (line.treat || line.paidQuantity || (line.displayTotal ?? line.total) <= 0) continue;
    const rate = categoryRate(index, rates, line, d.value);
    if (rate === null) return false;
    const applied = line.discount;
    if (!applied) {
      if (rate > 0) return false;
      continue;
    }
    if (applied.name !== d.name) continue;
    if (rate <= 0 || applied.type !== d.type || applied.value !== rate || !(applied.amount > 0) ||
        (applied.maxAmount ?? null) !== (d.maxAmount ?? null)) return false;
    matched = true;
  }
  return matched;
}

export function categoryPreview(index: ReturnType<typeof categoryIndex>, lines: Row[], spread: boolean, base: number, d: OpsDiscount) {
  const rates = new Map(d.categoryRates?.map(r => [r.categoryId, r.value]));
  const empty = { amount: 0, after: base, percent: 0, capped: false, empty: true, count: 0, unknown: false, serverOnly: false };
  let amount = 0, percent = 0, count = 0;
  for (const line of lines) {
    const gross = line.displayTotal ?? line.total;
    if (!spread && (line.treat || line.paidQuantity)) return empty;
    if (spread && (line.treat || line.discount || line.paidQuantity || gross <= 0)) continue;
    const rate = categoryRate(index, rates, line, d.value);
    if (rate === null) return { ...empty, unknown: true, serverOnly: spread && !!line.menuItemId && !index.items.has(line.menuItemId) };
    if (!rate && spread) continue;
    const row = discountPreview(gross, 'PERCENT', rate);
    // Sunucu tek bir kalemde bile sıfır kuruşu kabul etmez.
    if (row.amount <= 0) return empty;
    amount += row.amount;
    percent = Math.max(percent, row.percent);
    count++;
  }
  return { amount, after: base - amount, percent, capped: false, empty: !count, count, unknown: false, serverOnly: false };
}
