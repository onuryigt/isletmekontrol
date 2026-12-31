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
import { clampRequestedAt } from './approvals';
import type { CardTerminal, TerminalResult } from './card-terminal';
import { starterName } from './members';
import { CHARGE_RECORD } from './ops-policy';
import { openShares, posTableKey, saleItemKey, SaleItemOut, saleItemsByLine, taxLabelOf } from './mirror';
import { allocate, vatOf } from './money';
import { prepareAccountPayment, prepareLoyaltyPayment, prepareStaffPointsPayment, reverseAccountPayment, reverseLoyaltyPayment, reverseStaffPointsPayment, type AllocationRow, type KindInput, type KindResult, type PaymentRef } from './payment-kinds';
import { methodRestricted } from './payment-methods.service';
import type { PaymentProof } from './payment-proof';
import type { PayMode } from './pos.dto';
import type { StaffCtx } from './pos-auth.service';
import { priceOf, type Pricing } from './pricing';
import { LINE_MODES, returnedPoints, type LoyaltySnapshot } from './loyalty-products';
import { assertPackageBuyer, assertPackagesUnused, lockPackageOwners } from './packages/packages';
import { bump, holdProgram } from '../loyalty/loyalty-pool';
import { assertMethodLoyaltyAllowed, loyaltyRef } from './loyalty-pay';
import { paidOut } from './refund-rule';
import { NOT_COLLECTED, pointsBack, quoteRefund, refundablePayments, serviceOf, sharesOf, type RefundLine } from './refund-quote';
import { lockSales, writeMirror } from './sales-bridge';
import { canTakePayment, ROLE_LABEL, type PosSettingsValues, type TerminalRole } from './settings';
import { allocateOpen, equalShare, isValidSplitParts, itemShares, sameShare, lineShare, SERVICE_ROW, ShareError, ShareLine, unpaidNetOf } from './split';
import { gate, gateAppAmount, isDraft, livePayments, OpsEnv, takeReason, tl, type LineRow, type TicketRowLike } from './ticket-ops';
import { lockAccounts } from './account-matching';
import { cashOf, takeCash, type CashOver } from './cash-limit';
import { foreignValue } from './foreign-cash';
import { currencyCode } from '../sales/currency';
import { movesToOpenDay } from './drawer/session-day';
import { dayClosed, refuse, tillRequired } from './drawer/rules';
import { clientTime, offlineCloseAt } from './offline-time';
import { centerClosedTo } from './revenue-centers/center-menu';
import { tmsg } from '../i18n/msg';

export { refundablePayments };

export const POS5_COMMANDS = new Set(['PAY', 'SET_SPLIT', 'CLOSE', 'PAYMENT_VOID', 'PAYMENT_EDIT', 'PAYMENT_RETURN', 'PAYMENT_RESTORE', 'REOPEN', 'REFUND']);
/** Ödenmiş (PAID) adisyonda çalışan komutlar; diğerleri 409 TICKET_CLOSED. */
export const PAID_TICKET_COMMANDS = new Set(['REOPEN', 'REFUND', 'PAYMENT_EDIT']);
/** Kart terminaline giden yöntem türleri (yöntemin `terminalType`'ı). */
export const TERMINAL_CHANNELS = ['CARD', 'MEAL_CARD_APP', 'MOBILE', 'BANK_QR'];
/** Tür kuralı olan ödemeler: terminale gitmez, bahşiş almaz, düzenlenemez. */
const SPECIAL_KINDS = ['ACCOUNT', 'LOYALTY', 'STAFF_POINTS', 'UNPAID'];
export const TERMINAL_SOURCES = ['TERMINAL', 'QR'];
/** Kasaya para girmeyen ödemeler: ikram ya da indirimdir. */
const NO_MONEY_KINDS = [...NOT_COLLECTED, 'LOYALTY'];
const requiresCardApproval = (m: { kind: string; terminalType: string }) =>
  TERMINAL_CHANNELS.includes(m.terminalType) || ['CARD', 'MEAL_CARD', 'MOBILE'].includes(m.kind);

/** POS-10b: kesikken "sonra eşle" ile alınabilen kart türleri (bağımsız cihazdan çekilir). */
export const CARD_LATER_KINDS = ['CARD', 'MEAL_CARD'];

type PaymentRow = Prisma.PosTicketPaymentGetPayload<object>;
/** Ödeme satırları, kalem payları okunmuş biçimde. */
const withAllocation = (rows: PaymentRow[]) => rows.map((p) => ({ ...p, allocation: (p.allocation as { lineId: string; amount: number }[] | null) ?? null }));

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
  /** Kiosk hesabı: ödeme denenir ve geri alınır, satış kaydı yazılmaz. */
  rehearsal?: boolean;
  /** Kesintide alınmış ödeme (ana kasanın taşıdığı ya da kasanın kendi kuyruğundaki). */
  taken?: boolean;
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

/** Terminalin rolü ve kişinin yetkisi ödeme almaya yetiyor mu. */
export function requireTakePayment(env: Pick<PayEnv, 'ctx' | 'role'>) {
  if (!canTakePayment(env.role)) throw new ForbiddenException({ statusCode: 403, code: 'TERMINAL_ROLE', role: env.role, message: tmsg('Bu terminal "{role}" olarak ayarlı; ödeme alamaz, hesabı kasaya gönderin.', { role: ROLE_LABEL[env.role] }) });
  if (!env.ctx.access.coversBranch('POS_TAKE_PAYMENT', branchOf(env.ctx))) throw new ForbiddenException({ statusCode: 403, code: 'POS_PAYMENT_NOT_ALLOWED', message: 'Ödeme alma yetkiniz yok.' });
}

/** Taslak kalem kuralı: ayar açıksa taslak varken ödeme/kapanış yok; kapalıysa bu kişinin taslakları kayda geçer.
 * Kasa kesintide ödemeyle birlikte mutfak fişini de bastıysa o fişte herkesin ürünü vardır: hepsi kayda geçer,
 * yoksa başkasının ürünü kapanışta bir kez daha basılır. */
