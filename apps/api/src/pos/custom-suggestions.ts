import { customItemKey } from './custom-item';

/** Bu kadar satışta ve bu kadar ayrı günde elle yazılan ürün tek seferlik değildir. */
const MIN_SALES = 5, MIN_DAYS = 3, MOST = 10;

/** Bir günde aynı ad, fiyat ve KDV ile yazılan satışlar. */
export interface CustomDay { key: string; name: string; day: string; price: number; taxRateBp: number | null; sales: number }
export interface CustomSuggestion {
  name: string; sales: number; days: number; lastDay: string;
  /** Satışların çoğunda yazılan fiyat (her seferinde değişiyorsa boş) ve en çok yazılan KDV; `minPrice`, `maxPrice` arada yazılanlar. */
  price: number | null; minPrice: number; maxPrice: number; taxRateBp: number | null;
  /** Menüde bu adla ürün varsa kimliği: eklenmez, kasada menüden seçilmelidir. */
  itemId: string | null;
}

const words = (key: string) => key.slice(key.lastIndexOf(':') + 1).split(' ').filter(Boolean);
/** Birkaç harfi düzeltilmiş ya da sözcüğü eklenip çıkarılmış ad. */
function alike(a: string, b: string): boolean {
  const x = words(a), y = words(b), [few, many] = x.length <= y.length ? [x, y] : [y, x];
  if (few.length && few.every((w) => many.includes(w))) return true;
  const p = x.join(''), q = y.join('');
  let row = Array.from({ length: q.length + 1 }, (_, i) => i);
  for (let i = 1; i <= p.length; i++) row = row.reduce<number[]>((next, up, j) => { next.push(j ? Math.min(up + 1, next[j - 1] + 1, row[j - 1] + (p[i - 1] === q[j - 1] ? 0 : 1)) : i); return next; }, []);
  return row[q.length] <= Math.max(1, Math.floor(Math.max(p.length, q.length) / 5));
}

/** Saf hesap. Menüdeki ürünün yalnız açıldıktan sonra elle yazılan satışı sayılır: ekleyince öneri düşer. */
export function customSuggestions(rows: CustomDay[], menu: { id: string; name: string; createdDay: string }[]): CustomSuggestion[] {
  const items = new Map(menu.map((i) => [customItemKey(i.name), i]));
  const groups = new Map<string, CustomDay[]>();
  // Adı düzeltilerek eklenen ürün de önceki elle yazılan satışları düşürür; yalnız bu sürede eklenen ürünlere bakılır.
  const first = rows.reduce((d, r) => (r.day < d ? r.day : d), '9999'), added = [...items].filter(([, i]) => i.createdDay >= first);
  const near = new Map([...new Set(rows.map((r) => r.key))].map((key) => [key, added.filter(([k]) => alike(key, k)).map(([, i]) => i).sort((a, b) => b.createdDay.localeCompare(a.createdDay))[0]]));
  for (const r of rows) {
    const item = items.get(r.key) ?? near.get(r.key);
    if (item && r.day <= item.createdDay) continue;
    const list = groups.get(r.key);
    if (list) list.push(r); else groups.set(r.key, [r]);
  }
  const most = <T>(list: CustomDay[], of: (r: CustomDay) => T) => {
    const n = new Map<T, number>();
    for (const r of list) n.set(of(r), (n.get(of(r)) ?? 0) + r.sales);
    return [...n].reduce((a, b) => (b[1] > a[1] ? b : a));
  };
  return [...groups].flatMap(([key, unsorted]) => {
    const list = unsorted.sort((a, b) => b.day.localeCompare(a.day));
    const sales = list.reduce((n, r) => n + r.sales, 0), days = new Set(list.map((r) => r.day)).size;
    if (sales < MIN_SALES || days < MIN_DAYS) return [];
    const prices = list.map((r) => r.price), [price, times] = most(list, (r) => r.price);
    return [{ name: list[0].name, sales, days, lastDay: list[0].day, price: times * 2 > sales ? price : null, minPrice: Math.min(...prices), maxPrice: Math.max(...prices), taxRateBp: most(list, (r) => r.taxRateBp)[0], itemId: items.get(key)?.id ?? null }];
  }).sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name, 'tr')).slice(0, MOST);
}
