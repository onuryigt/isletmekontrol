/** Şube fiyat tablosunda kaydedilmemiş hücreler (docs/sozlesme/sube-fiyat-tablosu.md). */
import type { BranchMatrix, MatrixCell } from '../../../lib/posMenuUstun';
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
