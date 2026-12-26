import { APP_METHOD_PROVIDER, mobilePayFromEnv, paymentMethodAvailable } from '../mobile-app/mobile-pay';
import { linkByHand, mobilePaymentOf, ticketPaymentReturned } from '../mobile-app/mobile-refund';
import { guardPosOpening } from '../modules/pos-operation-lock';
/**
 * POS-5: ödeme motoru (docs/pos-5.md). `PosTicketsService.apply` komutu
 * sürüm, kira ve terminal rolü denetiminden geçirdikten sonra POS-5
 * komutlarını buraya yollar:
 *
 * - PAY: parçalı ödeme. Biçimler: FULL (kalanın tamamı; kalem gönderilmez,
 *   indirimli/servisli adisyon "kısmi" sayılmaz), AMOUNT (serbest tutar ≤
 *   kalan), ITEMS (kalem + adet; tutar sunucuda kalemin net payından), SPLIT
 *   (süren bölmenin sıradaki payı). Nakitte alınan ve para üstü kaydedilir;
 *   bahşiş adisyon toplamına sayılmaz. Kart terminaline giden ödeme PENDING
 *   yazılır; terminal işlem bittikten sonra çağrılır (`after.charges`) ve
 *   sonucu ikinci işlemde uygulanır (`applyChargeResult` + `finishTotals`).
 * - SET_SPLIT: 1/n (2–999 kişi) ya da kişiye/kaleme göre bölme; null bitirir.
 * - CLOSE: tutar eşitliğiyle kapatma (autoCloseOnPaid kapalıyken).
 * - PAYMENT_VOID / PAYMENT_EDIT: ödeme silme (kartlıda cihazda iptal) ve
 *   yöntem düzeltme; onay kuralı PAYMENT_DELETE / PAYMENT_EDIT.
 * - PAYMENT_RETURN: açık adisyonda, kasası sayılmış ya da günü kapanmış ödemeyi
 *   açık kasadan geri verme (yetki, sebep ve onay kuralı REFUND).
 * - REOPEN: ödenmiş adisyonu yeniden açar (onay kuralı REOPEN).
 * - REFUND: ödenmiş adisyonda kısmi/tam iade; ayrı RETURN satış kaydı.
 *
 * Tür kuralları (cari, sadakat, personel puanı) `payment-kinds.ts`'te;
 * ödenmezin kuralı (yetki, sebep, paylaştırma) buradadır.
 *
 * Kardo'dan aynen alınan sabitler: 1/n kişi sayısı 2–999 ve kuruşun son
 * kişide kalması (kod/B-odeme.md §1.3), bekleyen kartta 10/90 sn, banka
 * QR'da 60 sn (§1.9; `card-terminal.ts`).
 */
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import type { Tx } from '../db/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { NormalizedSale } from '../sales/normalized';
import type { CardTerminal, TerminalResult } from './card-terminal';
import { posTableKey, saleItemKey, SaleItemOut, saleItemsByLine, taxLabelOf } from './mirror';
import { allocate, vatOf } from './money';
import { prepareAccountPayment, prepareLoyaltyPayment, prepareStaffPointsPayment, reverseAccountPayment, reverseLoyaltyPayment, reverseStaffPointsPayment, type AllocationRow, type KindInput, type KindResult, type PaymentRef } from './payment-kinds';
import type { PaymentProof } from './payment-proof';
import type { PayMode } from './pos.dto';
import type { StaffCtx } from './pos-auth.service';
import { priceOf, type Pricing } from './pricing';
import { LINE_MODES, rewardRefundOrder, returnedPoints, type LoyaltySnapshot } from './loyalty-products';
import { bump, holdProgram } from '../loyalty/loyalty-pool';
import { assertMethodLoyaltyAllowed } from './loyalty-pay';
import { writeMirror } from './sales-bridge';
import { canTakePayment, ROLE_LABEL, type PosSettingsValues, type TerminalRole } from './settings';
import { allocateOpen, distributeRefund, equalShare, isValidSplitParts, itemShares, lineShare, SERVICE_ROW, ShareError, ShareLine, unpaidNetOf } from './split';
import { gate, isDraft, livePayments, OpsEnv, takeReason, tl, type LineRow, type TicketRowLike } from './ticket-ops';
import { lockAccounts } from './account-matching';
import { cashOf, takeCash, type CashOver } from './cash-limit';
import { movesToOpenDay } from './drawer/session-day';
import { dayClosed, refuse, tillRequired } from './drawer/rules';
import { clientTime, offlineCloseAt } from './offline-time';
import { tmsg } from '../i18n/msg';

export const POS5_COMMANDS = new Set(['PAY', 'SET_SPLIT', 'CLOSE', 'PAYMENT_VOID', 'PAYMENT_EDIT', 'PAYMENT_RETURN', 'REOPEN', 'REFUND']);
/** Ödenmiş (PAID) adisyonda çalışan komutlar; diğerleri 409 TICKET_CLOSED. */
export const PAID_TICKET_COMMANDS = new Set(['REOPEN', 'REFUND', 'PAYMENT_EDIT']);
/** Kart terminaline giden yöntem türleri (yöntemin `terminalType`'ı). */
export const TERMINAL_CHANNELS = ['CARD', 'MEAL_CARD_APP', 'MOBILE', 'BANK_QR'];
/** Tür kuralı olan ödemeler: terminale gitmez, bahşiş almaz, düzenlenemez. */
const SPECIAL_KINDS = ['ACCOUNT', 'LOYALTY', 'STAFF_POINTS', 'UNPAID'];
/** Tahsil edilmeyen ödemeler: iade edilmez, ciroya girmez. */
const NOT_COLLECTED = ['UNPAID', 'STAFF_POINTS'];
const TERMINAL_SOURCES = ['TERMINAL', 'QR'];
/** Kasaya para girmeyen ödemeler: ikram ya da indirimdir. */
const NO_MONEY_KINDS = [...NOT_COLLECTED, 'LOYALTY'];
const requiresCardApproval = (m: { kind: string; terminalType: string }) =>
  TERMINAL_CHANNELS.includes(m.terminalType) || ['CARD', 'MEAL_CARD', 'MOBILE'].includes(m.kind);

/** POS-10b: kesikken "sonra eşle" ile alınabilen kart türleri (bağımsız cihazdan çekilir). */
export const CARD_LATER_KINDS = ['CARD', 'MEAL_CARD'];

type PaymentRow = Prisma.PosTicketPaymentGetPayload<object>;

export interface ChargeJob {
  paymentId: string;
  amount: number;
  tip: number;
  channel: string;
  provider: string | null;
}

/** İşlem bittikten sonra yapılacak terminal çağrıları (terminal işlem içinde çağrılmaz). */
export interface AfterOps {
  charges: ChargeJob[];
  voids: { paymentId: string; txId: string | null }[];
  refunds: { refundId: string; paymentId: string; txId: string | null; amount: number }[];
}
export const emptyAfter = (): AfterOps => ({ charges: [], voids: [], refunds: [] });

export interface PayEnv extends OpsEnv {
  role: TerminalRole;
  terminal: CardTerminal;
  cardLaterAllowed?: boolean;
  notifications: NotificationsService | null;
  after: AfterOps;
  /** Ayrı işlemde doğrulanan personel PIN'i ya da sadakat kodu. */
  proof?: PaymentProof;
}

/** Ödemenin toplamlarını güncelleyen yerler (komut ya da terminal sonucu) için en dar bağlam. */
export type TotalsEnv = Pick<OpsEnv, 'tx' | 'ctx' | 't' | 'ticketData' | 'settings' | 'now' | 'effects'>;

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });
const unprocessable = (code: string, message: string, extra: object = {}) => new UnprocessableEntityException({ statusCode: 422, code, message, ...extra });
const NO_LOCK = { lockMembershipId: null, lockName: null, lockTerminalId: null, lockTerminalName: null, lockSince: null, lockExpiresAt: null };
const branchOf = (ctx: StaffCtx) => ({ id: ctx.branchId, businessId: ctx.businessId });
const round3 = (q: number) => Math.round(q * 1000) / 1000;

// ---- Hesap ----

export { priceOf };

export const PAID_STATUSES = ['SUCCESS', 'PENDING_DEVICE_VOID'];
/** Kasaya ve güne giren para. Açık adisyonda geri verilen ödeme (`RETURNED`) adisyona sayılmaz ama alındığı kasada ve günde kalır. */
export const TAKEN_STATUSES = [...PAID_STATUSES, 'RETURNED'];

/** Ödemelerin toplamları: ödenen (bahşiş hariç), bekleyen, bahşiş, para üstü. Cihazda iptali beklenen ödeme hâlâ ödenmiş sayılır. */
export function paymentSums(payments: { status: string; amount: number; tip: number; change: number }[]) {
  let paid = 0;
  let pending = 0;
  let tip = 0;
  let change = 0;
  for (const p of payments) {
    if (PAID_STATUSES.includes(p.status)) {
      paid += p.amount;
      tip += p.tip;
      change += p.change;
    } else if (p.status === 'PENDING') pending += p.amount;
  }
  return { paid, pending, tip, change };
}

export function shareLines(t: Pick<TicketRowLike, 'lines'>, pricing: Pricing): ShareLine[] {
  return t.lines
    .filter((l) => !l.removedAt && !l.parentLineId)
    .map((l) => ({ id: l.id, net: pricing.tops.get(l.id)?.net ?? 0, quantity: Number(l.quantity), paidQuantity: Number(l.paidQuantity), paidAmount: l.paidAmount }));
}

// ---- Bölme ----

type SplitBoundary = { since: string; priorPaymentIds?: string[] };
export type SplitState = SplitBoundary & (
  { mode: 'EQUAL'; parts: number } |
  { mode: 'ITEMS'; groups: { label: string; lines: { lineId: string; quantity: number }[] }[] }
);

// Ad ve kişi sayısı aynı milisaniyede bile tekrarlanabilir. Adisyon kilidi
// altında önceki ödeme kimliklerini saklarız. Eski kayıtlarda yalnız tarih var.
function currentSplitPayments(payments: PaymentRow[], split: SplitBoundary) {
  const previous = split.priorPaymentIds ? new Set(split.priorPaymentIds) : null;
  const since = Date.parse(split.since);
  return livePayments({ payments }).filter(p => p.mode === 'SPLIT' &&
    (previous ? !previous.has(p.id) : p.createdAt.getTime() >= since));
}

function splitOf(t: { split: Prisma.JsonValue | null }): SplitState | null {
  const s = t.split as SplitState | null;
  return s && (s.mode === 'EQUAL' || s.mode === 'ITEMS') ? s : null;
}

