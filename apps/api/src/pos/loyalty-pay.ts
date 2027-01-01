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
import { REWARD_NONE, scopeAt, scopeTest, ticketStart, type LoyaltyProducts } from '../loyalty/loyalty-scope';
import { type BranchedProgram, bump, holdProgram, type PooledMember, pooled, programAt } from '../loyalty/loyalty-pool';
import { basketEarn } from '../mobile-app/basket-earn';
import { withTier } from '../loyalty/loyalty-tiers';
import { isModuleEnabled } from '../modules/module-state';
import { spendRedeemCode } from '../loyalty/redeem-code';
import { pointlessPayments } from './corporate/corporate-db';
import { type ProductRules, productRules, refundDelta, rewardsOf, tierOf } from './loyalty-products';
import type { AllocationRow, KindInput, KindResult, PaymentRef } from './payment-kinds';
import type { StaffCtx } from './pos-auth.service';
import { priceOf, type Pricing } from './pricing';
import { allocateOpen } from './split';

import { tmsg } from '../i18n/msg';
import { moneyText } from './money';

/** İndirim sıklığı sınırı iletisi (`FREQUENCY_LABEL`'ın küçük harflisiyle aynı metin; sözlük anahtarı). */
const FREQUENCY_LIMIT_MESSAGE = {
  DAILY: tmsg('İndirim günde bir kullanılabilir; bu dönemde kullanıldı.'),
  WEEKLY: tmsg('İndirim haftada bir kullanılabilir; bu dönemde kullanıldı.'),
  MONTHLY: tmsg('İndirim ayda bir kullanılabilir; bu dönemde kullanıldı.'),
  UNLIMITED: tmsg('İndirim sınırsız kullanılabilir; bu dönemde kullanıldı.'),
} as const;

const rulesOf = (p: LoyaltyProgram & { earnCap?: number | null }): ProgramRules => ({
  type: p.type as ProgramType,
  stampThreshold: p.stampThreshold,
  earnRateBp: p.earnRateBp,
  minSpend: p.minSpend,
  discountRateBp: p.discountRateBp,
  discountCap: p.discountCap,
  discountFrequency: p.discountFrequency,
  earnCap: p.earnCap ?? null,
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

/** Sadakatin baktığı müşteri. Müşterisi silinen adisyondaki kimlik yalnız kampanya hesabı içindir; numaranın sonraki sahibi onunla bulunmaz. */
export const loyaltyRef = (t: { customerRef: string | null; customerErasedAt: Date | null }) => (t.customerErasedAt ? null : t.customerRef);

/** Müşteri alanına (p:<özet> / c:<kod>) bağlı, silinmemiş ve arşivde olmayan üye. */
export async function memberOfRef(tx: Tx, businessId: string, ref: string | null): Promise<LoyaltyMember | null> {
  if (!ref) return null;
  const v = ref.slice(2);
  return tx.loyaltyMember.findFirst({ where: { businessId, deletedAt: null, archivedAt: null, ...(ref.startsWith('p:') ? { phoneHash: v } : { code: v }) } });
}

/** Şubede geçerli etkin program (modül açık ve program etkin), yoksa null. */
export async function activeProgram(tx: Tx, businessId: string, branchId: string | null): Promise<BranchedProgram | null> {
  if (!(await isModuleEnabled(tx, 'LOYALTY'))) return null;
  const p = await programAt(tx, businessId, branchId);
  return p?.active ? p : null;
}

/**
 * Adisyon sadakatli mi: sadakat ödemesi alınmış ya da müşterisi etkin
 * programın üyesi. Sadakatli adisyonda `loyaltyAllowed=false` yöntem 422
 * METHOD_NOT_LOYALTY (Kardo `loyalty_payment_method_not_allowed`).
 */
export async function ticketUsesLoyalty(tx: Tx, t: { id: string; businessId: string; branchId: string; customerRef: string | null }): Promise<boolean> {
  const paid = await tx.posTicketPayment.count({ where: { ticketId: t.id, kind: 'LOYALTY', status: { in: ['SUCCESS', 'PENDING'] } } });
  if (paid) return true;
  if (!t.customerRef) return false;
  if (!(await activeProgram(tx, t.businessId, t.branchId))) return false;
  return !!(await memberOfRef(tx, t.businessId, t.customerRef));
}

/** Ödeme motoru için: yöntem sadakatli adisyonda kullanılabilir mi (değilse 422 METHOD_NOT_LOYALTY). */
export async function assertMethodLoyaltyAllowed(tx: Tx, t: { id: string; businessId: string; branchId: string; customerRef: string | null }, method: { name: string; loyaltyAllowed: boolean; kind: string }) {
  if (method.loyaltyAllowed || method.kind === 'LOYALTY') return;
  if (await ticketUsesLoyalty(tx, t)) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'METHOD_NOT_LOYALTY', message: tmsg('"{name}" sadakat kullanılan adisyonda kullanılamaz.', { name: method.name }) });
  }
}

