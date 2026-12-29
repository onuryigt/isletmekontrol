/** Şubeye özel ürün sırası (docs/sozlesme/sube-urun-sirasi.md): kategori içindeki dizilişi şube değiştirir, kategorilerin yeri değişmez. */
import type { Tx } from '../../db/prisma.service';

type Ordered = { id: string; menuCategoryId: string | null; sortOrder: number };
export type BranchItemOrder = { categoryId: string | null; itemIds: string[] };

/**
 * İşletme sırasıyla gelen ürünleri şubenin sırasına dizer. Kategorinin ürünleri kendi yerlerini (sıra
 * numaralarıyla birlikte) aralarında paylaşır; böylece öteki kategorilerin ürünleri yerinde kalır.
 * Şubenin listesinde olmayan (sonradan eklenen) ürün, işletme sırasıyla listenin sonuna gelir.
 */
export function arrange<T extends Ordered>(items: T[], orders: BranchItemOrder[]): T[] {
  if (!orders.length) return items;
  const out = [...items];
  for (const { categoryId, itemIds } of orders) {
    const slots = items.flatMap((item, at) => (item.menuCategoryId === categoryId ? [{ item, at }] : []));
    const rank = new Map(itemIds.map((id, i) => [id, i]));
    const place = ({ item }: { item: T }) => rank.get(item.id) ?? itemIds.length;
    [...slots].sort((a, b) => place(a) - place(b)).forEach(({ item }, i) => {
      out[slots[i].at] = { ...item, sortOrder: slots[i].item.sortOrder };
    });
  }
  return out;
}

export const branchOrders = (tx: Tx, branchId: string): Promise<BranchItemOrder[]> =>
  tx.posBranchItemOrder.findMany({ where: { branchId }, select: { categoryId: true, itemIds: true } });

export async function inBranchOrder<T extends Ordered>(tx: Tx, branchId: string, items: T[]): Promise<T[]> {
  return arrange(items, await branchOrders(tx, branchId));
}

/** Şubenin işletmeden ayrılan favori seçimleri. Listede olmayan üründe işletmenin seçimi geçer. */
export const branchFavorites = (tx: Tx, branchId: string): Promise<{ itemId: string; favorite: boolean }[]> =>
  tx.posBranchFavorite.findMany({ where: { branchId }, select: { itemId: true, favorite: true }, orderBy: { itemId: 'asc' } });
