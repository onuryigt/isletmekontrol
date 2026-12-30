/** Gelir merkezine özel menü ve döviz: merkezin satmadığı kategoriler, almadığı dövizler (docs/sozlesme/gelir-merkezi.md). */
import { BadRequestException } from '@nestjs/common';
import type { PosRevenueCenter } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';

export type Node = { id: string; parentId: string | null };

/** Kapatılan kategoriler ve bütün altındakiler; menü ikiden çok seviyeli olabilir. */
function withChildren(hidden: string[], categories: Node[]) {
  const parent = new Map(categories.map((c) => [c.id, c.parentId]));
  const closed = (id: string) => {
    const seen = new Set<string>();
    for (let at: string | null = id; at && !seen.has(at); at = parent.get(at) ?? null) {
      if (hidden.includes(at)) return true;
      seen.add(at);
    }
    return false;
  };
  return categories.filter((c) => closed(c.id)).map((c) => c.id).sort();
}

/**
 * Kasanın menü paketindeki karşılığı: masasız satışta ve merkezi olmayan bölümde cihazın listesi (`terminal`),
 * merkezi olan bölümde o merkezinki geçer. Şubede kapatılmış kategori yoksa alan hiç gelmez.
 */
export async function centerMenus(tx: Tx, at: { branchId: string; terminalId: string }, categories: { id: string; parentId: string | null }[]) {
  const lists = await perPlace(tx, at, [], (c) => withChildren(c.hiddenCategoryIds, categories), (c) => c.hiddenCategoryIds.length > 0);
  return lists && { terminal: lists.terminal, areas: lists.areas.map((a) => ({ areaId: a.areaId, categoryIds: a.list })) };
}

/** Alınmayan dövizler, menüyle aynı düzende: merkezi olan bölümde o merkezinki, değilse cihazınki geçer. */
export async function centerCurrencies(tx: Tx, at: { branchId: string; terminalId: string }) {
  const lists = await perPlace(tx, at, [], (c) => c.closedCurrencies, (c) => c.closedCurrencies.length > 0);
  return lists && { terminal: lists.terminal, areas: lists.areas.map((a) => ({ areaId: a.areaId, codes: a.list })) };
}

/** Şubede hiçbir merkezde kısıt yoksa boş döner; kasa paketi değişmez. */
export async function perPlace<T>(tx: Tx, at: { branchId: string; terminalId: string }, empty: T, listOf: (c: PosRevenueCenter) => T, limited: (c: PosRevenueCenter) => boolean) {
  const centers = await tx.posRevenueCenter.findMany({ where: { branchId: at.branchId, archivedAt: null } });
  if (!centers.some(limited)) return undefined;
  const lists = new Map(centers.map((c) => [c.id, listOf(c)]));
  const [terminal, areas] = await Promise.all([
    tx.posTerminal.findUnique({ where: { id: at.terminalId }, select: { revenueCenterId: true } }),
    tx.posArea.findMany({ where: { branchId: at.branchId, archivedAt: null, revenueCenterId: { in: centers.map((c) => c.id) } }, orderBy: { id: 'asc' }, select: { id: true, revenueCenterId: true } }),
  ]);
  return { terminal: lists.get(terminal?.revenueCenterId ?? '') ?? empty, areas: areas.map((a) => ({ areaId: a.id, list: lists.get(a.revenueCenterId!)! })) };
}

/** Adisyonun merkezinde bu döviz alınmıyorsa merkezin adı. */
export async function centerClosedTo(tx: Tx, centerId: string | null, code: string): Promise<string | null> {
  if (!centerId) return null;
  const center = await tx.posRevenueCenter.findFirst({ where: { id: centerId, archivedAt: null, closedCurrencies: { has: code } }, select: { name: true } });
  return center?.name ?? null;
}

/** Personelin eklediği ürün, adisyonun merkezinde satılmıyorsa reddedilir. Adisyondaki kalemler masa değişse de kalır. */
export async function assertCenterSells(tx: Tx, centerId: string | null, item: { id: string; name: string; menuCategoryId: string | null }) {
  if (!centerId || !item.menuCategoryId) return;
  const center = await tx.posRevenueCenter.findFirst({ where: { id: centerId, archivedAt: null }, select: { name: true, hiddenCategoryIds: true } });
  if (!center?.hiddenCategoryIds.length) return;
  const own = await tx.posMenuCategory.findUnique({ where: { id: item.menuCategoryId }, select: { businessId: true } });
  if (!own) return;
  const categories = await tx.posMenuCategory.findMany({ where: { businessId: own.businessId }, select: { id: true, parentId: true } });
  if (!withChildren(center.hiddenCategoryIds, categories).includes(item.menuCategoryId)) return;
  throw new BadRequestException({ statusCode: 400, code: 'POS_ITEM_CENTER', menuItemId: item.id, message: tmsg('{name}, {merkez} satış yerinde satılmıyor.', { name: item.name, merkez: center.name }) });
}
