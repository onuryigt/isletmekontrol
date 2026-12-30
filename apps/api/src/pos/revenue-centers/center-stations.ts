/** Gelir merkezinin kendi hazırlık yerleri: "bahçede Bar yerine Bahçe barı" (docs/sozlesme/gelir-merkezi.md). */
import type { Prisma } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';

export interface StationSwap {
  from: string;
  to: string;
}

export const swapMap = (rows: StationSwap[]): Record<string, string> => Object.fromEntries(rows.map((r) => [r.from, r.to]));

const isMap = (v: Prisma.JsonValue): v is Record<string, string> => !!v && typeof v === 'object' && !Array.isArray(v);
export const swapsOf = (value: Prisma.JsonValue): StationSwap[] =>
  isMap(value) ? Object.entries(value).map(([from, to]) => ({ from, to })).sort((a, b) => a.from.localeCompare(b.from)) : [];

/** Adisyonun merkezindeki karşılıklar; merkez yoksa ya da kaldırılmışsa boş. */
export async function centerStations(tx: Tx, centerId: string | null): Promise<Record<string, string>> {
  if (!centerId) return {};
  const center = await tx.posRevenueCenter.findFirst({ where: { id: centerId, archivedAt: null }, select: { stationSwaps: true } });
  return center ? swapMap(swapsOf(center.stationSwaps)) : {};
}

/**
 * Kesintide kasanın bakacağı düzen. Bölümünün merkezi olan masa `tables` içindedir; öteki masalarda ve
 * masasız satışta cihazın merkezi (`terminal`) geçer. Şubede karşılık seçilmemişse boş döner, paket değişmez.
 */
export async function centerRoutes<T>(tx: Tx, at: { branchId: string; terminalId: string }, routeOf: (swaps: Record<string, string>) => T) {
  const centers = await tx.posRevenueCenter.findMany({ where: { branchId: at.branchId, archivedAt: null }, orderBy: { id: 'asc' }, select: { id: true, stationSwaps: true } });
  const swapping = new Map(centers.map((c) => [c.id, swapsOf(c.stationSwaps)] as const).filter(([, s]) => s.length));
  if (!swapping.size) return undefined;
  const live = new Set(centers.map((c) => c.id));
  const [terminal, tables] = await Promise.all([
    tx.posTerminal.findUnique({ where: { id: at.terminalId }, select: { revenueCenterId: true } }),
    tx.posTable.findMany({ where: { branchId: at.branchId, archivedAt: null, area: { archivedAt: null, revenueCenterId: { not: null } } }, orderBy: { id: 'asc' }, select: { id: true, area: { select: { revenueCenterId: true } } } }),
  ]);
  const key = (id: string | null | undefined) => (id && swapping.has(id) ? id : null);
  return {
    terminal: key(terminal?.revenueCenterId),
    tables: Object.fromEntries(tables.filter((x) => live.has(x.area.revenueCenterId!)).map((x) => [x.id, key(x.area.revenueCenterId)])),
    routes: Object.fromEntries([...swapping].map(([id, swaps]) => [id, routeOf(swapMap(swaps))])),
  };
}
