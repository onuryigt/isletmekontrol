/** Adlı fiyat listelerinin satış tarafı (docs/sozlesme/fiyat-listeleri.md). */
import type { Tx } from '../../db/prisma.service';

type Price = { target: string; price: number };

/** Şubeye ve (masadaki adisyonda) masanın bölümüne bağlı listelerin fiyatları. */
export async function listPrices(tx: Tx, branchId: string, tableId?: string | null): Promise<{ branch: Price[]; area: Price[] }> {
  const links = await tx.posPriceListLink.findMany({ where: { branchId }, select: { listId: true, areaId: true } });
  if (!links.length) return { branch: [], area: [] };
  const areaId = tableId && links.some((l) => l.areaId) ? (await tx.posTable.findFirst({ where: { id: tableId, branchId }, select: { areaId: true } }))?.areaId : null;
  const branch = links.find((l) => !l.areaId)?.listId, area = areaId ? links.find((l) => l.areaId === areaId)?.listId : undefined;
  const ids = [branch, area].filter((x): x is string => !!x);
  const rows = ids.length ? await tx.posPriceListPrice.findMany({ where: { listId: { in: ids } }, select: { listId: true, target: true, price: true } }) : [];
  const of = (id?: string) => rows.filter((r) => r.listId === id);
  return { branch: of(branch), area: of(area) };
}

/** Şubeye bağlı listede fiyatı olan ürünler: etiket, terazi, basılı menü ve tanıtım ekranı kasayla aynı fiyatı yazar. */
export async function branchListPrices(tx: Tx, branchId: string | null): Promise<Map<string, number>> {
  const { branch } = branchId ? await listPrices(tx, branchId) : { branch: [] };
  return new Map(branch.flatMap((r) => (r.target.startsWith('item:') ? [[r.target.slice(5), r.price] as const] : [])));
}

/** Satış paketi: bölümlere bağlı listeler ve yalnız ayrı fiyatlı hedefleri. */
export async function areaPrices(tx: Tx, branchId: string) {
  const links = await tx.posPriceListLink.findMany({ where: { branchId, areaId: { not: null } }, select: { listId: true, areaId: true }, orderBy: { areaId: 'asc' } });
  if (!links.length) return [];
  const lists = await tx.posPriceList.findMany({ where: { id: { in: links.map((l) => l.listId) } }, select: { id: true, name: true, prices: { select: { target: true, price: true }, orderBy: { target: 'asc' } } }, orderBy: { id: 'asc' } });
  return lists.map((l) => ({ name: l.name, areaIds: links.filter((k) => k.listId === l.id).map((k) => k.areaId!), prices: l.prices }));
}
