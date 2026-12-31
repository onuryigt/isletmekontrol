import { searchKey } from '../../../lib/searchKey';

/** Bundan kısa sözcükte tek harf fark başka bir ürün demektir ("ezme", "et"). */
const NEAR_LETTERS = 4;
const words = (text: string) => searchKey(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Harf eklenmesi, düşmesi, değişmesi ve yan yana iki harfin yer değiştirmesi birer hatadır. */
function mistakes(a: string, b: string): number {
  let old: number[] = [], last = Array.from({ length: b.length + 1 }, (_, n) => n);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], old[j - 2] + 1);
    }
    [old, last] = [last, row];
  }
  return last[b.length];
}
/** "-siz" ile "-li" karşıt anlamdadır: "glutensiz" yazan misafire yakın diye glutenli ürün gösterilmez. */
const WITHOUT = /.s[iu]z/, WITH = /^(.{2,})l[iu](?:d[iu]r|d[iu]|y?s[ae]|k)?$/;
function opposite(typed: string, word: string): boolean {
  if (WITHOUT.test(typed) !== WITHOUT.test(word)) return WITHOUT.test(typed) || WITH.test(typed);
  // Ek yarım ya da hatalı yazılmış olabilir ("glutensi", "glutensz"): kökten sonra "s" geliyorsa "-li" değildir.
  const stem = WITH.exec(word)?.[1];
  return !!stem && !WITHOUT.test(word) && !WITH.test(typed) && typed.slice(stem.length - 1).includes('s');
}
/** Yazılan sözcük, ek almış ya da yarım bırakılmış olabilir: üründeki sözcüğün başıyla kıyaslanır. */
function near(typed: string, word: string): boolean {
  if (typed === word) return true;
  if (typed.length < NEAR_LETTERS || word.length < NEAR_LETTERS - 1 || typed[0] !== word[0] || opposite(typed, word)) return false;
  const allowed = typed.length >= 8 ? 2 : 1;
  for (let cut = typed.length - allowed; cut <= typed.length + allowed; cut++) {
    if (cut <= word.length && cut >= NEAR_LETTERS - 1 && mistakes(typed, word.slice(0, cut)) <= allowed) return true;
  }
  return false;
}

/**
 * Misafirin menü araması: sözcükler her sırada, adda ve kategoride herhangi bir yerde, açıklamada sözcük
 * başında aranır; adında geçen ürün önce gelir. Hiçbiri tutmazsa yazım hatası hoş görülür (`near`).
 */
export function guestFind<T>(items: T[], text: (i: T) => string, detail: (i: T) => string, search: string): { items: T[]; near: boolean } {
  const typed = words(search);
  if (!typed.length) return { items, near: false };
  const rows = items.map(item => ({ item, text: searchKey(text(item)), detail: words(detail(item)) }));
  const pick = (test: (word: string, row: (typeof rows)[number], named: boolean) => boolean) => {
    const named = rows.filter(r => typed.every(w => test(w, r, true)));
    return [...named, ...rows.filter(r => !named.includes(r) && typed.every(w => test(w, r, true) || test(w, r, false)))].map(r => r.item);
  };
  const exact = pick((w, r, named) => (named ? r.text.includes(w) : r.detail.some(d => d.startsWith(w))));
  if (exact.length) return { items: exact, near: false };
  const close = pick((w, r, named) => (named ? r.text.includes(w) || words(r.text).some(x => near(w, x)) : r.detail.some(d => d.startsWith(w) || near(w, d))));
  return { items: close, near: close.length > 0 };
}