async function settleDrafts(env: PayEnv) {
  const all = env.top.filter((l) => !l.sentAt);
  // Kesintide alınmış para: başkasının o an yazdığı taslak (düzenleme kirası gibi) onu durdurmaz.
  const drafts = env.taken ? all.filter((l) => l.addedByMembershipId === env.ctx.membershipId) : all;
  if (!all.length) return;
  if (drafts.length && env.settings.payRequiresSaved) {
    throw conflict('POS_DRAFT_LINES', tmsg('Kaydedilmemiş ürünler var: {lines}. Önce kaydedin.', { lines: drafts.map((l) => l.name).join(', ') }), { lines: drafts.map((l) => ({ id: l.id, name: l.name, mine: isDraft(l, env.t, env.ctx.membershipId) })) });
  }
  const printed = env.dto.offline === true && !!env.dto.localPrinted?.some(m => m.includes(':KITCHEN:'));
  await env.tx.posTicketLine.updateMany({ where: { ticketId: env.t.id, sentAt: null, removedAt: null, ...(printed ? {} : { addedByMembershipId: env.ctx.membershipId }) }, data: { sentAt: env.now } });
}

async function findMethod(env: PayEnv, id: string | undefined) {
  if (!id) throw bad('POS_COMMAND_INVALID', tmsg('Ödeme yöntemini seçin.'));
  const m = await env.tx.posPaymentMethod.findUnique({ where: { id } });
  if (!m || m.businessId !== env.ctx.businessId || m.archivedAt || !paymentMethodAvailable(m)) throw bad('POS_PAYMENT_METHOD_INVALID', tmsg('Ödeme yöntemi bulunamadı.'));
  return m;
}

/**
 * Yöntem kişinin rolüne açık mı. Müşterinin kendi ödemesinde (uygulama, kiosk) kişi yoktur;
 * bağlantı kesikken alınmış para da reddedilmez.
 */
function assertMethodRole(env: PayEnv, method: { name: string; roleIds: string[] }) {
  if (!env.ctx.membershipId || env.proof?.kioskMemberId || env.dto.offline || !methodRestricted(method, env.ctx.access)) return;
  throw new ForbiddenException({ statusCode: 403, code: 'POS_METHOD_ROLE', message: tmsg('{name} ile ödemeyi rolünüz alamaz. Yetkili birinden isteyin ya da başka yöntem seçin.', { name: method.name }) });
}

/** Sadakat kullanılan adisyonda izinsiz yöntem. */
async function assertLoyaltyMethod({ tx, ctx, t }: PayEnv, method: { name: string; kind: string; loyaltyAllowed: boolean }, live: PaymentRow[]) {
  if (!method.loyaltyAllowed && live.some((p) => p.kind === 'LOYALTY')) throw unprocessable('METHOD_NOT_LOYALTY', tmsg('Sadakat kullanılan adisyonda {name} ile ödeme alınamaz.', { name: method.name }));
  await assertMethodLoyaltyAllowed(tx, { id: t.id, businessId: ctx.businessId, branchId: ctx.branchId, customerRef: loyaltyRef(t) }, method);
}

