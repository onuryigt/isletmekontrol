/**
 * POS-5: sadakatle ödeme (LOYALTY). Adisyonun müşterisi (customerRef) etkin
 * programın üyesi olmalı; programa göre:
 *  - POINTS  : tutar ≤ kullanılabilir puan (1 puan = 1 kuruş);
 *  - STAMP   : bakiye ≥ eşik; ödül tek ürün adedini karşılar (kalem bazlıda
 *              ödenen kalemin bir adedi, değilse en pahalı tek adet);
 *  - DISCOUNT: tutar ≤ indirim oranı × kalan (en çok tutar ve sıklık sınırı).
 * REDEEM hareketi ödemeyle aynı işlemde yazılır: harcanabilir bakiye anında
 * düşer (Kardo'daki rezerv, K kod/B:186); silmede/iadede geri gelir.
 * Elle indirimli adisyonda sadakat kullanılmaz (Kardo `loyalty.js:339-374`).
 */
import { BadRequestException, ConflictException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import type { LoyaltyMember, LoyaltyProgram } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { applyTx, reverseTx } from '../loyalty/loyalty.service';
import { discountFor, FREQUENCY_LABEL, ProgramRules, ProgramType, sameWindow } from '../loyalty/loyalty';
import { isModuleEnabled } from '../modules/module-state';
import { codeMatches } from '../phone/phone-code';
import { productRules, refundDelta, rewardsOf, tierOf } from './loyalty-products';
import type { AllocationRow, KindInput, KindResult, PaymentRef } from './payment-kinds';
import type { StaffCtx } from './pos-auth.service';
import { priceOf, type Pricing } from './pricing';

import { tmsg } from '../i18n/msg';

/** İndirim sıklığı sınırı iletisi (`FREQUENCY_LABEL`'ın küçük harflisiyle aynı metin; sözlük anahtarı). */
const FREQUENCY_LIMIT_MESSAGE = {
  DAILY: tmsg('İndirim günde bir kullanılabilir; bu dönemde kullanıldı.'),
  WEEKLY: tmsg('İndirim haftada bir kullanılabilir; bu dönemde kullanıldı.'),
  MONTHLY: tmsg('İndirim ayda bir kullanılabilir; bu dönemde kullanıldı.'),
  UNLIMITED: tmsg('İndirim sınırsız kullanılabilir; bu dönemde kullanıldı.'),
} as const;
const tl = (k: number) => `${(k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;
const MAX_CODE_ATTEMPTS = 5;

const rulesOf = (p: LoyaltyProgram): ProgramRules => ({
  type: p.type as ProgramType,
  stampThreshold: p.stampThreshold,
  earnRateBp: p.earnRateBp,
  minSpend: p.minSpend,
  discountRateBp: p.discountRateBp,
  discountCap: p.discountCap,
  discountFrequency: p.discountFrequency,
});

/** Adisyonun güncel fiyatlaması ve ödenmemiş kalan (veritabanından; tickets.service'e bağımlı olmadan). */
export async function ticketPricing(tx: Tx, ticketId: string, exceptPaymentId?: string) {
  const t = await tx.posTicket.findUnique({ where: { id: ticketId }, include: { lines: true, payments: true } });
  if (!t) throw new BadRequestException('Adisyon bulunamadı.');
  const live = t.lines.filter((l) => !l.removedAt);
  const pricing = priceOf(t);
  const taken = t.payments.filter((p) => p.id !== exceptPaymentId && (p.status === 'SUCCESS' || p.status === 'PENDING_DEVICE_VOID' || p.status === 'PENDING')).reduce((a, p) => a + p.amount, 0);
  return { ticket: t, live, pricing, remaining: Math.max(0, pricing.total - taken) };
}

/** Müşteri alanına (p:<özet> / c:<kod>) bağlı, silinmemiş ve arşivde olmayan üye. */
export async function memberOfRef(tx: Tx, businessId: string, ref: string | null): Promise<LoyaltyMember | null> {
  if (!ref) return null;
  const v = ref.slice(2);
  return tx.loyaltyMember.findFirst({ where: { businessId, deletedAt: null, archivedAt: null, ...(ref.startsWith('p:') ? { phoneHash: v } : { code: v }) } });
}

/** Etkin program (modül açık ve program etkin), yoksa null. */
export async function activeProgram(tx: Tx, businessId: string): Promise<LoyaltyProgram | null> {
  if (!(await isModuleEnabled(tx, 'LOYALTY'))) return null;
  const p = await tx.loyaltyProgram.findUnique({ where: { businessId } });
  return p?.active ? p : null;
}

/**
 * Adisyon sadakatli mi: sadakat ödemesi alınmış ya da müşterisi etkin
 * programın üyesi. Sadakatli adisyonda `loyaltyAllowed=false` yöntem 422
 * METHOD_NOT_LOYALTY (Kardo `loyalty_payment_method_not_allowed`).
 */
export async function ticketUsesLoyalty(tx: Tx, t: { id: string; businessId: string; customerRef: string | null }): Promise<boolean> {
  const paid = await tx.posTicketPayment.count({ where: { ticketId: t.id, kind: 'LOYALTY', status: { in: ['SUCCESS', 'PENDING'] } } });
  if (paid) return true;
  if (!t.customerRef) return false;
  if (!(await activeProgram(tx, t.businessId))) return false;
  return !!(await memberOfRef(tx, t.businessId, t.customerRef));
}

/** Ödeme motoru için: yöntem sadakatli adisyonda kullanılabilir mi (değilse 422 METHOD_NOT_LOYALTY). */
export async function assertMethodLoyaltyAllowed(tx: Tx, t: { id: string; businessId: string; customerRef: string | null }, method: { name: string; loyaltyAllowed: boolean; kind: string }) {
  if (method.loyaltyAllowed || method.kind === 'LOYALTY') return;
  if (await ticketUsesLoyalty(tx, t)) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'METHOD_NOT_LOYALTY', message: tmsg('"{name}" sadakat kullanılan adisyonda kullanılamaz.', { name: method.name }) });
  }
}

/** Süresi dolan bakiyeyi düşer (loyalty.service `expire` ile aynı kural). */
async function expired(tx: Tx, program: LoyaltyProgram, member: LoyaltyMember, now = new Date()): Promise<LoyaltyMember> {
  if (!program.expiryDays || member.balance <= 0 || !member.lastActivityAt) return member;
  if (member.lastActivityAt.getTime() + program.expiryDays * 86_400_000 > now.getTime()) return member;
  await applyTx(tx, member, { kind: 'EXPIRE', points: -member.balance, note: `${program.expiryDays} gün hareketsiz kaldı`, createdByName: 'Sistem' });
  return (await tx.loyaltyMember.findUnique({ where: { id: member.id } })) as LoyaltyMember;
}

/** Tek ürün adedinin en yüksek net tutarı (damga ödülü) ve kalemi. */
function bestUnit(live: { id: string; parentLineId: string | null; name: string; menuItemId: string | null; quantity: unknown; paidQuantity: unknown }[], pricing: Pricing) {
  let best: { lineId: string; name: string; menuItemId: string | null; unit: number } | null = null;
  for (const l of live.filter((x) => !x.parentLineId)) {
    const top = pricing.tops.get(l.id);
    const qty = Number(l.quantity);
    const unpaid = qty - Number(l.paidQuantity ?? 0);
    if (!top || qty <= 0 || unpaid <= 0 || top.net <= 0) continue;
    const unit = Math.floor(top.net / Math.max(1, qty));
    if (!best || unit > best.unit) best = { lineId: l.id, name: l.name, menuItemId: l.menuItemId, unit };
  }
  return best;
}

/** Program kuralına göre bu tutarın puan etkisi ve doğrulanması. */
async function redeemPlan(tx: Tx, i: KindInput, program: LoyaltyProgram, member: LoyaltyMember) {
  const rules = rulesOf(program);
  let allocation: AllocationRow[] | undefined;
  if (rules.type === 'POINTS') {
    const rules = await productRules(tx, i.ticket.businessId);
    if (rules) {
      const { live, pricing, remaining } = await ticketPricing(tx, i.ticket.id);
      const row = i.allocation.length === 1 ? i.allocation[0] : null;
      const reward = rewardsOf(rules, live, pricing, remaining).find((r) => r.lineId === row?.lineId);
      if (!reward || row?.quantity !== 1 || i.amount !== reward.amount) {
        throw new UnprocessableEntityException({ code: 'LOYALTY_REWARD_ITEM', message: 'Listeden bir adet ödül ürünü seçin.' });
      }
      if (reward.cost > member.balance) throw new UnprocessableEntityException({ code: 'LOYALTY_NOT_ENOUGH', message: 'Ödül için puan yetersiz.', required: reward.cost, available: member.balance });
      return { points: -reward.cost, note: 'Ödül · ' + reward.name, allocation: [{ ...row, points: reward.cost }] };
    }
    if (i.amount > member.balance) {
      throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_NOT_ENOUGH', message: tmsg('Üyenin kullanılabilir puanı {balance}; ödeme {amount}.', { balance: tl(member.balance), amount: tl(i.amount) }), available: member.balance, amount: i.amount });
    }
    return { points: -i.amount, note: null as string | null, allocation };
  }
  const { live, pricing, remaining } = await ticketPricing(tx, i.ticket.id, i.paymentId);
  if (rules.type === 'STAMP') {
    if (member.balance < rules.stampThreshold) {
      throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_NOT_ENOUGH', message: tmsg('Ödül için {stampThreshold} damga gerekir; üyenin {balance} damgası var.', { stampThreshold: rules.stampThreshold, balance: member.balance }), available: member.balance, required: rules.stampThreshold });
    }
    const single = i.allocation.length === 1 ? i.allocation[0] : null;
    const singleLine = single ? live.find((l) => l.id === single.lineId) : null;
    const singleUnit = singleLine ? Math.floor((pricing.tops.get(singleLine.id)?.net ?? 0) / Math.max(1, Number(singleLine.quantity))) : 0;
    if (single && singleLine && (single.quantity ?? 1) <= 1 && i.amount <= singleUnit) {
      allocation = [{ ...single, quantity: 1 }];
    } else {
      const best = bestUnit(live, pricing);
      if (!best || i.amount > best.unit) {
        throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_STAMP_ONE_ITEM', message: tmsg('Damga ödülü tek bir ürün adedini karşılar (en çok {unit}).', { unit: tl(best?.unit ?? 0) }), maxAmount: best?.unit ?? 0 });
      }
      const category = i.allocation.find((a) => a.lineId === best.lineId)?.categoryName ?? null;
      allocation = [{ lineId: best.lineId, name: best.name, menuItemId: best.menuItemId, categoryName: category, amount: i.amount, quantity: 1 }];
    }
    return { points: -rules.stampThreshold, note: program.stampReward, allocation };
  }
  // DISCOUNT
  const expected = discountFor(rules, remaining);
  if (expected <= 0) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_NOT_ENOUGH', message: tmsg('İndirim en az {minSpend} harcamada geçerli.', { minSpend: tl(rules.minSpend) }), expected: 0 });
  }
  if (i.amount > expected) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_NOT_ENOUGH', message: tmsg('Sadakat indirimi en çok {expected} (%{discountRateBp}).', { expected: tl(expected), discountRateBp: rules.discountRateBp / 100 }), expected });
  }
  if (rules.discountFrequency !== 'UNLIMITED') {
    const branch = await tx.branch.findUnique({ where: { id: i.ticket.branchId }, select: { timezone: true, business: { select: { timezone: true } } } });
    const tz = branch?.timezone ?? branch?.business.timezone ?? 'Europe/Istanbul';
    const last = await tx.loyaltyTransaction.findMany({ where: { memberId: member.id, kind: 'REDEEM', points: 0, reversedAt: null, createdAt: { gte: new Date(Date.now() - 32 * 86_400_000) } }, select: { createdAt: true } });
    if (last.some((t) => sameWindow(rules.discountFrequency, t.createdAt, new Date(), tz))) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        code: 'LOYALTY_FREQUENCY',
        message: FREQUENCY_LIMIT_MESSAGE[rules.discountFrequency as keyof typeof FREQUENCY_LIMIT_MESSAGE] ?? tmsg('İndirim {frequency} kullanılabilir; bu dönemde kullanıldı.', { frequency: FREQUENCY_LABEL[rules.discountFrequency as keyof typeof FREQUENCY_LABEL].toLocaleLowerCase('tr-TR') }),
      });
    }
  }
  return { points: 0, note: `%${rules.discountRateBp / 100} sadakat indirimi`, allocation };
}

/** Telefonla tanınan üyede SMS kodu (loyalty.service `verify` ile aynı kural). Hata fırlatmaz, döndürür. */
async function smsVerified(tx: Tx, memberId: string, code: string): Promise<true | Error> {
  const row = await tx.loyaltyRedeemCode.findFirst({ where: { memberId, usedAt: null }, orderBy: { createdAt: 'desc' } });
  if (!row || row.expiresAt < new Date()) return new BadRequestException({ statusCode: 400, code: 'CODE_EXPIRED', message: 'Kodun süresi doldu ya da kod istenmedi. Yeni kod gönderin.' });
  if (row.attempts >= MAX_CODE_ATTEMPTS) return new BadRequestException({ statusCode: 400, code: 'CODE_LOCKED', message: 'Çok fazla yanlış deneme. Yeni kod gönderin.' });
  const digits = code.replace(/\D/g, '');
  if (!/^\d{6}$/.test(digits) || !codeMatches(row.id, digits, row.codeHash)) {
    await tx.loyaltyRedeemCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return new BadRequestException({ statusCode: 400, code: 'WRONG_CODE', message: 'Kod yanlış.' });
  }
  await tx.loyaltyRedeemCode.update({ where: { id: row.id }, data: { usedAt: new Date() } });
  return true;
}

/** Ret, geri alınmış ödemeden ayrıdır. Üye kimliği istemciye dönmez. */
export class LoyaltyRefusal extends UnprocessableEntityException {
  constructor(readonly memberId: string, cause: UnprocessableEntityException) {
    super(cause.getResponse());
  }
}

/** Sadakat ödemesi: üye, program ve doğrulama; REDEEM hareketi bu işlemde yazılır. */
export async function prepareLoyaltyPayment(i: KindInput): Promise<KindResult> {
  const { tx, ctx, ticket } = i;
  const branch = { id: ctx.branchId, businessId: ctx.businessId };
  if (ticket.hasManualDiscount) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_WITH_DISCOUNT', message: 'Elle indirim yapılmış adisyonda sadakatle ödeme alınamaz. Önce indirimi kaldırın.' });
  }
  const program = await activeProgram(tx, ticket.businessId);
  if (!program) throw new ConflictException({ statusCode: 409, code: 'LOYALTY_PROGRAM_INACTIVE', message: 'Sadakat programı etkin değil.' });
  let member = await memberOfRef(tx, ticket.businessId, ticket.customerRef);
  if (!member) throw new BadRequestException({ statusCode: 400, code: 'LOYALTY_NO_MEMBER', message: 'Adisyonda sadakat üyesi yok. Müşterinin telefonunu ya da kart kodunu girin.' });
  // Aynı üye için doğrulama kodu ve harcama aynı kilidin içinde.
  const lockedId = member.id;
  await tx.$queryRawUnsafe('SELECT id FROM loyalty_members WHERE account_id = $1::uuid AND id = $2::uuid FOR UPDATE', ctx.accountId, lockedId);
  member = await memberOfRef(tx, ticket.businessId, ticket.customerRef);
  if (!member || member.id !== lockedId) throw new BadRequestException('Üye artık etkin değil.');
  if (member.frozenAt) throw new ConflictException({ statusCode: 409, code: 'LOYALTY_MEMBER_FROZEN', message: 'Üyenin sadakat hesabı donduruldu. Başka bir ödeme yöntemi seçin.' });
  // Doğrulama: kart kodu = kart okutuldu; telefonla tanınanda SMS kodu ya da yetkili personel.
  let verifiedBy: string;
  if (ticket.customerRef?.startsWith('c:')) verifiedBy = 'CARD';
  else if (i.dto.loyaltyCode) {
    const v = await smsVerified(tx, member.id, i.dto.loyaltyCode);
    if (v instanceof Error) throw v;
    verifiedBy = 'SMS';
  } else if (ctx.access.coversBranch('POS_LOYALTY', branch) || i.approver?.access.coversBranch('POS_LOYALTY', branch)) verifiedBy = 'POS_STAFF';
  else throw new ForbiddenException({ statusCode: 403, code: 'POS_LOYALTY_NOT_ALLOWED', message: 'Sadakatle ödeme almaya yetkiniz yok.' });
  member = await expired(tx, program, member);
  const plan = await redeemPlan(tx, i, program, member).catch((err: unknown) => {
    if (err instanceof UnprocessableEntityException) throw new LoyaltyRefusal(lockedId, err);
    throw err;
  });
  const t = await applyTx(tx, member, {
    kind: 'REDEEM',
    points: plan.points,
    amount: i.amount,
    branchId: ticket.branchId,
    verifiedBy,
    note: `Adisyon #${ticket.number}${plan.note ? ` · ${plan.note}` : ''}`,
    createdById: ctx.membershipId,
    createdByName: ctx.staffName,
  });
  return {
    data: { loyaltyMemberId: member.id, loyaltyTxId: t.id, ...(plan.allocation ? { allocation: plan.allocation as unknown as object } : {}) },
    payload: { memberId: member.id, memberName: member.name, programType: program.type, points: plan.points, verifiedBy, balanceAfter: member.balance + plan.points },
  };
}

