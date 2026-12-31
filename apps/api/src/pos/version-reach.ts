/**
 * Yayınlanan fiyat versiyonunun kasalara ulaşma durumu. Yayın tek veritabanı
 * işlemidir (ara yüzde yoktur); bekleyen kısım kasaların yeni paketi almasıdır.
 */
import type { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { canSell, TERMINAL_ROLES } from './settings';

/** Kasanın paketi bu kadar süredir çekilmediyse "çevrimdışı olabilir" diye ayrılır. */
export const TERMINAL_STALE_MS = 15 * 60_000;
/** Satış paketini yalnız satış yapan cihaz çeker; kiosk fiyatı her açılışta sunucudan okur, mutfak ekranı hiç göstermez. */
export const SELLING_TERMINAL: Prisma.PosTerminalWhereInput = {
  revokedAt: null, pairedAt: { not: null },
  OR: [{ profileId: null }, { profile: { is: { OR: [{ archivedAt: { not: null } }, { role: { notIn: TERMINAL_ROLES.filter((r) => !canSell(r)) } }] } } }],
};

/** Kasanın versiyona göre durumu. */
export function reachState(t: { catalogFetchedAt: Date | null; lastSeenAt: Date | null }, publishedAt: Date, now: Date): 'REACHED' | 'WAITING' | 'OFFLINE' {
  if (t.catalogFetchedAt && t.catalogFetchedAt.getTime() >= publishedAt.getTime()) return 'REACHED';
  const seen = Math.max(t.catalogFetchedAt?.getTime() ?? 0, t.lastSeenAt?.getTime() ?? 0);
  return now.getTime() - seen > TERMINAL_STALE_MS ? 'OFFLINE' : 'WAITING';
}

/** Listede yalnız yakın zamanda yayınlananların ulaşması yazılır; eskisinin yerini yeni versiyonlar almıştır. */
export const REACH_LIST_DAYS = 7;

export interface ReachCount {
  reached: number;
  /** Açık olup yeni fiyatları henüz almamış kasa: sayfa bunlar bitene kadar yenilenir. */
  waiting: number;
  total: number;
}

/** Versiyon başına kaç kasanın yeni fiyatları aldığı. Merkez fiyatı bütün şubeleri, şube kalemi yalnız o şubeyi etkiler. */
export async function reachCounts(tx: Tx, businessId: string, versions: { id: string; status: string; publishedAt: Date | null }[], now: Date): Promise<Map<string, ReachCount>> {
  const since = now.getTime() - REACH_LIST_DAYS * 86_400_000;
  const recent = versions.filter((v) => v.status === 'PUBLISHED' && v.publishedAt && v.publishedAt.getTime() >= since);
  if (!recent.length) return new Map();
  const open = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true } });
  const [touched, terminals] = await Promise.all([
    tx.posPriceVersionItem.groupBy({ by: ['versionId', 'branchId'], where: { versionId: { in: recent.map((v) => v.id) } } }),
    tx.posTerminal.findMany({
      where: { branchId: { in: open.map((b) => b.id) }, ...SELLING_TERMINAL },
      select: { branchId: true, catalogFetchedAt: true, lastSeenAt: true },
    }),
  ]);
  return new Map(
    recent.map((v) => {
      const branches = new Set(touched.filter((x) => x.versionId === v.id).map((x) => x.branchId));
      const states = terminals.filter((x) => branches.has(null) || branches.has(x.branchId)).map((x) => reachState(x, v.publishedAt!, now));
      const count = (s: string) => states.filter((x) => x === s).length;
      return [v.id, { reached: count('REACHED'), waiting: count('WAITING'), total: states.length }];
    }),
  );
}
