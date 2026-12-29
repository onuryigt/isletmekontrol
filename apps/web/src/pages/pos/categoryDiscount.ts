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

export function categoryPreview(index: ReturnType<typeof categoryIndex>, lines: Row[], spread: boolean, base: number, d: OpsDiscount) {
  const rates = new Map(d.categoryRates?.map(r => [r.categoryId, r.value]));
  const empty = { amount: 0, after: base, percent: 0, capped: false, empty: true, count: 0, unknown: false, serverOnly: false };
  let amount = 0, percent = 0, count = 0;
  for (const line of lines) {
    const gross = line.displayTotal ?? line.total;
    if (!spread && (line.treat || line.paidQuantity)) return empty;
    if (spread && (line.treat || line.discount || line.paidQuantity || gross <= 0)) continue;
    if (line.menuItemId && !index.items.has(line.menuItemId)) return { ...empty, unknown: true, serverOnly: spread };
    let id = line.menuItemId && index.items.get(line.menuItemId);
    const visited = new Set<string>();
    while (id && !rates.has(id)) {
      if (visited.has(id) || !index.parents.has(id)) return { ...empty, unknown: true };
      visited.add(id);
      id = index.parents.get(id);
    }
    const rate = id ? rates.get(id)! : d.value;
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
