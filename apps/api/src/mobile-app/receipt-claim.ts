/**
 * Fişten puan: kartını göstermeyi unutan müşteri, dijital fişin karekodundan o adisyonu kartına yazar.
 * İşletme açmadıkça kapalıdır. Fişi bulan herkes karekodu açabildiği için sınırlıdır: adisyon kapandıktan
 * sonra iki gün, adisyon başına bir üye, üye başına günde bir fiş.
 */
import { ConflictException } from '@nestjs/common';
import type { PosTicket } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { programAt } from '../loyalty/loyalty-pool';
import { tierSetAt, tiersApply } from '../loyalty/loyalty-tiers';
import { isModuleEnabled } from '../modules/module-state';

const HOUR = 3_600_000;
export const CLAIM_HOURS = 48;
const DAILY = 1;
/** Platformun müşterisi platformundur; kendi kanallarımızın adisyonu alınabilir. */
const CHANNELS = [null, 'QR_ORDER', 'DELIVERY', 'TAKEAWAY'];

export type ClaimTicket = Pick<PosTicket, 'status' | 'channel' | 'customerRef' | 'customerErasedAt' | 'refundedTotal' | 'total' | 'closedAt'> & { payments: { kind: string; status: string }[] };

/** Adisyon sahipsiz, ödenmiş, iadesiz ve yeni mi. Sadakatle ödenen adisyonun üyesi zaten bellidir. */
export function claimable(t: ClaimTicket, now = new Date()): boolean {
  return t.status === 'PAID' && CHANNELS.includes(t.channel) && !t.customerRef && !t.customerErasedAt && !t.refundedTotal && t.total > 0
    && !!t.closedAt && now.getTime() - t.closedAt.getTime() <= CLAIM_HOURS * HOUR
    && !t.payments.some((p) => p.kind === 'LOYALTY' && p.status === 'SUCCESS');
}

/** İşletme fişten puanı açtı mı; şubenin programı puan ya da damga yazıyor mu. */
export async function claimOpen(tx: Tx, businessId: string, branchId: string, sale: { total: number; closedAt: Date | null }): Promise<boolean> {
  const program = await programAt(tx, businessId, branchId);
  if (!program?.receiptClaim || !program.active || program.type === 'DISCOUNT') return false;
  // Müşteri uygulaması işletmenin ortak programıyla açılır; o kapalıyken şubenin fişinde düğme boşa götürürdü.
  if (program.programBranchId && !(await tx.loyaltyProgram.count({ where: { businessId, active: true } }))) return false;
  // Üye fişi açınca belli değildir: kademelerden birinin sınırı yetiyorsa açık sayılır, kesin kararı kazanım verir.
  const tiers = tiersApply(program.type) ? await tierSetAt(tx, program, sale.closedAt ?? undefined) : null;
  const least = tiers ? Math.min(...tiers.tiers.map((t) => t.minSpend ?? program.minSpend)) : program.minSpend;
  return sale.total >= least && (await isModuleEnabled(tx, 'LOYALTY'));
}

export const claimClosed = () => new ConflictException('Bu fişten puan alınamıyor. Fiş iki günden eski, iade edilmiş, puanı alınmış ya da puan kazandırmayan ürünlerden oluşuyor olabilir.');

/** Üyenin günlük hakkı. Kilit, aynı üyenin iki fişi aynı anda istemesini sıraya koyar. */
export async function holdDailyClaim(tx: Tx, memberId: string, ref: string, now = new Date()) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(110729, hashtext(${memberId}))::text`;
  const since = new Date(now.getTime() - 24 * HOUR);
  const used = await tx.posTicket.count({
    where: { customerRef: ref, closedAt: { gte: new Date(since.getTime() - CLAIM_HOURS * HOUR) }, events: { some: { type: 'SET_CUSTOMER', createdAt: { gte: since }, payload: { path: ['receipt'], equals: true } } } },
  });
  if (used >= DAILY) throw new ConflictException('Bugün bir fişin puanını aldınız. Bir sonraki fiş için yarın yeniden deneyin.');
}