/** 1/n bölmede ödenen pay sayısı: bölme başladıktan sonra bu bölmeyle alınan (geçerli) ödemeler. */
function equalPaidParts(payments: PaymentRow[], s: Extract<SplitState, { mode: 'EQUAL' }>) {
  return currentSplitPayments(payments, s).filter(p => p.splitOf === s.parts).length;
}

/** Ekrandaki bölme özeti (TicketView.split). */
export function splitView(t: { split: Prisma.JsonValue | null; payments: PaymentRow[]; lines: LineRow[] }, pricing: Pricing, remaining: number) {
  const s = splitOf(t);
  if (!s) return null;
  if (s.mode === 'EQUAL') {
    const paidParts = Math.min(s.parts, equalPaidParts(t.payments, s));
    return { mode: 'EQUAL' as const, parts: s.parts, paidParts, nextShare: equalShare(remaining, Math.max(1, s.parts - paidParts)) };
  }
  const live = currentSplitPayments(t.payments, s);
  const shares = shareLines(t, pricing);
  return {
    mode: 'ITEMS' as const,
    groups: s.groups.map((g) => {
      const pay = live.find((p) => p.mode === 'SPLIT' && p.splitLabel === g.label);
      let amount = pay?.amount ?? 0;
      if (!pay) {
        try {
          amount = itemShares(shares, g.lines).reduce((a, x) => a + x.amount, 0);
        } catch {
          amount = 0;
        }
      }
      return { label: g.label, lines: g.lines, amount, paid: !!pay };
    }),
  };
}

// ---- Ortak ----

function requireTakePayment(env: Pick<PayEnv, 'ctx' | 'role'>) {
  if (!canTakePayment(env.role)) throw new ForbiddenException({ statusCode: 403, code: 'TERMINAL_ROLE', role: env.role, message: tmsg('Bu terminal "{role}" olarak ayarlı; ödeme alamaz, hesabı kasaya gönderin.', { role: ROLE_LABEL[env.role] }) });
  if (!env.ctx.access.coversBranch('POS_TAKE_PAYMENT', branchOf(env.ctx))) throw new ForbiddenException({ statusCode: 403, code: 'POS_PAYMENT_NOT_ALLOWED', message: 'Ödeme alma yetkiniz yok.' });
}

/** Taslak kalem kuralı: ayar açıksa taslak varken ödeme/kapanış yok; kapalıysa bu kişinin taslakları kayda geçer. */
async function settleDrafts(env: PayEnv) {
  const drafts = env.top.filter((l) => !l.sentAt);
  if (!drafts.length) return;
  if (env.settings.payRequiresSaved) {
    throw conflict('POS_DRAFT_LINES', tmsg('Kaydedilmemiş ürünler var: {lines}. Önce kaydedin.', { lines: drafts.map((l) => l.name).join(', ') }), { lines: drafts.map((l) => ({ id: l.id, name: l.name, mine: isDraft(l, env.t, env.ctx.membershipId) })) });
  }
  await env.tx.posTicketLine.updateMany({ where: { ticketId: env.t.id, sentAt: null, removedAt: null, addedByMembershipId: env.ctx.membershipId }, data: { sentAt: env.now } });
}

async function findMethod(env: PayEnv, id: string | undefined) {
  if (!id) throw bad('POS_COMMAND_INVALID', tmsg('Ödeme yöntemini seçin.'));
  const m = await env.tx.posPaymentMethod.findUnique({ where: { id } });
  if (!m || m.businessId !== env.ctx.businessId || m.archivedAt || !paymentMethodAvailable(m)) throw bad('POS_PAYMENT_METHOD_INVALID', tmsg('Ödeme yöntemi bulunamadı.'));
  return m;
}

function findPayment(env: PayEnv, id: string | undefined): PaymentRow {
  if (!id) throw bad('POS_COMMAND_INVALID', tmsg('Ödemeyi seçin.'));
  const p = env.t.payments.find((x) => x.id === id);
  if (!p) throw new NotFoundException({ statusCode: 404, code: 'POS_PAYMENT_NOT_FOUND', message: 'Ödeme bulunamadı.' });
  return p;
}

const shareFail = (e: unknown) => {
  if (e instanceof ShareError) return e.code === 'LINE_PAID' ? conflict('LINE_PAID', e.message, { lineId: e.lineId }) : bad(e.code, e.message, { lineId: e.lineId });
  return e;
};

// Eski deneme sürümünde müşteri uygulaması yalnız PANEL kaynağıyla,
// personel olmadan ödeme yazıyordu. Normal mobil terminal ve personel
// ödemelerini etkilemeden bu satırların kasayı kapatmasını engelle.
function hasDisabledAppPayment(rows: PaymentRow[]) {
  return rows.some(p => p.status === 'SUCCESS' && p.kind === 'MOBILE' && p.provider === APP_METHOD_PROVIDER &&
    p.source === 'PANEL' && !p.takenByMembershipId) && mobilePayFromEnv().driver === 'NONE';
}

/** Kapatma: durum, kira, masa kuralı. */
async function close(env: TotalsEnv, closeAt?: Date) {
  const { tx, ctx, t, now } = env;
  Object.assign(env.ticketData, { status: 'PAID', closedAt: closeAt ?? now, closedByName: ctx.staffName, payingAt: null, ...NO_LOCK });
  await tx.posTicketLine.updateMany({ where: { ticketId: t.id, sentAt: null, removedAt: null }, data: { sentAt: now } });
  // Ayar kapalıysa ödenen masa "temizlenecek" olur (masada başka açık adisyon yoksa).
  if (t.tableId && !env.settings.closeTableOnPay) {
    const others = await tx.posTicket.count({ where: { tableId: t.tableId, status: 'OPEN', id: { not: t.id } } });
    if (!others) await tx.posTable.update({ where: { id: t.tableId }, data: { dirtyAt: now } });
  }
  if (t.tableId) env.effects.floor = true;
}

/**
 * Ödemelerden adisyon toplamlarını yeniden hesaplar (ödenen, bekleyen,
 * bahşiş, para üstü); `autoCloseOnPaid` açıksa ve kalan 0 (bekleyen yok)
 * ise adisyonu kapatır. `total`: adisyonun güncel tutarı.
 */
export async function finishTotals(env: TotalsEnv, total: number, closeAt?: Date): Promise<{ paid: number; pending: number; closed: boolean }> {
  const rows = await env.tx.posTicketPayment.findMany({ where: { ticketId: env.t.id } });
  const s = paymentSums(rows);
  Object.assign(env.ticketData, { paidTotal: s.paid, pendingTotal: s.pending, tipTotal: s.tip, changeGiven: s.change });
  const status = (env.ticketData.status as string | undefined) ?? env.t.status;
  let closed = false;
  if (status === 'OPEN' && env.settings.autoCloseOnPaid && s.pending === 0 && s.paid === total &&
      !hasDisabledAppPayment(rows) && rows.some((p) => p.status === 'SUCCESS') && !rows.some((p) => p.status === 'PENDING_DEVICE_VOID' || p.status === 'PENDING')) {
    await close(env, closeAt);
    closed = true;
  }
  return { paid: s.paid, pending: s.pending, closed };
}

/** Paket sürücüsünün doğruladığı tahsilat. Kapıdaki kartı kasada yeniden çekmeyiz. */
export async function recordDeliveryPayment(env: TotalsEnv & { role: TerminalRole }, channel: string, amount: number) {
  requireTakePayment(env);
  const { tx, ctx, t, now } = env;
  if (channel !== 'ONLINE' && channel !== 'CARD' && channel !== 'CASH') throw bad('POS_PAYMENT_METHOD_INVALID', tmsg('Paket ödeme türü geçersiz.'));
  if (livePayments(t).length || amount !== priceOf(t).total || amount !== t.total) {
    throw conflict('TICKET_UNBALANCED', tmsg('Paket tahsilatı adisyonla uyuşmuyor.'));
  }
  const name = { ONLINE: 'Çevrimiçi ödendi', CARD: 'Teslimde kart', CASH: 'Teslimde nakit' }[channel];
  const payment = await tx.posTicketPayment.create({
    data: {
      accountId: ctx.accountId, ticketId: t.id, kind: channel, name, amount, status: 'SUCCESS', source: 'DELIVERY',
      tendered: channel === 'CASH' ? amount : null, takenByMembershipId: ctx.membershipId, takenByName: ctx.staffName, settledAt: now,
      terminalId: ctx.terminalId || null,
    },
  });
  // Kurye parayı kapıda aldı: teslim reddedilmez, sınırı aşan nakit işaretlenir.
  if (channel === 'CASH') await ticketCash(env, payment.id, [], amount, 'COURIER');
  // Teslim, paket panosunda açıkça verilen kapatma komutudur.
  const done = await finishTotals({ ...env, settings: { ...env.settings, autoCloseOnPaid: true } }, amount);
  if (!done.closed) throw conflict('TICKET_UNBALANCED', tmsg('Paket tahsilatı tamamlanamadı.'));
  return { paymentId: payment.id, kind: channel, amount, name };
}

/** Kalem paylarını (ödenen adet/tutar) ekler ya da geri alır. */
async function applyLineShares(tx: Tx, shares: Prisma.JsonValue | null, sign: 1 | -1) {
  for (const s of (shares as { lineId: string; quantity: number; amount: number }[] | null) ?? []) {
    await tx.posTicketLine.update({ where: { id: s.lineId }, data: { paidQuantity: { increment: new Prisma.Decimal(sign * s.quantity) }, paidAmount: { increment: sign * s.amount } } });
  }
}

const refOf = (p: PaymentRow): PaymentRef => ({ id: p.id, refundedAmount: p.refundedAmount, kind: p.kind, amount: p.amount, partyId: p.partyId, loyaltyMemberId: p.loyaltyMemberId, loyaltyTxId: p.loyaltyTxId, staffMembershipId: p.staffMembershipId });

/** Tür hareketini (cari, sadakat, personel puanı) geri alır. */
async function reverseKind(tx: Tx, ctx: StaffCtx, p: PaymentRow, amount: number, why: string) {
  if (amount <= 0) return;
  if (p.kind === 'ACCOUNT') await reverseAccountPayment(tx, ctx, refOf(p), amount, why);
  else if (p.kind === 'LOYALTY') await reverseLoyaltyPayment(tx, ctx, refOf(p), amount, why);
  else if (p.kind === 'STAFF_POINTS') await reverseStaffPointsPayment(tx, ctx, refOf(p), amount, why);
}

