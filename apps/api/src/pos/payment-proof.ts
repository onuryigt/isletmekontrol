/**
 * Ödemeyle gelen personel PIN'i, sadakat kodu ve hediye kartı, ödeme işleminden önce ayrı
 * bir işlemde denenir: ödeme reddedilip geri alınsa da hatalı deneme sayılır.
 * Ödeme işlemi PIN ve kodu yeniden denemez, yalnız buradaki sonucu kullanır.
 */
import type { PrismaService } from '../db/prisma.service';
import { checkRedeemCode } from '../loyalty/redeem-code';
import { activeProgram, loyaltyRef, memberOfRef } from './loyalty-pay';
import type { TicketCommandDto } from './pos.dto';
import type { StaffCtx } from './pos-auth.service';
import { cardAttempt, checkCardCode, GIFT_PROVIDER } from './gift-cards/gift-card-db';
import { staffByPin } from './staff-points';

export interface PaymentProof {
  /** PIN'i doğrulanan personel. */
  staff?: { membershipId: string; name: string };
  /** Doğru girilen, henüz harcanmamış sadakat kodunun kaydı. */
  loyaltyCodeId?: string;
  /** Kioskta SMS koduyla doğrulanan üye. Yalnız sunucu yazar (`payByMember`); personel yetkisinin yerine geçer. */
  kioskMemberId?: string;
  /** Hediye kartı sahibinin doğru girilen SMS kodu. */
  giftCard?: { cardId: string; codeId: string };
}

export async function paymentProof(db: PrismaService, ctx: StaffCtx, ticketId: string, dto: TicketCommandDto): Promise<PaymentProof> {
  if (dto.type !== 'PAY' || dto.offline || !dto.paymentMethodId || !(dto.staffPin || dto.loyaltyCode || dto.giftCardNumber)) return {};
  const r = await db.run({ accountId: ctx.accountId }, async (tx): Promise<PaymentProof | Error> => {
    // Tekrar gelen, bayat ya da başka nedenle reddedilecek ödeme PIN'i denemez; nedenini ödeme işlemi söyler.
    const seen = () => tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: dto.clientOpId } }, select: { id: true } });
    if (await seen()) return {};
    // Aynı istek aynı anda iki kez geldiyse kopya, kod satırını beklerken ilki ödemeyi bitirip kodu harcamış olabilir: ödeme işlemi kayıtlı sonucu döner.
    const refused = async (e: Error) => ((await seen()) ? {} : e);
    const t = await tx.posTicket.findUnique({ where: { id: ticketId }, select: { branchId: true, status: true, version: true, customerRef: true, customerErasedAt: true } });
    if (!t || t.branchId !== ctx.branchId || t.status !== 'OPEN' || t.version !== dto.version) return {};
    if (!ctx.access.coversBranch('POS_TAKE_PAYMENT', { id: ctx.branchId, businessId: ctx.businessId })) return {};
    const method = await tx.posPaymentMethod.findUnique({ where: { id: dto.paymentMethodId }, select: { businessId: true, archivedAt: true, kind: true, provider: true } });
    if (!method || method.businessId !== ctx.businessId || method.archivedAt) return {};
    if (method.kind === 'STAFF_POINTS' && dto.staffMembershipId && dto.staffPin) {
      const staff = await staffByPin(tx, dto.staffMembershipId, dto.staffPin, ctx.terminalId);
      return staff instanceof Error ? refused(staff) : { staff };
    }
    if (method.kind === 'ACCOUNT' && method.provider === GIFT_PROVIDER && dto.giftCardNumber) {
      const card = await cardAttempt(tx, ctx, dto.giftCardNumber);
      if (card instanceof Error) return refused(card);
      if (!card || !card.group.smsRequired || !dto.giftCardCode) return {};
      const code = await checkCardCode(tx, card.id, dto.giftCardCode);
      return code instanceof Error ? refused(code) : { giftCard: { cardId: card.id, codeId: code.id } };
    }
    if (method.kind === 'LOYALTY' && dto.loyaltyCode && !loyaltyRef(t)?.startsWith('c:')) {
      const member = (await activeProgram(tx, ctx.businessId, ctx.branchId)) && (await memberOfRef(tx, ctx.businessId, loyaltyRef(t)));
      if (!member || member.frozenAt) return {};
      const code = await checkRedeemCode(tx, member.id, dto.loyaltyCode);
      return code instanceof Error ? refused(code) : { loyaltyCodeId: code.id };
    }
    return {};
  });
  if (r instanceof Error) throw r;
  return r;
}
