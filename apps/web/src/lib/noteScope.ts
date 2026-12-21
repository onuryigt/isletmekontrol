import { t } from '../i18n';
/**
 * Hazır notun kapsamı (u-sadakat-qr 9): not yalnız seçilen ürünlerde ya da
 * seçilen kategorilerde (alt kategoriler dahil) çıkar; ikisi de boşsa her
 * üründe. Sıra sunucudan gelir (en çok kullanılanlar önde).
 */
export interface ScopedNote {
  id: string;
  text: string;
  itemIds?: string[];
  categoryIds?: string[];
}

export function isScoped(n: ScopedNote) {
  return !!(n.itemIds?.length || n.categoryIds?.length);
}

/** Kategorinin kendisi ve bütün üstleri (döngüye karşı korumalı). */
export function categoryChain(categoryId: string | null | undefined, categories: { id: string; parentId?: string | null }[]): Set<string> {
  const parent = new Map(categories.map((c) => [c.id, c.parentId ?? null]));
  const chain = new Set<string>();
  let cur = categoryId ?? null;
  while (cur && !chain.has(cur)) {
    chain.add(cur);
    cur = parent.get(cur) ?? null;
  }
  return chain;
}

/**
 * Bir ürün için görünen notlar. Ürün bilinmiyorsa (adisyon geneli notu,
 * katalogda bulunmayan satır) yalnız kapsamsız notlar.
 */
export function notesForItem<T extends ScopedNote>(notes: T[], item: { id: string; categoryId?: string | null } | null | undefined, categories: { id: string; parentId?: string | null }[]): T[] {
  if (!item) return notes.filter((n) => !isScoped(n));
  const chain = categoryChain(item.categoryId, categories);
  return notes.filter((n) => !isScoped(n) || !!n.itemIds?.includes(item.id) || !!n.categoryIds?.some((c) => chain.has(c)));
}

/**
 * Ürün kimliğiyle görünen notlar (satış ekranı ve paket sipariş formu ortak):
 * kimlik yoksa ya da üründe bulunamazsa yalnız kapsamsız notlar.
 */
export function notesForMenuItem<T extends ScopedNote>(
  notes: T[],
  items: { id: string; categoryId?: string | null }[],
  categories: { id: string; parentId?: string | null }[],
  menuItemId: string | null | undefined,
): T[] {
  return notesForItem(notes, menuItemId ? items.find((i) => i.id === menuItemId) ?? null : null, categories);
}

/** Panelde kapsamın kısa anlatımı. */
export function scopeText(n: ScopedNote, names: { items: Map<string, string>; categories: Map<string, string> }) {
  if (!isScoped(n)) return t('Her üründe');
  const parts = [
    ...(n.categoryIds ?? []).map((id) => names.categories.get(id) ?? t('Silinmiş kategori')),
    ...(n.itemIds ?? []).map((id) => names.items.get(id) ?? t('Silinmiş ürün')),
  ];
  const head = parts.slice(0, 3).join(', ');
  return t('Yalnız: {liste}', { liste: head + (parts.length > 3 ? ` +${parts.length - 3}` : '') });
}