/** Bahşiş yöntemin tavanını aşamaz. Bağlantı kesikken alınmış bahşiş reddedilmez. */
function assertTipLimit(env: PayEnv, method: { name: string; tipMaxPercent: number | null }, amount: number, tip: number) {
  if (method.tipMaxPercent === null || env.dto.offline) return;
  const maxTip = Math.floor((amount * method.tipMaxPercent) / 100);
  if (tip > maxTip) throw bad('POS_TIP_LIMIT', tmsg('{name} ile bu ödemede en çok {max} bahşiş alınır (%{percent}).', { name: method.name, max: tl(maxTip, env), percent: method.tipMaxPercent }), { maxTip, percent: method.tipMaxPercent });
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

/** Kapıda hesabın tamamı bir kez alınır; kasada kısmen ödenmişse ya da tutar tutmuyorsa alınmaz. */
export function assertDeliveryAmount(t: PayEnv['t'], amount: number) {
  if (livePayments(t).length || amount !== priceOf(t).total || amount !== t.total) {
    throw conflict('TICKET_UNBALANCED', tmsg('Paket tahsilatı adisyonla uyuşmuyor.'));
  }
}

/** Paket sürücüsünün doğruladığı tahsilat. Kapıdaki kartı kasada yeniden çekmeyiz. */
export async function recordDeliveryPayment(env: TotalsEnv & { role: TerminalRole }, channel: string, amount: number, tip = 0) {
  requireTakePayment(env);
  const { tx, ctx, t, now } = env;
  if (channel !== 'ONLINE' && channel !== 'CARD' && channel !== 'CASH') throw bad('POS_PAYMENT_METHOD_INVALID', tmsg('Paket ödeme türü geçersiz.'));
  assertDeliveryAmount(t, amount);
  const name = { ONLINE: 'Çevrimiçi ödendi', CARD: 'Teslimde kart', CASH: 'Teslimde nakit' }[channel];
  const payment = await tx.posTicketPayment.create({
    data: {
      accountId: ctx.accountId, ticketId: t.id, kind: channel, name, amount, tip, status: 'SUCCESS', source: 'DELIVERY',
      tendered: channel === 'CASH' ? amount : null, takenByMembershipId: ctx.membershipId, takenByName: ctx.staffName, settledAt: now,
      terminalId: ctx.terminalId || null,
    },
  });
  // Kurye parayı kapıda aldı: teslim reddedilmez, sınırı aşan nakit işaretlenir.
  if (channel === 'CASH') await ticketCash(env, payment.id, [], amount, 'COURIER');
  // Teslim, paket panosunda açıkça verilen kapatma komutudur.
  const done = await finishTotals({ ...env, settings: { ...env.settings, autoCloseOnPaid: true } }, amount);
  if (!done.closed) throw conflict('TICKET_UNBALANCED', tmsg('Paket tahsilatı tamamlanamadı.'));
  return { paymentId: payment.id, kind: channel, amount, name, ...(tip ? { tip } : {}) };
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

/**
 * Parayı geri alan işlem cariyi ve üyeyi baştan, tahsilatla aynı sırada kilitler. `earned`: kapanmış adisyonun iadesi
 * kazanılmış puanı da geri alır; açık adisyonda üye yalnız puanla ödeme varsa beklenir.
 */
export async function lockReturn(tx: Tx, ctx: StaffCtx, payments: { kind: string; partyId: string | null }[], earned: boolean) {
  await lockAccounts(tx, payments);
  if (earned || payments.some((p) => p.kind === 'LOYALTY')) await lockSales(tx, ctx);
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

/**
 * Kartı başka personel çekti ya da nakdi o aldı, sonucu bu kişi yazıyor: gönderenin onay yetkisi ya da yerinde PIN onayı gerekir.
 * PIN `runCommand` içinde doğrulanmıştır. Başlatan cihazın beyanıdır; kayıtta öyle gösterilir.
 */
async function chargedByOther(env: PayEnv, cash: boolean, amount: number) {
  const { tx, ctx, t, dto, approver } = env;
  if (!dto.externalCardConfirmed && (!cash || dto.offline)) throw bad('POS_STARTER_NOT_ALLOWED', tmsg('Başlatan kişi yalnız nakitte ve ayrı cihazdan çekilmiş kartta gönderilir.'));
  const startedBy = dto.startedByMembershipId!.toLowerCase();
  if (startedBy === ctx.membershipId) return null;
  // Yetkili, sayılmış parayı onaylar: adisyon bu arada değiştiyse başka tutar yazılmaz.
  if (cash && dto.amount !== amount) throw conflict('POS_CASH_AMOUNT_CHANGED', tmsg('Alınan nakit, adisyonda yazılacak tutarı tutmuyor. Parayı ve adisyonu kontrol edin.'), { amount });
  const starter = await starterName(tx, ctx.accountId, startedBy);
  if (!starter) throw bad('POS_ABANDON_STARTER_INVALID', tmsg('Ödemeyi başlatan kişi bu hesapta bulunamadı.'));
  const meta = { startedBy, startedByName: starter, declared: ['startedBy'], approvedBy: approver?.fullName ?? null };
  if (!approver) {
    if (ctx.access.coversBranch('POS_APPROVE', branchOf(ctx))) return meta;
    throw new ForbiddenException({ statusCode: 403, code: 'POS_CHARGE_APPROVAL_REQUIRED', message: cash ? tmsg('Bu nakdi başka biri almış. Kaydetmek için bir yetkili PIN girmeli.') : tmsg('Bu kartı başka biri çekmiş. Kaydetmek için bir yetkili PIN girmeli.') });
  }
  const approval = await tx.posApproval.create({
    data: {
      accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, ticketId: t.id, ticketNumber: t.number,
      action: CHARGE_RECORD, amount, reasons: ['PERMISSION'], method: 'PIN', status: 'APPROVED', decidedVia: 'POS_PIN', applyStatus: 'APPLIED',
      requestedByMembershipId: ctx.membershipId, requestedByName: ctx.staffName, approverMembershipId: approver.membershipId, approverName: approver.fullName,
      terminalId: ctx.terminalId, terminalName: ctx.terminalName,
      summary: `${cash ? 'Alınmış nakit kaydedildi. Alan' : 'Çekilmiş kart kaydedildi. Çeken'}: ${starter}`.slice(0, 300),
      ...(clampRequestedAt(dto.approval?.requestedAt, env.now) ?? {}),
      snapshot: { command: CHARGE_RECORD, ticketId: t.id, number: t.number, version: t.version, ticketTotal: t.total, lines: [] },
    },
  });
  env.event.approvalId = approval.id;
  await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'pos.approval_granted', entityType: 'PosTicket', entityId: t.id, meta: { action: CHARGE_RECORD, amount, approver: approver.fullName, number: t.number } });
  return meta;
}

/** Müşterinin verdiği döviz ve karşılığı. Kur ekranda görünenden farklıysa ödeme alınmaz: müşteriye başka tutar söylenmiştir. */
async function foreignCash({ tx, ctx, t, dto }: PayEnv, method: { kind: string }) {
  const { code, amount, rate } = dto.foreign!;
  if (method.kind !== 'CASH' || dto.tendered !== undefined) throw bad('POS_FOREIGN_INVALID', tmsg('Döviz yalnız nakit ödemede alınır; alınan tutar dövizle girilir.'));
  if (dto.offline) throw bad('POS_FOREIGN_OFFLINE', tmsg('Dövizle ödeme internet ister. İnternet yokken işletmenin para birimiyle nakit alın.'));
  const row = await tx.posCurrencyRate.findFirst({ where: { businessId: ctx.businessId, code, active: true } });
  if (!row || code === currencyCode(ctx.currency)) throw conflict('POS_CURRENCY_CLOSED', tmsg('{birim} kasada kabul edilmiyor. Kurlar yönetim panelinden eklenir.', { birim: code }));
  const closedAt = await centerClosedTo(tx, t.revenueCenterId, code);
  if (closedAt) throw conflict('POS_CURRENCY_CLOSED', tmsg('{birim}, {merkez} satış yerinde kabul edilmiyor.', { birim: code, merkez: closedAt }));
  if (Number(row.rate) !== rate) throw conflict('POS_CURRENCY_RATE_CHANGED', tmsg('{birim} kuru değişti. Yeni tutarı müşteriye söyleyip yeniden deneyin.', { birim: code }), { currency: code, rate: Number(row.rate) });
  const value = foreignValue(amount, rate);
  if (value < 1 || value > 1_000_000_000) throw bad('POS_PAYMENT_AMOUNT', tmsg('Tutarı girin.'));
  return { code, amount, rate, value };
}

async function pay(env: PayEnv) {
  const { tx, ctx, t, dto, now, settings } = env;
  if (dto.skipDeviceValidation !== undefined) throw bad('POS_SKIP_VALIDATION_REJECTED', tmsg('Cihaz doğrulaması istemciden kapatılamaz; yöntemin ayarı geçerlidir.'));
  // Kioskta üye kendi puanını kullanır: kasiyer ve ödeme yetkisi yoktur, yalnız sadakat yöntemi geçer.
  if (!env.proof?.kioskMemberId) requireTakePayment(env);
  if (!env.top.length) throw bad('POS_TICKET_EMPTY', tmsg('Adisyonda ürün yok.'));
  // Kesintide alınmış para reddedilmez; hak sahipsiz yazılır, panelden atanır.
  if (ctx.terminalId && !dto.offline) await assertPackageBuyer(tx, t, env.top);
  const pricing = priceOf(t);
  const total = pricing.total;
  // Tamamı ikram ya da %100 indirimli adisyon 0 ₺ ile kapanır.
  if (total <= 0 && pricing.subtotal <= 0) throw bad('POS_TICKET_EMPTY', tmsg('Adisyon tutarı sıfır.'));
  const method = await findMethod(env, dto.paymentMethodId);
  if (env.proof?.kioskMemberId && method.kind !== 'LOYALTY') throw bad('POS_PAYMENT_METHOD_INVALID', tmsg('Ödeme yöntemi bulunamadı.'));
  assertMethodRole(env, method);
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
    throw conflict('POS_OFFLINE_PAY_STALE', tmsg('Ödeme işlenmedi: adisyonda kalan {remaining}, cihazda {expectedRemaining} görünüyordu.', { remaining: tl(Math.max(0, remaining), env), expectedRemaining: tl(dto.expectedRemaining, env) }), {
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
    throw unprocessable('PAYMENT_EXCEEDS_REMAINING', tmsg('Tutar kalan tutardan ({remaining}) fazla.', { remaining: tl(Math.max(0, remaining), env) }), { remaining: Math.max(0, remaining), amount });
  }
  // Sadakatli adisyonda izinsiz yöntem (Kardo `loyalty_payment_method_not_allowed`).
  await assertLoyaltyMethod(env, method, live);
  const special = SPECIAL_KINDS.includes(method.kind);
  const tip = dto.tip ?? 0;
  // Üyenin kartından çekilmiş bahşiş: kural ödeme alınmadan uygulandı, alınan para burada reddedilmez.
  const appPaid = method.kind === 'MOBILE' && method.provider === APP_METHOD_PROVIDER && !ctx.membershipId && !ctx.terminalId;
  if (tip > 0 && !appPaid) {
    if (!settings.tipsEnabled) throw bad('POS_TIP_DISABLED', tmsg('Bu terminalde bahşiş kapalı.'));
    if (!method.allowTip || special) throw bad('POS_TIP_NOT_ALLOWED', tmsg('{name} ile bahşiş alınmaz.', { name: method.name }));
  }
  // Nakit: alınan ve para üstü kaydedilir. Alınan kalan tutardan azsa kısmi ödemedir (yalnız biçim verilmişse).
  let tendered: number | null = null;
  let change = 0;
  const foreign = dto.foreign ? await foreignCash(env, method) : null;
  if (method.kind === 'CASH') {
    tendered = foreign?.value ?? dto.tendered ?? amount + tip;
    if (tendered < amount + tip) {
      if (explicit && (mode === 'FULL' || mode === 'AMOUNT') && tendered > tip) amount = tendered - tip;
      else throw bad('POS_TENDERED_SHORT', tmsg('Alınan nakit tutardan az.'), { due: amount + tip });
    }
    change = tendered - amount - tip;
  }
  if (tip > 0 && !appPaid) assertTipLimit(env, method, amount, tip);
  const payNote = dto.note?.trim() || null;
  // Kesintide alınmış para reddedilmez; panelde ve müşterinin kendi ödemesinde kasa kuralı aranmaz.
  if (method.noteMode === 'REQUIRED' && !payNote && ctx.terminalId && !fromQueue && !env.proof?.kioskMemberId) throw bad('POS_PAY_NOTE_REQUIRED', tmsg('{name} ile ödemede not yazın.', { name: method.name }));
  if (method.kind === 'STAFF_POINTS' && mode !== 'ITEMS') throw bad('POS_STAFF_ITEMS', tmsg('Personel puanıyla ödeme kalem seçilerek alınır.'));

  // Ödenmez: yetki (yerinde onay yok), sebep zorunlu.
  let reason: { reason: string | null; note: string | null } = { reason: null, note: null };
  if (method.kind === 'UNPAID') {
    if (!ctx.access.coversBranch('POS_UNPAID', branchOf(ctx))) throw new ForbiddenException({ statusCode: 403, code: 'POS_UNPAID_NOT_ALLOWED', message: '"Ödenmez" ile kapatma yetkiniz yok.' });
    reason = await takeReason(env, 'UNPAID');
  }
  // Sebebin açıklaması kasiyerin ödeme notunu silmez.
  const note = [...new Set([reason.note, payNote].filter(Boolean))].join(' · ') || null;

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
  const charged = dto.startedByMembershipId ? await chargedByOther(env, method.kind === 'CASH', amount) : null;
  const paymentId = randomUUID();
  const cashLimit = method.kind === 'CASH' ? await ticketCash(env, paymentId, live, amount, fromQueue ? 'OFFLINE' : undefined) : null;
  const clientAt = clientTime(dto.clientAt, now.getTime());
  const topById = new Map(env.top.map((l) => [l.id, l]));
  let allocation: AllocationRow[] = [];
  if (special) {
    // Pay, önceki ödemelerin aynı kalemlere yazılmış paylarından kalana dağılır; kalem araya eklenmiş olabilir.
    const open = openShares(t.lines, withAllocation(t.payments), pricing);
    const rows = lineShares
      ? lineShares.map((s) => ({ lineId: s.lineId, amount: s.amount, quantity: s.quantity }))
      : allocateOpen(amount, open.lines, open.service).map((r) => ({ ...r, quantity: undefined }));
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
      ticket: { id: t.id, number: t.number, businessId: ctx.businessId, branchId: ctx.branchId, customerRef: loyaltyRef(t), partyId: t.partyId, businessDate: t.businessDate, openedAt: t.openedAt, clientOpenedAt: t.clientOpenedAt, offline: t.offline, hasManualDiscount: !!t.discountType || env.top.some((l) => !!l.discountType) },
      amount,
      allocation,
      picked: !!lineShares,
      paymentId,
      dto: { clientOpId: dto.clientOpId, partyId: dto.partyId, staffMembershipId: dto.staffMembershipId, staffPin: dto.staffPin, loyaltyCode: dto.loyaltyCode, reason: dto.reason, reasonNote: dto.reasonNote, employeeCode: dto.employeeCode, giftCardNumber: dto.giftCardNumber },
      provider: method.provider,
      approver: env.approver,
      proof: env.proof,
    };
    // Deneme satış kaydı yazmaz, eşlemeyi de istemez: kasaları bekletmez.
    if (method.kind === 'LOYALTY' && !env.rehearsal) await lockSales(tx, ctx);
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
      ...(foreign ? { foreignCode: foreign.code, foreignAmount: foreign.amount, foreignRate: foreign.rate } : {}),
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
      note,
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
    ...(foreign ? { foreign: { code: foreign.code, amount: foreign.amount, rate: foreign.rate } } : {}),
    status,
    remainingBefore: remaining,
    ...charged,
    partial: amount < remaining,
    ...(lineShares ? { lines: lineShares } : {}),
    ...(splitPart ? { splitPart, splitOf: splitOfN } : {}),
    ...(splitLabel ? { splitLabel } : {}),
    ...(reason.reason ? { reason: reason.reason } : {}),
    ...(note ? { note } : {}),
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
  if (s.paid > total) throw conflict('TICKET_OVERPAID', tmsg('Ödenen ({paid}) adisyon toplamından ({total}) fazla; önce ödemeyi silin ya da iade edin.', { paid: tl(s.paid, env), total: tl(total, env) }), { total, paidTotal: s.paid });
  if (s.paid !== total) throw conflict('TICKET_UNBALANCED', tmsg('Ödemeler adisyon toplamını tutmuyor: kalan {total}.', { total: tl(total - s.paid, env) }), { total, paidTotal: s.paid, remaining: total - s.paid });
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
  // Yeniden açma onay istemez; para burada, ödeme silinince çıkar ve bir kez sorulur.
  // Uygulama ödemesini silmek tutarı hemen üyenin kartına gönderir: yeni alınmış olsa da çıkan paradır.
  const out = !env.appRefund && (paidOut(p, env.t, now) || !!(await mobilePaymentOf(tx, p)));
  // Panelden iadede üyeye dönecek tutar iade kuralıyla, ödemeyi silme kendi yetkisiyle tartılır; tek PIN ikisine yeter.
  const refundApproval = env.appRefund ? await gateAppAmount(env, env.appRefund.amount ?? p.amount, true) : null;
  const approvalId = await gate(env, { action: 'PAYMENT_DELETE', amount: p.amount, paidOut: out, tip: p.tip, summary: `Ödeme silme: ${p.name} ${tl(p.amount, env)} · ${r.reason ?? ''}` }) ?? refundApproval;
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
  return { paymentId: p.id, kind: p.kind, name: p.name, amount: p.amount, tip: p.tip, reason: r.reason, ...(r.note ? { note: r.note } : {}), device, ...(out ? { paidOut: true } : {}) };
}

/**
 * Yanlışlıkla silinen ödemeyi geri getirir: aynı kayıt (alan kişi, saat, bahşiş, kalem payları)
 * yeniden geçerli olur. Para kasadan hiç çıkmamış demektir; cihazda ya da uygulamada iptal edilen,
 * cari, sadakat, personel puanı ve ödenmez ödemesi geri gelmez, yeniden alınır. Kasası sayılmış
 * ya da günü kapanmış ödemeyi veritabanı kuralı geri çevirir.
 */
async function paymentRestore(env: PayEnv) {
  const { tx, ctx } = env;
  requireTakePayment(env);
  if (!ctx.access.coversBranch('POS_PAYMENT_VOID', branchOf(ctx))) throw new ForbiddenException({ statusCode: 403, code: 'POS_PAYMENT_NOT_ALLOWED', message: tmsg('Silinen ödemeyi geri almak için ödeme silme yetkisi gerekir.') });
  const p = findPayment(env, env.dto.paymentId);
  if (p.status !== 'VOIDED') throw bad('POS_PAYMENT_STATE', tmsg('Yalnız silinmiş ödeme geri alınır.'));
  if (SPECIAL_KINDS.includes(p.kind) || TERMINAL_SOURCES.includes(p.source) || p.refundedAmount > 0 || (await mobilePaymentOf(tx, p))) throw conflict('POS_PAYMENT_NOT_RESTORABLE', tmsg('Bu ödemenin parası geri verildi ya da hesabı geri alındı. Ödemeyi yeniden alın.'));
  const live = livePayments(env.t);
  // Silinmiş yöntemle alınmış ödeme geri gelir; duran yöntemin bugünkü kısıtları aranır.
  const method = p.paymentMethodId ? await tx.posPaymentMethod.findUnique({ where: { id: p.paymentMethodId } }) : null;
  if (method) {
    assertMethodRole(env, method);
    await assertLoyaltyMethod(env, method, live);
  }
  const pricing = priceOf(env.t);
  const total = pricing.total;
  const s = paymentSums(live);
  const remaining = total - s.paid - s.pending;
  if (p.amount > remaining) throw conflict('POS_PAYMENT_EXCEEDS', tmsg('Silinen ödeme ({amount}) kalan tutardan ({remaining}) fazla. Kalan tutarı yeniden alın.', { amount: tl(p.amount, env), remaining: tl(Math.max(0, remaining), env) }), { remaining });
  const lines = new Map(shareLines(env.t, pricing).map((l) => [l.id, l]));
  for (const x of (p.lineShares as { lineId: string; quantity: number; amount: number }[] | null) ?? []) {
    const line = lines.get(x.lineId);
    if (!line || !sameShare(line, x)) throw conflict('POS_PAYMENT_LINES_CHANGED', tmsg('Bu ödemenin ürünleri değişti ya da başka ödemeyle ödendi. Ödemeyi yeniden alın.'));
  }
  await settleDrafts(env);
  const cashLimit = p.kind === 'CASH' ? await ticketCash(env, p.id, live, p.amount) : null;
  await tx.posTicketPayment.update({ where: { id: p.id }, data: { status: 'SUCCESS', voidedAt: null, voidedByName: null, voidReason: null, voidNote: null } });
  await applyLineShares(tx, p.lineShares, 1);
  env.event.amount = p.amount;
  await finishTotals(env, total);
  return { paymentId: p.id, kind: p.kind, name: p.name, amount: p.amount, tip: p.tip, voided: { at: p.voidedAt, by: p.voidedByName, reason: p.voidReason }, ...(cashLimit ? { cashLimit } : {}) };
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
  assertMethodRole(env, method);
  if (p.tip > 0) assertTipLimit(env, method, p.amount, p.tip);
  const r = await takeReason(env, 'PAYMENT_VOID', { optional: true });
  await gate(env, { action: 'PAYMENT_EDIT', amount: p.amount, summary: `Ödeme düzeltme: ${p.name} → ${method.name} ${tl(p.amount, env)}` });
  const from = { kind: p.kind, name: p.name, paymentMethodId: p.paymentMethodId };
  const to = { kind: method.kind, name: method.name, paymentMethodId: method.id };
  const edits = [...((p.edits as unknown[] | null) ?? []), { at: now.toISOString(), byName: ctx.staffName, from, to, ...(r.reason ? { reason: r.reason } : {}) }];
  const cash = method.kind === 'CASH';
  const cashLimit = cash ? await ticketCash(env, p.id, livePayments(env.t), p.amount) : null;
  await tx.posTicketPayment.update({
    where: { id: p.id },
    data: { paymentMethodId: method.id, kind: method.kind, name: method.name, provider: method.provider, edits: edits as Prisma.InputJsonValue, ...(cash ? (p.kind === 'CASH' ? {} : { tendered: p.amount + p.tip, change: 0 }) : { tendered: null, change: 0, foreignCode: null, foreignAmount: null, foreignRate: null }) },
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
export async function returnablePayments(tx: Tx, ticketId: string, status: 'OPEN' | 'PAID' = 'OPEN'): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT y.id FROM pos_ticket_payments y
    JOIN pos_tickets t ON t.id = y.ticket_id AND t.account_id = y.account_id
    LEFT JOIN pos_drawer_sessions s ON s.id = y.drawer_session_id AND s.account_id = y.account_id
    WHERE y.ticket_id = ${ticketId}::uuid AND t.status::text = ${status} AND y.status = 'SUCCESS'
      AND (s.closed_at IS NOT NULL
        OR pos_day_closed(y.account_id, t.branch_id, pos_business_day(y.account_id, t.branch_id, COALESCE(y.settled_at, y.created_at) AT TIME ZONE 'UTC')))`);
  return rows.map((r) => r.id);
}

/** Para cihazın açık kasasından çıkar. Kasa yoksa, süresi dolduysa ya da gün kapandıysa nedenini söyler. */
async function requireOpenTill(tx: Tx, { accountId, branchId, terminalId }: StaffCtx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('pos-kasa:' || ${branchId}::text, 0))`;
  const [till] = await tx.$queryRaw<{ day: string; live: boolean }[]>`
    SELECT to_char(business_date, 'YYYY-MM-DD') AS day, business_date >= pos_calendar_day(account_id, branch_id, now()) - 1 AS live
    FROM pos_drawer_sessions WHERE branch_id = ${branchId}::uuid AND closed_at IS NULL
      AND drawer_id = pos_terminal_drawer(${accountId}::uuid, ${branchId}::uuid, ${terminalId}::uuid)
    ORDER BY business_date DESC LIMIT 1`;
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
  const approvalId = env.appRefund ? await gateAppAmount(env, env.appRefund.amount ?? p.amount, false)
    : await gate(env, { action: 'REFUND', amount: p.amount, notCollected: NOT_COLLECTED.includes(p.kind), summary: `Ödeme iadesi #${t.number}: ${p.name} ${tl(p.amount, env)} · ${r.reason ?? ''}` });
  const info = { paymentId: p.id, kind: p.kind, name: p.name, amount: p.amount, ...(p.tip ? { tip: p.tip } : {}), reason: r.reason, ...(r.note ? { note: r.note } : {}), ...(env.appRefund ? { appRefund: true } : {}) };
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
  await ticketPaymentReturned(tx, ctx, p, p.amount - p.refundedAmount, { reason, counted: true });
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
  await gate(env, { action: 'REOPEN', amount: t.total, summary: `Yeniden açma #${t.number} (${tl(t.total, env)}) · ${r.reason ?? ''}` });
  if (t.tableId && !env.settings.multiTicket && !ctx.cancelling) {
    const open = await tx.posTicket.findFirst({ where: { tableId: t.tableId, status: 'OPEN', id: { not: t.id } }, select: { number: true } });
    if (open) throw conflict('TABLE_OCCUPIED', tmsg('Masada açık adisyon var (#{number}); yeniden açılamaz.', { number: open.number }));
  }
  await guardPosOpening(tx,ctx);
  Object.assign(env.ticketData, { loyaltySnapshot: Prisma.DbNull, status: 'OPEN', closedAt: null, closedByName: null, reopenCount: t.reopenCount + 1, reopenedAt: now });
  if (t.tableId && !ctx.cancelling) {
    await tx.posTable.update({ where: { id: t.tableId }, data: { dirtyAt: null } });
    env.effects.floor = true;
  }
  void ctx;
  return { reason: r.reason, ...(r.note ? { note: r.note } : {}), reopenCount: t.reopenCount + 1, total: t.total };
}

// ---- REFUND ----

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

async function refund(env: PayEnv) {
  const { tx, ctx, t, dto, now } = env;
  if (t.status !== 'PAID') throw bad('POS_REFUND_INVALID', tmsg('Yalnız ödenip kapanmış adisyon iade edilir; açık adisyonda ödemeyi silin ya da iade edin.'));
  const r = await takeReason(env, 'REFUND');
  const restock = dto.restock ?? true;
  const prior = await tx.posRefund.findMany({ where: { ticketId: t.id }, orderBy: { seq: 'asc' } });
  const { collectible } = refundablePayments(t);
  const { kind, amount, service, lines, parts: dist } = quoteRefund(t, prior, dto.lines);
  await assertPackagesUnused(tx, new Map(lines.map((l) => [l.lineId, l.quantity])));
  const approvalId = await gate(env, { action: 'REFUND', amount, summary: `İade #${t.number} ${tl(amount, env)} · ${r.reason ?? ''}` });

  const refundId = randomUUID();
  const parts: RefundPart[] = dist.map((part) => {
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
      kind,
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
  return { refundId, seq, kind, amount, ...(service ? { service } : {}), restock, reason: r.reason, ...(r.note ? { note: r.note } : {}), lines: lines.map(({ lineId, name, quantity, amount: a, service: sv }) => ({ lineId, name, quantity, amount: a, ...(sv ? { service: sv } : {}) })), payments: parts, ...(pending ? { pendingDeviceRefund: true } : {}) };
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
  const saleId = await writeReturnSale(env, { seq, lines, parts, restock, reason: [reason, note].filter(Boolean).join(' · ') });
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
  const payments = withAllocation(t.payments);
  const rows: SoldRow[] = [...saleItemsByLine(active, payments, priceOf(t))].flatMap(([lineId, items]) => items.map((item) => ({ lineId, item, weight: item.treat ? 0 : item.total, excluded: false })));
  const ofLine = new Map<string, number>();
  const sold = t.saleId ? await tx.saleItem.findMany({ where: { saleId: t.saleId, nonRevenue: true }, select: { productKey: true, note: true, inBundle: true, total: true } }) : [];
  // Fişsiz iadede okunacak satış yoktur: işaret ürünün bugünkü menü kategorisinden gelir.
  if (!t.saleId) {
    const ids = [...new Set(active.map((l) => l.menuItemId).filter((x): x is string => !!x))];
    const out = new Set(ids.length ? (await tx.posMenuItem.findMany({ where: { id: { in: ids }, OR: [{ menuCategory: { kind: 'EXCLUDED' } }, { menuCategory: { parent: { kind: 'EXCLUDED' } } }] }, select: { id: true } })).map((i) => i.id) : []);
    const marked = [...saleItemsByLine(active.map((l) => ({ ...l, nonRevenue: !!l.menuItemId && out.has(l.menuItemId) })), payments, priceOf(t)).values()].flat();
    rows.forEach((r, i) => {
      if (!marked[i].nonRevenue) return;
      r.excluded = true;
      ofLine.set(r.lineId, (ofLine.get(r.lineId) ?? 0) + r.weight);
    });
  }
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

/** Tutarı satırlara, iade edilmemiş tutarlarını aşmadan paylaştırır; sığmayan kısım satıştaki tutarlarla dağılır. */
function spread(amount: number, weights: number[], left: number[]): number[] {
  const within = Math.min(amount, left.reduce((a, x) => a + x, 0));
  const parts = within ? allocate(within, left) : left.map(() => 0);
  const over = amount > within ? allocate(amount - within, weights) : null;
  return parts.map((x, i) => x + (over?.[i] ?? 0));
}

/** Kalemin satıştaki satırları ve şimdiye kadar iade edilenler. */
interface ReturnLine {
  rows: SoldRow[];
  /** Satır başına iade edilmiş tutar. */
  back: number[];
  /** İade edilmiş adet. */
  done: number;
}

/**
 * İade fişinin satırları: her kalem satışta yazılan tutarını geri alır, servis
 * ücreti ayrı durur. Önceki iadeler aynı sırayla baştan hesaplanır.
 *
 * Kalemin satırına puan dışında dönen parası yazılır; sadakat payı satışta
 * indirim olduğu için iade fişine de girmez. Eski kuralla yapılmış iadede para
 * kalemin satış tutarını aşmış olabilir; fazlası adisyonda kalan kalemlerin
 * tutarından düşer. Son iadede her ürün, servis ve KDV sıfıra iner.
 */
async function returnShares(env: RefundEnv, seq: number, lines: RefundLine[], parts: { kind: string; amount: number }[]) {
  const { tx, t } = env;
  const { rows: all, ofLine } = await soldRows(env);
  const pricing = priceOf(t);
  const state = new Map<string, ReturnLine>();
  for (const row of all) {
    const cur = state.get(row.lineId) ?? { rows: [], back: [], done: 0 };
    cur.rows.push(row);
    cur.back.push(0);
    state.set(row.lineId, cur);
  }
  const quantityOf = (l: RefundLine) => Number(t.lines.find((x) => x.id === l.lineId)?.quantity ?? 0) || l.quantity;
  const lineOf = (l: RefundLine) => {
    let cur = state.get(l.lineId);
    if (!cur) {
      const src = t.lines.find((x) => x.id === l.lineId);
      const row: SoldRow = { lineId: l.lineId, weight: pricing.tops.get(l.lineId)?.net ?? l.amount, excluded: false, item: { name: l.name, category: src?.categoryName ?? null, productCode: src?.code ?? null, productKey: l.productKey, quantity: quantityOf(l), unitPrice: 0, total: l.amount, taxLabel: taxLabelOf(l.taxRateBp), taxRateBp: l.taxRateBp } };
      state.set(l.lineId, (cur = { rows: [row], back: [0], done: 0 }));
    }
    return cur;
  };
  const leftOf = (cur: ReturnLine) => cur.rows.map((r, i) => Math.max(0, r.weight - cur.back[i]));
  const total = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
  // Satış kaydındaki servis ücreti: Ödenmez, personel puanı ve sadakat payı düşülmüş.
  const feeCut = sharesOf(t, pricing).get(SERVICE_ROW);
  const cut = Math.min(pricing.serviceCharge, (feeCut?.free ?? 0) + (feeCut?.points ?? 0));
  const soldService = pricing.serviceCharge - cut;
  const soldServiceTax = pricing.serviceChargeTax - (pricing.serviceCharge ? Math.round((pricing.serviceChargeTax * cut) / pricing.serviceCharge) : 0);
  let serviceBack = 0;

  const divide = (of: RefundLine[], parts: { kind: string; amount: number }[]) => {
    const amount = moneyOf(parts);
    const points = pointsBack({ lines: of, payments: parts });
    const picked = of.map((l) => ({ l, cur: lineOf(l) }));
    const wanted = picked.map(({ l, cur }, i) => Math.min(total(leftOf(cur)), Math.max(0, l.amount - points.lines[i])));
    const wantedService = Math.min(soldService - serviceBack, Math.max(0, serviceOf(of) - points.service));
    const within = Math.min(amount, total(wanted) + wantedService);
    const [service, ...own] = allocate(within, [wantedService, ...wanted]);
    let over = amount - within;
    const outs = picked.map(({ l, cur }, i) => {
      const left = leftOf(cur);
      const quantity = quantityOf(l);
      const sold = ofLine.get(l.lineId) ?? 0;
      const upTo = (q: number) => Math.round((sold * Math.min(q, quantity)) / quantity);
      const only = (excluded: boolean, xs: number[]) => xs.map((x, n) => (cur.rows[n].excluded === excluded ? x : 0));
      const share = upTo(round3(cur.done + l.quantity)) - upTo(cur.done);
      const out = Math.min(own[i], total(only(true, left)), Math.max(share, own[i] - total(only(false, left))));
      const weights = cur.rows.map((r) => r.weight);
      const a = spread(out, only(true, weights), only(true, left));
      const b = spread(own[i] - out, only(false, weights), only(false, left));
      return a.map((x, n) => x + b[n]);
    });
    const before = new Map([...state].map(([id, cur]) => [id, [...cur.back]]));
    const serviceBefore = serviceBack;
    picked.forEach(({ l, cur }, i) => {
      outs[i].forEach((x, n) => (cur.back[n] += x));
      cur.done = round3(cur.done + l.quantity);
    });
    serviceBack += service;
    if (over > 0) {
      const open = [...state.values()].flatMap((cur) => leftOf(cur).map((left, n) => ({ cur, n, left })));
      const room = Math.min(over, total(open.map((o) => o.left)) + soldService - serviceBack);
      const [extra, ...rest] = allocate(room, [soldService - serviceBack, ...open.map((o) => o.left)]);
      open.forEach((o, i) => (o.cur.back[o.n] += rest[i]));
      serviceBack += extra;
      over -= room;
      // Satış kaydından fazlası beklenmez; yine de iade fişi kasadan çıkan parayla tutar.
      if (over > 0) picked[0].cur.back[0] += over;
    }
    const tax = (upTo: number) => (soldService ? Math.round((soldServiceTax * upTo) / soldService) : 0);
    return {
      service: serviceBack - serviceBefore,
      serviceTax: tax(serviceBack) - tax(serviceBefore),
      lines: new Map([...state].map(([id, cur]) => [id, cur.rows.map((row, n) => {
        const was = before.get(id)![n];
        const rate = row.item.taxRateBp ?? 0;
        // KDV birikimli tutardan: parça parça iadede satıştaki KDV'ye tamamlanır.
        return { row, total: cur.back[n] - was, tax: vatOf(cur.back[n], rate) - vatOf(was, rate) };
      })])),
      done: new Map(picked.map(({ l, cur }) => [l.lineId, cur.done])),
    };
  };
  const prior = await tx.posRefund.findMany({ where: { ticketId: t.id, seq: { lt: seq }, saleId: { not: null } }, orderBy: { seq: 'asc' }, select: { lines: true, payments: true } });
  for (const p of prior) divide(p.lines as unknown as RefundLine[], refundParts(p));
  return divide(lines, parts);
}

/** İadenin sadakat puanı olarak dönmeyen kısmı. */
const moneyOf = (parts: { kind: string; amount: number }[]) => parts.reduce((a, p) => a + (p.kind === 'LOYALTY' ? 0 : p.amount), 0);

async function writeReturnSale(env: RefundEnv, rf: { seq: number; lines: RefundLine[]; parts: { kind: string; name: string; amount: number }[]; restock: boolean; reason: string }): Promise<string | null> {
  const { tx, ctx, t, now } = env;
  const byId = new Map(t.lines.map((l) => [l.id, l]));
  const table = t.tableId ? t.table : null;
  const terminal = ctx.terminalId ? await tx.posTerminal.findUnique({ where: { id: ctx.terminalId }, select: { name: true } }) : null;
  const paid = rf.parts.filter((p) => p.kind !== 'LOYALTY');
  const total = moneyOf(rf.parts);
  const shares = await returnShares(env, rf.seq, rf.lines, rf.parts);
  const base = ({ item, excluded }: SoldRow, amount: number) => ({
    name: item.name,
    category: item.category,
    productCode: item.productCode,
    productKey: item.productKey,
    ...(item.portionMilli ? { portionMilli: item.portionMilli } : {}),
    total: amount,
    ...(excluded && amount ? { nonRevenue: true } : {}),
    ...(item.inBundle ? { inBundle: true } : {}),
    taxLabel: item.taxLabel,
    taxRateBp: item.taxRateBp,
    staffId: ctx.membershipId,
    staffName: ctx.staffName,
  });
  const note = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');
  const picked = rf.lines.flatMap((l) => {
    const all = Number(byId.get(l.lineId)?.quantity ?? 0) || l.quantity;
    const done = shares.done.get(l.lineId)!;
    return shares.lines.get(l.lineId)!.map(({ row, total: amount }, n) => {
      // Parça parça iadede bileşenin adetleri satıştaki adedine tamamlanır.
      const upTo = (q: number) => round3((row.item.quantity * Math.min(q, all)) / all);
      const quantity = round3(upTo(done) - upTo(round3(done - l.quantity)));
      return {
        ...base(row, amount),
        quantity: rf.restock ? quantity : 0,
        unitPrice: quantity ? Math.round(amount / quantity) : amount,
        // Seçenek ve menü bileşeni satıştaki notuyla başlar: raporlar üst ürünü bu nottan bulur.
        note: note(n || row.item.inBundle ? row.item.note : null, `İade #${t.number}`, rf.restock ? null : `${quantity} adet, stoğa alınmadı`, rf.reason),
      };
    });
  });
  // Eski kuralla fazla ödenmiş iadeden sonra başka kaleme kayan tutar: adetsiz satır.
  const moved = [...shares.lines].filter(([id]) => !shares.done.has(id)).flatMap(([, rows]) => rows.filter((r) => r.total).map(({ row, total: amount }, n) => ({
    ...base(row, amount),
    quantity: 0,
    unitPrice: amount,
    note: note(n || row.item.inBundle || row.item.note ? row.item.note : null, `İade #${t.number}`, 'sadakat indirimi payı'),
  })));
  const sale: NormalizedSale = {
    externalId: `${t.id}:refund:${rf.seq}`,
    receiptNo: `${t.number}-İ${rf.seq}`,
    branchId: ctx.branchId,
    soldAt: now,
    type: 'RETURN',
    status: 'COMPLETED',
    total,
    discountTotal: 0,
    serviceCharge: shares.service,
    taxTotal: shares.serviceTax + [...shares.lines.values()].flat().reduce((a, r) => a + r.tax, 0),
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
    items: [...picked, ...moved],
    payments: paid.map((p) => ({ method: p.kind as NormalizedSale['payments'][number]['method'], label: p.name, amount: p.amount, paidAt: now, staffId: ctx.membershipId, staffName: ctx.staffName, origin: 'Satış ekranı' })),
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
      payments: [...new Map(paid.map((p) => [`${p.kind}|${p.name}`, { label: p.name, kind: p.kind as NormalizedSale['payments'][number]['method'] }])).values()],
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
  // Oran tahsil edilene göredir: Ödenmez yazılan pay puan kazandırmaz, iade de edilmez.
  const total = refundablePayments(t).collectible.reduce((a, p) => a + p.amount, 0);
  const snapshot = { ...((t.loyaltySnapshot as LoyaltySnapshot | null) ?? { mode: 'POINTS', points: earn.points, rows: [], memberId: earn.memberId }), total };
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
  if (['PAY', 'CLOSE', 'PAYMENT_EDIT', 'PAYMENT_RESTORE'].includes(env.dto.type) && hasDisabledAppPayment(env.t.payments)) {
    throw conflict('MOBILE_PAYMENT_DISABLED', tmsg('Adisyonda deneme ödemesi var. Önce bu ödemeyi silin, ardından gerçek tahsilatı kaydedin.'));
  }
  if (env.dto.type === 'REFUND') await lockPackageOwners(env.tx, env.top.map((l) => l.id));
  if (['PAYMENT_VOID', 'PAYMENT_RETURN', 'REFUND'].includes(env.dto.type)) await lockReturn(env.tx, env.ctx, env.t.payments, env.dto.type === 'REFUND');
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
    case 'PAYMENT_RESTORE':
      return paymentRestore(env);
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

export { assertMethodRole, findMethod, requireOpenTill, writeReturnSale };
export type { PosSettingsValues };