/** Süresi dolan bakiyeyi düşer (loyalty.service `expire` ile aynı kural). Üye kilitliyken çağrılır. */
export async function expireBalance(tx: Tx, program: BranchedProgram, raw: LoyaltyMember, now = new Date()): Promise<PooledMember> {
  const member = await pooled(tx, raw, program.programBranchId);
  if (!program.expiryDays || member.balance <= 0 || !member.lastActivityAt) return member;
  if (member.lastActivityAt.getTime() + program.expiryDays * 86_400_000 > now.getTime()) return member;
  await applyTx(tx, member, { kind: 'EXPIRE', points: -member.balance, note: `${program.expiryDays} gün hareketsiz kaldı`, createdByName: 'Sistem' });
  return pooled(tx, (await tx.loyaltyMember.findUnique({ where: { id: member.id } })) as LoyaltyMember, member.programBranchId);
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

type TicketPrice = Awaited<ReturnType<typeof ticketPricing>>;
type RewardLine = { lineId: string; name: string; menuItemId: string | null; categoryName: string | null; /** Ödülle karşılanabilecek kalan tutar. */ open: number; /** Bir adedin ödül tutarı; ödenmemiş tam adet kalmadıysa 0. */ unit: number };

/**
 * Ödül olabilen kalemler (isletme-157/160). Ödül seçimi yoksa null: bugünkü
 * kural. Kaleme daha önce verilen ödül, ikram ve kalem ödemesi düşülür; aynı
 * adet iki kez ödül olmaz.
 */
async function rewardLines(tx: Tx, p: TicketPrice, exceptPaymentId?: string): Promise<RewardLine[] | null> {
  const { reward } = await scopeAt(tx, p.ticket.businessId, ticketStart(p.ticket));
  if (!reward) return null;
  const inside = await scopeTest(tx, p.ticket.businessId, reward, p.live.map((l) => l.menuItemId));
  const used = new Map<string, { amount: number; quantity: number }>();
  for (const pay of p.ticket.payments) {
    // Kalem seçilerek alınan ödeme `paidAmount`ta zaten düşülür.
    if (pay.id === exceptPaymentId || pay.lineShares || !['SUCCESS', 'PENDING', 'PENDING_DEVICE_VOID'].includes(pay.status)) continue;
    for (const r of (pay.allocation ?? []) as unknown as AllocationRow[]) {
      const cur = used.get(r.lineId) ?? { amount: 0, quantity: 0 };
      used.set(r.lineId, { amount: cur.amount + r.amount, quantity: cur.quantity + (r.quantity ?? 0) });
    }
  }
  return p.live.flatMap((l) => {
    const net = p.pricing.tops.get(l.id)?.net ?? 0;
    const taken = used.get(l.id);
    const open = net - l.paidAmount - (taken?.amount ?? 0);
    if (l.parentLineId || !inside(l.menuItemId) || open <= 0) return [];
    const left = Number(l.quantity) - Number(l.paidQuantity) - (taken?.quantity ?? 0);
    const unit = left > 0 ? Math.min(open, Math.floor(net / Math.max(1, Number(l.quantity)))) : 0;
    return [{ lineId: l.id, name: l.name, menuItemId: l.menuItemId, categoryName: l.categoryName, open, unit }];
  });
}

const bestReward = (lines: RewardLine[]) => lines.reduce<RewardLine | null>((a, l) => (l.unit > 0 && (!a || l.unit > a.unit) ? l : a), null);
const openOf = (lines: RewardLine[]) => lines.reduce((a, l) => a + l.open, 0);
const scopeError = (message: string, maxAmount: number, lineId?: string) => new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_REWARD_SCOPE', message, maxAmount, ...(lineId ? { lineId } : {}) });

/** Ödülün kalemlere dağılımı: yalnız ödül olabilen kalemler. Kasiyer başka kalem seçtiyse ödeme alınmaz. */
function rewardAllocation(i: KindInput, lines: RewardLine[], max: number): AllocationRow[] {
  const byId = new Map(lines.map((l) => [l.lineId, l]));
  if (i.picked) {
    const other = i.allocation.find((a) => !byId.has(a.lineId));
    if (other) throw scopeError(tmsg('"{name}" sadakat ödülü olarak verilmiyor. Ödül verilebilen bir ürün seçin.', { name: other.name }), max, other.lineId);
  }
  if (!lines.length) throw scopeError(REWARD_NONE, 0);
  if (i.picked) return i.allocation.map((a) => ({ ...a, reward: true }));
  return allocateOpen(i.amount, lines.map((l) => ({ id: l.lineId, open: l.open }))).map((r) => {
    const l = byId.get(r.lineId)!;
    return { lineId: l.lineId, name: l.name, menuItemId: l.menuItemId, categoryName: l.categoryName, amount: r.amount, reward: true };
  });
}

/** Program kuralına göre bu tutarın puan etkisi ve doğrulanması. */
async function redeemPlan(tx: Tx, i: KindInput, program: LoyaltyProgram, member: PooledMember) {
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
      throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_NOT_ENOUGH', message: tmsg('Üyenin kullanılabilir puanı {balance}; ödeme {amount}.', { balance: moneyText(member.balance, i.ctx.currency), amount: moneyText(i.amount, i.ctx.currency) }), available: member.balance, amount: i.amount });
    }
    // Seçim yoksa adisyon yeniden fiyatlanmaz; puanın bugünkü yolu aynen kalır.
    const { reward } = await scopeAt(tx, i.ticket.businessId, ticketStart(i.ticket));
    const lines = reward ? await rewardLines(tx, await ticketPricing(tx, i.ticket.id, i.paymentId), i.paymentId) : null;
    if (lines) {
      const max = openOf(lines);
      allocation = rewardAllocation(i, lines, max);
      if (i.amount > max) throw scopeError(tmsg('Puan yalnız seçilen ürünlerde kullanılır; bu adisyonda en çok {tutar}.', { tutar: moneyText(max, i.ctx.currency) }), max);
    }
    return { points: -i.amount, note: null as string | null, allocation };
  }
  const price = await ticketPricing(tx, i.ticket.id, i.paymentId);
  const { live, pricing, remaining } = price;
  const lines = await rewardLines(tx, price, i.paymentId);
  if (rules.type === 'STAMP') {
    if (member.balance < rules.stampThreshold) {
      throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_NOT_ENOUGH', message: tmsg('Ödül için {stampThreshold} damga gerekir; üyenin {balance} damgası var.', { stampThreshold: rules.stampThreshold, balance: member.balance }), available: member.balance, required: rules.stampThreshold });
    }
    if (lines) {
      const best = bestReward(lines);
      const picked = rewardAllocation(i, lines, best?.unit ?? 0);
      if (!best) throw scopeError(REWARD_NONE, 0);
      // Kasiyer tek kalem seçtiyse o, yoksa ödül olabilen en pahalı tek adet.
      const line = i.picked && picked.length === 1 && (picked[0].quantity ?? 1) <= 1 ? lines.find((l) => l.lineId === picked[0].lineId)! : best;
      if (i.amount > line.unit) {
        throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_STAMP_ONE_ITEM', message: tmsg('Damga ödülü tek bir ürün adedini karşılar (en çok {unit}).', { unit: moneyText(line.unit, i.ctx.currency) }), maxAmount: line.unit });
      }
      return { points: -rules.stampThreshold, note: program.stampReward, allocation: [{ lineId: line.lineId, name: line.name, menuItemId: line.menuItemId, categoryName: line.categoryName, amount: i.amount, quantity: 1, reward: true }] };
    }
    const single = i.allocation.length === 1 ? i.allocation[0] : null;
    const singleLine = single ? live.find((l) => l.id === single.lineId) : null;
    const singleUnit = singleLine ? Math.floor((pricing.tops.get(singleLine.id)?.net ?? 0) / Math.max(1, Number(singleLine.quantity))) : 0;
    if (single && singleLine && (single.quantity ?? 1) <= 1 && i.amount <= singleUnit) {
      allocation = [{ ...single, quantity: 1 }];
    } else {
      const best = bestUnit(live, pricing);
      if (!best || i.amount > best.unit) {
        throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_STAMP_ONE_ITEM', message: tmsg('Damga ödülü tek bir ürün adedini karşılar (en çok {unit}).', { unit: moneyText(best?.unit ?? 0, i.ctx.currency) }), maxAmount: best?.unit ?? 0 });
      }
      const category = i.allocation.find((a) => a.lineId === best.lineId)?.categoryName ?? null;
      allocation = [{ lineId: best.lineId, name: best.name, menuItemId: best.menuItemId, categoryName: category, amount: i.amount, quantity: 1 }];
    }
    return { points: -rules.stampThreshold, note: program.stampReward, allocation };
  }
  // DISCOUNT
  // Seçim varsa oran yalnız indirim alan ürünlerin açık tutarına uygulanır.
  if (lines) allocation = rewardAllocation(i, lines, discountFor(rules, Math.min(remaining, openOf(lines))));
  const expected = discountFor(rules, lines ? Math.min(remaining, openOf(lines)) : remaining);
  if (expected <= 0) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_NOT_ENOUGH', message: tmsg('İndirim en az {minSpend} harcamada geçerli.', { minSpend: moneyText(rules.minSpend, i.ctx.currency) }), expected: 0 });
  }
  if (i.amount > expected) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'LOYALTY_NOT_ENOUGH', message: tmsg('Sadakat indirimi en çok {expected} (%{discountRateBp}).', { expected: moneyText(expected, i.ctx.currency), discountRateBp: rules.discountRateBp / 100 }), expected });
  }
  if (rules.discountFrequency !== 'UNLIMITED') {
    const branch = await tx.branch.findUnique({ where: { id: i.ticket.branchId }, select: { timezone: true, business: { select: { timezone: true } } } });
    const tz = branch?.timezone ?? branch?.business.timezone ?? 'Europe/Istanbul';
    const last = await tx.loyaltyTransaction.findMany({ where: { memberId: member.id, programBranchId: member.programBranchId, kind: 'REDEEM', points: 0, reversedAt: null, createdAt: { gte: new Date(Date.now() - 32 * 86_400_000) } }, select: { createdAt: true } });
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
  await holdProgram(tx, ctx.accountId, ticket.businessId);
  const program = await activeProgram(tx, ticket.businessId, ticket.branchId);
  if (!program) throw new ConflictException({ statusCode: 409, code: 'LOYALTY_PROGRAM_INACTIVE', message: 'Sadakat programı etkin değil.' });
  let found = await memberOfRef(tx, ticket.businessId, ticket.customerRef);
  if (!found) throw new BadRequestException({ statusCode: 400, code: 'LOYALTY_NO_MEMBER', message: 'Adisyonda sadakat üyesi yok. Müşterinin telefonunu ya da kart kodunu girin.' });
  // Aynı üye için doğrulama kodu ve harcama aynı kilidin içinde.
  const lockedId = found.id;
  // FOR UPDATE değil: kiosk siparişi aynı işlemde üyeyi `holdMember` ile tutar, iki kiosk birbirini beklemesin.
  await tx.$queryRawUnsafe('SELECT id FROM loyalty_members WHERE account_id = $1::uuid AND id = $2::uuid FOR NO KEY UPDATE', ctx.accountId, lockedId);
  found = await memberOfRef(tx, ticket.businessId, ticket.customerRef);
  if (!found || found.id !== lockedId) throw new BadRequestException('Üye artık etkin değil.');
  if (found.frozenAt) throw new ConflictException({ statusCode: 409, code: 'LOYALTY_MEMBER_FROZEN', message: 'Üyenin sadakat hesabı donduruldu. Başka bir ödeme yöntemi seçin.' });
  // Doğrulama: kart kodu = kart okutuldu; telefonla tanınanda SMS kodu ya da yetkili personel.
  let verifiedBy: string;
  if (ticket.customerRef?.startsWith('c:')) verifiedBy = 'CARD';
  else if (i.proof?.kioskMemberId) {
    // Kioskta telefonuna gelen kodla bu siparişten hemen önce doğrulandı.
    if (i.proof.kioskMemberId !== found.id) throw new BadRequestException('Üye artık etkin değil.');
    verifiedBy = 'SMS';
  }
  else if (i.dto.loyaltyCode) {
    // Kod bu işlemden önce denendi (`payment-proof`); burada yalnız harcanır, ödeme olmazsa geri kalır.
    const v = await spendRedeemCode(tx, found.id, i.proof?.loyaltyCodeId);
    if (v instanceof Error) throw v;
    verifiedBy = 'SMS';
  } else if (ctx.access.coversBranch('POS_LOYALTY', branch) || i.approver?.access.coversBranch('POS_LOYALTY', branch)) verifiedBy = 'POS_STAFF';
  else throw new ForbiddenException({ statusCode: 403, code: 'POS_LOYALTY_NOT_ALLOWED', message: 'Sadakatle ödeme almaya yetkiniz yok.' });
  const member = await expireBalance(tx, program, found);
  // Üye indirimi, kullanıldığı andaki kademenin oranıyla verilir.
  const plan = await redeemPlan(tx, i, await withTier(tx, program, member.id), member).catch((err: unknown) => {
    if (err instanceof UnprocessableEntityException) throw new LoyaltyRefusal(lockedId, err);
    throw err;
  });
  const t = await applyTx(tx, member, {
    kind: 'REDEEM',
    source: 'SALE',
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
  await holdProgram(tx, ctx.accountId, ctx.businessId);
  const t = await tx.loyaltyTransaction.findUnique({ where: { id: p.loyaltyTxId } });
  if (!t || t.reversedAt) return;
  const tag = `ödeme ${p.id}`;
  const prior = p.refundedAmount ?? 0;
  if (!prior && amount >= p.amount) {
    await reverseTx(tx, t);
    if (t.points) await bump(tx, t, { redeemedTotal: t.points });
    return;
  }
  const give = refundDelta(-t.points, p.amount, prior, amount);
  if (give <= 0) return;
  const member = await tx.loyaltyMember.findUnique({ where: { id: t.memberId } });
  if (!member) return;
  await bump(tx, t, { redeemedTotal: -give });
  await applyTx(tx, { ...member, programBranchId: t.programBranchId }, { kind: 'ADJUST', source: 'REFUND', points: give, amount, branchId: t.branchId, note: `${why} · ${tag}`.slice(0, 300), createdById: ctx.membershipId, createdByName: ctx.staffName });
}

/** Adisyonda kazandıran ve ödül olabilen kalemler (kasiyer hangi ürünün saydığını görür). */
async function quoteProducts(tx: Tx, p: TicketPrice, program: LoyaltyProgram, lists: ProductRules | null, pickable: RewardLine[] | null, rewards?: { lineId: string; name: string; amount: number }[]) {
  const top = p.live.filter((l) => !l.parentLineId);
  const scope = await scopeAt(tx, p.ticket.businessId, ticketStart(p.ticket));
  const mode: LoyaltyProducts['mode'] = lists ? 'PRODUCT' : scope.earn || scope.reward ? 'SELECTED' : 'ALL';
  const earns = lists ? (id: string | null) => lists.earn.some((r) => r.itemId === id) : await scopeTest(tx, p.ticket.businessId, scope.earn, top.map((l) => l.menuItemId));
  return {
    mode,
    // Üye indirimi programında damga ya da puan kazanılmaz.
    earnLineIds: program.type === 'DISCOUNT' ? [] : top.filter((l) => (p.pricing.tops.get(l.id)?.net ?? 0) > 0 && earns(l.menuItemId)).map((l) => l.id),
    // Seçim yoksa null: her ürün ödül olabilir. Damgada tutar bir adedin, diğerlerinde kalemin açık tutarıdır.
    rewardLines: lists ? (rewards ?? []).map(({ lineId, name, amount }) => ({ lineId, name, amount }))
      : pickable ? pickable.map((l) => ({ lineId: l.lineId, name: l.name, amount: program.type === 'STAMP' ? l.unit : l.open })).filter((l) => l.amount > 0) : null,
  };
}

/** Satış ekranı: adisyonun sadakat durumu ve önerilen tutar (ödeme ekranındaki "Sadakat" düğmesi). */
export async function loyaltyQuote(tx: Tx, ctx: StaffCtx, ticketId: string) {
  const price = await ticketPricing(tx, ticketId);
  const { ticket, live, pricing, remaining } = price;
  if (ticket.branchId !== ctx.branchId) throw new BadRequestException('Adisyon bu şubede değil.');
  const active = await activeProgram(tx, ticket.businessId, ticket.branchId);
  const ref = loyaltyRef(ticket);
  const found = active ? await memberOfRef(tx, ticket.businessId, ref) : null;
  const member = active && found ? await pooled(tx, found, active.programBranchId) : null;
  const program = active && member ? await withTier(tx, active, member.id) : active && { ...active, tier: null };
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
  const pickable = program ? await rewardLines(tx, price) : null;
  // Sadakat, personel puanı, Ödenmez ya da puan kazandırmayan şirketin ödediği pay kazanımı değiştirir: o adisyonda söz verilmez.
  const taken = await tx.posTicketPayment.findMany({ where: { ticketId, kind: { in: ['LOYALTY', 'STAFF_POINTS', 'UNPAID', 'ACCOUNT'] }, status: { in: ['SUCCESS', 'PENDING'] } }, select: { id: true, kind: true, status: true } });
  const settled = taken.some((p) => p.kind !== 'ACCOUNT') || (await pointlessPayments(tx, ctx.accountId, taken)).size > 0;
  const tops = live.filter((l) => !l.parentLineId).map((l) => ({ menuItemId: l.menuItemId ?? '', quantity: Number(l.quantity), net: pricing.tops.get(l.id)?.net ?? 0 }));
  const base = {
    earn: found && !settled ? await basketEarn(tx, found, ticket.branchId, tops, pricing.total, ticketStart(ticket)) : null,
    products: program ? await quoteProducts(tx, price, program, rulesForItems, pickable, rewards) : null,
    // İşletme kademelerini kendisi yazdıysa sabit kademe gösterilmez; `memberTier` okunur.
    tier: member && !program?.tier ? tierOf(member.earnedTotal, program?.type === 'STAMP') : null,
    memberTier: program?.tier ?? null,
    reserved, rewards,
    ticketId,
    remaining,
    program: program ? { type: program.type, name: program.name, stampThreshold: program.stampThreshold, stampReward: program.stampReward, discountRateBp: program.discountRateBp, discountCap: program.discountCap, discountFrequency: program.discountFrequency } : null,
    member: member ? { id: member.id, name: member.name, balance: member.balance } : null,
    verification: ref?.startsWith('c:') ? 'CARD' : ref ? 'SMS_OR_STAFF' : null,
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
  if (pickable && !pickable.length) return { ...base, canPay: false, reason: REWARD_NONE, suggestedAmount: 0 };
  const usable = pickable ? Math.min(remaining, openOf(pickable)) : remaining;
  if (rules.type === 'POINTS' && pickable) return { ...base, canPay: member.balance > 0 && usable > 0, reason: member.balance > 0 ? null : 'Puan yok.', suggestedAmount: Math.min(member.balance, usable) };
  if (rules.type === 'POINTS') return { ...base, canPay: member.balance > 0 && remaining > 0, reason: member.balance > 0 ? null : 'Puan yok.', suggestedAmount: Math.min(member.balance, remaining) };
  if (rules.type === 'STAMP') {
    const best = pickable ? bestReward(pickable) : bestUnit(live, pricing);
    if (pickable && !best) return { ...base, canPay: false, reason: REWARD_NONE, suggestedAmount: 0, suggestedLineId: null };
    const ok = member.balance >= rules.stampThreshold && !!best;
    return { ...base, canPay: ok, reason: ok ? null : `Ödül için ${rules.stampThreshold} damga gerekir.`, suggestedAmount: ok ? Math.min(best!.unit, remaining) : 0, suggestedLineId: best?.lineId ?? null };
  }
  const d = discountFor(rules, usable);
  return { ...base, canPay: d > 0, reason: d > 0 ? null : 'İndirim için tutar yetmiyor.', suggestedAmount: d };
}