/** Ödemeyi siler (VOIDED): kalem payları ve tür hareketi geri alınır. */
export async function voidPaymentRow(tx: Tx, ctx: StaffCtx, p: PaymentRow, info: { at: Date; reason: string | null; note: string | null; approvalId: string | null }) {
  await tx.posTicketPayment.update({ where: { id: p.id }, data: { status: 'VOIDED', voidedAt: info.at, voidedByName: ctx.staffName, voidReason: info.reason, voidNote: info.note, ...(info.approvalId ? { approvalId: info.approvalId } : {}) } });
  await applyLineShares(tx, p.lineShares, -1);
  await reverseKind(tx, ctx, p, p.amount - p.refundedAmount, 'Ödeme silindi');
  if (p.status === 'SUCCESS') await ticketPaymentReturned(tx, ctx, p, p.amount - p.refundedAmount, { reason: info.reason });
}

/**
 * Terminal sonucunu bekleyen ödemeye uygular. APPROVED → SUCCESS (banka
 * künyesiyle), DECLINED/CANCELLED → FAILED (kalem payları geri), TIMEOUT
 * ve PENDING → değişmez. Değiştiyse true.
 */
export async function applyChargeResult(tx: Tx, p: PaymentRow, r: TerminalResult, now: Date): Promise<boolean> {
  if (p.status !== 'PENDING') return false;
  if (r.outcome === 'APPROVED') {
    await tx.posTicketPayment.update({
      where: { id: p.id },
      data: { status: 'SUCCESS', settledAt: now, terminalTxId: r.txId ?? null, bankName: r.bankName ?? null, authCode: r.authCode ?? null, referenceNo: r.referenceNo ?? null, cardLast4: r.cardLast4 && /^\d{4}$/.test(r.cardLast4) ? r.cardLast4 : null, failureCode: null, failureMessage: null },
    });
    return true;
  }
  if (r.outcome === 'DECLINED' || r.outcome === 'CANCELLED') {
    await tx.posTicketPayment.update({ where: { id: p.id }, data: { status: 'FAILED', settledAt: now, failureCode: r.failureCode ?? r.outcome, failureMessage: r.message ?? (r.outcome === 'DECLINED' ? 'Ödeme reddedildi.' : 'Ödeme iptal edildi.') } });
    await applyLineShares(tx, p.lineShares, -1);
    return true;
  }
  return false;
}

// ---- PAY ----

/** Adisyonun nakit sınırı: adisyonda duran bütün nakit toplanır, bahşiş sayılmaz. */
function ticketCash({ tx, ctx, t }: Pick<PayEnv, 'tx' | 'ctx' | 't'>, recordId: string, payments: PaymentRow[], amount: number, taken?: 'OFFLINE' | 'COURIER'): Promise<CashOver | null> {
  const { accountId, businessId, branchId, staffName } = ctx;
  return takeCash(tx, { accountId, businessId, branchId, staffName, source: 'TICKET', recordId, ownerId: t.id, before: cashOf(payments, recordId), amount, taken });
}

