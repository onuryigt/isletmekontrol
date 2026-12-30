/** Gelir merkezinin kendi KDV oranları: "bahçede içecekler %20" (docs/sozlesme/gelir-merkezi.md). */
import type { Prisma } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import type { MenuDefs } from '../option-defs';
import { type Node, perPlace } from './center-menu';

export interface CenterTax {
  categoryId: string;
  rateBp: number;
}

export const taxMap = (rows: CenterTax[]): Record<string, number> => Object.fromEntries(rows.map((r) => [r.categoryId, r.rateBp]));

const isMap = (v: Prisma.JsonValue): v is Record<string, number> => !!v && typeof v === 'object' && !Array.isArray(v);
export const taxesOf = (value: Prisma.JsonValue): CenterTax[] =>
  isMap(value) ? Object.entries(value).map(([categoryId, rateBp]) => ({ categoryId, rateBp })).sort((a, b) => a.categoryId.localeCompare(b.categoryId)) : [];

/** Kategori → oran; altındaki kategoriler en yakın üstünün oranını alır. */
export function spreadTaxes(own: Record<string, number>, categories: Node[]): Record<string, number> {
  const parent = new Map(categories.map((c) => [c.id, c.parentId]));
  const rateOf = (id: string) => {
    const seen = new Set<string>();
    for (let at: string | null = id; at && !seen.has(at); at = parent.get(at) ?? null) {
      if (own[at] !== undefined) return own[at];
      seen.add(at);
    }
    return undefined;
  };
  return Object.fromEntries(categories.flatMap((c) => { const rate = rateOf(c.id); return rate === undefined ? [] : [[c.id, rate]]; }));
}

/**
 * Adisyonun merkezindeki oranları ürün tanımlarına yazar; seçenekler bunu devralır. Menünün (set) oranı
 * içindeki ürünlerden gelir. Merkez yoksa ya da kaldırılmışsa tanım değişmez.
 */
export async function applyCenterTaxes(tx: Tx, centerId: string | null, businessId: string, defs: MenuDefs): Promise<void> {
  if (!centerId) return;
  const center = await tx.posRevenueCenter.findFirst({ where: { id: centerId, archivedAt: null }, select: { taxRates: true } });
  const own = taxMap(taxesOf(center?.taxRates ?? null));
  if (!Object.keys(own).length) return;
  const rates = spreadTaxes(own, await tx.posMenuCategory.findMany({ where: { businessId }, select: { id: true, parentId: true } }));
  const rateOf = (itemId: string) => {
    const row = defs.rows.get(itemId);
    return row && row.kind !== 'SET' && row.menuCategoryId ? rates[row.menuCategoryId] : undefined;
  };
  for (const item of defs.items.values()) {
    item.taxRateBp = rateOf(item.id) ?? item.taxRateBp;
    for (const slot of item.slots) for (const c of slot.components) c.taxRateBp = rateOf(c.menuItemId) ?? c.taxRateBp;
  }
}

/** Kasanın menü paketindeki karşılığı, satılmayan kategorilerle aynı düzende. Şubede oran seçilmemişse alan gelmez. */
export async function centerTaxes(tx: Tx, at: { branchId: string; terminalId: string }, categories: Node[]) {
  const lists = await perPlace<Record<string, number>>(tx, at, {}, (c) => spreadTaxes(taxMap(taxesOf(c.taxRates)), categories), (c) => taxesOf(c.taxRates).length > 0);
  return lists && { terminal: lists.terminal, areas: lists.areas.map((a) => ({ areaId: a.areaId, rates: a.list })) };
}
