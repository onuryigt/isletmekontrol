import { Prisma } from '@prisma/client';

import { addDays } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { dbDay } from './gift-card-db';

const DAY = 86_400_000;
const DAYS = 90, IDLE_DAYS = 60, SOON_DAYS = 30;

/** Süresi geçmemiş ya da süresiz kart. `NOT lt` süresiz kartı da elerdi: boş tarihle karşılaştırma doğru sayılmaz. */
export const unexpired = (day: string) => ({ AND: [{ OR: [{ expiresOn: null }, { expiresOn: { gte: dbDay(day) } }] }] }) satisfies Prisma.PosGiftCardWhereInput;

/** Parası duran kartlar: uzun süredir hareketi olmayan ya da süresi yakında dolacak. Günlük kartın parası birikmez, girmez. */
export function waiting(kind: 'IDLE' | 'EXPIRING', day: string): Prisma.PosGiftCardWhereInput {
  const usable: Prisma.PosGiftCardWhereInput = { blockedAt: null, balance: { gt: 0 }, group: { archivedAt: null, dailyAmount: null } };
  if (kind === 'EXPIRING') return { ...usable, expiresOn: { gte: dbDay(day), lte: dbDay(addDays(day, SOON_DAYS)) } };
  const since = new Date(Date.now() - IDLE_DAYS * DAY);
  return { ...usable, ...unexpired(day), createdAt: { lt: since }, entries: { none: { createdAt: { gte: since } } } };
}

/** Son 90 günde kartla ödenip kapanan hesaplar ve kartlarda duran para. */
export async function giftResults(tx: Tx, s: { accountId: string; businessId: string; day: string }) {
  const entries = await tx.posGiftCardEntry.findMany({
    where: { accountId: s.accountId, businessId: s.businessId, businessDate: { gt: dbDay(addDays(s.day, -DAYS)) }, kind: { in: ['SPEND', 'RETURN'] }, ticketId: { not: null }, card: { group: { dailyAmount: null } } },
    select: { ticketId: true, amount: true },
  });
  const onCard = new Map<string, number>();
  for (const e of entries) onCard.set(e.ticketId!, (onCard.get(e.ticketId!) ?? 0) - e.amount);
  const ids = [...onCard].filter(([, n]) => n > 0).map(([id]) => id);
  const bills = ids.length ? await tx.$queryRaw<{ id: string; paid: number }[]>(Prisma.sql`
    SELECT id, (total - refunded_total)::float8 AS paid FROM pos_tickets WHERE account_id = ${s.accountId}::uuid AND id = ANY(${ids}::uuid[]) AND status = 'PAID'`) : [];
  const extras = bills.map((b) => Math.max(0, b.paid - onCard.get(b.id)!));
  const sum = async (kind: 'IDLE' | 'EXPIRING') => {
    const r = await tx.posGiftCard.aggregate({ where: { businessId: s.businessId, ...waiting(kind, s.day) }, _count: { _all: true }, _sum: { balance: true } });
    return { cards: r._count._all, balance: r._sum.balance ?? 0 };
  };
  return {
    days: DAYS, bills: bills.length,
    /** Bu hesaplarda karttan ve kartın üstüne başka yöntemle ödenen. */
    card: bills.reduce((n, b) => n + onCard.get(b.id)!, 0), extra: extras.reduce((a, b) => a + b, 0), extraBills: extras.filter((x) => x > 0).length,
    idle: { days: IDLE_DAYS, ...await sum('IDLE') }, expiring: { days: SOON_DAYS, ...await sum('EXPIRING') },
  };
}
