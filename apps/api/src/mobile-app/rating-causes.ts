/**
 * Uygulamadaki düşük puanların nedeni: puan zaten bir fişe bağlıdır; düşük puanlı fişlerde ötekilerden
 * belirgin çok geçen ürün, saat ve mutfak beklemesi bulunur (QR görüşleriyle aynı hesap, `pos/qr/low-scores`).
 */
import { localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { type Bill, billParts, lowScores, type LowScores } from '../pos/qr/low-scores';
import { ratingReceipts } from './mobile-reports';

const LOW_STARS = 2;

export async function ratingCauses(tx: Tx, s: { accountId: string; businessId: string; timezone: string }, ratings: { id: string; kind: string; refId: string; stars: number; createdAt: Date }[]): Promise<LowScores | null> {
  if (ratings.filter((r) => r.stars <= LOW_STARS).length < 3) return null;
  const receipts = await ratingReceipts(tx, s.businessId, s.timezone, ratings);
  const ticketOf = (r: { refId: string }) => receipts.get(r.refId)?.ticketId;
  const tickets = new Map((await tx.posTicket.findMany({ where: { accountId: s.accountId, status: { in: ['OPEN', 'PAID'] }, id: { in: [...new Set(ratings.flatMap((r) => ticketOf(r) ?? []))] } }, select: { id: true, openedAt: true, closedAt: true } })).map((t) => [t.id, t]));
  const rated = ratings.flatMap((r) => {
    const t = tickets.get(ticketOf(r) ?? '');
    return t ? [{ id: r.id, low: r.stars <= LOW_STARS, ticketId: t.id, openedAt: t.openedAt, until: t.closedAt && t.closedAt < r.createdAt ? t.closedAt : r.createdAt }] : [];
  });
  const { products, waits } = await billParts(tx, s.accountId, rated);
  // Aynı fişe hem sipariş hem ziyaret puanı verilirse fiş bir kez sayılır; biri düşükse düşüktür.
  const bills = new Map<string, Bill>();
  for (const r of rated) {
    bills.set(r.ticketId, {
      low: r.low || !!bills.get(r.ticketId)?.low, products: products.get(r.ticketId) ?? [],
      hour: Math.floor(localClock(r.openedAt, s.timezone).minute / 60), wait: waits.get(r.id) ?? null,
    });
  }
  return lowScores([...bills.values()]);
}
