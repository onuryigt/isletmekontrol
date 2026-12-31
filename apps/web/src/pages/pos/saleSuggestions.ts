import type { SaleItem } from '../../lib/pos';
import { type branchClock, outsideHours } from './saleHours';

const MAX = 3;

/** Seçili kalemin yanında önerilen, şu an satılabilen ve adisyonda olmayan ürünler; panelde yazıldığı sırayla. */
export function saleSuggestions(item: SaleItem | undefined, items: ReadonlyMap<string, SaleItem>, inTicket: ReadonlyMap<string, number>,
  clock: ReturnType<typeof branchClock>, hidden?: ReadonlySet<string>): SaleItem[] {
  return (item?.suggestedItemIds ?? []).flatMap(id => {
    const row = items.get(id);
    return row && !inTicket.has(id) && !row.soldOut && !row.centerClosed && !row.isPackage && !(row.categoryId && hidden?.has(row.categoryId)) &&
      !outsideHours(row.saleWindow, clock) ? [row] : [];
  }).slice(0, MAX);
}
