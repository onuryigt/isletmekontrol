/**
 * Uygulama ödemesinin iadesi. Para iki kez geri verilmez, yarıda kalan iade kaybolmaz:
 *
 * 1. Tutar önce ödemede ayrılır (`refunded_amount`) ve PENDING iade satırı yazılır: ikinci iade kalanı aşamaz.
 * 2. Sağlayıcı veritabanı işleminin dışında çağrılır; satırın kimliği sağlayıcıya giden istek kimliğidir.
 *    Yanıt kaybolursa satır PENDING kalır ve saat aynı kimlikle yeniden sorar.
 * 3. Sonuç yazılır. Ödeme ancak bütün iadeleri sağlayıcıda tamamlanınca kapanır (REFUNDED ya da CANCELLED).
 *
 * Adisyondan yapılan iade ve ödeme silme aynı yoldan geçer (`ticketPaymentReturned`): ayırma, adisyon
 * komutuyla aynı işlemde yazılır.
 */
import { Logger } from '@nestjs/common';
import { MobilePayment, MobilePaymentRefund, Prisma } from '@prisma/client';

import type { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { tmsg } from '../i18n/msg';
import type { StaffCtx } from '../pos/pos-auth.service';
import { APP_METHOD_PROVIDER, MOBILE_PAYMENT_UNAVAILABLE, MobilePayProvider } from './mobile-pay';

/** Yanıtı gelmeyen sağlayıcı isteği bu süreden sonra yeniden sorulur; süren iade ve işleme kilidi de o kadar tutulur. */
export const ATTEMPT_MS = 2 * 60_000;
export type CloseAction = 'REFUND' | 'CANCEL';
export type RefundLine = { lineId: string; name: string; quantity: number; amount: number };

export const lockFree = (now = Date.now()): Prisma.MobilePaymentWhereInput => ({ OR: [{ refundLockAt: null }, { refundLockAt: { lt: new Date(now - ATTEMPT_MS) } }] });

/** Siparişi açılamamış ya da kalanı bütünüyle iade edilecek ödemenin kalanı. */
export const leftOf = (p: Pick<MobilePayment, 'amount' | 'refundedAmount'>) => p.amount - p.refundedAmount;

export interface Reserve {
  amount: number;
  reason: string;
  byName: string;
  byMembershipId?: string | null;
  lines?: RefundLine[] | null;
  ticketAction: 'NONE' | 'REPOST' | 'TICKET_REFUND';
  ticketRef?: string | null;
  closeAction?: CloseAction | null;
  clientRequestId?: string | null;
}

/** Tutarı ayırır; ödeme alınmış değilse ya da kalan yetmiyorsa null. */
export async function reserveRefund(tx: Tx, p: Pick<MobilePayment, 'id' | 'accountId' | 'businessId'>, r: Reserve): Promise<MobilePaymentRefund | null> {
  const n = await tx.$executeRaw`
    UPDATE mobile_payments SET refunded_amount = refunded_amount + ${r.amount}
    WHERE id = ${p.id}::uuid AND account_id = ${p.accountId}::uuid AND status = 'PAID' AND refunded_amount + ${r.amount} <= amount`;
  if (!n) return null;
  return tx.mobilePaymentRefund.create({ data: {
    accountId: p.accountId, businessId: p.businessId, paymentId: p.id, amount: r.amount, reason: r.reason.slice(0, 200), byName: r.byName, byMembershipId: r.byMembershipId ?? null,
    ...(r.lines ? { lines: r.lines as unknown as Prisma.InputJsonValue } : {}),
    ticketAction: r.ticketAction, ticketRef: r.ticketRef ?? null, closeAction: r.closeAction ?? null, clientRequestId: r.clientRequestId ?? null, status: 'PENDING',
  } });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const findRefund = (db: PrismaService, accountId: string, id: string) => db.run({ accountId }, (tx) => tx.mobilePaymentRefund.findUniqueOrThrow({ where: { id } }));

/**
 * İadeyi sonuca bağlar; bağlantı tutmadan sağlayıcıyı bekler. Aynı anda yalnız bir istek sağlayıcıya gider,
 * öbürü kısa süre sonucunu bekler. `release`: kesin rette ayrılan tutar geri bırakılır (adisyon o tutarla
 * düzeltilmediyse); yoksa satır FAILED kalır ve yetkili yeniden dener (`retry`).
 */
export async function settleRefund(db: PrismaService, pay: MobilePayProvider, accountId: string, id: string, opts: { release?: boolean; retry?: boolean } = {}): Promise<MobilePaymentRefund> {
  const claimed = await db.run({ accountId }, async (tx) => {
    const now = new Date();
    const n = await tx.mobilePaymentRefund.updateMany({
      where: { id, OR: [{ status: 'PENDING', OR: [{ attemptedAt: null }, { attemptedAt: { lt: new Date(now.getTime() - ATTEMPT_MS) } }] }, ...(opts.retry ? [{ status: 'FAILED' }] : [])] },
      data: { status: 'PENDING', attemptedAt: now, error: null },
    });
    return n.count ? tx.mobilePaymentRefund.findUniqueOrThrow({ where: { id }, include: { payment: true } }) : null;
  });
  if (!claimed) {
    for (let i = 0; ; i++) {
      const row = await findRefund(db, accountId, id);
      if (row.status !== 'PENDING' || i >= 12) return row;
      await sleep(250);
    }
  }
  const p = claimed.payment;
  let result: { ok: boolean; error?: string };
  if (pay.driver === 'NONE' || p.provider !== pay.driver) result = { ok: false, error: MOBILE_PAYMENT_UNAVAILABLE };
  else {
    try {
      result = await pay.refund({ reference: p.providerRef ?? p.id, amount: claimed.amount, key: claimed.declines ? `${id}:${claimed.declines}` : id });
    } catch {
      return db.run({ accountId }, (tx) => tx.mobilePaymentRefund.update({ where: { id }, data: { error: tmsg('Ödeme kuruluşu yanıt vermedi; sonuç yeniden sorulacak.') } }));
    }
  }
  return db.run({ accountId }, async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM mobile_payments WHERE id = ${p.id}::uuid AND account_id = ${accountId}::uuid FOR UPDATE`;
    const release = !result.ok && !!opts.release;
    const done = await tx.mobilePaymentRefund.updateMany({ where: { id, status: 'PENDING' }, data: {
      status: result.ok ? 'DONE' : release ? 'CANCELLED' : 'FAILED', settledAt: new Date(),
      error: result.ok ? null : (result.error ?? 'İade yapılamadı.').slice(0, 300), ...(result.ok ? {} : { declines: { increment: 1 } }),
    } });
    if (done.count && release) await tx.mobilePayment.update({ where: { id: p.id }, data: { refundedAmount: { decrement: claimed.amount } } });
    if (done.count && result.ok) await closeIfReturned(tx, p.id, claimed);
    return tx.mobilePaymentRefund.findUniqueOrThrow({ where: { id } });
  });
}

/** Tutarın tamamı sağlayıcıda geri verildiyse ödeme kapanır. */
async function closeIfReturned(tx: Tx, paymentId: string, r: MobilePaymentRefund) {
  const p = await tx.mobilePayment.findUniqueOrThrow({ where: { id: paymentId } });
  if (p.status !== 'PAID' || leftOf(p) > 0 || (await tx.mobilePaymentRefund.count({ where: { paymentId, status: { in: ['PENDING', 'FAILED'] } } }))) return;
  await tx.mobilePayment.update({ where: { id: paymentId }, data: { status: r.closeAction === 'CANCEL' ? 'CANCELLED' : 'REFUNDED', closedAt: new Date(), closedByName: r.byName, closeReason: r.reason } });
}

// ---------- Adisyondan yapılan iade ----------

/**
 * Panelin adisyon komutuyla birlikte yazılacak iadesi (kısmi iade, ödemeyi kapatma). Komut kendi işleminde
 * çalışır; niyet komutun oturum nesnesine bağlanır ki ayırma o işlemde, bir kez yazılsın.
 */
export type RefundIntent = Pick<Reserve, 'reason' | 'lines' | 'closeAction' | 'clientRequestId'> & { paymentId: string; amount?: number; /** Komutun yazdığı iade; komut daha önce işlendiyse boş kalır. */ refundId?: string };
const intents = new WeakMap<object, RefundIntent>();
export const withRefundIntent = (ctx: StaffCtx, intent: RefundIntent) => void intents.set(ctx, intent);

let settle: ((accountId: string, refundId: string) => Promise<unknown>) | null = null;
export const onTicketRefund = (fn: typeof settle) => void (settle = fn);

type TicketPayment = { id: string; ticketId: string; kind: string; provider: string | null; source: string; amount: number };

/** Adisyon ödemesinin uygulama ödemesi; yoksa null. Gel-al siparişinde tahsilat paketin "çevrimiçi" ödemesidir. */
export async function mobilePaymentOf(tx: Tx, p: TicketPayment): Promise<MobilePayment | null> {
  if (p.kind === 'MOBILE' && p.provider === APP_METHOD_PROVIDER) {
    return (await tx.mobilePayment.findFirst({ where: { ticketPaymentId: p.id } }))
      // Adisyona yeni işlendi, bağı henüz yazılmadı.
      ?? tx.mobilePayment.findFirst({ where: { ticketId: p.ticketId, ticketPaymentId: null, postedAt: null, status: 'PAID', refundLockAt: { not: null } } });
  }
  if (p.kind !== 'ONLINE' || p.source !== 'DELIVERY') return null;
  const order = await tx.mobileOrder.findFirst({ where: { ticketId: p.ticketId, kind: 'PICKUP', paymentId: { not: null } }, select: { paymentId: true } });
  return order ? tx.mobilePayment.findUnique({ where: { id: order.paymentId! } }) : null;
}

/**
 * Adisyonda geri verilen tutar uygulama ödemesindense iadesi aynı işlemde yazılır, işlem bitince sağlayıcıya
 * gider. Kasiyer para vermez: tutar üyenin kartına döner.
 */
export async function ticketPaymentReturned(tx: Tx, ctx: StaffCtx, p: TicketPayment, amount: number, how: { reason: string | null; ref?: string }) {
  const linked = await mobilePaymentOf(tx, p);
  if (!linked) return;
  // Panelden süren iade varsa bitmesi beklenir; kalan kilitten sonra okunur.
  await tx.$queryRaw`SELECT 1 FROM mobile_payments WHERE id = ${linked.id}::uuid FOR UPDATE`;
  const m = await tx.mobilePayment.findUniqueOrThrow({ where: { id: linked.id } });
  if (m.status !== 'PAID') return;
  const found = intents.get(ctx);
  const intent = found?.paymentId === m.id ? found : null;
  // Ödeme silindi, panel kalanı yeniden işleyecek ya da ödemeyi kapatacak.
  const repost = !!intent && !how.ref;
  const due = Math.min(intent?.amount ?? amount, leftOf(m));
  if (due <= 0) return;
  const row = await reserveRefund(tx, m, {
    amount: due, reason: intent?.reason ?? (how.reason || 'Adisyonda iade edildi'), byName: ctx.staffName, byMembershipId: ctx.membershipId ?? null, lines: intent?.lines,
    ticketAction: repost && !intent.closeAction ? 'REPOST' : 'TICKET_REFUND', ticketRef: how.ref ?? p.id, closeAction: intent?.closeAction, clientRequestId: intent?.clientRequestId,
  });
  if (!row) return;
  if (intent) intent.refundId = row.id;
  if (repost) await tx.mobilePayment.update({ where: { id: m.id }, data: { ticketPaymentId: null, postedAt: null } });
  // Panel sonucu kendi isteğinde bekler.
  if (!intent) onCommit(() => settle?.(ctx.accountId, row.id).catch(() => Logger.warn('Uygulama ödemesinin iadesi yeniden denenecek.')));
}