async function pay(env: PayEnv) {
  const { tx, ctx, t, dto, now, settings } = env;
  if (dto.skipDeviceValidation !== undefined) throw bad('POS_SKIP_VALIDATION_REJECTED', tmsg('Cihaz doğrulaması istemciden kapatılamaz; yöntemin ayarı geçerlidir.'));
  // Kioskta üye kendi puanını kullanır: kasiyer ve ödeme yetkisi yoktur, yalnız sadakat yöntemi geçer.
  if (!env.proof?.kioskMemberId) requireTakePayment(env);
  if (!env.top.length) throw bad('POS_TICKET_EMPTY', tmsg('Adisyonda ürün yok.'));
  const pricing = priceOf(t);
  const total = pricing.total;
  // Tamamı ikram ya da %100 indirimli adisyon 0 ₺ ile kapanır.
  if (total <= 0 && pricing.subtotal <= 0) throw bad('POS_TICKET_EMPTY', tmsg('Adisyon tutarı sıfır.'));
  const method = await findMethod(env, dto.paymentMethodId);
  if (env.proof?.kioskMemberId && method.kind !== 'LOYALTY') throw bad('POS_PAYMENT_METHOD_INVALID', tmsg('Ödeme yöntemi bulunamadı.'));
  await settleDrafts(env);
  const live = livePayments(t);
  const sums = paymentSums(live);
  const remaining = total - sums.paid - sums.pending;
  const explicit = !!dto.mode;
  const mode: PayMode = dto.mode ?? (dto.lines?.length ? 'ITEMS' : dto.amount !== undefined ? 'AMOUNT' : 'FULL');
  // ---- POS-10b: çevrimdışı (kuyruktan gelen) ödeme ----
  const fromQueue = !!dto.offline;
  const matchLater = !!dto.matchLater;
  if (matchLater && !fromQueue) throw bad('POS_MATCH_LATER_ONLINE', tmsg('"Sonra eşle" yalnız çevrimdışı alınan kart ödemesinde kullanılır; internet varken kart terminalden çekilir.'));
  if (fromQueue) {
    // Kesikken yalnız nakit (ve ayarla, bağımsız cihazdan çekilmiş kart "sonra eşle") alınır. Kuyruğa yazılmış
    // nakit, ayar sonradan kapatılsa da reddedilmez: para kasaya girmiştir (bkz. docs/pos-cevrimdisi.md §14).
    const allowed = matchLater ? CARD_LATER_KINDS.includes(method.kind) : method.kind === 'CASH';
    if (matchLater && (!env.cardLaterAllowed || !method.allowCloseWithoutIntegration)) {
      throw conflict('POS_CARD_LATER_DISABLED', tmsg('Kartı sonra eşleme bu yöntem için kapalı. Kartı tekrar çekmeden cihaz kaydıyla birlikte yöneticinize başvurun.'));
    }
    if (!allowed) throw bad('POS_OFFLINE_PAYMENT_KIND', tmsg('Çevrimdışı yalnız nakit alınır; {name} internet ister.', { name: method.name }), { kind: method.kind });
    if (mode !== 'AMOUNT' && mode !== 'FULL') throw bad('POS_OFFLINE_PAYMENT_MODE', tmsg('Çevrimdışı ödeme tutarla alınır; kalem ve kişi bölme internet ister.'));
  }
  // Cihazın gördüğü kalan: farklıysa ödeme başka tutarla sessizce alınmaz.
  if (dto.expectedRemaining !== undefined && dto.expectedRemaining !== remaining) {
    throw conflict('POS_OFFLINE_PAY_STALE', tmsg('Ödeme işlenmedi: adisyonda kalan {remaining}, cihazda {expectedRemaining} görünüyordu.', { remaining: tl(Math.max(0, remaining)), expectedRemaining: tl(dto.expectedRemaining) }), {
      remaining: Math.max(0, remaining),
      expectedRemaining: dto.expectedRemaining,
      amount: dto.amount ?? null,
      total,
    });
  }
  const split = splitOf(t);
  if (dto.splitLabel !== undefined && (mode !== 'SPLIT' || split?.mode !== 'ITEMS' || !dto.lines?.length)) {
    throw bad('POS_SPLIT_INVALID', tmsg('Kişi seçtiğinizde ürün payını ve adetleri de gönderin.'));
  }
  let amount: number;
  let lineShares: { lineId: string; quantity: number; amount: number }[] | null = null;
  let splitPart: number | null = null;
  let splitOfN: number | null = null;
  let splitLabel: string | null = null;
  const shares = shareLines(t, pricing);
  try {
    if (mode === 'FULL') amount = remaining;
    else if (mode === 'AMOUNT') {
      if (dto.amount === undefined) throw bad('POS_PAYMENT_AMOUNT', tmsg('Tutarı girin.'));
      amount = dto.amount;
      // POS-1 uyumu: biçim verilmeden gelen tutar kalan tutara eşit olmalı (kısmi ödeme `mode: AMOUNT` ister).
      if (!explicit && amount !== remaining) throw bad('POS_PAYMENT_AMOUNT', tmsg('Ödeme tutarı kalan tutara eşit olmalı; kısmi ödeme için "Tutar" biçimini seçin.'), { remaining });
    } else if (mode === 'ITEMS') {
      lineShares = itemShares(shares, dto.lines ?? []);
      amount = lineShares.reduce((a, s) => a + s.amount, 0);
    } else {
      if (!split) throw bad('POS_SPLIT_NONE', tmsg('Süren bir hesap bölme yok.'));
      if (split.mode === 'EQUAL') {
        const paidParts = equalPaidParts(t.payments, split);
        if (paidParts >= split.parts) throw bad('POS_SPLIT_DONE', tmsg('Bölmenin bütün payları ödendi.'));
        amount = equalShare(remaining, split.parts - paidParts);
        splitPart = paidParts + 1;
        splitOfN = split.parts;
      } else {
        const paidLabels = new Set(currentSplitPayments(t.payments, split).map(p => p.splitLabel));
        const wanted = dto.lines?.length ? new Map(dto.lines.map(l => [l.lineId, l.quantity])) : null;
        if (wanted && wanted.size !== dto.lines?.length) throw bad('POS_SPLIT_INVALID', tmsg('Aynı kalem iki kez seçilemez.'));
        const candidates = split.groups.filter(g => {
          if (paidLabels.has(g.label)) return false;
          if (dto.splitLabel !== undefined && dto.splitLabel !== g.label) return false;
          if (!wanted) return true;
          return g.lines.length === wanted.size && g.lines.every(l => {
            if (!wanted.has(l.lineId)) return false;
            const quantity = wanted.get(l.lineId);
            return quantity === l.quantity || (dto.splitLabel === undefined && quantity == null);
          });
        });
        const group = candidates[0];
        if (wanted && group && candidates.slice(1).some(other => other.lines.some(line =>
          group.lines.find(l => l.lineId === line.lineId)?.quantity !== line.quantity)))
          throw bad('POS_SPLIT_INVALID', tmsg('Birden fazla pay eşleşti. Ürün adedini seçin.'));
        if (!group) throw bad('POS_SPLIT_DONE', wanted ? tmsg('Bu parça bulunamadı ya da ödendi.') : tmsg('Bölmenin bütün parçaları ödendi.'));
        lineShares = itemShares(shares, group.lines);
        amount = lineShares.reduce((a, s) => a + s.amount, 0);
        splitLabel = group.label;
      }
    }
  } catch (e) {
    throw shareFail(e);
  }
  if (amount < 0 || (amount === 0 && total > 0)) throw bad('POS_PAYMENT_AMOUNT', tmsg('Ödenecek tutar yok.'), { remaining });
  if (amount > remaining) {
    if (remaining <= 0 && sums.pending > 0) throw conflict('PAYMENT_PENDING', tmsg('Bekleyen kart ödemesi var; sonucunu bekleyin.'), { pendingTotal: sums.pending });
    throw unprocessable('PAYMENT_EXCEEDS_REMAINING', tmsg('Tutar kalan tutardan ({remaining}) fazla.', { remaining: tl(Math.max(0, remaining)) }), { remaining: Math.max(0, remaining), amount });
  }
  // Sadakatli adisyonda izinsiz yöntem (Kardo `loyalty_payment_method_not_allowed`).
  if (!method.loyaltyAllowed && live.some((p) => p.kind === 'LOYALTY')) throw unprocessable('METHOD_NOT_LOYALTY', tmsg('Sadakat kullanılan adisyonda {name} ile ödeme alınamaz.', { name: method.name }));
  await assertMethodLoyaltyAllowed(tx, { id: t.id, businessId: ctx.businessId, branchId: ctx.branchId, customerRef: t.customerRef }, method);
  const special = SPECIAL_KINDS.includes(method.kind);
  const tip = dto.tip ?? 0;
  if (tip > 0) {
    if (!settings.tipsEnabled) throw bad('POS_TIP_DISABLED', tmsg('Bu terminalde bahşiş kapalı.'));
    if (!method.allowTip || special) throw bad('POS_TIP_NOT_ALLOWED', tmsg('{name} ile bahşiş alınmaz.', { name: method.name }));
  }
  // Nakit: alınan ve para üstü kaydedilir. Alınan kalan tutardan azsa kısmi ödemedir (yalnız biçim verilmişse).
  let tendered: number | null = null;
  let change = 0;
  if (method.kind === 'CASH') {
    tendered = dto.tendered ?? amount + tip;
    if (tendered < amount + tip) {
      if (explicit && (mode === 'FULL' || mode === 'AMOUNT') && tendered > tip) amount = tendered - tip;
      else throw bad('POS_TENDERED_SHORT', tmsg('Alınan nakit tutardan az.'), { due: amount + tip });
    }
    change = tendered - amount - tip;
  }
  if (method.kind === 'STAFF_POINTS' && mode !== 'ITEMS') throw bad('POS_STAFF_ITEMS', tmsg('Personel puanıyla ödeme kalem seçilerek alınır.'));

  // Ödenmez: yetki (yerinde onay yok), sebep zorunlu.
  let reason: { reason: string | null; note: string | null } = { reason: null, note: null };
  if (method.kind === 'UNPAID') {
    if (!ctx.access.coversBranch('POS_UNPAID', branchOf(ctx))) throw new ForbiddenException({ statusCode: 403, code: 'POS_UNPAID_NOT_ALLOWED', message: '"Ödenmez" ile kapatma yetkiniz yok.' });
    reason = await takeReason(env, 'UNPAID');
  }

  const terminalMethod = !special && requiresCardApproval(method);
  const integrated = terminalMethod && TERMINAL_CHANNELS.includes(method.terminalType) && !!ctx.terminalId && env.terminal.available;
  if (dto.externalCardConfirmed && (!terminalMethod || integrated || matchLater || !ctx.terminalId)) {
    throw conflict('POS_CARD_ROUTE_CHANGED', tmsg('Kart işlem yolu değişti. Tekrar çekim yapmadan cihaz kaydını kontrol edin.'));
  }
  if (terminalMethod && amount + tip > 0 && !integrated && !matchLater) {
    if (!method.allowCloseWithoutIntegration)
      throw conflict('TERMINAL_UNAVAILABLE', method.name + ' için bağlı cihaz onayı zorunlu. Ödemeyi bağlı kasadan alın.');
    if (ctx.terminalId && !dto.externalCardConfirmed)
      throw conflict('EXTERNAL_CARD_CONFIRM_REQUIRED', tmsg('Bağlı cihaz yok. Menüyü yenileyin ve yalnızca ayrı cihazda onaylanmış ödemeyi kaydedin.'));
  }
  if ((dto.externalCardConfirmed || matchLater || (integrated && dto.amount !== undefined)) && dto.amount !== amount)
    throw conflict('POS_CARD_AMOUNT_CHANGED', tmsg('Adisyon tutarı değişti. Kartı yeniden çekmeden önce cihaz kaydını kontrol edin.'));
  const paymentId = randomUUID();
  const cashLimit = method.kind === 'CASH' ? await ticketCash(env, paymentId, live, amount, fromQueue ? 'OFFLINE' : undefined) : null;
  const clientAt = clientTime(dto.clientAt, now.getTime());
  const topById = new Map(env.top.map((l) => [l.id, l]));
  let allocation: AllocationRow[] = [];
  if (special) {
    const rows = lineShares
      ? lineShares.map((s) => ({ lineId: s.lineId, amount: s.amount, quantity: s.quantity }))
      : allocateOpen(amount, shares.map((s) => ({ id: s.id, open: unpaidNetOf(s) })), pricing.serviceCharge).map((r) => ({ ...r, quantity: undefined }));
    allocation = rows.map((r) => {
      const l = topById.get(r.lineId);
      return { lineId: r.lineId, name: l?.name ?? 'Servis ücreti', menuItemId: l?.menuItemId ?? null, categoryName: l?.categoryName ?? null, amount: r.amount, ...(r.quantity !== undefined ? { quantity: r.quantity } : {}) };
    });
  }

  // Tür kuralları (cari, sadakat, personel puanı): aynı işlemde; hata fırlatırsa ödeme yazılmaz.
  let kind: KindResult | null = null;
  if (method.kind === 'ACCOUNT' || method.kind === 'LOYALTY' || method.kind === 'STAFF_POINTS') {
    const input: KindInput = {
      tx,
      ctx,
      ticket: { id: t.id, number: t.number, businessId: ctx.businessId, branchId: ctx.branchId, customerRef: t.customerRef, partyId: t.partyId, businessDate: t.businessDate, openedAt: t.openedAt, clientOpenedAt: t.clientOpenedAt, offline: t.offline, hasManualDiscount: !!t.discountType || env.top.some((l) => !!l.discountType) },
      amount,
      allocation,
      picked: !!lineShares,
      paymentId,
      dto: { clientOpId: dto.clientOpId, partyId: dto.partyId, staffMembershipId: dto.staffMembershipId, staffPin: dto.staffPin, loyaltyCode: dto.loyaltyCode, reason: dto.reason, reasonNote: dto.reasonNote, employeeCode: dto.employeeCode },
      approver: env.approver,
      proof: env.proof,
    };
    kind = method.kind === 'ACCOUNT' ? await prepareAccountPayment(input) : method.kind === 'LOYALTY' ? await prepareLoyaltyPayment(input) : await prepareStaffPointsPayment(input);
    if (kind.approvalId) env.event.approvalId = kind.approvalId;
  }

  // Kart terminali: PENDING yazılır, terminal işlem bittikten sonra çağrılır. Panelden alınan ödeme terminale gitmez.
  let status = 'SUCCESS';
  let source = ctx.terminalId ? 'MANUAL' : 'PANEL';
  let requestedAt: Date | null = null;
  let settledAt: Date | null = now;
  if (matchLater) {
    // POS-10b: bağımsız cihazdan çekildi; terminale gitmez, yönetici panelde eşler.
    source = 'MANUAL';
  } else if (integrated && amount + tip > 0) {
    status = 'PENDING';
    source = method.terminalType === 'BANK_QR' ? 'QR' : 'TERMINAL';
    requestedAt = now;
    settledAt = null;
    env.after.charges.push({ paymentId, amount, tip, channel: method.terminalType, provider: method.provider });
  }

  await tx.posTicketPayment.create({
    data: {
      id: paymentId,
      accountId: ctx.accountId,
      ticketId: t.id,
      paymentMethodId: method.id,
      kind: method.kind,
      name: method.name,
      amount,
      tendered,
      change,
      takenByMembershipId: ctx.membershipId,
      takenByName: ctx.staffName,
      status,
      tip,
      mode,
      lineShares: lineShares ?? Prisma.DbNull,
      splitPart,
      splitOf: splitOfN,
      splitLabel,
      provider: method.provider,
      source,
      // Kasa ve açılışı veritabanı kuralı bu cihazdan bulur.
      terminalId: ctx.terminalId || null,
      requestedAt,
      settledAt,
      allocation: allocation.length ? (allocation as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      reason: reason.reason,
      // Panelden alınan ödemenin notu ödemeyle aynı işlemde yazılır.
      note: reason.note ?? (ctx.terminalId ? null : dto.note?.trim() || null),
      ...(kind?.data ?? {}),
      // POS-10b
      clientOpId: dto.clientOpId,
      offline: fromQueue,
      clientAt: fromQueue ? clientAt : null,
      matchStatus: matchLater ? 'UNMATCHED' : null,
    },
  });
  if (status === 'SUCCESS') await linkByHand(tx, { id: paymentId, ticketId: t.id, kind: method.kind, provider: method.provider, amount });
  if (lineShares) await applyLineShares(tx, lineShares as unknown as Prisma.JsonValue, 1);
  // Kasiyer bölme payından farklı biçimde öderse 1/n bölme biter (Kardo `Payment.js:70-83`).
  if (split?.mode === 'EQUAL' && mode !== 'SPLIT') env.ticketData.split = Prisma.DbNull;
  if (method.kind === 'UNPAID') env.event.amount = amount;
  let closeAt = fromQueue ? offlineCloseAt(clientAt, now, { openedAt: t.openedAt, clientOpenedAt: t.clientOpenedAt }) : undefined;
  // Para süren kasaya girer; cihaz saatindeki gün kapandıysa ya da başka günse satış da süren güne yazılır.
  if (closeAt && closeAt < now && await movesToOpenDay(tx, ctx.accountId, ctx.branchId, closeAt, now)) closeAt = now;
  const done = await finishTotals(env, total, closeAt);
  return {
    paymentId,
    paymentMethodId: method.id,
    kind: method.kind,
    name: method.name,
    mode,
    amount,
    tip,
    tendered,
    change,
    status,
    remainingBefore: remaining,
    partial: amount < remaining,
    ...(lineShares ? { lines: lineShares } : {}),
    ...(splitPart ? { splitPart, splitOf: splitOfN } : {}),
    ...(splitLabel ? { splitLabel } : {}),
    ...(reason.reason ? { reason: reason.reason } : {}),
    ...(reason.note ? { note: reason.note } : {}),
    ...(done.closed ? { closed: true } : {}),
    ...(fromQueue ? { offline: true } : {}),
    ...(matchLater ? { matchLater: true } : {}),
    ...(cashLimit ? { cashLimit } : {}),
    ...(kind?.payload ?? {}),
  };
}

// ---- SET_SPLIT / CLOSE ----

async function setSplit(env: PayEnv) {
  requireTakePayment(env);
  const s = env.dto.split;
  if (!s) {
    if (!env.t.split) throw bad('POS_SPLIT_NONE', tmsg('Süren bir hesap bölme yok.'));
    env.ticketData.split = Prisma.DbNull;
    return { cleared: true };
  }
  const boundary = {
    since: env.now.toISOString(),
    priorPaymentIds: env.t.payments.filter(p => p.mode === 'SPLIT').map(p => p.id),
  };
  if (s.mode === 'EQUAL') {
    if (!isValidSplitParts(s.parts)) throw bad('POS_SPLIT_INVALID', tmsg('Kişi sayısı 2 ile 999 arasında olmalı.'));

    const p = priceOf(env.t);
    const sums = paymentSums(livePayments(env.t));
    const remaining = p.total - sums.paid - sums.pending;
    if (remaining < s.parts) throw bad('POS_SPLIT_INVALID', tmsg('Her pay en az bir kuruş olmalı.'));
    env.ticketData.split = { mode: 'EQUAL', parts: s.parts, ...boundary };
    return { mode: 'EQUAL', parts: s.parts, remaining };
  }
  const groups = s.groups ?? [];
  if (!groups.length) throw bad('POS_SPLIT_INVALID', tmsg('En az bir parça tanımlayın.'));
  const shares = shareLines(env.t, priceOf(env.t));
  const labels = new Set<string>();
  const used = new Map<string, number>();
  const top = new Map(env.top.map((l) => [l.id, l]));
  const out: { label: string; lines: { lineId: string; quantity: number }[] }[] = [];
  for (const g of groups) {
    if (!g?.label || !Array.isArray(g.lines)) throw bad('POS_SPLIT_INVALID', tmsg('Parça adı ve kalemleri gerekli.'));
    if (labels.has(g.label)) throw bad('POS_SPLIT_INVALID', tmsg('"{label}" adı iki kez kullanıldı.', { label: g.label }));
    labels.add(g.label);
    if (!g.lines.length) throw bad('POS_SPLIT_INVALID', tmsg('"{label}" parçasında ürün yok.', { label: g.label }));
    const lines: { lineId: string; quantity: number }[] = [];
    for (const x of g.lines) {
      if (lines.some(line => line.lineId === x.lineId)) throw bad('POS_SPLIT_INVALID', tmsg('Aynı kalem aynı kişiye iki kez atanamaz.'));
      const l = top.get(x.lineId);
      if (!l) throw bad('POS_SPLIT_INVALID', tmsg('Parçadaki kalem bulunamadı.'), { lineId: x.lineId });
      const open = round3(Number(l.quantity) - Number(l.paidQuantity));
      const q = x.quantity ?? open;
      const total = round3((used.get(l.id) ?? 0) + q);
      if (q <= 0 || total > open + 1e-9) throw bad('POS_SPLIT_INVALID', tmsg('{name}: parçalara en çok {open} adet dağıtılabilir.', { name: l.name, open }), { lineId: l.id });
      used.set(l.id, total);
      lines.push({ lineId: l.id, quantity: q });
    }
    if (!itemShares(shares, lines).some(row => row.amount > 0))
      throw bad('POS_SPLIT_INVALID', tmsg('Her kişi için ödenecek en az bir kuruş olmalı.'));
    out.push({ label: g.label, lines });
  }
  env.ticketData.split = { mode: 'ITEMS', groups: out, ...boundary } as unknown as Prisma.InputJsonValue;
  return { mode: 'ITEMS', groups: out };
}

async function closeCommand(env: PayEnv) {
  requireTakePayment(env);
  if (!env.top.length) throw bad('POS_TICKET_EMPTY', tmsg('Adisyonda ürün yok.'));
  const total = priceOf(env.t).total;
  const s = paymentSums(livePayments(env.t));
  if (env.t.payments.some(p => p.status === 'PENDING')) throw conflict('PAYMENT_PENDING', tmsg('Bekleyen kart ödemesi var; sonucu gelmeden adisyon kapanmaz.'), { pendingTotal: s.pending });
  if (s.paid > total) throw conflict('TICKET_OVERPAID', tmsg('Ödenen ({paid}) adisyon toplamından ({total}) fazla; önce ödemeyi silin ya da iade edin.', { paid: tl(s.paid), total: tl(total) }), { total, paidTotal: s.paid });
  if (s.paid !== total) throw conflict('TICKET_UNBALANCED', tmsg('Ödemeler adisyon toplamını tutmuyor: kalan {total}.', { total: tl(total - s.paid) }), { total, paidTotal: s.paid, remaining: total - s.paid });
  await settleDrafts(env);
  await close(env);
  await finishTotals(env, total);
  return { total, paidTotal: s.paid };
}

// ---- PAYMENT_VOID / PAYMENT_EDIT ----

async function paymentVoid(env: PayEnv) {
  const { tx, ctx, now } = env;
  const p = findPayment(env, env.dto.paymentId);
  if (p.status !== 'SUCCESS') throw bad('POS_PAYMENT_STATE', p.status === 'PENDING' ? tmsg('Bekleyen ödeme silinmez; iptal edin.') : tmsg('Bu ödeme zaten geçersiz.'));
  const r = await takeReason(env, 'PAYMENT_VOID');
  const approvalId = await gate(env, { action: 'PAYMENT_DELETE', amount: p.amount, summary: `Ödeme silme: ${p.name} ${tl(p.amount)} · ${r.reason ?? ''}` });
  const device = TERMINAL_SOURCES.includes(p.source);
  if (device && !env.terminal.available) {
    throw conflict('POS_VOID_TERMINAL_UNAVAILABLE', tmsg('Cihazdan alınan ödeme iptal edilmeden önce ödeme cihazı bağlanmalı.'));
  }
  if (device) {
    // Cihazda iptal: önce PENDING_DEVICE_VOID; terminal onaylarsa VOIDED (bkz. tickets.service).
    await tx.posTicketPayment.update({ where: { id: p.id }, data: { status: 'PENDING_DEVICE_VOID', voidReason: r.reason, voidNote: r.note, voidedByName: ctx.staffName, ...(approvalId ? { approvalId } : {}) } });
    env.after.voids.push({ paymentId: p.id, txId: p.terminalTxId });
  } else {
    await voidPaymentRow(tx, ctx, p, { at: now, reason: r.reason, note: r.note, approvalId });
  }
  env.event.amount = p.amount;
  await finishTotals(env, priceOf(env.t).total);
  return { paymentId: p.id, kind: p.kind, name: p.name, amount: p.amount, tip: p.tip, reason: r.reason, ...(r.note ? { note: r.note } : {}), device };
}

/** Uygulamadan alınan para bankadadır: kasada başka yönteme çevrilirse gün sonu ile banka ayrışır. */
export const mobileEditRefusal = () => conflict('MOBILE_PAYMENT_EDIT', tmsg('Uygulamadan alınan ödemenin yöntemi değiştirilemez. Ödemeyi silin ya da iade edin; tutar üyenin kartına döner.'));

async function paymentEdit(env: PayEnv) {
  const { tx, ctx, now, dto } = env;
  const p = findPayment(env, dto.paymentId);
  if (p.status !== 'SUCCESS') throw bad('POS_PAYMENT_STATE', tmsg('Yalnız başarılı ödeme düzeltilir.'));
  const method = await findMethod(env, dto.paymentMethodId);
  if (await mobilePaymentOf(tx, p)) throw mobileEditRefusal();
  if (method.id === p.paymentMethodId) throw bad('POS_PAYMENT_SAME', tmsg('Ödeme zaten bu yöntemle.'));
  if (SPECIAL_KINDS.includes(p.kind) || SPECIAL_KINDS.includes(method.kind)) throw conflict('PAYMENT_EDIT_KIND', tmsg('Cari, sadakat, personel puanı ve ödenmez ödemeleri düzeltilmez; silip yeniden alın.'));
  // Yöntem düzeltme cihazdan provizyon alamaz. Onay zorunluysa bağlantı
  // yokluğu veya işlemin panelden gelmesi bu şartı ortadan kaldırmaz.
  const newTerminal = requiresCardApproval(method) &&
    (!method.allowCloseWithoutIntegration || (TERMINAL_CHANNELS.includes(method.terminalType) && env.terminal.available && !!ctx.terminalId));
  if (TERMINAL_SOURCES.includes(p.source) || newTerminal) throw conflict('PAYMENT_EDIT_TERMINAL', tmsg('Ödeme cihazından geçen (ya da geçecek) ödemenin yöntemi değiştirilemez; önce ödemeyi silin, sonra yeniden alın.'));
  if (p.tip > 0 && !method.allowTip) throw bad('POS_TIP_NOT_ALLOWED', tmsg('{name} ile bahşiş alınmaz.', { name: method.name }));
  const r = await takeReason(env, 'PAYMENT_VOID', { optional: true });
  await gate(env, { action: 'PAYMENT_EDIT', amount: p.amount, summary: `Ödeme düzeltme: ${p.name} → ${method.name} ${tl(p.amount)}` });
  const from = { kind: p.kind, name: p.name, paymentMethodId: p.paymentMethodId };
  const to = { kind: method.kind, name: method.name, paymentMethodId: method.id };
  const edits = [...((p.edits as unknown[] | null) ?? []), { at: now.toISOString(), byName: ctx.staffName, from, to, ...(r.reason ? { reason: r.reason } : {}) }];
  const cash = method.kind === 'CASH';
  const cashLimit = cash ? await ticketCash(env, p.id, livePayments(env.t), p.amount) : null;
  await tx.posTicketPayment.update({
    where: { id: p.id },
    data: { paymentMethodId: method.id, kind: method.kind, name: method.name, provider: method.provider, edits: edits as Prisma.InputJsonValue, ...(cash ? (p.kind === 'CASH' ? {} : { tendered: p.amount + p.tip, change: 0 }) : { tendered: null, change: 0 }) },
  });
  await finishTotals(env, priceOf(env.t).total);
  await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, {
    action: 'pos.payment_corrected',
    entityType: 'PosTicket',
    entityId: env.t.id,
    meta: { number: env.t.number, branchId: ctx.branchId, paymentId: p.id, amount: p.amount, ...changed({ method: p.name }, { method: method.name }), ...(r.reason ? { reason: r.reason } : {}) },
  });
  return { paymentId: p.id, amount: p.amount, from, to, ...(r.reason ? { reason: r.reason } : {}), ...(cashLimit ? { cashLimit } : {}) };
}

