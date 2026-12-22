/**
 * §24: ana kasa aktarımında kasa farkına alınmış nakdin sonradan aynı işlemle
 * (`clientOpId`) adisyona işlenmesi (docs/pos-cevrimdisi.md §24.2).
 *
 * Ödeme satırıyla aynı veritabanı işleminde ve adisyonun satır kilidi altında
 * çalışır: ödeme yazıldıysa fark kapanır, geri alınırsa fark olduğu gibi kalır.
 * Satır silinmez; kararı `APPLIED` olur, notu ve denetim kaydı izi taşır.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import type { StaffCtx } from './pos-auth.service';

/** Kapanmış kasa farkı: para sonradan adisyona işlendi; açık fark toplamlarına girmez. */
export const DIFF_APPLIED = 'APPLIED';
/** Bu nakit için karar verilmiş; ödeme adisyona işlenmez. */
export const HELD_RESOLVED = 'POS_PAYMENT_HELD_RESOLVED';
/** Sayımlarda yalnız hâlâ geçerli farklar. */
export const LIVE_DIFF = { resolution: { not: DIFF_APPLIED } } as const;

export interface HeldDiff {
  id: string;
  amount: number;
  resolution: string;
  note: string | null;
}

/**
 * Aynı ödeme anahtarının adisyona ve kasa farkına yazımını sıraya koyar (işlem sonuna kadar): iki yoldan aynı
 * anda gelen ödeme ve fark birbirinin kaydını görmeden yazılamaz. Adisyon kilidinden sonra alınır.
 */
export async function lockPayOp(tx: Tx, accountId: string, clientOpId: string): Promise<void> {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-pay-op:${accountId}:${clientOpId.toLowerCase()}`}, 0))`);
}

/**
 * Bu ödemenin ana kasa aktarımında yazılmış farkı (satır kilidiyle); fark başka adisyonda yazılmış olsa da
 * aynı nakittir. Cihazın kendi yazdığı fark (POS-10b "fazlasını iade et": fark önce, kalan ödeme sonra)
 * buraya girmez; yalnız aktarılan kopya (`relayed`) onun üstüne işlenmez: kasiyer parayı cihazda çözmüştür.
 * Fark çözülmüşse (artık "kasada fazla" değil) para için karar verilmiştir: ödeme işlenmez, 409.
 */
export async function takeHeldDiff(tx: Tx, ctx: StaffCtx, clientOpId: string, relayed: boolean): Promise<HeldDiff | null> {
  await lockPayOp(tx, ctx.accountId, clientOpId);
  const [diff] = await tx.$queryRaw<HeldDiff[]>(Prisma.sql`
    SELECT id, amount, resolution, note FROM pos_cash_diffs
    WHERE account_id = ${ctx.accountId}::uuid AND branch_id = ${ctx.branchId}::uuid AND client_op_id = ${clientOpId}::uuid
    FOR UPDATE`);
  if (!diff || diff.resolution === DIFF_APPLIED) return null;
  const byHub = await tx.auditLog.findFirst({ where: { accountId: ctx.accountId, action: 'pos.hub_pay_held', entityId: diff.id }, select: { id: true } });
  if (!byHub && !relayed) return null;
  if (!byHub || diff.resolution !== 'KEPT') {
    throw new ConflictException({
      statusCode: 409,
      code: HELD_RESOLVED,
      message: 'Bu nakit kasa farkı olarak kaydedilmiş ve sonuçlandırılmış; adisyona yeniden işlenmez. Yöneticinize başvurun.',
      cashDiff: { id: diff.id, amount: diff.amount, resolution: diff.resolution },
    });
  }
  return diff;
}

/** Ödeme satırı yazıldı: farkın bu ödemeyle karşılanan kısmı kapanır; karşılanmayan kısım açık kalır. */
export async function closeHeldDiff(tx: Tx, ctx: StaffCtx, diff: HeldDiff, pay: { clientOpId: string; ticketId: string; paymentId: string; amount: number; tip: number }): Promise<void> {
  const after = Math.max(0, diff.amount - pay.amount - pay.tip);
  const trace = `Sonradan aynı ödeme adisyona işlendi (ödeme ${pay.paymentId.slice(0, 8)}, ${pay.amount + pay.tip} kuruş); fark ${diff.amount} → ${after}.`;
  await tx.posCashDiff.update({
    where: { id: diff.id },
    data: {
      note: [diff.note, trace].filter(Boolean).join(' '),
      // Kapanan farkın tutarı izi için durur; toplamlara girmez.
      ...(after ? { amount: after, reason: 'OVERPAID' } : { resolution: DIFF_APPLIED }),
    },
  });
  await audit(tx, { accountId: ctx.accountId, userId: ctx.userId || null }, {
    action: 'pos.hub_pay_held_applied',
    entityType: 'PosCashDiff',
    entityId: diff.id,
    meta: { clientOpId: pay.clientOpId, ticketId: pay.ticketId, paymentId: pay.paymentId, terminal: ctx.terminalName, staff: ctx.staffName, amount: pay.amount, tip: pay.tip, before: diff.amount, after },
  });
}
