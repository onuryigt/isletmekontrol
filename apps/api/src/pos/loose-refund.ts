/**
 * Fişsiz iade: asıl adisyon bulunamadığında ürün ve ödeme yöntemi seçilerek yapılan iade.
 *
 * Arkada numaralı, ödemesiz ve kapalı bir adisyon kalemleri taşır; iade belgesi ve iade fişi
 * adisyon iadesiyle aynı yoldan yazılır. Böylece kasa, gün sonu, KDV, stok ve raporlar değişmez.
 *
 * Satışın kanıtı olmadığı için kural sıkıdır: ayar varsayılan kapalıdır ve hesap sahibi
 * dışında herkes, onay yetkisi olsa da, başka bir yetkilinin PIN'ini ister.
 */
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { Prisma } from '@prisma/client';
import { tmsg } from '../i18n/msg';
import { allocate } from './money';
import { assertMethodRole, findMethod, priceOf, requireOpenTill, requireTakePayment, TERMINAL_CHANNELS, writeReturnSale, type PayEnv } from './payments';
import type { RefundLine } from './refund-quote';
import { gate, takeReason, tl } from './ticket-ops';

export const LOOSE_REFUND = 'LOOSE';

/** İade edilen paranın çıkabileceği yöntemler. Cari, puan ve Ödenmez satışın kendisini gerektirir. */
const METHOD_KINDS = ['CASH', 'CARD', 'MEAL_CARD', 'MOBILE'];

export interface LooseRefundInput {
  methodId: string;
  /** Geri verilen tutar; yoksa ürünlerin toplamı. */
  amount?: number;
  restock: boolean;
}

/** Ayar, rol ve yazar kasa: adisyon açılmadan önce. */
export async function assertLooseRefund(env: Pick<PayEnv, 'tx' | 'ctx' | 'settings' | 'role'>) {
  const { tx, ctx } = env;
  if (!env.settings.looseRefund) throw new ForbiddenException({ statusCode: 403, code: 'POS_LOOSE_REFUND_OFF', message: tmsg('Fişsiz iade kapalı. Satış ekranı ayarlarından açılabilir.') });
  requireTakePayment(env);
  const fiscal = await tx.posFiscalConfig.findUnique({ where: { branchId: ctx.branchId }, select: { integration: true } });
  // Yazar kasa iadeyi asıl fişe bağlar; bağlanacak fiş yoksa mali kayıt eksik kalırdı.
  if (fiscal && fiscal.integration !== 'NONE') throw new ConflictException({ statusCode: 409, code: 'POS_LOOSE_REFUND_FISCAL', message: tmsg('Yazar kasa bağlıyken fişsiz iade yapılamaz. Adisyonu bulup oradan iade edin.') });
}

/** Kalemleri eklenmiş adisyonun iadesi; onay, belge ve iade fişi. Olay kaydının gövdesini döner. */
export async function looseRefund(env: PayEnv, input: LooseRefundInput) {
  const { tx, ctx, t, now } = env;
  // Adisyon numarasından sonra: açılış ve ödemeyle aynı kilit sırası.
  await requireOpenTill(tx, ctx);
  const invalid = (message: string) => new BadRequestException({ statusCode: 400, code: 'POS_REFUND_INVALID', message });
  const method = await findMethod(env, input.methodId);
  assertMethodRole(env, method);
  if (!METHOD_KINDS.includes(method.kind)) throw invalid(tmsg('Fişsiz iade yalnız nakit, kart, yemek kartı ya da mobil ödemeyle yapılır.'));
  // Cihaz iadeyi kendi çektiği ödemeye bağlar; burada öyle bir ödeme yoktur.
  if (method.kind !== 'CASH' && TERMINAL_CHANNELS.includes(method.terminalType) && env.terminal.available) {
    throw invalid(tmsg('Cihaza bağlı yöntemle fişsiz iade yapılamaz. Nakit ya da cihaza bağlı olmayan bir yöntem seçin.'));
  }
  const pricing = priceOf(t);
  const top = t.lines.filter((l) => !l.parentLineId && !l.removedAt);
  const nets = top.map((l) => pricing.tops.get(l.id)?.net ?? 0);
  const total = nets.reduce((a, x) => a + x, 0);
  const amount = input.amount ?? total;
  if (total <= 0) throw invalid(tmsg('İade tutarı sıfır.'));
  if (amount > total) throw invalid(tmsg('İade tutarı ürünlerin toplamını ({tutar}) aşamaz.', { tutar: tl(total, env) }));

  const r = await takeReason(env, 'REFUND');
  const approvalId = await gate(env, { action: 'REFUND', amount, summary: `Fişsiz iade #${t.number} ${tl(amount, env)} · ${r.reason ?? ''}`, always: tmsg('Fişsiz iade her zaman başka bir yetkilinin onayını ister.') });

  const shares = amount === total ? nets : allocate(amount, nets);
  const lines = top.map((l, i): RefundLine => ({ lineId: l.id, name: l.name, quantity: Number(l.quantity), amount: shares[i], productKey: l.productKey, taxRateBp: l.taxRateBp }));
  const parts = [{ kind: method.kind as string, name: method.name, amount, status: 'SUCCESS', methodId: method.id }];
  const refundId = randomUUID();
  const payments = parts as unknown as Prisma.InputJsonValue;
  await tx.posRefund.create({
    data: {
      id: refundId, accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, ticketId: t.id, seq: 1, kind: LOOSE_REFUND,
      lines: lines as unknown as Prisma.InputJsonValue, amount, payments, restock: input.restock, reason: r.reason ?? '', note: r.note,
      byMembershipId: ctx.membershipId, byName: ctx.staffName, terminalId: ctx.terminalId, approvalId, createdAt: now,
    },
  });
  for (const l of lines) await tx.posTicketLine.update({ where: { id: l.lineId }, data: { refundedQuantity: new Prisma.Decimal(l.quantity) } });
  const saleId = await writeReturnSale(env, { seq: 1, lines, parts, restock: input.restock, reason: ['fişsiz iade', r.reason, r.note].filter(Boolean).join(' · ') });
  await tx.posRefund.update({ where: { id: refundId }, data: { saleId, payments } });
  env.event.amount = amount;
  return { refundId, seq: 1, kind: LOOSE_REFUND, amount, restock: input.restock, reason: r.reason, ...(r.note ? { note: r.note } : {}), lines: lines.map(({ lineId, name, quantity, amount: a }) => ({ lineId, name, quantity, amount: a })), payments: parts };
}