// ---- PAYMENT_RETURN ----

/** Açık adisyonda geri verilen ödemenin iade belgesi. */
export const OPEN_RETURN = 'OPEN_RETURN';

/**
 * Adisyonun artık silinemeyen ödemeleri: kasası sayılmış ya da günü kapanmış.
 * Bunlar silinmez, geri verilir.
 */
export async function returnablePayments(tx: Tx, ticketId: string): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT y.id FROM pos_ticket_payments y
    JOIN pos_tickets t ON t.id = y.ticket_id AND t.account_id = y.account_id
    LEFT JOIN pos_drawer_sessions s ON s.id = y.drawer_session_id AND s.account_id = y.account_id
    WHERE y.ticket_id = ${ticketId}::uuid AND t.status = 'OPEN' AND y.status = 'SUCCESS'
      AND (s.closed_at IS NOT NULL
        OR pos_day_closed(y.account_id, t.branch_id, pos_business_day(y.account_id, t.branch_id, COALESCE(y.settled_at, y.created_at) AT TIME ZONE 'UTC')))`);
  return rows.map((r) => r.id);
}

/** Para açık kasadan çıkar. Kasa yoksa, süresi dolduysa ya da gün kapandıysa nedenini söyler. */
async function requireOpenTill(tx: Tx, { accountId, branchId }: StaffCtx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('pos-kasa:' || ${branchId}::text, 0))`;
  const [till] = await tx.$queryRaw<{ day: string; live: boolean }[]>`
    SELECT to_char(business_date, 'YYYY-MM-DD') AS day, business_date >= pos_calendar_day(account_id, branch_id, now()) - 1 AS live
    FROM pos_drawer_sessions WHERE branch_id = ${branchId}::uuid AND closed_at IS NULL ORDER BY business_date DESC LIMIT 1`;
  if (till?.live) return;
  if (till) refuse(tillRequired(till.day));
  const [today] = await tx.$queryRaw<{ day: string; closed: boolean }[]>`
    SELECT to_char(d, 'YYYY-MM-DD') AS day, pos_day_closed(${accountId}::uuid, ${branchId}::uuid, d) AS closed
    FROM (SELECT pos_calendar_day(${accountId}::uuid, ${branchId}::uuid, now()) AS d) x`;
  if (today.closed) refuse(dayClosed(today.day));
  refuse({ ...tillRequired(), message: tmsg('İade edilen para açık kasadan çıkar. Önce kasayı başlatın.') });
}