/** Ödeme silinince ya da iade edilince sadakat kullanımını geri alır (para puanda kısmi iade orantılı puan döner). */
export async function reverseLoyaltyPayment(tx: Tx, ctx: Pick<StaffCtx, 'accountId' | 'businessId' | 'staffName' | 'membershipId'>, p: PaymentRef, amount: number, why: string): Promise<void> {
  if (!p.loyaltyTxId || amount <= 0) return;
  const t = await tx.loyaltyTransaction.findUnique({ where: { id: p.loyaltyTxId } });
  if (!t || t.reversedAt) return;
  const tag = `ödeme ${p.id}`;
  const prior = p.refundedAmount ?? 0;
  if (!prior && amount >= p.amount) {
    await reverseTx(tx, t);
    if (t.points) await tx.loyaltyMember.update({ where: { id: t.memberId }, data: { redeemedTotal: { increment: t.points } } });
    return;
  }
  const give = refundDelta(-t.points, p.amount, prior, amount);
  if (give <= 0) return;
  const member = await tx.loyaltyMember.findUnique({ where: { id: t.memberId } });
  if (!member) return;
  await tx.loyaltyMember.update({ where: { id: t.memberId }, data: { redeemedTotal: { decrement: give } } });
  await applyTx(tx, member, { kind: 'ADJUST', points: give, amount, branchId: t.branchId, note: `${why} · ${tag}`.slice(0, 300), createdById: ctx.membershipId, createdByName: ctx.staffName });
}

