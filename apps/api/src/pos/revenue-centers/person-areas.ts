import type { Tx } from '../../db/prisma.service';

/**
 * Kişinin bu cihazda çalıştığı bölümler; boş liste kısıt yok demektir.
 * Kişi şubede bir gelir merkezine bağlıysa yalnız o merkezlerin bölümleri açıktır; cihaz da
 * bölümlere ayrılmışsa ikisinin ortağı, ortak yoksa kişinin kendi bölümleri geçer.
 * Merkezin bölümü yoksa kişi salonsuz kalmaz. Dış programın adisyonunda (cihaz yok) kural yoktur.
 */
export async function openAreas(tx: Tx, who: { branchId: string; terminalId: string | null; membershipId: string }, terminalAreaIds: string[]): Promise<{ ids: string[]; mine: boolean }> {
  const device = { ids: terminalAreaIds, mine: false };
  if (!who.terminalId) return { ids: [], mine: false };
  const centers = await tx.posRevenueCenter.findMany({ where: { branchId: who.branchId, archivedAt: null, memberIds: { has: who.membershipId } }, select: { id: true } });
  if (!centers.length) return device;
  const own = (await tx.posArea.findMany({ where: { branchId: who.branchId, archivedAt: null, revenueCenterId: { in: centers.map((c) => c.id) } }, select: { id: true } })).map((a) => a.id);
  if (!own.length) return device;
  const both = own.filter((id) => terminalAreaIds.includes(id));
  return { ids: both.length ? both : own, mine: true };
}