/**
 * Kasası sayılmış ödeme açık adisyonda geri verilir. Sayım, Z ve kapanan gün
 * değişmez: ödeme alındığı kasada kalır, para bugünkü iade belgesiyle açık
 * kasadan çıkar. İadenin yetkisi, sebebi ve ikinci onayı geçerlidir.
 */
async function paymentReturn(env: PayEnv) {
  const { tx, ctx, t, now } = env;
  const p = findPayment(env, env.dto.paymentId);
  if (p.status !== 'SUCCESS') throw bad('POS_PAYMENT_STATE', p.status === 'RETURNED' ? tmsg('Bu ödeme zaten iade edildi.') : tmsg('Yalnız alınmış ödeme iade edilir.'));
  if (!(await returnablePayments(tx, t.id)).includes(p.id)) throw conflict('POS_PAYMENT_VOIDABLE', tmsg('Bu ödemenin kasası henüz sayılmadı. İade yerine ödemeyi silin.'));
  const money = !NO_MONEY_KINDS.includes(p.kind);
  // Panelden iade edilen kart ve mobil, kapanmış adisyondaki gibi hiçbir kasadan çıkmaz.
  const noTill = p.kind !== 'CASH' && (!ctx.terminalId || (!p.terminalId && p.source === 'PANEL'));
  if (money && p.kind !== 'ACCOUNT' && !noTill) await requireOpenTill(tx, ctx);
  const device = TERMINAL_SOURCES.includes(p.source);
  if (device && !env.terminal.available) {
    throw conflict('POS_REFUND_TERMINAL_UNAVAILABLE', tmsg('Cihazdan alınan ödeme iade edilmeden önce ödeme cihazı bağlanmalı.'));
  }
  const r = await takeReason(env, 'REFUND');
  const approvalId = await gate(env, { action: 'REFUND', amount: p.amount, summary: `Ödeme iadesi #${t.number}: ${p.name} ${tl(p.amount)} · ${r.reason ?? ''}` });
  const info = { paymentId: p.id, kind: p.kind, name: p.name, amount: p.amount, ...(p.tip ? { tip: p.tip } : {}), reason: r.reason, ...(r.note ? { note: r.note } : {}) };
  env.event.amount = p.amount;
  // Ödenmez, sadakat ve personel puanında kasaya para girmedi: yalnız hareketi geri alınır.
  if (!money) {
    await returnPaymentRow(tx, ctx, p, r.reason);
    await finishTotals(env, priceOf(t).total);
    return info;
  }
  const last = await tx.posRefund.findFirst({ where: { ticketId: t.id }, orderBy: { seq: 'desc' }, select: { seq: true } });
  const part: RefundPart = { paymentId: p.id, kind: p.kind, name: p.name, amount: p.amount, status: device ? 'PENDING' : 'SUCCESS', ...(device ? { deviceState: 'READY' } : {}) };
  const refundId = randomUUID();
  await tx.posRefund.create({
    data: {
      id: refundId, accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, ticketId: t.id, seq: (last?.seq ?? 0) + 1,
      kind: OPEN_RETURN, lines: [], amount: p.amount, payments: [part] as unknown as Prisma.InputJsonValue, restock: false,
      reason: r.reason ?? '', note: r.note, byMembershipId: ctx.membershipId, byName: ctx.staffName, terminalId: ctx.terminalId, approvalId, createdAt: now,
    },
  });
  if (device) {
    env.after.refunds.push({ refundId, paymentId: p.id, txId: p.terminalTxId, amount: p.amount });
    return { refundId, ...info, pendingDeviceRefund: true };
  }
  await returnPaymentRow(tx, ctx, p, r.reason);
  await finishTotals(env, priceOf(t).total);
  return { refundId, ...info };
}

/** Ödeme adisyondan çıkar; kalem payları ve cari, sadakat, puan hareketi geri alınır. */
async function returnPaymentRow(tx: Tx, ctx: StaffCtx, p: PaymentRow, reason: string | null) {
  await reverseKind(tx, ctx, p, p.amount - p.refundedAmount, 'Ödeme iade edildi');
  await applyLineShares(tx, p.lineShares, -1);
  await tx.posTicketPayment.update({ where: { id: p.id }, data: { status: 'RETURNED', refundedAmount: p.amount } });
  // Kilit sırası her yolda aynıdır: önce adisyon ödemesi, sonra uygulama ödemesi.
  await ticketPaymentReturned(tx, ctx, p, p.amount - p.refundedAmount, { reason });
}

/** Cihaz açık adisyondaki iadeyi onayladı: belge o anda kesinleşir. */
export async function settleOpenReturn(env: TotalsEnv, document: RefundDocument, parts: RefundPart[]) {
  const { tx, ctx, t, now } = env;
  for (const part of parts) await returnPaymentRow(tx, ctx, t.payments.find((x) => x.id === part.paymentId)!, document.reason);
  await tx.posRefund.update({ where: { id: document.id }, data: { createdAt: now,
    payments: parts.map(({ paymentId, name, kind, amount }) => ({ paymentId, name, kind, amount, status: 'SUCCESS' })) } });
  await finishTotals(env, priceOf(t).total);
}

// ---- REOPEN ----

async function reopen(env: PayEnv) {
  const { tx, ctx, t, now } = env;
  if (t.status === 'OPEN') throw bad('POS_TICKET_OPEN', tmsg('Adisyon zaten açık.'));
  if (t.refundedTotal > 0) throw conflict('POS_REOPEN_REFUNDED', tmsg('İadesi yapılmış adisyon yeniden açılamaz.'));
  const r = await takeReason(env, 'REOPEN');
  await gate(env, { action: 'REOPEN', amount: t.total, summary: `Yeniden açma #${t.number} (${tl(t.total)}) · ${r.reason ?? ''}` });
  if (t.tableId && !env.settings.multiTicket) {
    const open = await tx.posTicket.findFirst({ where: { tableId: t.tableId, status: 'OPEN', id: { not: t.id } }, select: { number: true } });
    if (open) throw conflict('TABLE_OCCUPIED', tmsg('Masada açık adisyon var (#{number}); yeniden açılamaz.', { number: open.number }));
  }
  await guardPosOpening(tx,ctx);
  Object.assign(env.ticketData, { loyaltySnapshot: Prisma.DbNull, status: 'OPEN', closedAt: null, closedByName: null, reopenCount: t.reopenCount + 1, reopenedAt: now });
  if (t.tableId) {
    await tx.posTable.update({ where: { id: t.tableId }, data: { dirtyAt: null } });
    env.effects.floor = true;
  }
  void ctx;
  return { reason: r.reason, ...(r.note ? { note: r.note } : {}), reopenCount: t.reopenCount + 1, total: t.total };
}

// ---- REFUND ----

interface RefundLine {
  lineId: string;
  name: string;
  quantity: number;
  amount: number;
  productKey: string;
  taxRateBp: number;
}

export interface RefundPart {
  paymentId: string;
  kind: string;
  name: string;
  amount: number;
  status: 'PENDING' | 'SUCCESS' | 'FAILED';
  deviceState?: 'READY' | 'SENT' | 'APPROVED';
  failureCode?: string;
}

type RefundEnv = Pick<PayEnv, 'ctx' | 'tx' | 't' | 'now' | 'notifications'>;
type RefundDocument = Prisma.PosRefundGetPayload<object>;

export function refundParts(refund: Pick<RefundDocument, 'payments'>): RefundPart[] {
  return refund.payments as unknown as RefundPart[];
}

export function refundInProgress(refund: Pick<RefundDocument, 'payments' | 'saleId'>) {
  return !refund.saleId && refundParts(refund).some(part => part.status === 'PENDING');
}

export function refundablePayments(t: Pick<TicketRowLike, 'payments'>) {
  const collectible = t.payments.filter(p => p.status === 'SUCCESS' && !NOT_COLLECTED.includes(p.kind)).sort((a, b) => +a.createdAt - +b.createdAt);
  return { collectible, left: collectible.reduce((a, p) => a + p.amount - p.refundedAmount, 0) };
}

