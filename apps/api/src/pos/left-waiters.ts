import type { Tx } from '../db/prisma.service';

const LOOK_BACK_MS = 36 * 3_600_000;
type Open = { waiterMembershipId: string | null; openedAt: Date; lastOrderAt: Date | null };

/**
 * Mesaiden çıkmış ama üstünde açık adisyon kalmış garsonlar. Son mesai kaydına bakılır: açık kayıt ya da
 * sistemin kapattığı (çıkışı unutulmuş) kayıt çıkış sayılmaz. Çıkıştan sonra sipariş alan kişi çalışıyordur.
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
  return [...last.values()].flatMap((r) => {
    const at = r.clockOutAt;
    if (!at || r.clockOutMissing || at > now) return [];
    const working = tickets.some((t) => t.waiterMembershipId === r.membershipId && (t.openedAt > at || (t.lastOrderAt && t.lastOrderAt > at)));
    return working ? [] : [{ membershipId: r.membershipId, at }];
  });
}
