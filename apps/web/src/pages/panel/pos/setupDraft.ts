/** Kurulum taslağındaki ürün adları: sunucunun katalogda kullandığı anahtarla aynı karşılaştırma. */
export type Draft = { name: string; category: string; price: number | null; description: string };

const NAME_MAX = 120;
export const keyOf = (s: string) => s.normalize('NFC').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');

/**
 * Menülerde aynı ad birden çok bölümde geçer (pizza ve patates "Cheddar &
 * Parmesan"). Katalogda ad tek olduğu için sonrakinin adına kategorisi eklenir;
 * birebir aynı satır bir kez kalır. Aynı kategoride farklı fiyatla geçen ad
 * (boy farkı olabilir) olduğu gibi kalır, kararı kişi verir.
 */
export function prepareDraft(list: Draft[]) {
  const items: Draft[] = [];
  const renamed: string[] = [];
  let repeated = 0;
  const seen = new Map<string, Draft[]>();
  // Eklenen ad, listede sonra gelen bir adı da kapmasın.
  const names = new Set(list.map(i => keyOf(i.name)));
  for (const item of list) {
    const key = keyOf(item.name);
    const same = key ? seen.get(key) ?? [] : [];
    if (same.some(o => keyOf(o.category) === keyOf(item.category) && o.price === item.price && o.description.trim() === item.description.trim())) {
      repeated++;
      continue;
    }
    if (key) seen.set(key, [...same, item]);
    const category = item.category.trim();
    const name = `${item.name.trim()} (${category})`;
    if (same.length && category && !same.some(o => keyOf(o.category) === keyOf(category)) && name.length <= NAME_MAX && !names.has(keyOf(name))) {
      names.add(keyOf(name));
      renamed.push(name);
      items.push({ ...item, name });
    } else items.push(item);
  }
  return { items, renamed, repeated };
}