async function refund(env: PayEnv) {
  const { tx, ctx, t, dto, now } = env;
  if (t.status !== 'PAID') throw bad('POS_REFUND_INVALID', tmsg('Yalnız ödenip kapanmış adisyon iade edilir; açık adisyonda ödemeyi silin ya da iade edin.'));
  const r = await takeReason(env, 'REFUND');
  const restock = dto.restock ?? true;
  const pricing = priceOf(t);
  const prior = await tx.posRefund.findMany({ where: { ticketId: t.id }, orderBy: { seq: 'asc' } });
  const doneByLine = new Map<string, { quantity: number; amount: number }>();
  for (const rf of prior) {
    if (!rf.saleId && refundParts(rf).some(part => part.status !== 'SUCCESS')) continue;
    for (const l of rf.lines as unknown as RefundLine[]) {
      const cur = doneByLine.get(l.lineId) ?? { quantity: 0, amount: 0 };
      doneByLine.set(l.lineId, { quantity: round3(cur.quantity + l.quantity), amount: cur.amount + l.amount });
    }
  }
  const { collectible, left } = refundablePayments(t);
  if (left <= 0) throw bad('POS_REFUND_INVALID', tmsg('İade edilecek tahsilat kalmadı.'));
  const top = env.top;
  const open = (l: LineRow) => round3(Number(l.quantity) - Number(l.refundedQuantity));
  const openNet = (l: LineRow) => Math.max(0, (pricing.tops.get(l.id)?.net ?? 0) - (doneByLine.get(l.id)?.amount ?? 0));
  const full = !dto.lines?.length;
  const picks: { line: LineRow; quantity: number }[] = [];
  if (full) {
    for (const l of top) if (open(l) > 0) picks.push({ line: l, quantity: open(l) });
  } else {
    const want = new Map<string, number>();
    for (const x of dto.lines!) {
      const l = top.find((y) => y.id === x.lineId);
      if (!l) throw bad('POS_REFUND_INVALID', tmsg('İade edilecek kalem bulunamadı.'), { lineId: x.lineId });
      want.set(l.id, round3((want.get(l.id) ?? 0) + (x.quantity ?? open(l))));
    }
    for (const [id, q] of want) {
      const l = top.find((y) => y.id === id)!;
      if (q <= 0 || q > open(l) + 1e-9) throw bad('POS_REFUND_INVALID', tmsg('{name}: en çok {l} adet iade edilebilir.', { name: l.name, l: open(l) }), { lineId: id });
      picks.push({ line: l, quantity: q });
    }
  }
  if (!picks.length) throw bad('POS_REFUND_INVALID', tmsg('İade edilecek kalem kalmadı.'));
  const lineAmounts = picks.map((p) => lineShare(openNet(p.line), open(p.line), p.quantity));
  // Tam iadede kalan tahsilatın tamamı (servis ücreti dahil); kısmide kalem payları, tahsil edilenle sınırlı.
  const amount = full ? left : Math.min(left, lineAmounts.reduce((a, x) => a + x, 0));
  if (amount <= 0) throw bad('POS_REFUND_INVALID', tmsg('İade tutarı sıfır.'));
  // Satış kaydı ve iade belgesi için kalem tutarları iade tutarına paylaştırılır (kuruşu kuruşuna).
  const itemTotals = allocate(amount, lineAmounts.some((x) => x > 0) ? lineAmounts : picks.map((p) => p.quantity));
  const lines: RefundLine[] = picks.map((p, i) => ({ lineId: p.line.id, name: p.line.name, quantity: p.quantity, amount: itemTotals[i], productKey: p.line.productKey, taxRateBp: p.line.taxRateBp }));
  const approvalId = await gate(env, { action: 'REFUND', amount, summary: `İade #${t.number} ${tl(amount)} · ${r.reason ?? ''}` });

  const refundId = randomUUID();
  const dist = distributeRefund(amount, rewardRefundOrder(collectible, lines, new Map([...doneByLine].map(([id, d]) => [id, d.amount]))));
  const parts: RefundPart[] = dist.parts.map((part) => {
    const p = collectible.find((x) => x.id === part.id)!;
    const device = TERMINAL_SOURCES.includes(p.source);
    if (device && !env.terminal.available) {
      throw conflict('POS_REFUND_TERMINAL_UNAVAILABLE', tmsg('Cihazdan alınan ödeme iade edilmeden önce ödeme cihazı bağlanmalı.'));
    }
    if (device) env.after.refunds.push({ refundId, paymentId: p.id, txId: p.terminalTxId, amount: part.amount });
    return { paymentId: p.id, kind: p.kind, name: p.name, amount: part.amount, status: 'SUCCESS', ...(device ? { deviceState: 'READY' } : {}) };
  });
  const pending = parts.some(part => part.deviceState === 'READY');
  if (pending) for (const part of parts) part.status = 'PENDING';
  const seq = (prior.at(-1)?.seq ?? 0) + 1;
  const document = await tx.posRefund.create({
    data: {
      id: refundId,
      accountId: ctx.accountId,
      businessId: ctx.businessId,
      branchId: ctx.branchId,
      ticketId: t.id,
      seq,
      kind: full ? 'FULL' : 'PARTIAL',
      lines: lines as unknown as Prisma.InputJsonValue,
      amount,
      payments: parts as unknown as Prisma.InputJsonValue,
      restock,
      reason: r.reason ?? '',
      note: r.note,
      byMembershipId: ctx.membershipId,
      byName: ctx.staffName,
      terminalId: ctx.terminalId,
      approvalId,
      createdAt: now,
    },
  });
  if (!pending) {
    await postRefund(env, document, parts);
    env.ticketData.refundedTotal = t.refundedTotal + amount;
  }
  env.event.amount = amount;
  return { refundId, seq, kind: full ? 'FULL' : 'PARTIAL', amount, restock, reason: r.reason, ...(r.note ? { note: r.note } : {}), lines: lines.map(({ lineId, name, quantity, amount: a }) => ({ lineId, name, quantity, amount: a })), payments: parts, ...(pending ? { pendingDeviceRefund: true } : {}) };
}

/** Banka onayları tamamlandıktan sonra mali hareketleri aynı işlemde yaz. */
export async function postRefund(env: RefundEnv, document: RefundDocument, parts: RefundPart[]) {
  const { tx, ctx, t } = env;
  const { id, seq, amount, restock, reason, note } = document;
  const lines = document.lines as unknown as RefundLine[];
  for (const part of parts) {
    const p = t.payments.find(x => x.id === part.paymentId)!;
    if (!part.deviceState) await reverseKind(tx, ctx, p, part.amount, 'İade');
    await tx.posTicketPayment.update({ where: { id: p.id }, data: { refundedAmount: { increment: part.amount } } });
    await ticketPaymentReturned(tx, ctx, p, part.amount, { reason, ref: id });
  }
  for (const l of lines) await tx.posTicketLine.update({ where: { id: l.lineId }, data: { refundedQuantity: { increment: new Prisma.Decimal(l.quantity) } } });
  const saleId = await writeReturnSale(env, { seq, amount, lines, parts, restock, reason: [reason, note].filter(Boolean).join(' · ') });
  await reverseLoyaltyEarn(env, amount, saleId, seq, lines);
  await tx.posRefund.update({
    where: { id },
    data: { saleId, payments: parts.map(({ paymentId, name, kind, amount }) => ({ paymentId, name, kind, amount, status: 'SUCCESS' })) },
  });
}

/** Adisyon kaleminin satış fişindeki bir satırı: iade aynı satırlarla yazılır. */
interface SoldRow {
  lineId: string;
  item: SaleItemOut;
  /** Satışta kalan tutarı; iade payının ağırlığı. */
  weight: number;
  /** Satışta ciro dışı yazıldı. */
  excluded: boolean;
}

/**
 * Adisyon kalemlerinin satıştaki satırları ve kalem başına ciro dışı tutarı. Satırlar satışla
 * aynı dönüşümden gelir: menü bileşenlerine, ücretli seçenek kendi satırına
 * ayrılır; stok, maliyet ve ürün adedi satışta yazılanı geri alır. Ciro dışı
 * işareti asıl satışın kaydından okunur: menü kategorisi sonradan değişse de
 * iade, satışta yazılanı geri alır.
 */
async function soldRows(env: RefundEnv): Promise<{ rows: SoldRow[]; ofLine: Map<string, number> }> {
  const { tx, t } = env;
  const active = t.lines.filter((l) => !l.removedAt).map((l) => ({ ...l, quantity: Number(l.quantity) }));
  const payments = t.payments.map((p) => ({ ...p, allocation: (p.allocation as { lineId: string; amount: number }[] | null) ?? null }));
  const rows: SoldRow[] = [...saleItemsByLine(active, payments, priceOf(t))].flatMap(([lineId, items]) => items.map((item) => ({ lineId, item, weight: item.treat ? 0 : item.total, excluded: false })));
  const ofLine = new Map<string, number>();
  const sold = t.saleId ? await tx.saleItem.findMany({ where: { saleId: t.saleId, nonRevenue: true }, select: { productKey: true, note: true, inBundle: true, total: true } }) : [];
  const totals = new Map<string, { productKey: string | null; total: number }>();
  for (const s of sold) totals.set(saleItemKey(s), { productKey: s.productKey, total: (totals.get(saleItemKey(s))?.total ?? 0) + s.total });
  for (const [key, { productKey, total }] of totals) {
    const equal = rows.filter((r) => saleItemKey(r.item) === key);
    const same = equal.length ? equal : rows.filter((r) => r.item.productKey === productKey);
    if (!same.length) continue;
    for (const r of same) r.excluded = true;
    allocate(total, same.map((r) => r.weight)).forEach((x, i) => ofLine.set(same[i].lineId, (ofLine.get(same[i].lineId) ?? 0) + x));
  }
  return { rows, ofLine };
}

/**
 * Tutarı seçilen satırlara (hiçbiri uymuyorsa hepsine) iade edilmemiş tutarlarıyla
 * paylaştırır ve o tutarlardan düşer: son parça her satırı tam kapatır. Kalanı
 * aşan pay (tam iadedeki servis ücreti) satıştaki tutarlarla dağılır.
 */
function spread(amount: number, rows: SoldRow[], left: number[], fits: (r: SoldRow) => boolean): number[] {
  const some = rows.some(fits);
  const at = rows.flatMap((r, i) => (!some || fits(r) ? [i] : []));
  const open = at.map((i) => left[i]);
  const within = Math.min(amount, open.reduce((a, x) => a + x, 0));
  const parts = within ? allocate(within, open) : at.map(() => 0);
  const over = amount > within ? allocate(amount - within, at.map((i) => rows[i].weight)) : null;
  const out = rows.map(() => 0);
  at.forEach((i, k) => {
    left[i] -= parts[k];
    out[i] = parts[k] + (over?.[k] ?? 0);
  });
  return out;
}

/**
 * İade tutarlarını satıştaki satırlara böler. Önceki iadeler aynı sırayla baştan
 * hesaplanır; her parça, öncekilerden kalan tutarla paylaştırılır.
 */
