/**
 * Hazır stok listeleri ve kademeli stok grubu.
 * Sözleşme: docs/sozlesme/hazir-stok-listeleri.md
 */
import { type NamedItem, stockQs } from './stock';
import { useAccountListQuery } from './queries';

export interface ProductListSummary {
  id: string;
  name: string;
  note: string | null;
  productCount: number;
  archived: boolean;
  updatedByName: string | null;
  updatedAt: string;
}

export interface ProductLists {
  canManage: boolean;
  maxLines: number;
  items: ProductListSummary[];
}

export interface ProductListLine {
  productId: string;
  productName: string;
  productCode: string;
  unitId: string;
  unit: string;
  /** Önerilen miktar; boşsa kişi yazar. */
  quantity: number | null;
  stockUnit: string;
  requestable: boolean;
  /** Seçili depodaki miktar; görülemiyorsa null (sıfır değil). */
  onHand: number | null;
}

export interface ProductListDetail {
  id: string;
  businessId: string;
  name: string;
  note: string | null;
  archived: boolean;
  canManage: boolean;
  lines: ProductListLine[];
  hiddenProducts: { productId: string; productName: string }[];
}

export const PRODUCT_LIST_INVALIDATE = ['stock-product-lists', 'stock-product-list'];
export const productListPath = (id: string, warehouseId?: string) => `/stock/product-lists/${id}${stockQs({ warehouseId })}`;

/** İşletmenin listeleri. Eski sunucu 404 döner; o zaman hiçbir şey gösterilmez. */
export const useProductLists = (businessId: string | undefined, includeArchived = false) =>
  useAccountListQuery<ProductLists>('stock-product-lists', `/stock/product-lists${stockQs({ businessId, includeArchived })}`, !!businessId);

// ---------------------------------------------------------------------------
// Kademeli stok grubu
// ---------------------------------------------------------------------------

type Group = { id: string; parentId?: string | null };

/**
 * Grupları üstün hemen ardından altları gelecek sırada, basamağıyla verir (1 en üst).
 * Kardeşler gelen sırayı korur; üstü listede olmayan grup en üstte durur.
 */
export function groupTree<T extends Group>(items: readonly T[]): (T & { level: number })[] {
  const ids = new Set(items.map((i) => i.id));
  const out: (T & { level: number })[] = [];
  const walk = (parent: string | null, level: number) => {
    for (const i of items) {
      const up = i.parentId && ids.has(i.parentId) ? i.parentId : null;
      if (up !== parent) continue;
      out.push({ ...i, level });
      walk(i.id, level + 1);
    }
  };
  walk(null, 1);
  // Döngü sunucuda engellidir; yine de bir kayıt kaybolmasın.
  return out.length === items.length ? out : items.map((i) => ({ ...i, level: 1 }));
}

/** Grubun kendisi ve altındaki bütün gruplar. */
export function groupWithChildren(items: readonly Group[], id: string): Set<string> {
  const out = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const i of items) {
      if (i.parentId && out.has(i.parentId) && !out.has(i.id)) {
        out.add(i.id);
        grew = true;
      }
    }
  }
  return out;
}

/** Üst grup olabilecekler: kendisi, altındakiler ve basamak sınırını aşacaklar hariç. */
export function parentOptions(items: readonly NamedItem[], item: NamedItem | null, maxDepth: number) {
  const open = items.filter((i) => !i.archived);
  const tree = groupTree(open);
  const own = item ? groupWithChildren(open, item.id) : new Set<string>();
  const top = tree.find((i) => i.id === item?.id)?.level ?? 1;
  const height = Math.max(1, ...tree.filter((i) => own.has(i.id)).map((i) => i.level - top + 1));
  return tree.filter((i) => !own.has(i.id) && i.level + height <= maxDepth);
}

/** Aynı üstün altındaki iki komşu grubun yerini değiştirir; kenardaysa null. */
export function moveSibling(items: readonly Group[], id: string, by: -1 | 1): string[] | null {
  const ids = items.map((i) => i.id);
  const known = new Set(ids);
  const parentOf = (i: Group) => (i.parentId && known.has(i.parentId) ? i.parentId : null);
  const self = items.find((i) => i.id === id);
  if (!self) return null;
  const siblings = items.filter((i) => parentOf(i) === parentOf(self)).map((i) => i.id);
  const other = siblings[siblings.indexOf(id) + by];
  if (!other) return null;
  const a = ids.indexOf(id);
  const b = ids.indexOf(other);
  [ids[a], ids[b]] = [ids[b], ids[a]];
  return ids;
}

/** Açılır listede basamak girintisi (sağdan sola dillerde de doğru yönde). */
export const groupIndent = (level: number) => ({ paddingInlineStart: `${16 + (level - 1) * 16}px` });
