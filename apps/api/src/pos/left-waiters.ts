import type { Tx } from '../db/prisma.service';

const LOOK_BACK_MS = 36 * 3_600_000;
type Open = { id: string; waiterMembershipId: string | null; openedByMembershipId: string | null; openedAt: Date };

/**
 * Mesaiden çıkmış ama üstünde açık adisyon kalmış garsonlar. Son mesai kaydına bakılır: açık kayıt ya da
 * sistemin kapattığı (çıkışı unutulmuş) kayıt çıkış sayılmaz. Çıkıştan sonra adisyon açan ya da
 * ürün giren kişi çalışıyordur; masasına başkasının girdiği sipariş sayılmaz.
 */
export async function leftWaiters(tx: Tx, accountId: string, tickets: Open[], now: Date): Promise<{ membershipId: string; at: Date }[]> {
  const ids = [...new Set(tickets.flatMap((t) => t.waiterMembershipId ?? []))];
  if (!ids.length) return [];
  const records = await tx.attendanceRecord.findMany({
    where: { accountId, membershipId: { in: ids }, clockInAt: { gte: new Date(now.getTime() - LOOK_BACK_MS) } },
    select: { membershipId: true, clockOutAt: true, clockOutMissing: true }, orderBy: { clockInAt: 'desc' },
  });
  const last = new Map<string, (typeof records)[number]>();
  for (const r of records) if (!last.has(r.membershipId)) last.set(r.membershipId, r);
  const gone = [...last.values()].flatMap((r) => (r.clockOutAt && !r.clockOutMissing && r.clockOutAt <= now ? [{ membershipId: r.membershipId, at: r.clockOutAt }] : []));
  if (!gone.length) return [];
  const added = await tx.posTicketLine.groupBy({
    by: ['addedByMembershipId'], _max: { createdAt: true },
    where: { accountId, ticketId: { in: tickets.map((t) => t.id) }, addedByMembershipId: { in: gone.map((g) => g.membershipId) } },
  });
  const lastLine = new Map(added.map((a) => [a.addedByMembershipId, a._max.createdAt]));
  return gone.filter(({ membershipId, at }) => !((lastLine.get(membershipId) ?? at) > at) && !tickets.some((t) => t.openedByMembershipId === membershipId && t.openedAt > at));
}