async function returnShares(env: RefundEnv, seq: number, lines: RefundLine[], amount: number) {
  const { tx, t } = env;
  const { rows: all, ofLine } = await soldRows(env);
  const byLine = new Map<string, { rows: SoldRow[]; left: number[]; done: number }>();
  const lineOf = (l: RefundLine) => {
    let cur = byLine.get(l.lineId);
    if (!cur) {
      const src = t.lines.find((x) => x.id === l.lineId);
      const rows = all.filter((r) => r.lineId === l.lineId);
      if (!rows.length) rows.push({ lineId: l.lineId, weight: 1, excluded: false, item: { name: l.name, category: src?.categoryName ?? null, productCode: src?.code ?? null, productKey: l.productKey, quantity: Number(src?.quantity ?? 0) || l.quantity, unitPrice: 0, total: l.amount, taxLabel: taxLabelOf(l.taxRateBp), taxRateBp: l.taxRateBp } });
      byLine.set(l.lineId, (cur = { rows, left: rows.map((r) => r.weight), done: 0 }));
    }
    return cur;
  };
  const divide = (of: RefundLine[], total: number) => {
    let excluded = of.map((l) => {
      const sold = ofLine.get(l.lineId) ?? 0;
      const quantity = Number(t.lines.find((x) => x.id === l.lineId)?.quantity ?? 0);
      if (!sold || !quantity) return 0;
      const upTo = (q: number) => Math.round((sold * Math.min(q, quantity)) / quantity);
      const { done } = lineOf(l);
      return upTo(round3(done + l.quantity)) - upTo(done);
    });
    if (excluded.reduce((a, x) => a + x, 0) > total) excluded = allocate(total, excluded);
    const revenue = allocate(total - excluded.reduce((a, x) => a + x, 0), of.map((l, i) => Math.max(0, l.amount - excluded[i])));
    return of.map((l, i) => {
      const cur = lineOf(l);
      const { rows, done } = cur;
      const out = spread(excluded[i], rows, cur.left, (r) => r.excluded);
      const kept = spread(revenue[i], rows, cur.left, (r) => !r.excluded);
      cur.done = round3(done + l.quantity);
      return { rows, done, out, kept };
    });
  };
  const prior = await tx.posRefund.findMany({ where: { ticketId: t.id, seq: { lt: seq }, saleId: { not: null } }, orderBy: { seq: 'asc' }, select: { lines: true, amount: true } });
  for (const p of prior) divide(p.lines as unknown as RefundLine[], p.amount);
  return divide(lines, amount);
}

async function writeReturnSale(env: RefundEnv, rf: { seq: number; amount: number; lines: RefundLine[]; parts: { kind: string; name: string; amount: number }[]; restock: boolean; reason: string }): Promise<string | null> {
  const { tx, ctx, t, now } = env;
  const byId = new Map(t.lines.map((l) => [l.id, l]));
  const table = t.tableId ? t.table : null;
  const terminal = ctx.terminalId ? await tx.posTerminal.findUnique({ where: { id: ctx.terminalId }, select: { name: true } }) : null;
  // Ciro dışı pay ayrı satırdır; kalan (servis ücreti dahil) cirodan düşer. İkisinin toplamı iade tutarıdır.
  const shares = await returnShares(env, rf.seq, rf.lines, rf.amount);
  const returned = rf.lines.flatMap((l, i) => {
    const { rows, done, out, kept } = shares[i];
    const all = Number(byId.get(l.lineId)?.quantity ?? 0) || l.quantity;
    return rows.map(({ item }, n) => {
      // Parça parça iadede bileşenin adetleri satıştaki adedine tamamlanır.
      const upTo = (q: number) => round3((item.quantity * Math.min(q, all)) / all);
      const quantity = round3(upTo(round3(done + l.quantity)) - upTo(done));
      // Adet tek satırda durur: bölünen kalemde stok ve satış adedi iki kez sayılmaz.
      const parts = [{ total: out[n], nonRevenue: true }, { total: kept[n], nonRevenue: false }].filter((p) => p.total).sort((a, b) => b.total - a.total);
      return {
        tax: vatOf(out[n] + kept[n], item.taxRateBp ?? l.taxRateBp),
        items: (parts.length ? parts : [{ total: 0, nonRevenue: false }]).map((part, k) => ({
          name: item.name,
          category: item.category,
          productCode: item.productCode,
          productKey: item.productKey,
          quantity: rf.restock && !k ? quantity : 0,
          ...(item.portionMilli ? { portionMilli: item.portionMilli } : {}),
          unitPrice: quantity ? Math.round(part.total / quantity) : part.total,
          total: part.total,
          ...(part.nonRevenue ? { nonRevenue: true } : {}),
          ...(item.inBundle ? { inBundle: true } : {}),
          taxLabel: item.taxLabel,
          taxRateBp: item.taxRateBp,
          staffId: ctx.membershipId,
          staffName: ctx.staffName,
          // Seçenek ve menü bileşeni satıştaki notuyla başlar: raporlar üst ürünü bu nottan bulur.
          note: [n || item.inBundle ? item.note : null, `İade #${t.number}`, rf.restock ? null : `${quantity} adet, stoğa alınmadı`, rf.reason || null].filter(Boolean).join(' · '),
        })),
      };
    });
  });
  const sale: NormalizedSale = {
    externalId: `${t.id}:refund:${rf.seq}`,
    receiptNo: `${t.number}-İ${rf.seq}`,
    branchId: ctx.branchId,
    soldAt: now,
    type: 'RETURN',
    status: 'COMPLETED',
    total: rf.amount,
    discountTotal: 0,
    taxTotal: returned.reduce((a, r) => a + r.tax, 0),
    staffId: ctx.membershipId,
    staffName: ctx.staffName,
    ...(t.tableId ? { tableKey: posTableKey(t.tableId), tableName: table?.name ?? null, tableSection: table?.area.name ?? null } : {}),
    orderType: t.orderType === 'DINE_IN' || t.orderType === 'DELIVERY' ? t.orderType : 'TAKEAWAY',
    channel: 'Satış ekranı',
    deviceName: terminal?.name ?? ctx.terminalName ?? null,
    openedAt: now,
    closedAt: now,
    customerRef: t.customerRef,
    cancelNote: null,
    items: returned.flatMap((r) => r.items),
    payments: rf.parts.map((p) => ({ method: p.kind as NormalizedSale['payments'][number]['method'], label: p.name, amount: p.amount, paidAt: now, staffId: ctx.membershipId, staffName: ctx.staffName, origin: 'Satış ekranı' })),
  };
  // İade, asıl satışın para birimindedir; işletme ayarı arada değişmiş olabilir.
  const original = t.saleId ? await tx.sale.findUnique({ where: { id: t.saleId }, select: { currency: true } }) : null;
  const res = await writeMirror(
    tx,
    env.notifications,
    { accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, currency: original?.currency ?? ctx.currency },
    sale,
    {
      products: [],
      payments: [...new Map(rf.parts.map((p) => [`${p.kind}|${p.name}`, { label: p.name, kind: p.kind as NormalizedSale['payments'][number]['method'] }])).values()],
      staff: [{ membershipId: ctx.membershipId, name: ctx.staffName }],
    },
    { existingSaleId: null },
  );
  return res.saleId;
}

/** Sadakat kazanımı iade oranında geri alınır (asıl satışın kazanımı durur; iade fişine bağlı düzeltme hareketi). */
async function reverseLoyaltyEarn(env: RefundEnv, amount: number, returnSaleId: string | null, seq: number, lines: RefundLine[]) {
  const { tx, t } = env;
  if (!t.saleId) return;
  await holdProgram(tx, env.ctx.accountId, env.ctx.businessId);
  const earn = await tx.loyaltyTransaction.findFirst({ where: { saleId: t.saleId, kind: 'EARN', reversedAt: null } });
  if (!earn || earn.points <= 0 || !earn.amount) return;
  const snapshot = (t.loyaltySnapshot as LoyaltySnapshot | null) ?? { mode: 'POINTS', points: earn.points, total: t.total, rows: [], memberId: earn.memberId };
  const quantities = new Map(t.lines.map((l) => [l.id, Number(l.refundedQuantity)]));
  const before = LINE_MODES.includes(snapshot.mode) ? returnedPoints(snapshot, 0, t.refundedTotal, quantities) : 0;
  for (const l of lines) quantities.set(l.lineId, (quantities.get(l.lineId) ?? 0) + l.quantity);
  const points = returnedPoints(snapshot, t.refundedTotal, amount, quantities) - before;
  if (points <= 0) return;
  await tx.loyaltyTransaction.create({
    data: { accountId: earn.accountId, businessId: earn.businessId, memberId: earn.memberId, branchId: earn.branchId, programBranchId: earn.programBranchId, kind: 'ADJUST', source: 'REFUND', points: -points, amount, saleId: returnSaleId, note: `İade #${t.number}/${seq}: kazanım geri alındı`, createdByName: env.ctx.staffName },
  });
  await bump(tx, earn, { balance: -points, earnedTotal: -points, lastActivityAt: new Date() });
}

/** POS-5 komutunu uygular; olay günlüğü kaydının gövdesini döner. */
export async function runPayment(env: PayEnv): Promise<Record<string, unknown>> {
  if (env.t.payments.some(p => p.status === 'PENDING_DEVICE_VOID')) {
    throw conflict('PAYMENT_VOID_PENDING', tmsg('Bekleyen cihaz iptali çözülmeden ödeme işlemi yapılamaz.'));
  }
  if (['PAY', 'CLOSE', 'PAYMENT_EDIT'].includes(env.dto.type) && hasDisabledAppPayment(env.t.payments)) {
    throw conflict('MOBILE_PAYMENT_DISABLED', tmsg('Adisyonda deneme ödemesi var. Önce bu ödemeyi silin, ardından gerçek tahsilatı kaydedin.'));
  }
  // Cariyi geri alan komut cariyi baştan kilitler: tahsilatla aynı sıra (cari, sonra kasa).
  if (['PAYMENT_VOID', 'PAYMENT_RETURN', 'REFUND'].includes(env.dto.type)) await lockAccounts(env.tx, env.t.payments);
  switch (env.dto.type) {
    case 'PAY':
      return pay(env);
    case 'SET_SPLIT':
      return setSplit(env);
    case 'CLOSE':
      return closeCommand(env);
    case 'PAYMENT_VOID':
      return paymentVoid(env);
    case 'PAYMENT_EDIT':
      return paymentEdit(env);
    case 'PAYMENT_RETURN':
      return paymentReturn(env);
    case 'REOPEN':
      return reopen(env);
    case 'REFUND':
      return refund(env);
    default:
      throw bad('POS_COMMAND_INVALID', tmsg('Bilinmeyen komut.'));
  }
}

export type { PosSettingsValues };
