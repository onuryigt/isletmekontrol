/** Şube fiyat tablosunda kaydedilmemiş hücreler (docs/sozlesme/sube-fiyat-tablosu.md). */
import type { BranchMatrix, MatrixCell, MatrixItem } from '../../../lib/posMenuUstun';
import { readKurus } from '../../../lib/numberInput';

/** `price`: yazılan metin; boş metin merkez fiyatı demektir. Olmayan alan değiştirilmemiştir. */
export interface CellDraft {
  price?: string;
  available?: boolean;
}
export type Drafts = Record<string, CellDraft>;

export interface CellChange {
  itemId: string;
  branchId: string;
  price?: number | null;
  was?: number | null;
  available?: boolean;
}

export const MATRIX_PRICE_MAX = 100_000_000;
export const MATRIX_SAVE_MAX = 5000;
export const cellKey = (itemId: string, branchId: string) => `${itemId}|${branchId}`;

/** Şubeye özel fiyat; merkez fiyatı geçiyorsa null. */
export const ownPrice = (c: MatrixCell) => (c.override ? c.price : null);

/** Yazılan fiyat (kuruş); boş yazı null (merkez), okunamayan ya da sınır dışı yazı undefined. */
export function draftPrice(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const kurus = readKurus(text);
  return kurus === null || kurus < 0 || kurus > MATRIX_PRICE_MAX ? undefined : kurus;
}

/** Tablodaki değere göre gerçekten değişen hücreler ve okunamayan fiyat sayısı. */
export function matrixChanges(data: BranchMatrix | undefined, drafts: Drafts): { cells: CellChange[]; invalid: number } {
  const cells: CellChange[] = [];
  let invalid = 0;
  if (!Object.keys(drafts).length) return { cells, invalid };
  for (const item of data?.items ?? []) {
    for (const c of item.cells) {
      const d = drafts[cellKey(item.id, c.branchId)];
      if (!d) continue;
      const change: CellChange = { itemId: item.id, branchId: c.branchId };
      if (d.price !== undefined) {
        const price = draftPrice(d.price);
        if (price === undefined) invalid++;
        else if (price !== ownPrice(c)) Object.assign(change, { price, was: ownPrice(c) });
      }
      if (d.available !== undefined && d.available !== c.available) change.available = d.available;
      if ('price' in change || 'available' in change) cells.push(change);
    }
  }
  return { cells, invalid };
}

/** Bağlı fiyat listesindeki fiyatın taslağı; aynı liste birkaç sütunda geçse de tek değerdir. */
export const listKey = (listId: string, itemId: string) => `list:${listId}|${itemId}`;

export interface ListChange {
  itemId: string;
  price: number | null;
  /** Ekranda görülen liste fiyatı; listede yoksa null. */
  was: number | null;
}

/** Şubenin tamamında geçen liste. */
export const branchListOf = (data: BranchMatrix | undefined, branchId: string) => data?.lists?.find((l) => !l.currency && l.branchIds.includes(branchId))?.id;

/** Ürünün listedeki fiyatı: listenin geçtiği bölümden ya da şubeden okunur. */
export function seenListPrice(data: BranchMatrix, item: MatrixItem, listId: string): number | null {
  for (const a of data.areas ?? []) {
    if (a.listId === listId) return item.areaPrices?.find((p) => p.areaId === a.id)?.price ?? null;
  }
  const branchIds = data.lists?.find((l) => l.id === listId)?.branchIds ?? [];
  return item.cells.find((c) => branchIds.includes(c.branchId))?.listPrice ?? null;
}

/** Liste başına gerçekten değişen fiyatlar ve okunamayan fiyat sayısı. */
export function listChanges(data: BranchMatrix | undefined, drafts: Drafts): { lists: { listId: string; changes: ListChange[] }[]; invalid: number } {
  const lists: { listId: string; changes: ListChange[] }[] = [];
  let invalid = 0;
  if (!data || !Object.keys(drafts).some((k) => k.startsWith('list:'))) return { lists, invalid };
  const ids = new Set([...(data.areas ?? []).map((a) => a.listId), ...(data.lists ?? []).map((l) => l.id)]);
  for (const listId of ids) {
    const changes: ListChange[] = [];
    for (const item of data.items) {
      const text = drafts[listKey(listId, item.id)]?.price;
      if (text === undefined) continue;
      const price = draftPrice(text);
      const was = seenListPrice(data, item, listId);
      if (price === undefined) invalid++;
      else if (price !== was) changes.push({ itemId: item.id, price, was });
    }
    if (changes.length) lists.push({ listId, changes });
  }
  return { lists, invalid };
}
