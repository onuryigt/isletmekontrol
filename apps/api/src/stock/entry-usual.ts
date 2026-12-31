/**
 * Elle stok girişinde alışılmış mal: bir tedarikçiden genelde ne kadar, hangi birimle alındığı ve bir ürünün
 * depoya olağan giriş miktarı. Yalnız eldeki girişlerden hesaplanır; bir şey yazmaz.
 */
export interface EntryRow {
  /** YYYY-AA-GG */
  day: string;
  supplier: string | null;
  productId: string;
  unitId: string;
  /** Girilen birimle. */
  quantity: number;
  /** Stok birimiyle. */
  base: number;
}

/** Alışkanlık sayılmak için bakılan son teslim günü. */
export const USUAL_DAYS = 10;
const MIN_SEEN = 2;
const MIN_SHARE = 0.3;
const MAX_ITEMS = 20;
/** Miktar aralığı için en az ve en çok kayıt günü. */
const RANGE_MIN = 4;
const RANGE_MAX = 12;

export const supplierKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** Ortadaki değer; çift sayıda küçük olan. Hep gerçekten girilmiş bir miktardır. */
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)];

const group = <T,>(rows: readonly T[], key: (r: T) => string) => {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = out.get(k);
    if (list) list.push(r);
    else out.set(k, [r]);
  }
  return out;
};
const sum = (rows: readonly EntryRow[], pick: (r: EntryRow) => number) => r4(rows.reduce((s, r) => s + pick(r), 0));

/** Aynı gün parça parça girilen mal tek teslim sayılır. */
export function usualBySupplier(rows: readonly EntryRow[]) {
  const named = rows.filter((r) => r.supplier?.trim());
  return [...group(named, (r) => supplierKey(r.supplier!)).values()]
    .map((mine) => {
      const days = [...new Set(mine.map((r) => r.day))].sort().reverse().slice(0, USUAL_DAYS);
      const recent = mine.filter((r) => days.includes(r.day));
      const items = [...group(recent, (r) => r.productId)]
        .map(([productId, list]) => {
          const seen = new Set(list.map((r) => r.day)).size;
          // En sık yazılan birim; miktarın ortası yalnız o birimle girilen günlerden alınır.
          const units = [...group(list, (r) => r.unitId)].sort((a, b) => b[1].length - a[1].length || (a[1].some((r) => r.day === days[0]) ? -1 : 1));
          const [unitId, inUnit] = units[0];
          const quantity = middle([...group(inUnit, (r) => r.day).values()].map((d) => sum(d, (r) => r.quantity)));
          return { productId, seen, unitId, quantity, lastDay: list.reduce((a, r) => (r.day > a ? r.day : a), '') };
        })
        .filter((i) => i.seen >= MIN_SEEN && i.seen / days.length >= MIN_SHARE)
        .sort((a, b) => b.seen - a.seen || b.lastDay.localeCompare(a.lastDay) || a.productId.localeCompare(b.productId))
        .slice(0, MAX_ITEMS);
      return { name: mine.reduce((a, r) => (r.day > a.day ? r : a)).supplier!.trim(), deliveries: days.length, lastDay: days[0], items };
    })
    .filter((s) => s.items.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

/** Ürünün bu depoya son girişlerindeki en küçük ve en büyük günlük miktar (stok birimi). Az kayıtlı ürün dönmez. */
export function usualRanges(rows: readonly EntryRow[]) {
  return [...group(rows, (r) => r.productId)].flatMap(([productId, list]) => {
    const days = [...group(list, (r) => r.day)].sort((a, b) => b[0].localeCompare(a[0])).slice(0, RANGE_MAX);
    if (days.length < RANGE_MIN) return [];
    const totals = days.map(([, d]) => sum(d, (r) => r.base));
    return [{ productId, low: Math.min(...totals), high: Math.max(...totals), count: days.length }];
  });
}
