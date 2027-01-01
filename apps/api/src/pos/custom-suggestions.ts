import { customItemKey } from './custom-item';

/** Bu kadar satışta ve bu kadar ayrı günde elle yazılan ürün tek seferlik değildir. */
const MIN_SALES = 5, MIN_DAYS = 3, MOST = 10;

/** Bir günde aynı ad, fiyat ve KDV ile yazılan satışlar. */
export interface CustomDay { key: string; name: string; day: string; price: number; taxRateBp: number | null; sales: number }
export interface CustomSuggestion {
  name: string; sales: number; days: number; lastDay: string;
  /** En çok yazılan fiyat ve KDV; `minPrice`, `maxPrice` arada yazılanlar. */
  price: number; minPrice: number; maxPrice: number; taxRateBp: number | null;
  /** Menüde bu adla ürün varsa kimliği: eklenmez, kasada menüden seçilmelidir. */
  itemId: string | null;
}

/** Saf hesap. Menüdeki ürünün yalnız açıldıktan sonra elle yazılan satışı sayılır: ekleyince öneri düşer. */
export function customSuggestions(rows: CustomDay[], menu: { id: string; name: string; createdDay: string }[]): CustomSuggestion[] {
  const items = new Map(menu.map((i) => [customItemKey(i.name), i]));
  const groups = new Map<string, CustomDay[]>();
  for (const r of rows) {
    const item = items.get(r.key);
    if (item && r.day <= item.createdDay) continue;
    const list = groups.get(r.key);
    if (list) list.push(r); else groups.set(r.key, [r]);
  }
  const most = <T>(list: CustomDay[], of: (r: CustomDay) => T) => {
    const n = new Map<T, number>();
    for (const r of list) n.set(of(r), (n.get(of(r)) ?? 0) + r.sales);
    return [...n].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  };
  return [...groups].flatMap(([key, unsorted]) => {
    const list = unsorted.sort((a, b) => b.day.localeCompare(a.day));
    const sales = list.reduce((n, r) => n + r.sales, 0), days = new Set(list.map((r) => r.day)).size;
    if (sales < MIN_SALES || days < MIN_DAYS) return [];
    const prices = list.map((r) => r.price);
    return [{ name: list[0].name, sales, days, lastDay: list[0].day, price: most(list, (r) => r.price), minPrice: Math.min(...prices), maxPrice: Math.max(...prices), taxRateBp: most(list, (r) => r.taxRateBp), itemId: items.get(key)?.id ?? null }];
  }).sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name, 'tr')).slice(0, MOST);
}