/** Satış ekranı: adisyonun sadakat durumu ve önerilen tutar (ödeme ekranındaki "Sadakat" düğmesi). */
export async function loyaltyQuote(tx: Tx, ctx: StaffCtx, ticketId: string) {
  const { ticket, live, pricing, remaining } = await ticketPricing(tx, ticketId);
  if (ticket.branchId !== ctx.branchId) throw new BadRequestException('Adisyon bu şubede değil.');
  const program = await activeProgram(tx, ticket.businessId);
  const member = program ? await memberOfRef(tx, ticket.businessId, ticket.customerRef) : null;
  const hasManualDiscount = !!ticket.discountType || live.some((l) => !!l.discountType);
  const rulesForItems = program?.type === 'POINTS' ? await productRules(tx, ctx.businessId) : null;
  const rewards = rulesForItems ? rewardsOf(rulesForItems, live, pricing, remaining) : undefined;
  const held = member ? await tx.posTicketPayment.findMany({
    where: { loyaltyMemberId: member.id, kind: 'LOYALTY', status: 'SUCCESS', ticket: { businessId: ctx.businessId, status: 'OPEN' } },
    select: { loyaltyTxId: true },
  }) : [];
  const reserved = held.length ? -(await tx.loyaltyTransaction.aggregate({
    where: { id: { in: held.flatMap((p) => p.loyaltyTxId ? [p.loyaltyTxId] : []) }, reversedAt: null }, _sum: { points: true },
  }))._sum.points! : 0;
  const base = {
    tier: member ? tierOf(member.earnedTotal, program?.type === 'STAMP') : null,
    reserved, rewards,
    ticketId,
    remaining,
    program: program ? { type: program.type, name: program.name, stampThreshold: program.stampThreshold, stampReward: program.stampReward, discountRateBp: program.discountRateBp, discountCap: program.discountCap, discountFrequency: program.discountFrequency } : null,
    member: member ? { id: member.id, name: member.name, balance: member.balance } : null,
    verification: ticket.customerRef?.startsWith('c:') ? 'CARD' : ticket.customerRef ? 'SMS_OR_STAFF' : null,
    hasManualDiscount,
  };
  if (!program) return { ...base, canPay: false, reason: 'Sadakat programı etkin değil.', suggestedAmount: 0 };
  if (!member) return { ...base, canPay: false, reason: 'Adisyonda sadakat üyesi yok.', suggestedAmount: 0 };
  if (hasManualDiscount) return { ...base, canPay: false, reason: 'Elle indirimli adisyonda sadakat kullanılamaz.', suggestedAmount: 0 };
  if (rewards) {
    const first = rewards.find((r) => r.cost <= member.balance);
    return { ...base, canPay: !!first, reason: first ? null : rewards.length ? 'Ödül için puan yetersiz.' : 'Adisyonda uygun ödül ürünü yok.', suggestedAmount: first?.amount ?? 0 };
  }
  const rules = rulesOf(program);
  if (rules.type === 'POINTS') return { ...base, canPay: member.balance > 0 && remaining > 0, reason: member.balance > 0 ? null : 'Puan yok.', suggestedAmount: Math.min(member.balance, remaining) };
  if (rules.type === 'STAMP') {
    const best = bestUnit(live, pricing);
    const ok = member.balance >= rules.stampThreshold && !!best;
    return { ...base, canPay: ok, reason: ok ? null : `Ödül için ${rules.stampThreshold} damga gerekir.`, suggestedAmount: ok ? Math.min(best!.unit, remaining) : 0, suggestedLineId: best?.lineId ?? null };
  }
  const d = discountFor(rules, remaining);
  return { ...base, canPay: d > 0, reason: d > 0 ? null : 'İndirim için tutar yetmiyor.', suggestedAmount: d };
}
