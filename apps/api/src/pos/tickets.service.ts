import { guardPosOpening } from '../modules/pos-operation-lock';
/**
 * Adisyon ve komutları (POS-1: masasız hızlı satış).
 *
 * Her değişiklik bir komuttur (`POST /pos/tickets/:id/commands`): istemci bir
 * `clientOpId` (UUID) ve bildiği `version`'ı gönderir. Aynı `clientOpId`
 * ikinci kez uygulanmaz, güncel adisyon döner (`duplicate: true`); sürüm
 * tutmazsa `409 TICKET_VERSION` ve güncel adisyon döner. Her komut olay
 * günlüğüne yazılır (kim, hangi terminal, ne) ve aynı işlemde satış kaydına
 * yansıtılır (bkz. sales-bridge.ts).
 *
 * Komutlar: ADD_ITEM, SET_QUANTITY, REMOVE_LINE, SET_CUSTOMER, PAY (tek
 * ödeme, adisyonu kapatır; nakitte para üstü), DISCARD (boş adisyonu kapatır).
 *
 * POS-2: ADD_ITEM seçimlerle (seçenek, porsiyon, set menü bileşeni) ve notla
 * gelir; seçimler üst satırın alt satırları olarak yazılır. UPDATE_LINE bir
 * kalemin seçimini/notunu değiştirir, SET_NOTE yalnız notu. Alt satırlar üst
 * satırla birlikte silinir ve adedi üst satırın adediyle değişir; doğrudan
 * hedeflenemez.
 *
 * POS-10a: çevrimdışı kuyruk — açılışta istemci kimliği (`id`), `offline`,
 * `clientAt`, `tempNumber`; komutta `offline`, `clientAt` (olaya yazılır). Toplu
 * yeniden oynatma `offline.service.ts`te ve bu sınıfın `open`/`command`ını kullanır.
 *
 * POS-4: ikram, iptal/zayi, indirim, servis ücreti, fiyat değiştirme, adisyon
 * iptali, masa taşıma/birleştirme, kalem taşıma (bkz. ticket-ops.ts). Toplamlar
 * `pricing.priceTicket` ile hesaplanır. Kayda geçmiş (taslak olmayan) kalem
 * REMOVE_LINE ile değil VOID_LINE/WASTE_LINE ile çıkar.
 *
 * POS-5: ödeme, bölme, kapatma, ödeme silme/düzeltme, yeniden açma ve iade
 * `payments.ts`'te. Kart terminali işlem içinde çağrılmaz: komutun işlemi
 * bittikten sonra bekleyen ödeme terminale gider, sonucu ikinci işlemde
 * uygulanır (`settle`). Panel (`ctx.terminalId === null`): ayarlar işletme
 * katmanından, rol kasa sayılır; düzenleme kirası denetlenmez ve alınmaz
 * (panelden işlem başka personelin kirasındaki adisyonda da yapılabilir).
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import QRCode from 'qrcode';

import { onCommit, relayMarkStorage } from '../db/request-context';
import { PrismaService, Tx } from '../db/prisma.service';
import { trContains } from '../db/tr-search';
import { eventPayloadFor, seesCost } from '../stock/cost-access';
import { NotificationsService } from '../notifications/notifications.service';
import { customerRefOf, maskCustomer, normalizeMemberCode, normalizeMobile } from '../sales/customer-ref';
import { guestMixOf, readGuests } from './guest-mix';
import { checkChangedQuantity, checkNights } from './catalog-settings';
import { counterFields, counterState } from './stock-counter';
import { QTY_SCALE, toMilli, changeFor, matchingWeight, MAX_ENTRY, isValidQuantity, totalsOf } from './money';
import { amountOf, fits } from './line-amount';
import { checkDailyLimit, dailyLimits, lockCounters } from './daily-limits.service';
import { LoyaltyRefusal } from './loyalty-pay';
import { holdMember } from '../loyalty/loyalty-pool';
import { settleProductEarn } from './loyalty-products';
import { assertWholePackage, grantPackages, needsPackageMember, packageLineError } from './packages/packages';
import { FEE_KEY, FEE_KIND, FEE_NAME } from './delivery-fee';
import { removedTrees, saleItemKey, ticketToSale } from './mirror';
import { effectivePrice } from './catalog.service';
import { loadMenuDefs } from './option-defs';
import { defaultOptions, portionDeltaOf, ResolvedChild, resolveSelection, SelectionError } from './selection';
import { CUSTOM_CATEGORY, customItemKey, knownTaxRate } from './custom-item';
import { assertCenterSells } from './revenue-centers/center-menu';
import { type CenterRules, openingCenter, rulesOfCenter, withCenterRules } from './revenue-centers/center-rules';
import { applyCenterTaxes } from './revenue-centers/center-taxes';
import { assertSaleWindow, assertSaleWindowOf } from './sale-window';
import { OpenTicketDto, RefundPreviewDto, TicketCommandDto, TicketListQueryDto, LooseRefundDto, WasteEntryDto, WasteUndoDto } from './pos.dto';
import { noSession, type StaffCtx } from './pos-auth.service';
import { sessionEnded } from './session-locks';
import { writeMirror } from './sales-bridge';
import { audit } from '../audit/audit';
import { PosEventsService } from './events.service';
import { customItemsWereOn, terminalSettings } from './profiles.service';
import { canSell, canTakePayment, effectiveSettings, readLayer, ROLE_LABEL, type TerminalRole } from './settings';
import { CARD_TERMINAL, PENDING_CHECK_AFTER_MS, PENDING_CLOSE_AFTER_MS, QR_TIMEOUT_MS, type CardTerminal, type TerminalResult } from './card-terminal';
import { openLines, quoteRefund, serviceOf, type RefundLine } from './refund-quote';
import { AfterOps, applyChargeResult, assertDeliveryAmount, emptyAfter, finishTotals, lockReturn, OPEN_RETURN, PAID_TICKET_COMMANDS, PayEnv, paymentSums, priceOf as pricingOf, POS5_COMMANDS, postRefund, recordDeliveryPayment, refundablePayments, refundInProgress, refundParts, returnablePayments, runPayment, settleOpenReturn, splitView, voidPaymentRow } from './payments';
import { unpaidNetOf } from './split';
import { MemberAccess, membersWithAccess } from './members';
import { applyDuePrices } from './price-schedule';
import { promoNotesView } from './promo-note-language';
import { applyPromotions, type PromoNote } from './promotions';
import { branchTimezone, erasedNotes, manualChoices, ticketPromoLines, ticketPromotions } from './promo-ops';
import { assertPromoCustomerFree, claimPromoRights, holdsPromoRight, limitedApplied, PromoRightLost } from './promo-rights';
import { ApprovalNeeded, type AppRefund, assertAreaVisible, isDraft, livePayments, OFFLINE_AMOUNT_COMMANDS, tl, lockOf, paidGuard, opsPolicy, OpsEnv, OpsHost, POS4_COMMANDS, reasonOptions, runOp, discountTotalsOf, ticketDiscounts, TWO_TICKET_COMMANDS, tablePeer, undoPeer, type EventInfo } from './ticket-ops';
import { inDeviceDiff, lockPayChain, paidIntoDiff, restDiffs, closedReturn } from './pay-chain';
import { CHARGE_RECORD, MOVE_UNDO_MS, PAYMENT_ABANDONED, UNDO_OF, UNDO_REMOVE_BUTTON_SECONDS, UNDO_REMOVE_MS, undoExpired } from './ops-policy';
import { recordPriceChanges } from './sales-bridge';
// POS-6: mutfağa gönderim, iptal/taşıma fişi (docs/pos-6.md).
import { captureKitchenDrafts } from './kitchen/kitchen-hook';
import { KITCHEN_COMMANDS, runKitchenCommand, runKitchenHook } from './kitchen/kitchen-hook';
import { resolveWeighedBarcode } from './kitchen/weighed-barcode';
import { defaultCourse } from './kitchen/default-course';
import { randomInt, randomUUID } from 'node:crypto';
import { applyChannel } from './delivery/channels';
import type { PricePlace } from './price-lists/price-lists';
import { LABELS } from './delivery/workflow';
import { claimable, claimClosed } from '../mobile-app/receipt-claim';
import type { CartLineDto } from './delivery/delivery.dto';
import { couponAttempt } from './coupon-codes.service';
import { paymentProof, type PaymentProof } from './payment-proof';
import { assertLooseRefund, looseRefund, LOOSE_REFUND } from './loose-refund';
import { verifyPin } from './pin-check';
import { discardEmptyTickets } from './empty-ticket';
import { ticketOccasion } from './ticket-occasion';
import { usualOrder } from './usual-order';
import { scopeLineNote } from './note-presets';
import { clientTime, offlineCommandAt } from './offline-time';
import { isProductBarcode, noteUnknownBarcode } from './unknown-barcodes';
import { prepareLanguage } from '../i18n/language';
import { visibleClosed } from './closed-visibility';
import { assertTicketsVisible, OWNER_FIELDS, publicTickets, seesAllTickets, seesTicket, ticketOwner, visibleTickets } from './ticket-visibility';
import { tmsg } from '../i18n/msg';
import { currencyCode } from '../sales/currency';
import { assertOperationOpen, lockOperation } from './operation-close';

/** Aynı kapatılmış kimlik için saklanan en çok geç ödeme kaydı (gönderen ve tutar başına bir satır). */
const LATE_PAY_LIMIT = 5;

export const TICKET_INCLUDE = {
  lines: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
  payments: { orderBy: { createdAt: 'asc' } },
  terminal: { select: { name: true } },
  table: { select: { id: true, name: true, areaId: true, area: { select: { name: true } } } },
  refunds: { orderBy: { seq: 'asc' } },
  events: { where: { clientOpId: { not: null }, type: { not: PAYMENT_ABANDONED } }, select: { clientOpId: true, versionAfter: true }, orderBy: [{ versionAfter: 'asc' }, { clientOpId: 'asc' }] },
} satisfies Prisma.PosTicketInclude;
/** POS-5: `load` cari adlarını ve bekleyen banka QR ödemelerinin QR görselini (SVG) ekler. */
type TicketRow = Prisma.PosTicketGetPayload<{ include: typeof TICKET_INCLUDE }> & { partyNames?: Record<string, string>; qrSvgs?: Record<string, string>; returnable?: string[]; saleCurrency?: string; requiresPackageMember?: boolean; centerRules?: CenterRules };

/**
 * Kapanmış adisyonlara satış kaydındaki para birimini ekler: işletmenin birimi
 * sonradan değişse de eski fiş kendi biriminde kalır. Açık adisyonun birimi kasanınkidir.
 */
export async function withSaleCurrency<T extends Pick<TicketRow, 'status' | 'saleId' | 'saleCurrency'>>(tx: Tx, tickets: T[]): Promise<T[]> {
  const closed = tickets.filter((t) => t.status !== 'OPEN' && t.saleId);
  if (!closed.length) return tickets;
  const of = new Map((await tx.sale.findMany({ where: { id: { in: closed.map((t) => t.saleId!) } }, select: { id: true, currency: true } })).map((s) => [s.id, s.currency]));
  for (const t of closed) t.saleCurrency = of.get(t.saleId!);
  return tickets;
}

/** Satışı yazılmış adisyonda satışın kayıtlı birimi; satışı yoksa boş (kasanınki geçerli). */
export const saleCurrencyOf = async (tx: Tx, t: { saleId: string | null }): Promise<string | undefined> =>
  t.saleId ? (await tx.sale.findUnique({ where: { id: t.saleId }, select: { currency: true } }))?.currency : undefined;

const openingOf = async (tx: Tx, ticketId: string) =>
  (await tx.posTicketEvent.findFirst({ where: { ticketId, type: 'OPEN' }, select: { payload: true } }))?.payload as { by?: string; currency?: string } | null | undefined;

/** Fişsiz iade ve adisyonsuz zayinin kayıtlı birimi. Zayi geri alınınca satışı silinir; o yüzden önce açılış olayına bakılır. */
const looseCurrency = async (tx: Tx, ticketId: string, saleId: string | null): Promise<string | null> =>
  (await openingOf(tx, ticketId))?.currency ?? (await saleCurrencyOf(tx, { saleId })) ?? null;

/**
 * İşletmenin birimi, işlem bitene kadar değişemeyecek biçimde. Oturumdaki birim işlemden önce okunmuştur;
 * kasiyerin gördüğü tutar başka birimdeyse yazmadan 409 verilir.
 */
async function currentCurrency(tx: Tx, ctx: StaffCtx, expected?: string): Promise<StaffCtx> {
  const [row] = await tx.$queryRaw<{ currency: string }[]>(Prisma.sql`SELECT currency FROM businesses WHERE id = ${ctx.businessId}::uuid FOR SHARE`);
  const currency = currencyCode(row?.currency ?? ctx.currency);
  if (expected && expected !== currency) {
    throw new ConflictException({
      statusCode: 409, code: 'POS_CURRENCY_CHANGED', currency, expectedCurrency: expected,
      message: tmsg('Para birimi {eski} yerine {yeni} oldu. Tutarı kontrol edip yeniden deneyin.', { eski: expected, yeni: currency }),
    });
  }
  return { ...ctx, currency };
}

type LineRow = TicketRow['lines'][number];

interface AddEffects {
  menu: boolean;
  /** Adisyonsuz zayi: satış engelleri aranmaz; ürün başına sayaçtan düşen miktar burada toplanır. */
  waste?: Map<string, number>;
  /** Fişsiz iade: satılmış ürün yazılır; satış engeli aranmaz, sayaç değişmez. */
  returned?: boolean;
  /** Personelin girdiği paket siparişinde satış saatinin arandığı an. */
  saleAt?: Date;
  /** Personelin girdiği paket siparişinin türü (`settings.orderTypes`). */
  typeName?: string | null;
}

/** Kasada girilen kalemin fiyat yeri. Kesintide girilen kalem (`at` dolu), ekran eski olsa da kasanın gösterdiği fiyatla yazılır. */
const pricePlace = (ctx: StaffCtx, t: { tableId: string | null; typeName: string | null }, dto: TicketCommandDto, at: Date | null): PricePlace => ({
  tableId: t.tableId, typeName: t.typeName, terminalId: dto.offline ? null : ctx.terminalId, pricedAt: at && (clientTime(dto.pricedAt) ?? at),
});

function childView(l: LineRow, kids: Map<string, LineRow[]>): ChildView {
  return {
    id: l.id,
    kind: l.kind,
    name: l.name,
    groupName: l.groupName,
    slotName: l.slotName,
    optionId: l.optionId,
    menuItemId: l.menuItemId,
    unitPrice: l.unitPrice,
    priceDelta: l.priceDelta,
    quantity: Number(l.quantity),
    unitQuantity: l.unitQuantity === null ? 1 : Number(l.unitQuantity),
    ...(l.portionMilli ? { portion: l.portionMilli / 1000 } : {}),
    total: l.total,
    taxRateBp: l.taxRateBp,
    children: (kids.get(l.id) ?? []).map((c) => childView(c, kids)),
  };
}
interface ChildView {
  id: string;
  kind: string;
  name: string;
  groupName: string | null;
  slotName: string | null;
  optionId: string | null;
  menuItemId: string | null;
  unitPrice: number;
  priceDelta: number;
  quantity: number;
  unitQuantity: number;
  /** Bileşenin porsiyonu (yalnız 1'den farklıysa). */
  portion?: number;
  total: number;
  /** Seçimin kendi KDV oranı; menü bileşenleri başlıktan farklı olabilir. */
  taxRateBp: number;
  children: ChildView[];
}
const subtreeTotal = (c: { total: number; children: { total: number; children: unknown[] }[] }): number => c.total + c.children.reduce((a, x) => a + subtreeTotal(x as typeof c), 0);

export { pricingOf };

/** İptal ve zayi onayındaki brüt tutar, iç içe seçimlerin tamamını kapsar. */
export function removedRows(lines: LineRow[]) {
  return removedTrees(lines).map(({ line: l, options }) => {
    return {
      ...l,
      name: options.length ? l.name + ' (' + options.map(c => c.name).join(', ') + ')' : l.name,
      total: options.reduce((sum, c) => sum + c.total, l.total),
    };
  });
}

/** Misafirin kendi siparişi ve paket: kasiyer tür seçmez, ödeme türü beklemez. */
const orderTypeExempt = (t: Pick<TicketRow, 'channel'>) => !!t.channel;

export function ticketView(t: TicketRow) {
  const live = t.lines.filter((l) => !l.removedAt);
  const active = live.filter((l) => !l.parentLineId);
  const kids = new Map<string, LineRow[]>();
  for (const l of live) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
  const pricing = pricingOf(t);
  // POS-5: ödenen / bekleyen / kalan ödemelerden (bahşiş hariç).
  const sums = paymentSums(t.payments);
  const remaining = Math.max(0, pricing.total - sums.paid - sums.pending);
  const names = t.partyNames ?? {};
  // Kapanmış adisyonda iade edilebilir tutarlar (cihaz iadesi sürerken yenisi başlatılamaz).
  const refundableTotal = t.refunds.some(refundInProgress) ? 0 : refundablePayments(t).left;
  const refundable = t.status === 'PAID' && refundableTotal > 0 ? openLines(t, t.refunds, pricing) : null;
  return {
    id: t.id,
    number: t.number,
    status: t.status,
    version: t.version,
    orderType: t.orderType,
    orderTypeExempt: orderTypeExempt(t),
    /** Açık adisyonun kendi merkezindeki kurallar; adisyon başka kasada açılmış olabilir. */
    ...(t.centerRules ? { centerRules: t.centerRules } : {}),
    openedAt: t.openedAt,
    openedByName: t.openedByName,
    closedAt: t.closedAt,
    closedByName: t.closedByName,
    terminalName: t.terminal?.name ?? null,
    businessDate: t.businessDate ? t.businessDate.toISOString().slice(0, 10) : null,
    total: t.total,
    taxTotal: t.taxTotal,
    paidTotal: sums.paid,
    changeGiven: sums.change,
    itemCount: active.reduce((a, l) => a + Number(l.quantity), 0),
    customerLabel: t.customerLabel,
    hasSale: !!t.saleId,
    ...(t.saleCurrency ? { currency: t.saleCurrency } : {}),
    /** Önceden ödenen paket satılıyor, üye müşteri eklenmeden ödenemez. */
    ...(t.requiresPackageMember ? { requiresPackageMember: true } : {}),
    // POS-3: masa, kişi, garson, durum, düzenleme kirası
    tableId: t.tableId,
    tableName: t.table?.name ?? null,
    areaName: t.table?.area.name ?? null,
    guestCount: t.guestCount,
    guests: guestMixOf(t.guestMix),
    customerName: t.customerName,
    typeName: t.typeName,
    boardingPass: t.boardingPass,
    waiterMembershipId: t.waiterMembershipId,
    waiterName: t.waiterName,
    ownerMembershipId: ticketOwner(t),
    billRequestedAt: t.billRequestedAt,
    payingAt: t.payingAt,
    lastOrderAt: t.lastOrderAt,
    lock: lockView(t),
    // POS-4: ara toplam, indirim, ikram, servis ücreti, iptal, birleştirme
    subtotal: pricing.subtotal,
    discountTotal: pricing.discountTotal,
    /** Otomatik promosyon indirimi ve açıklamaları ("neden bu indirim / neden uygulanmadı"). */
    promoTotal: pricing.promoTotal,
    promotions: promoNotesView((t.promoNotes ?? []) as unknown as PromoNote[]),
    /** Kampanyaların en son hesaplandığı an; adisyon kapsamlı kampanya bu ana göredir. */
    promotionsAt: t.promoAt,
    /** POS-4b: adisyonda elle/kupon koduyla seçili promosyonlar (notlarda `selected: true`). */
    selectedPromotionIds: t.selectedPromoIds,
    treatTotal: pricing.treatTotal,
    serviceChargeTotal: pricing.serviceCharge,
    discount: t.discountType ? { type: t.discountType, value: t.discountValue, maxAmount: t.discountMaxAmount, discountId: t.discountId, name: t.discountName, reason: t.discountReason, byName: t.discountByName, amount: pricing.ticketDiscount } : null,
    /** Adisyonun elle indirimleri, uygulanma sırasıyla; `discountId` indirim türüdür, elle girilen tutarda boştur; `discount.amount` hepsinin toplamıdır. */
    discounts: ticketDiscounts(t).map((d, i) => ({ ...d, amount: pricing.ticketDiscounts[i] })),
    serviceCharge: t.serviceChargeType ? { type: t.serviceChargeType, value: t.serviceChargeValue, amount: pricing.serviceCharge, guestCountMissing: pricing.guestCountMissing } : null,
    /** POS-4b: kişi başı servis ücreti var ama kişi sayısı yok (ücret 0; kişi sayısı girilince uygulanır). */
    needsGuestCount: pricing.guestCountMissing,
    serviceChargeRemoved: t.serviceChargeRemoved,
    cancel: t.status === 'CANCELLED' && (t.cancelReason || t.cancelledByName) ? { reason: t.cancelReason, note: t.cancelNote, byName: t.cancelledByName } : null,
    mergedIntoId: t.mergedIntoId,
    ticketNote: t.ticketNote,
    // POS-10a: çevrimdışı açıldı mı, cihazdaki geçici numara, cihaz saatiyle açılış.
    offline: t.offline,
    offlineNumber: t.offlineNumber,
    clientOpenedAt: t.clientOpenedAt,
    // POS-5: ödeme, bölme, iade
    pendingTotal: sums.pending,
    remaining,
    tipTotal: t.tipTotal,
    refundedTotal: t.refundedTotal,
    refundableTotal,
    /** `refundableTotal` içindeki servis ücreti. */
    refundableService: refundable ? Math.min(refundableTotal, refundable.serviceOpen) : 0,
    split: splitView(t, pricing, remaining),
    reopenCount: t.reopenCount,
    reopenedAt: t.reopenedAt,
    partyId: t.partyId,
    partyName: t.partyId ? (names[t.partyId] ?? null) : null,
    /** Adisyon kapatılabilir: açık, ürünü var, kalan 0 ve bekleyen ödeme yok. */
    canClose: t.status === 'OPEN' && active.length > 0 && sums.pending === 0 && sums.paid === pricing.total &&
      !t.payments.some(p => p.status === 'PENDING_DEVICE_VOID' || p.status === 'PENDING'),
    refundAttempts: t.refunds.filter(r => !r.saleId && refundParts(r).some(p => p.status !== 'SUCCESS')).map(r => ({
      id: r.id, seq: r.seq, amount: r.amount, status: refundInProgress(r) ? 'PENDING' : 'FAILED', payments: r.payments,
    })),
    refunds: t.refunds.filter(r => r.saleId || refundParts(r).every(p => p.status === 'SUCCESS')).map((r) => ({
      id: r.id,
      seq: r.seq,
      kind: r.kind,
      amount: r.amount,
      /** `amount` içindeki servis ücreti. */
      service: serviceOf(r.lines as unknown as RefundLine[]),
      reason: r.reason,
      note: r.note,
      restock: r.restock,
      byName: r.byName,
      createdAt: r.createdAt,
      lines: (r.lines as unknown as RefundLine[]).map((x) => ({ lineId: x.lineId, name: x.name, quantity: x.quantity, amount: x.amount, ...(x.service ? { service: x.service } : {}) })),
      payments: r.payments,
    })),
    lines: active.map((l) => {
      const children = (kids.get(l.id) ?? []).map((c) => childView(c, kids));
      const lineTotal = l.total + children.reduce((a, c) => a + subtreeTotal(c), 0);
      const qty = Number(l.quantity);
      const p = pricing.tops.get(l.id);
      const back = refundable?.lines.find((x) => x.line.id === l.id);
      return {
        id: l.id,
        menuItemId: l.menuItemId,
        kind: l.kind,
        name: l.name,
        code: l.code,
        categoryName: l.categoryName,
        unitPrice: l.unitPrice,
        quantity: qty,
        ...(l.portionMilli ? { portion: l.portionMilli / 1000 } : {}),
        ...(l.measuredKg != null ? { measuredKg: Number(l.measuredKg) } : {}),
        total: l.total,
        taxRateBp: l.taxRateBp,
        addedByName: l.addedByName,
        note: l.note,
        configKey: l.configKey,
        children,
        /** Bir adedin seçimlerle birlikte fiyatı ve kalemin toplamı (indirim ve ikram öncesi). */
        displayUnitPrice: qty > 0 ? Math.round(lineTotal / qty) : l.unitPrice,
        displayTotal: lineTotal,
        // POS-4
        /** Kalemin müşteriden alınan tutarı (kalem indirimi ve ikram sonrası; adisyon indirimi hariç). */
        netTotal: p ? (p.treat ? 0 : p.gross - p.lineDiscount - Math.min(l.promoDiscount, p.gross - p.lineDiscount)) : lineTotal,
        promo: l.promoDiscount > 0 ? { name: l.promoName, amount: l.promoDiscount } : null,
        addedByMembershipId: l.addedByMembershipId,
        createdAt: l.createdAt,
        /** Sipariş anı: kesintide eklenen kalemde cihazdaki an, değilse `createdAt`. Kampanya saati buna bakar. */
        orderedAt: l.orderedAt ?? l.createdAt,
        /** Kayda geçti (düzenleme oturumu kapandı): çıkarmak iptal/zayi ister. */
        sent: !!l.sentAt,
        /** Birlikte giden kalemlerde aynıdır: kasa son turu bununla bulur. */
        sentAt: l.sentAt,
        treat: l.treat ? { reason: l.treatReason, note: l.treatNote, byName: l.treatedByName } : null,
        discount: l.discountType ? { type: l.discountType, value: l.discountValue, maxAmount: l.discountMaxAmount, discountId: l.discountId, name: l.discountName, reason: l.discountReason, byName: l.discountByName, amount: p?.lineDiscount ?? 0 } : null,
        packageGrantId: l.packageGrantId,
        listUnitPrice: l.listUnitPrice,
        priceReason: l.priceReason,
        // POS-5: kalem bazlı ödeme ve iade
        paidQuantity: Number(l.paidQuantity),
        paidAmount: l.paidAmount,
        /** Ödenmemiş net (kalem bazlı ödemede seçilebilecek tutar). */
        unpaidNet: unpaidNetOf({ id: l.id, net: p ? p.net : lineTotal, quantity: qty, paidQuantity: Number(l.paidQuantity), paidAmount: l.paidAmount }),
        netAfterDiscounts: p?.net ?? lineTotal,
        refundedQuantity: Number(l.refundedQuantity),
        /** İade edilebilir kalan: ürün tutarı ve üstüne eklenecek servis payı (kısmi adette kesin tutar `refund-preview`). */
        ...(back ? { refundable: { quantity: back.open, amount: back.amount, service: back.serviceFor(back.open) } } : {}),
      };
    }),
    /** Bu adisyondan iptal ya da zayi ile çıkarılan kalemler (iz). */
    removed: removedRows(t.lines)
      .filter((l) => l.removeKind === 'VOID' || l.removeKind === 'WASTE')
      .map((l) => ({ id: l.id, name: l.name, quantity: Number(l.quantity), total: l.total, kind: l.removeKind, reason: l.removeReason, note: l.removeNote, byName: l.removedByName, at: l.removedAt })),
    payments: t.payments.map((p) => ({
      id: p.id,
      paymentMethodId: p.paymentMethodId,
      kind: p.kind,
      name: p.name,
      amount: p.amount,
      tip: p.tip,
      tendered: p.tendered,
      change: p.change,
      ...(p.foreignCode ? { foreign: { code: p.foreignCode, amount: p.foreignAmount, rate: Number(p.foreignRate) } } : {}),
      status: p.status,
      mode: p.mode,
      splitPart: p.splitPart,
      splitOf: p.splitOf,
      splitLabel: p.splitLabel,
      provider: p.provider,
      source: p.source,
      bankName: p.bankName,
      authCode: p.authCode,
      cardLast4: p.cardLast4,
      referenceNo: p.referenceNo,
      failureCode: p.failureCode,
      failureMessage: p.failureMessage,
      /** Banka QR: QR içeriği ve (bekleyen ödemede) sunucuda üretilmiş SVG. */
      qrPayload: p.qrPayload,
      qrSvg: t.qrSvgs?.[p.id] ?? null,
      qrExpiresAt: p.source === 'QR' && p.requestedAt ? new Date(+p.requestedAt + QR_TIMEOUT_MS) : null,
      requestedAt: p.requestedAt,
      settledAt: p.settledAt,
      partyId: p.partyId,
      partyName: p.partyId ? (names[p.partyId] ?? null) : null,
      loyaltyMemberId: p.loyaltyMemberId,
      staffName: p.staffName,
      note: p.note,
      reason: p.reason,
      voidedAt: p.voidedAt,
      voidedByName: p.voidedByName,
      voidReason: p.voidReason,
      refundedAmount: p.refundedAmount,
      /** Kasası sayılmış ya da günü kapanmış: silinmez, iade edilir (PAYMENT_RETURN). */
      ...(t.returnable?.includes(p.id) ? { returnable: true } : {}),
      edited: Array.isArray(p.edits) && p.edits.length > 0,
      lineShares: (p.lineShares as { lineId: string; quantity: number; amount: number }[] | null) ?? null,
      takenByName: p.takenByName,
      createdAt: p.createdAt,
      // POS-10b: çevrimdışı alındı mı, cihaz saati, kart "sonra eşle" durumu.
      offline: p.offline,
      clientAt: p.clientAt,
      matchStatus: p.matchStatus,
    })),
    /**
     * Bu görünüme girmiş kasa işlemlerinin kimlikleri: kasa, kuyruğunda duran aynı işlemi ikinci kez eklemez
     * (docs/sozlesme/uygulanan-islemler.md). Adisyon okunduktan sonra yazılan olayın kimliği verilmez.
     */
    appliedOps: t.events.filter((e) => e.versionAfter <= t.version).map((e) => e.clientOpId!),
  };
}
export type TicketView = ReturnType<typeof ticketView>;

/** POS-3: düzenleme kirası süresi. Terminal açık adisyonda 20 sn'de bir yeniler. */
export const LOCK_LEASE_MS = 60_000;

type LockFields = { lockMembershipId: string | null; lockName: string | null; lockTerminalId: string | null; lockTerminalName: string | null; lockSince: Date | null; lockExpiresAt: Date | null };

/** Etkin kira (süresi dolmamış) ya da null. */
export function lockView(t: LockFields, now = Date.now()) {
  if (!t.lockMembershipId || !t.lockExpiresAt || t.lockExpiresAt.getTime() <= now) return null;
  return { membershipId: t.lockMembershipId, name: t.lockName, terminalId: t.lockTerminalId, terminalName: t.lockTerminalName, since: t.lockSince, expiresAt: t.lockExpiresAt };
}

/** Masaya oturtulan rezervasyonun adisyona yazılan müşterisi (`SET_CUSTOMER` ile aynı değerler). */
export interface SeatedGuest {
  reservationId: string;
  customerRef: string | null;
  customerLabel: string | null;
}

const NO_LOCK = { lockMembershipId: null, lockName: null, lockTerminalId: null, lockTerminalName: null, lockSince: null, lockExpiresAt: null };

export { maskCustomer };

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
/** Masasız adisyona ad verme kapalı olabilir. Kesintide verilmiş ad, ayar o arada değişse de kaybolmaz. */
function assertNamed(cfg: { settings: { namedTickets: boolean }; offline?: { enabled?: boolean } | null }, dto: { offline?: boolean }) {
  if (!cfg.settings.namedTickets && !(dto.offline && cfg.offline?.enabled)) throw bad('POS_NAMED_TICKETS_OFF', tmsg('Bu kasada isme adisyon açma kapalı.'));
}

/** Seçilen sipariş türünün listedeki adı. Kesintide seçilen tür bu arada listeden çıkmışsa yine yazılır. */
function orderTypeName(dto: { typeName?: string | null; offline?: boolean }, types: string[]): string | null {
  if (!dto.typeName) return null;
  const own = types.find((n) => n.toLocaleLowerCase('tr') === dto.typeName!.toLocaleLowerCase('tr'));
  if (!own && !dto.offline) throw bad('POS_ORDER_TYPE_INVALID', tmsg('Bu sipariş türü listede yok; ekranı yenileyip yeniden seçin.'));
  return own ?? dto.typeName;
}

const closedError = (t: TicketRow) =>
  new ConflictException({
    statusCode: 409,
    code: 'TICKET_CLOSED',
    message: t.status === 'PAID' ? 'Bu adisyon ödenip kapanmış.' : t.status === 'MERGED' ? 'Bu adisyon başka bir adisyonla birleştirildi.' : 'Bu adisyon kapatılmış.',
    ticket: ticketView(t),
  });

/** 409 TICKET_LOCKED: kim, hangi terminalde, ne zamandan beri; güncel adisyonla. */
const lockedError = (t: TicketRow, held: NonNullable<ReturnType<typeof lockView>>) =>
  new ConflictException({
    statusCode: 409,
    code: 'TICKET_LOCKED',
    message: held.name != null
      ? held.terminalName
        ? tmsg('Bu adisyonu {name} ({terminal}) düzenliyor; salt okunur açıldı.', { name: held.name, terminal: held.terminalName })
        : tmsg('Bu adisyonu {name} düzenliyor; salt okunur açıldı.', { name: held.name })
      : held.terminalName
        ? tmsg('Bu adisyonu başka bir personel ({terminal}) düzenliyor; salt okunur açıldı.', { terminal: held.terminalName })
        : tmsg('Bu adisyonu başka bir personel düzenliyor; salt okunur açıldı.'),
    lock: held,
    ticket: ticketView(t),
  });

/** 403 TERMINAL_ROLE: terminalin rolü bu işlemi yapamaz (ör. sipariş terminali ödeme alamaz). */
/** 400 POS_LINE_SENT: kayda geçmiş kalem serbestçe çıkarılamaz (istemci iptal/zayi penceresini açar). */
const sentError = (line: { id: string; name: string }) =>
  new BadRequestException({ statusCode: 400, code: 'POS_LINE_SENT', lineId: line.id, message: tmsg('{name} kayda geçti; çıkarmak için iptal ya da zayi seçin.', { name: line.name }) });

/** 409 POS_TICKET_ID_TAKEN: istemcinin ürettiği adisyon kimliği başka bir işlemle kullanılmış. */
const idTakenError = () =>
  new ConflictException({ statusCode: 409, code: 'POS_TICKET_ID_TAKEN', message: 'Bu adisyon kimliği başka bir işlemde kullanılmış; adisyon yeni kimlikle açılmalı.' });

// POS-10a: cihaz saati (ayrı dosyada; ödeme motoru da kullanır).
export { CLIENT_CLOCK_SKEW_MS, clientTime } from './offline-time';

const roleError = (role: TerminalRole, what: 'satış yapamaz' | 'ödeme alamaz') =>
  new ForbiddenException({
    statusCode: 403,
    code: 'TERMINAL_ROLE',
    role,
    message: what === 'ödeme alamaz'
      ? tmsg('Bu terminal "{role}" olarak ayarlı; ödeme alamaz.', { role: ROLE_LABEL[role] })
      : tmsg('Bu terminal "{role}" olarak ayarlı; satış yapamaz.', { role: ROLE_LABEL[role] }),
  });

/** Adisyonun satış kaydı: şimdi, aynı işlemdeki sonraki kayıtta ya da (deneme) hiç. */
type Mirror = 'NOW' | 'LATER' | 'NEVER';

@Injectable()
export class PosTicketsService {
  private readonly log = new Logger('PosTickets');

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly events: PosEventsService,
    @Inject(CARD_TERMINAL) private readonly terminal: CardTerminal,
  ) {}

  /**
   * Terminalin geçerli rolü ve ayarı. Panel bağlamında (`terminalId` boş)
   * işletme katmanının ayarı ve kasa rolü geçerlidir. Adisyonun merkezi verilirse onun kuralları öne geçer.
   */
  private async settingsFor(tx: Tx, ctx: StaffCtx, centerId?: string | null): Promise<{ role: TerminalRole; offline?: Awaited<ReturnType<typeof terminalSettings>>['offline']; settings: ReturnType<typeof effectiveSettings>['values'] }> {
    if (ctx.terminalId) {
      const own = await terminalSettings(tx, ctx.terminalId);
      return { ...own, settings: await withCenterRules(tx, centerId, own.settings) };
    }
    const business = await tx.posSettings.findUnique({ where: { businessId: ctx.businessId }, select: { settings: true } });
    return { role: 'CASHIER', settings: await withCenterRules(tx, centerId, effectiveSettings({ business: business?.settings }).values) };
  }

  /** Adisyon değişti: şubedeki terminallere (işlem tamamlandıktan sonra). */
  private announce(ctx: StaffCtx, r: { ticket: TicketView; duplicate: boolean; menuChanged?: boolean }) {
    if (!r.duplicate) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: r.ticket.id, tableId: r.ticket.tableId, version: r.ticket.version });
    if (r.menuChanged) this.events.publish(ctx.branchId, { type: 'menu' });
    const { menuChanged: _ignored, ...out } = r;
    return out;
  }

  private async load(tx: Tx, ctx: StaffCtx, id: string): Promise<TicketRow> {
    const t: TicketRow | null = await tx.posTicket.findUnique({ where: { id }, include: TICKET_INCLUDE });
    if (!t || t.branchId !== ctx.branchId) throw new NotFoundException('Adisyon bulunamadı.');
    await prepareLanguage(tx);
    const partyIds = [...new Set([t.partyId, ...t.payments.map((p) => p.partyId)].filter((x): x is string => !!x))];
    const qrs = t.payments.filter((p) => p.status === 'PENDING' && p.qrPayload);
    if (qrs.length) t.qrSvgs = Object.fromEntries(await Promise.all(qrs.map(async (p) => [p.id, await QRCode.toString(p.qrPayload!, { type: 'svg', margin: 1, errorCorrectionLevel: 'H' })] as const)));
    if (t.status === 'OPEN' && t.payments.some((p) => p.status === 'SUCCESS')) t.returnable = await returnablePayments(tx, id);
    if (t.status === 'OPEN' && await needsPackageMember(tx, t, t.lines.filter((l) => !l.removedAt && !l.parentLineId))) t.requiresPackageMember = true;
    if (partyIds.length) t.partyNames = Object.fromEntries((await tx.ledgerParty.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
    await withSaleCurrency(tx, [t]);
    if (t.status === 'OPEN') t.centerRules = await rulesOfCenter(tx, t.revenueCenterId);
    return t;
  }

  /**
   * POS-7: paket ve onaylanan QR kalemleri aynı seçim, stok ve fiyat motorundan geçer.
   * `mirror: 'LATER'`: aynı işlemde `payByMember` izler, satış kaydını o yazar: kayıt bir kez,
   * ödemesiyle birlikte yazılır. `'NEVER'`: deneme siparişi; satış kaydı yazılmaz,
   * adisyon numarası sıradan alınmaz (şubedeki kasaları bekletmez), işlem mutlaka geri alınır.
   */
  async orderLines(tx: Tx, ctx: StaffCtx, orderType: string, channel: string, items: CartLineDto[], customerRef: string | null, tableTicketId?: string, opts: { scopeNotes?: boolean; fee?: { amount: number; taxRateBp: number } | null; callNumber?: string | null; partyId?: string | null; customerId?: string; customerLabel?: string | null; mirror?: Mirror; /** Fiyatın alındığı kanal; verilmezse siparişin kanalı. */ priceChannel?: string; /** Dış programın eklediği kalemler: işlem kimliği. Adisyonun kanalı değişmez. */ addedBy?: string; /** Kalemler mutfağa gönderilmemiş kalır; personel bakıp gönderir. */ draft?: boolean; /** Personelin girdiği siparişte ürünün satış saatinin arandığı an. */ saleAt?: Date; /** Personelin seçtiği kendi sipariş türü. */ typeName?: string | null; /** false: türün fiyat listesi uygulanmaz (türü kioskta kimliği bilinmeyen kişi seçti). */ typePrice?: boolean } = {}) {
    const { accountId, branchId, businessId, terminalId, membershipId, staffName } = ctx;
    const typeName = opts.typeName ? orderTypeName(opts, (await this.settingsFor(tx, ctx)).settings.orderTypes) : null;
    let id = tableTicketId;
    if (!id) {
      const number = opts.mirror === 'NEVER' ? -randomInt(1, 2 ** 31) : await this.nextNumber(tx, branchId);
      await guardPosOpening(tx,ctx);
      const created = await tx.posTicket.create({ data: {
        accountId, branchId, businessId, terminalId, number,
        orderType, channel, openedByMembershipId: membershipId, openedByName: staffName, customerRef, customerLabel: opts.customerLabel ?? null, partyId: opts.partyId ?? null, callNumber: opts.callNumber ?? null, typeName,
        ...autoServiceCharge(await opsPolicy(tx, businessId), orderType),
      } });
      id = created.id;
    }
    await tx.$queryRaw`SELECT id FROM pos_tickets WHERE account_id = ${accountId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const t = await this.load(tx, ctx, id);
    if (t.status !== 'OPEN') throw closedError(t);
    const held = lockView(t);
    if (held && held.membershipId !== membershipId) throw lockedError(t, held);
    const effects = { menu: false, saleAt: opts.saleAt, typeName: opts.typePrice === false ? null : typeName };
    const lines = [];
    await lockCounters(tx, ctx, items.map((l) => l.menuItemId), true);
    for (const line of items) {
      // Başka taslakla birleşmez. Fiyat ve kimlikler yalnız sunucudan gelir.
      const cur = lines.length ? await this.load(tx, ctx, id) : t;
      const entry = await this.addItem(tx, ctx, { ...cur, lockSince: null }, {
        type: 'ADD_ITEM', clientOpId: randomUUID(), version: t.version, menuItemId: line.menuItemId,
        quantity: line.quantity, options: line.options, components: line.components, note: line.note,
      }, effects, opts.priceChannel ?? channel, true, !!opts.scopeNotes);
      lines.push(entry);
    }
    // Teslimat ücreti müşterinin satırı olarak değil, bölgeden sunucuda eklenir.
    if (opts.fee?.amount) await tx.posTicketLine.create({ data: {
      accountId, ticketId: id, kind: FEE_KIND, name: FEE_NAME, categoryName: FEE_NAME, productKey: FEE_KEY, configKey: FEE_KEY, taxRateBp: opts.fee.taxRateBp,
      unitPrice: opts.fee.amount, quantity: new Prisma.Decimal(1), total: opts.fee.amount,
      addedByMembershipId: membershipId, addedByName: staffName, sortOrder: 100_000,
    } });
    const now = new Date();
    const lineIds = lines.map(l => String(l.lineId));
    // Paket kalemi ancak gönderim saati gelince işaretlenir. QR'da bu çağrı garson onayıdır.
    if (tableTicketId && !opts.draft) {
      const oldIds = t.lines.map(l => l.id);
      await tx.posTicketLine.updateMany({ where: { ticketId: id, id: { notIn: oldIds } }, data: { sentAt: now } });
    }
    const { version } = await this.commit(tx, ctx, t, {
      lastOrderAt: now, billRequestedAt: null, payingAt: null, ...(!t.lines.length && !opts.addedBy ? { channel } : {}),
    }, opts.addedBy
      ? { type: 'ADD_ITEM', clientOpId: opts.addedBy, payload: { menuItemId: null, quantity: lines.length, units: lines, lineIds } }
      : { type: tableTicketId ? 'QR_ORDER' : 'DELIVERY_ORDER', clientOpId: null, payload: { lines, channel }, customerId: opts.customerId }, false, opts.mirror);
    onCommit(() => {
      this.events.publish(branchId, { type: 'ticket', ticketId: id, tableId: t.tableId, version });
      if (effects.menu) this.events.publish(branchId, { type: 'menu' });
    });
    return { ...ticketView(await this.load(tx, ctx, id)), lineIds, ...droppedNotesOf({ lines }) };
  }

  /** Şubenin sıradaki adisyon numarası; işlem bitene dek başka adisyon numara almaz. */
  private async nextNumber(tx: Tx, branchId: string): Promise<number> {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-ticket-no:${branchId}`}, 0))`);
    const [max, cfg] = await Promise.all([
      tx.posTicket.aggregate({ where: { branchId }, _max: { number: true } }),
      tx.posSettings.findFirst({ where: { business: { branches: { some: { id: branchId } } } }, select: { settings: true } }),
    ]);
    return Math.max((max._max.number ?? 0) + 1, readLayer(cfg?.settings).ticketNumberStart ?? 1);
  }

  /**
   * Kiosk: telefonuyla doğrulanan üye, aynı işlemde yazılan siparişini puanıyla öder. Kasadaki ödemeyle
   * aynı yoldan geçer; cihaz yetkisi ve kira aranmaz. Tekrarı siparişin istek kimliği önler.
   */
  async payByMember(tx: Tx, ctx: StaffCtx, id: string, memberId: string, pay: Pick<TicketCommandDto, 'paymentMethodId' | 'mode' | 'amount' | 'lines'>, rehearsal = false) {
    await tx.$queryRaw`SELECT id FROM pos_tickets WHERE account_id = ${ctx.accountId}::uuid AND branch_id = ${ctx.branchId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const t = await this.load(tx, ctx, id);
    if (t.status !== 'OPEN') throw closedError(t);
    const cfg = await this.settingsFor(tx, ctx, t.revenueCenterId);
    const live = t.lines.filter((l) => !l.removedAt);
    const dto: TicketCommandDto = { ...pay, type: 'PAY', version: t.version, clientOpId: randomUUID() };
    const ticketData: Prisma.PosTicketUncheckedUpdateInput = {};
    if (!holdsPromoRight(t, t.payments)) await claimPromoRights(tx, t);
    const payload = await runPayment({
      tx, ctx, t, dto, now: new Date(), settings: cfg.settings, live, top: live.filter((l) => !l.parentLineId), ticketData, effects: { menu: false, floor: false, others: [] },
      approver: null, event: { amount: null, approvalId: null }, host: this.host, role: cfg.role, terminal: this.terminal, notifications: this.notifications, after: emptyAfter(), proof: { kioskMemberId: memberId }, rehearsal,
    });
    const { version } = await this.commit(tx, ctx, t, ticketData, { clientOpId: dto.clientOpId, type: 'PAY', payload }, false, rehearsal ? 'NEVER' : 'NOW');
    if (!rehearsal) await runKitchenHook({ tx, ctx, ticketId: id, type: 'PAY', payload, before: { tableId: t.tableId, tableName: null, status: t.status, number: t.number } });
    onCommit(() => this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: t.tableId, version }));
    const view = ticketView(await this.load(tx, ctx, id));
    return { points: -Number(payload.points ?? 0), remaining: view.remaining };
  }

  /** Adisyonu kilitler ve güncel hâlini döner; açık değilse 409 TICKET_CLOSED. */
  private async lockOpen(tx: Tx, ctx: StaffCtx, id: string) {
    await tx.$queryRaw`SELECT id FROM pos_tickets WHERE account_id = ${ctx.accountId}::uuid AND branch_id = ${ctx.branchId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const t = await this.load(tx, ctx, id);
    if (t.status !== 'OPEN') throw closedError(t);
    return t;
  }

  /** Teslimde kart, fiş ve kurye çağrılarından önce: hesap kilitlenir, tamamı alınabilir durumda mı bakılır. */
  async lockForDelivery(tx: Tx, ctx: StaffCtx, id: string) {
    const t = await this.lockOpen(tx, ctx, id);
    assertDeliveryAmount(t, t.total);
  }

  /** Onaydan sonraki iptal POS-4 limitlerinden ve yerinde onaydan geçer. */
  async finishDelivery(tx: Tx, ctx: StaffCtx, id: string, action: string, reason: string, approver: MemberAccess | null, collection?: { channel: string; amount: number; tip?: number }) {
    const t = await this.lockOpen(tx, ctx, id);
    const now = new Date();
    const data: Prisma.PosTicketUncheckedUpdateInput = { closedAt: now, closedByName: ctx.staffName };
    const ev: EventInfo = { clientOpId: null, type: 'DELIVERY_' + action.toUpperCase(), payload: { reason } };
    if (action === 'deliver') {
      if (!collection || !t.channel || t.channel === 'QR_ORDER') throw bad('POS_DELIVERY_REQUIRED', tmsg('Paket tahsilatı bulunamadı.'));
      ev.payload = await recordDeliveryPayment({
        tx, ctx, t, now, ticketData: data, effects: { menu: false, floor: false, others: [] }, ...await this.settingsFor(tx, ctx),
      }, collection.channel, collection.amount, collection.tip);
    } else if (action === 'reject') {
      Object.assign(data, { status: 'CANCELLED', cancelReason: reason, cancelledByName: ctx.staffName });
      await lockCounters(tx, ctx, t.lines.filter((l) => !l.parentLineId).map((l) => l.menuItemId), false);
      for (const l of t.lines) if (!l.parentLineId && l.menuItemId) await this.consume(tx, ctx, l.menuItemId, l.name, -Number(l.quantity), { menu: false });
    } else {
      const options = await reasonOptions(tx, ctx.businessId, 'CANCEL');
      const choice = options.find(o => o.name === reason) ?? options.find(o => o.needsNote) ?? options[0];
      const event = { amount: null, approvalId: null };
      const live = t.lines.filter(l => !l.removedAt);
      const dto: TicketCommandDto = { type: 'CANCEL_TICKET', version: t.version, clientOpId: randomUUID(), reason: choice.name, reasonNote: reason };
      ev.payload = await runOp({ tx, ctx, t, dto, now, settings: (await terminalSettings(tx, ctx.terminalId)).settings,
        live, top: live.filter(l => !l.parentLineId), ticketData: data, effects: { menu: false, floor: false, others: [] }, approver, event, host: this.host });
      Object.assign(ev, event, { type: 'CANCEL_TICKET' });
    }
    const { version } = await this.commit(tx, ctx, t, data, ev);
    onCommit(() => {
      this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, version });
      if (action !== 'deliver') this.events.publish(ctx.branchId, { type: 'menu' });
    });
  }

  /** Yeni adisyon. Aynı `clientOpId` ile ikinci istek aynı adisyonu döner. POS-3: masaya açılabilir. */
  async open(ctx: StaffCtx, dto: OpenTicketDto, relayedAt: Date | null = null) {
    try {
      return this.announce(ctx, await this.db.run({ accountId: ctx.accountId }, (tx) => this.openIn(tx, ctx, dto, relayedAt)));
    } catch (e) {
      // Aynı işlem aynı anda iki kez geldiyse ilki açtı; değilse istemci kimliği başkasınındır.
      if (isUniqueClash(e)) return this.byOp(ctx, dto.clientOpId, 'OPEN', dto.id, dto.id ? idTakenError : undefined);
      throw e;
    }
  }

  /** Açılışın kendisi, çağıranın işlemi içinde (dış program, rezervasyon); yayını çağıran yapar. `seat`: rezervasyon oturtulurken açılan adisyonun misafiri. */
  async openIn(tx: Tx, ctx: StaffCtx, dto: OpenTicketDto, relayedAt: Date | null = null, seat: SeatedGuest | null = null): Promise<{ ticket: TicketView; duplicate: boolean }> {
    // Henüz kilitlenecek adisyon yok. Aynı açılışın paralel tekrarını olay
    // sorgusundan önce sırala, yoksa tekrar yanlışlıkla TABLE_OCCUPIED döner.
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-open:${ctx.accountId}:${dto.clientOpId.toLowerCase()}`}, 0))`);
    const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: dto.clientOpId } }, select: { ticketId: true, type: true } });
    if (seen) {
      assertSameOperation(seen, 'OPEN', dto.id);
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${seen.ticketId}::uuid FOR UPDATE`);
      return { ticket: ticketView(await this.load(tx, ctx, seen.ticketId)), duplicate: true };
    }
    // POS-10a: istemci kimliği başka bir işlemle kullanılmışsa açılmaz (başka hesaptaki kimlik
    // görünmez; o durumda oluşturma birincil anahtardan düşer, aşağıdaki catch aynı hatayı verir).
    if (dto.id && (await tx.posTicket.findUnique({ where: { id: dto.id }, select: { id: true } }))) throw idTakenError();
    const cfg = await this.settingsFor(tx, ctx);
    if (!canSell(cfg.role)) throw roleError(cfg.role, 'satış yapamaz');
    let table: { id: string; name: string } | null = null;
    if (dto.tableId) {
      if (!cfg.settings.tableSales) throw bad('POS_TABLE_SALES_OFF', tmsg('Bu terminalde masalı satış kapalı.'));
      // Aynı masaya aynı anda iki adisyon açılmasın: masa başına işlem kilidi.
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-table:${dto.tableId.toLowerCase()}`}, 0))`);
      const row = await tx.posTable.findUnique({ where: { id: dto.tableId }, select: { id: true, name: true, branchId: true, archivedAt: true, areaId: true, area: { select: { archivedAt: true, revenueCenterId: true } } } });
      if (!row || row.branchId !== ctx.branchId || row.archivedAt || row.area.archivedAt) throw bad('POS_TABLE_NOT_FOUND', tmsg('Masa bulunamadı.'));
      // Kesintide açılmış adisyon, ayar o arada değişse de kaybolmaz.
      if (!(dto.offline && cfg.offline?.enabled)) await assertAreaVisible(tx, ctx, cfg.settings.areaIds, row.areaId);
      const open = await tx.posTicket.findMany({ where: { tableId: row.id, status: 'OPEN' }, select: { id: true, number: true, total: true, ...OWNER_FIELDS } });
      // Göremediği adisyon kişiyi durdurmaz: çoklu adisyonda kendi hesabını açabilir.
      if (open.length && (!cfg.settings.multiTicket || (dto.expectEmpty && open.some((t) => seesTicket(ctx, t))))) {
        throw new ConflictException({ statusCode: 409, code: 'TABLE_OCCUPIED', message: tmsg('{name} masasında açık adisyon var (#{number}).', { name: row.name, number: open[0].number }), tickets: publicTickets(ctx, open) });
      }
      const rules = await withCenterRules(tx, await openingCenter(tx, row.area.revenueCenterId, ctx.terminalId), cfg.settings);
      if (!(dto.offline && cfg.offline?.enabled) && rules.guestCountRequired && !dto.guestCount && !dto.guests) throw bad('POS_GUEST_COUNT_REQUIRED', tmsg('Kişi sayısını girin.'));
      table = row;
    } else if (!cfg.settings.quickSales) {
      throw bad('POS_QUICK_SALES_OFF', tmsg('Bu terminalde hızlı satış kapalı; masa seçin.'));
    } else if (dto.customerName?.trim()) {
      assertNamed(cfg, dto);
    }
    // Şubede artan numara: aynı anda açılan iki adisyon aynı numarayı almasın.
    const number = await this.nextNumber(tx, ctx.branchId);
    const clientAt = clientTime(dto.clientAt);
    await guardPosOpening(tx,ctx);
    const guests = dto.guests ? readGuests(dto.guests, dto.guestCount) : null;
    const t = await tx.posTicket.create({
      data: {
        // POS-10a: kuyruktan gelen adisyon istemcinin kimliğiyle açılır (komutlar o kimliği hedefler).
        ...(dto.id ? { id: dto.id } : {}),
        accountId: ctx.accountId,
        businessId: ctx.businessId,
        branchId: ctx.branchId,
        terminalId: ctx.terminalId,
        // Gerçek numarayı her zaman sunucu verir; cihazdaki geçici numara `offlineNumber`da kalır.
        number,
        // `openedAt` bilerek sunucu saatidir (varsayılan): adisyon sunucuya ulaştığında açılmış sayılır.
        // Açık adisyonun satış kaydı ve iş günü kapanışta `closedAt`'e göre yeniden belirlenir; masa
        // süresi/renk ve "son kapananlar" sunucu saatine göre çalışır. Cihaz saati güvenilir değildir
        // (kayabilir), bu yüzden yalnız bilgi olarak `clientOpenedAt`ta saklanır.
        offline: !!dto.offline,
        offlineNumber: dto.tempNumber ?? null,
        // Ana kasanın taşıdığı açılışta cihaz saati, ana kasanın aldığı anla sınırlıdır.
        clientOpenedAt: relayedAt ?? clientAt,
        orderType: table ? 'DINE_IN' : 'TAKEAWAY',
        openedByMembershipId: ctx.membershipId,
        openedByName: ctx.staffName,
        // POS-3: masa, kişi, müşteri adı; garson açan kişidir; açan düzenleme kirasını alır.
        tableId: table?.id ?? null,
        guestCount: guests?.count ?? dto.guestCount ?? null,
        ...(guests ? { guestMix: { ...guests.mix } } : {}),
        customerName: dto.customerName?.trim() || null,
        typeName: orderTypeName(dto, cfg.settings.orderTypes),
        customerRef: seat?.customerRef ?? null,
        customerLabel: seat?.customerLabel ?? null,
        waiterMembershipId: ctx.membershipId,
        waiterName: ctx.staffName,
        ...(ctx.membershipId && !this.relayedBy() ? { ...this.lease(ctx, new Date()), lockSince: new Date() } : {}),
        // POS-4: işletmenin otomatik servis ücreti.
        ...autoServiceCharge(await opsPolicy(tx, ctx.businessId), table ? 'DINE_IN' : 'TAKEAWAY'),
      },
    });
    if (table) await tx.posTable.update({ where: { id: table.id }, data: { dirtyAt: null } });
    await tx.posTicketEvent.create({
      data: {
        accountId: ctx.accountId,
        ticketId: t.id,
        clientOpId: dto.clientOpId,
        type: 'OPEN',
        payload: {
          orderType: t.orderType,
          ...(table ? { tableId: table.id, tableName: table.name } : {}),
          ...(t.guestCount ? { guestCount: t.guestCount } : {}),
          ...(guests ? { guests: { ...guests.mix } } : {}),
          // Rezervasyondan açılanda misafirin adı olaya yazılmaz; ad silinince burada kalmasın.
          ...(seat ? { reservationId: seat.reservationId } : t.customerName ? { customerName: t.customerName } : {}),
          ...(t.typeName ? { typeName: t.typeName } : {}),
          ...(dto.tempNumber ? { tempNumber: dto.tempNumber } : {}),
        },
        versionAfter: 1,
        terminalId: ctx.terminalId,
        membershipId: ctx.membershipId,
        actorName: ctx.staffName,
        offline: !!dto.offline,
        clientAt,
      },
    });
    // İstek yoldayken oturum bittiyse adisyon açılır, kira alınmaz.
    if (await sessionEnded(tx, ctx)) await tx.posTicket.update({ where: { id: t.id }, data: NO_LOCK });
    return { ticket: ticketView(await this.load(tx, ctx, t.id)), duplicate: false };
  }

  /**
   * Rezervasyonu masadaki açık adisyona bağlar: kişi sayısı, ad ve müşteri yalnız boşsa yazılır.
   * Çağıran adisyon satırını masa kilidinden ÖNCE kilitlemiştir (taşıma ve birleştirmeyle aynı sıra).
   */
  async joinReservation(tx: Tx, ctx: StaffCtx, id: string, guest: SeatedGuest & { name: string; guestCount: number }): Promise<{ id: string; tableId: string | null; version: number }> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE account_id = ${ctx.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
    const cfg = await this.settingsFor(tx, ctx);
    if (!canSell(cfg.role)) throw roleError(cfg.role, 'satış yapamaz');
    const t = await this.load(tx, ctx, id);
    if (t.status !== 'OPEN') throw closedError(t);
    if (t.channel && t.channel !== 'QR_ORDER') throw new ConflictException(tmsg('Paket adisyonuna rezervasyon bağlanmaz.'));
    const held = lockView(t);
    if (held && held.membershipId !== ctx.membershipId) throw lockedError(t, held);
    const paying = livePayments(t).length > 0;
    const writes = !!guest.customerRef && (!t.customerRef || !!t.customerErasedAt) && !paying;
    const { version } = await this.commit(tx, ctx, t, {
      ...(t.guestCount || paying ? {} : { guestCount: guest.guestCount }),
      ...(t.customerName ? {} : { customerName: guest.name }),
      // Silinmiş üyenin kimliği yalnız kampanya hesabı içindir; yeni gelenin kimliği onun yerine geçer.
      ...(!writes ? {} : { customerRef: guest.customerRef, customerLabel: guest.customerLabel, customerErasedAt: null }),
      // `customer`: müşteri bu anda yazıldı mı. Üye silinirken numaranın o an kimde olduğu buradan bulunur (loyalty/member-traces).
    }, { clientOpId: null, type: 'RESERVATION', payload: { reservationId: guest.reservationId, customer: writes } });
    return { id: t.id, tableId: t.tableId, version };
  }

  /**
   * Uygulamadan bağlanan sipariş: üyenin kartı adisyona kasadaki müşteri seçimiyle aynı yoldan yazılır, kampanyalar yeniden
   * hesaplanır. Adisyonun başka müşterisi varsa ya da silinmiş müşterinin kampanyasıyla ödeme alındıysa değişmez. Adisyon satırı kilitlidir.
   */
  async linkMember(tx: Tx, ctx: StaffCtx, id: string, member: { ref: string; label: string }): Promise<boolean> {
    const t = await this.load(tx, ctx, id);
    const { ref } = member;
    if (t.customerErasedAt ? livePayments(t).length : t.customerRef) return !t.customerErasedAt && t.customerRef === ref;
    if (t.status !== 'OPEN') return false;
    const { version } = await this.commit(tx, ctx, t, { customerRef: ref, customerLabel: member.label, customerErasedAt: null }, { clientOpId: null, type: 'SET_CUSTOMER', payload: { member: true, label: member.label } });
    onCommit(() => this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: t.tableId, version }));
    return true;
  }

  /**
   * Fişten puan (mobile-app/receipt-claim.ts): kapanmış, müşterisiz adisyona üyenin kartı yazılır; satış yeniden
   * yazılınca puan her satıştaki yoldan kazanılır. Tutar ve kampanya değişmez. `check`, adisyon kilitliyken sorulur.
   * Aynı üyenin yinelenen isteği sessizce geçer.
   */
  async claimReceipt(tx: Tx, ctx: StaffCtx, id: string, member: { ref: string; label: string }, check: (sale: { total: number; closedAt: Date | null }) => Promise<void>): Promise<void> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE account_id = ${ctx.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
    const t = await this.load(tx, ctx, id);
    if (t.status === 'PAID' && t.customerRef === member.ref) return;
    if (!claimable(t)) throw claimClosed();
    await check(t);
    const { version } = await this.commit(tx, ctx, t, { customerRef: member.ref, customerLabel: member.label }, { clientOpId: null, type: 'SET_CUSTOMER', payload: { member: true, label: member.label, receipt: true } }, false, 'NOW', true);
    onCommit(() => this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: t.tableId, version }));
  }

  private async wasteResult(tx: Tx, ticketId: string, duplicate: boolean) {
    const t = await tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { id: true, number: true, saleId: true } });
    const events = await tx.posTicketEvent.findMany({ where: { ticketId, type: 'WASTE_LINE' }, orderBy: { createdAt: 'asc' }, select: { amount: true, createdAt: true } });
    return { ticketId: t.id, number: t.number, count: events.length, amount: events.reduce((a, e) => a + (e.amount ?? 0), 0), currency: await looseCurrency(tx, t.id, t.saleId), undoUntil: new Date(events[0].createdAt.getTime() + MOVE_UNDO_MS), duplicate };
  }

  /** Adisyonda fişsiz iade yoksa null. */
  private async looseRefundResult(tx: Tx, ticketId: string, duplicate: boolean) {
    const r = await tx.posRefund.findFirst({ where: { ticketId, kind: LOOSE_REFUND }, include: { ticket: { select: { number: true } } } });
    if (!r) return null;
    return { ticketId, number: r.ticket.number, refundId: r.id, saleId: r.saleId, amount: r.amount, currency: await looseCurrency(tx, ticketId, r.saleId), restock: r.restock, lines: r.lines, payments: r.payments, duplicate };
  }

  /** İşlem durumu sorgusu için: adisyonsuz zayi ya da fişsiz iadeyse kendi ucunun yanıtı, değilse null. */
  async looseResult(tx: Tx, ticketId: string, type: string) {
    if (type === 'REFUND') return this.looseRefundResult(tx, ticketId, true);
    return type === 'WASTE_LINE' && (await openingOf(tx, ticketId))?.by === 'WASTE' ? this.wasteResult(tx, ticketId, true) : null;
  }

  /**
   * Adisyon açmadan zayi: kırılan ya da dökülen ürün. Arkada numaralı bir adisyon açılır, ürünler zayi edilir ve
   * adisyon aynı işlemde kapanır; böylece reçete düşümü, onay, rol sınırı ve raporlar adisyondaki zayiyle aynı işler.
   * Mutfağa bir şey gitmez.
   */
  async waste(session: StaffCtx, dto: WasteEntryDto) {
    if (dto.approval?.membershipId === session.membershipId) throw bad('POS_APPROVER_SELF', tmsg('Kendi işleminizi onaylayamazsınız; başka bir yetkili PIN girmeli.'));
    const approver = dto.approval ? await verifyPin(this.db, session, dto.approval.membershipId, dto.approval.pin, 'WASTE_LINE', null) : null;
    return this.db.run({ accountId: session.accountId }, async (tx) => {
      // Aynı istek aynı anda iki kez gelirse ikincisi ilkinin sonucunu bekleyip onu alır.
      await lockOperation(tx, session.accountId, dto.clientOpId);
      const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: session.accountId, clientOpId: dto.clientOpId } }, select: { ticketId: true, type: true } });
      if (seen) {
        assertSameOperation(seen, 'WASTE_LINE');
        return this.wasteResult(tx, seen.ticketId, true);
      }
      await assertOperationOpen(tx, session.accountId, dto.clientOpId);
      const ctx = await currentCurrency(tx, session, dto.expectedCurrency);
      const cfg = await this.settingsFor(tx, ctx);
      if (!canSell(cfg.role)) throw roleError(cfg.role, 'satış yapamaz');
      const number = await this.nextNumber(tx, ctx.branchId);
      await guardPosOpening(tx, ctx);
      const { id } = await tx.posTicket.create({ data: {
        accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, terminalId: ctx.terminalId, number, orderType: 'TAKEAWAY',
        openedByMembershipId: ctx.membershipId, openedByName: ctx.staffName, waiterMembershipId: ctx.membershipId, waiterName: ctx.staffName,
        ...this.lease(ctx, new Date()), lockSince: new Date(),
      } });
      await this.writeTicketEvent(tx, ctx, id, 1, { clientOpId: null, type: 'OPEN', payload: { orderType: 'TAKEAWAY', by: 'WASTE', currency: currencyCode(ctx.currency) } });
      // Satış saati dolmuş, tükenmiş ya da günlük sınırı bitmiş ürün de zayi edilebilir.
      const effects = { menu: false, waste: new Map<string, number>() };
      const lineIds = new Set<string>();
      for (const item of dto.items) {
        const cur = await this.load(tx, ctx, id);
        const added = await this.addItem(tx, ctx, cur, { type: 'ADD_ITEM', clientOpId: randomUUID(), version: 1, menuItemId: item.menuItemId, quantity: item.quantity, options: item.options, components: item.components, note: item.note, unitPrice: item.unitPrice }, effects);
        lineIds.add(String(added.lineId));
      }
      await this.apply(tx, ctx, id, { type: 'WASTE_LINE', clientOpId: dto.clientOpId, version: 1, lineIds: [...lineIds], reason: dto.reason, reasonNote: dto.reasonNote, approval: dto.approval }, approver);
      const closed = await this.load(tx, ctx, id);
      const { version } = await this.commit(tx, ctx, closed, { status: 'CANCELLED', closedAt: new Date(), closedByName: ctx.staffName, cancelReason: 'Adisyonsuz zayi', cancelledByName: ctx.staffName, ...NO_LOCK }, { clientOpId: null, type: 'DISCARD', payload: { by: 'WASTE', counters: Object.fromEntries(effects.waste) } });
      onCommit(() => {
        this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: null, version });
        if (effects.menu) this.events.publish(ctx.branchId, { type: 'menu' });
      });
      return this.wasteResult(tx, id, false);
    });
  }

  /**
   * Fişsiz iade: asıl adisyon bulunamadığında ürün ve yöntem seçilir. Arkada numaralı bir adisyon açılır,
   * iade ona yazılır ve adisyon aynı işlemde kapanır; satış kaydında yalnız iade fişi görünür.
   */
  async looseRefund(session: StaffCtx, dto: LooseRefundDto) {
    if (dto.approval?.membershipId === session.membershipId) throw bad('POS_APPROVER_SELF', tmsg('Kendi işleminizi onaylayamazsınız; başka bir yetkili PIN girmeli.'));
    const approver = dto.approval ? await verifyPin(this.db, session, dto.approval.membershipId, dto.approval.pin, 'REFUND', null) : null;
    return this.db.run({ accountId: session.accountId }, async (tx) => {
      await lockOperation(tx, session.accountId, dto.clientOpId);
      const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: session.accountId, clientOpId: dto.clientOpId } }, select: { ticketId: true, type: true } });
      if (seen) {
        assertSameOperation(seen, 'REFUND');
        const done = await this.looseRefundResult(tx, seen.ticketId, true);
        if (!done) throw new ConflictException({ statusCode: 409, code: 'POS_OPERATION_CONFLICT', message: 'İşlem kimliği başka bir işlemde kullanılmış. Tekrar denemeden önce adisyonu ve ödemeleri kontrol edin.' });
        return done;
      }
      await assertOperationOpen(tx, session.accountId, dto.clientOpId);
      const ctx = await currentCurrency(tx, session, dto.expectedCurrency);
      const cfg = await this.settingsFor(tx, ctx);
      if (!canSell(cfg.role)) throw roleError(cfg.role, 'satış yapamaz');
      await assertLooseRefund({ tx, ctx, settings: cfg.settings, role: cfg.role });
      const number = await this.nextNumber(tx, ctx.branchId);
      await guardPosOpening(tx, ctx);
      const { id } = await tx.posTicket.create({ data: {
        accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, terminalId: ctx.terminalId, number, orderType: 'TAKEAWAY',
        openedByMembershipId: ctx.membershipId, openedByName: ctx.staffName, waiterMembershipId: ctx.membershipId, waiterName: ctx.staffName,
      } });
      await this.writeTicketEvent(tx, ctx, id, 1, { clientOpId: null, type: 'OPEN', payload: { orderType: 'TAKEAWAY', by: 'LOOSE_REFUND', currency: currencyCode(ctx.currency) } });
      const effects = { menu: false, floor: false, others: [], returned: true };
      for (const item of dto.items) {
        await this.addItem(tx, ctx, await this.load(tx, ctx, id), { type: 'ADD_ITEM', clientOpId: randomUUID(), version: 1, menuItemId: item.menuItemId, quantity: item.quantity, options: item.options, components: item.components, note: item.note, unitPrice: item.unitPrice }, effects);
      }
      const t = await this.load(tx, ctx, id);
      const now = new Date();
      const command: TicketCommandDto = { type: 'REFUND', clientOpId: dto.clientOpId, version: 1, reason: dto.reason, reasonNote: dto.reasonNote ?? undefined, approval: dto.approval };
      const env: PayEnv = { tx, ctx, t, dto: command, now, settings: cfg.settings, live: [...t.lines], top: t.lines.filter((l) => !l.parentLineId), ticketData: {}, effects, approver, event: { amount: null, approvalId: null }, host: this.host, role: cfg.role, terminal: this.terminal, notifications: this.notifications, after: emptyAfter() };
      const payload = await looseRefund(env, { methodId: dto.methodId, amount: dto.amount, restock: dto.restock ?? false });
      // Satış olmadığı için adisyonun kendi satış kaydı yazılmaz; iptal edilmiş adisyon sayısına da girmez.
      const { version } = await this.commit(tx, ctx, await this.load(tx, ctx, id), { status: 'CANCELLED', closedAt: now, closedByName: ctx.staffName, cancelReason: 'Fişsiz iade', refundedTotal: payload.amount, ...NO_LOCK }, { clientOpId: dto.clientOpId, type: 'REFUND', payload, amount: env.event.amount, approvalId: env.event.approvalId }, false, 'NEVER');
      onCommit(() => this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: null, version }));
      return (await this.looseRefundResult(tx, id, false))!;
    });
  }

  /** Adisyonsuz zayiyi geri alır (30 dk, yalnız giren kişi): stok ve kalan adet döner, satış kaydındaki izi kalkar. */
  undoWaste(ctx: StaffCtx, id: string, dto: WasteUndoDto) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
      const t = await this.load(tx, ctx, id);
      const events = await tx.posTicketEvent.findMany({ where: { ticketId: id, type: { in: ['OPEN', 'WASTE_LINE', 'UNDO_REMOVE', 'DISCARD'] } }, orderBy: { createdAt: 'asc' } });
      if ((events.find((e) => e.type === 'OPEN')?.payload as { by?: string } | null)?.by !== 'WASTE') throw bad('POS_UNDO_INVALID', tmsg('Bu işlem geri alınamaz.'));
      const currency = await looseCurrency(tx, id, t.saleId);
      const undone = events.filter((e) => e.type === 'UNDO_REMOVE');
      if (undone.some((e) => e.clientOpId === dto.clientOpId)) return { ticketId: id, number: t.number, count: undone.length, currency, duplicate: true };
      if (undone.length) throw bad('POS_UNDO_INVALID', tmsg('Bu işlem zaten geri alındı.'));
      const wastes = events.filter((e) => e.type === 'WASTE_LINE');
      if (wastes.some((e) => e.membershipId !== ctx.membershipId)) throw new ForbiddenException({ statusCode: 403, code: 'POS_UNDO_NOT_YOURS', message: 'Yalnız işlemi yapan kişi geri alabilir.' });
      if (undoExpired(wastes[0].createdAt, new Date(), MOVE_UNDO_MS)) throw new ConflictException({ statusCode: 409, code: 'POS_UNDO_EXPIRED', message: tmsg('Geri alma süresi geçti.') });
      const effects = { menu: false };
      // Sayaç kalandan çok düşmemişti; düştüğü kadar döner.
      const counters = (events.find((e) => e.type === 'DISCARD')?.payload as { counters?: Record<string, number> } | null)?.counters ?? {};
      for (const [itemId, quantity] of Object.entries(counters)) await this.consume(tx, ctx, itemId, '', -quantity, effects);
      await tx.posTicketLine.updateMany({ where: { ticketId: id }, data: { removeKind: 'DRAFT' } });
      const undo = (e: (typeof wastes)[number]) => ({ eventId: e.id, undoneType: 'WASTE_LINE', lineId: (e.payload as { lineId?: string }).lineId, name: (e.payload as { name?: string }).name, quantity: (e.payload as { quantity?: number }).quantity, amount: e.amount });
      const { version } = await this.commit(tx, ctx, await this.load(tx, ctx, id), {}, { clientOpId: dto.clientOpId, type: 'UNDO_REMOVE', payload: undo(wastes[0]) });
      for (const e of wastes.slice(1)) await this.writeTicketEvent(tx, ctx, id, version, { clientOpId: null, type: 'UNDO_REMOVE', payload: undo(e) });
      onCommit(() => {
        this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: null, version });
        if (effects.menu) this.events.publish(ctx.branchId, { type: 'menu' });
      });
      return { ticketId: id, number: t.number, count: wastes.length, currency, duplicate: false };
    });
  }

  /** İadeden önce ekranda gösterilecek tutarlar; iade komutunun hesabı, bir şey yazılmaz. */
  refundPreview(ctx: StaffCtx, id: string, dto: RefundPreviewDto) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const t = await this.load(tx, ctx, id);
      if (t.status !== 'PAID' || t.refunds.some(refundInProgress)) throw new BadRequestException({ statusCode: 400, code: 'POS_REFUND_INVALID', message: tmsg('İade edilecek tahsilat kalmadı.') });
      const { kind, amount, service, lines, parts } = quoteRefund(t, t.refunds, dto.lines);
      return {
        version: t.version,
        kind,
        amount,
        service,
        lines: lines.map((l) => ({ lineId: l.lineId, name: l.name, quantity: l.quantity, amount: l.amount, service: l.service ?? 0 })),
        payments: parts.map((part) => {
          const p = t.payments.find((x) => x.id === part.id)!;
          return { paymentId: p.id, kind: p.kind, name: p.name, amount: part.amount };
        }),
      };
    });
  }

  get(ctx: StaffCtx, id: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => ticketView(await this.load(tx, ctx, id)), { snapshot: true });
  }

  occasion(ctx: StaffCtx, id: string) {
    return this.db.run({ accountId: ctx.accountId }, (tx) => ticketOccasion(tx, { accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, timezone: ctx.timezone, ticketId: id }));
  }

  /** Müşterinin her zamankileri; satır biçimi adisyondakiyle aynıdır, fiyatı ekleyen kasa menüden alır. Eski not taşınmaz. */
  usual(ctx: StaffCtx, id: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const { visits, rows } = await usualOrder(tx, { accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, ticketId: id });
      if (!rows.length) return { visits, items: [] };
      const found = await tx.posTicketLine.findMany({ where: { id: { in: rows.map((r) => r.lineId) } }, select: { ticketId: true } });
      const lines = await tx.posTicketLine.findMany({ where: { ticketId: { in: found.map((l) => l.ticketId) }, removedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
      const byId = new Map(lines.map((l) => [l.id, l]));
      const kids = new Map<string, LineRow[]>();
      for (const l of lines) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
      return {
        visits,
        items: rows.map(({ lineId, quantity, times }) => {
          const l = byId.get(lineId)!;
          return { menuItemId: l.menuItemId, name: l.name, kind: l.kind, unitPrice: l.unitPrice, configKey: l.configKey, quantity, times, children: (kids.get(l.id) ?? []).map((c) => childView(c, kids)) };
        }),
      };
    });
  }

  /**
   * POS-10b: açık işlem içinde adisyonun görünümü (işlem sorgusu `GET /pos/ops/:clientOpId`).
   * Adisyon satırını kilitlemeyen çağıran, işlemi `snapshot` ile açar; yoksa araya giren komut
   * kalemlerde görünüp `appliedOps` içinde eksik kalabilir.
   */
  async viewIn(tx: Tx, ctx: StaffCtx, id: string): Promise<TicketView> {
    return ticketView(await this.load(tx, ctx, id));
  }

  /** Kasadan gelen canlı istek: adisyon kişiye kapalıysa 403. İşlenmiş komutun yinelenmesi (garsonu devredilmiş adisyon) yanıtını alır. */
  visible(ctx: StaffCtx, ids: (string | undefined)[], clientOpId?: string): Promise<void> {
    if (seesAllTickets(ctx)) return Promise.resolve();
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      if (clientOpId && await tx.posTicketEvent.count({ where: { accountId: ctx.accountId, clientOpId, ticketId: ids[0], membershipId: ctx.membershipId } })) return;
      await assertTicketsVisible(tx, ctx, ids);
    });
  }

  /** Listenin süzgeci: görünüm, arama ve kişinin görebildiği adisyonlar. */
  private async listWhere(tx: Tx, ctx: StaffCtx, q: TicketListQueryDto): Promise<Prisma.PosTicketWhereInput> {
    // Her kelime ayrı aranır: "köşe 249" iki kelimeyi ayrı alanlarda da bulur.
    const terms = [...new Set((q.q ?? '').split(/\s+/).map((w) => w.replace(/^#/, '')).filter(Boolean))];
    const found: Prisma.PosTicketWhereInput = {
      AND: terms.map((term) => ({ OR: [
        ...(/^\d{1,9}$/.test(term) ? [{ number: Number(term) }] : []),
        ...(['customerName', 'customerLabel', 'waiterName', 'openedByName', 'ticketNote'] as const).map((f) => trContains(f, term)),
        { table: { is: trContains('name', term) } },
      ] })),
    };
    // Gel-al siparişinin garsonu yoktur; isme açılan hızlı satışta açan kişidir.
    const named: Prisma.PosTicketWhereInput = { tableId: null, orderType: 'TAKEAWAY', waiterMembershipId: { not: null }, customerName: { gt: '' } };
    return {
      AND: [found, visibleTickets(ctx), ...(q.named === 'true' ? [named] : []), ...(q.view === 'RECENT' ? [await visibleClosed(tx, ctx)] : [])],
      branchId: ctx.branchId,
      ...(q.view === 'RECENT' ? { status: { in: ['PAID', 'CANCELLED'] }, closedAt: { gte: new Date(Date.now() - 24 * 3600_000) } } : { status: 'OPEN', deliveries: { none: {} } }),
    };
  }

  /** Listenin tamamındaki adisyon sayısı; sayfadan bağımsızdır. */
  count(ctx: StaffCtx, q: TicketListQueryDto) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => ({ count: await tx.posTicket.count({ where: await this.listWhere(tx, ctx, q) }) }));
  }

  /** Şubenin açık adisyonları ya da bugünkü son kapananlar. */
  list(ctx: StaffCtx, q: TicketListQueryDto) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const recent = q.view === 'RECENT';
      const time = recent ? 'closedAt' : 'openedAt';
      const orderBy: Prisma.PosTicketOrderByWithRelationInput[] = q.sort === 'TOTAL_DESC' || q.sort === 'TOTAL_ASC'
        ? [{ total: q.sort === 'TOTAL_DESC' ? 'desc' : 'asc' }, { [time]: 'desc' }, { id: 'asc' }]
        : [{ [time]: q.sort === 'OLDEST' ? 'asc' : 'desc' }, { id: 'asc' }];
      const rows = await tx.posTicket.findMany({
        where: await this.listWhere(tx, ctx, q),
        include: TICKET_INCLUDE,
        orderBy,
        skip: q.skip ?? 0,
        take: recent ? 30 : 100,
      });
      await prepareLanguage(tx);
      return (await withSaleCurrency(tx, rows)).map((t) => ticketView(t));
    }, { snapshot: true });
  }

  /**
   * Bu işlemi ana kasa mı taşıyor (yerel merkez §23.9): taşıyan ana kasanın terminali. Kira ekranda çalışan kişi
   * içindir: taşınan işlem kesintide, ana kasanın sırasıyla yapılmıştır, kira almaz ve ana kasanın kirasına takılmaz.
   */
  private relayedBy(): string | null {
    return relayMarkStorage.getStore()?.relayTerminalId ?? null;
  }

  private lease(ctx: StaffCtx, now: Date) {
    return { lockMembershipId: ctx.membershipId, lockName: ctx.staffName, lockTerminalId: ctx.terminalId, lockTerminalName: ctx.terminalName, lockExpiresAt: new Date(now.getTime() + LOCK_LEASE_MS) };
  }

  /**
   * Düzenleme kirası al / yenile (POST /pos/tickets/:id/lock). Kilit personel
   * bazlıdır: aynı kişi başka terminalde açarsa kira oraya geçer (eski
   * terminal salt okunura düşer). Başka kişinin etkin kirası varsa 409
   * TICKET_LOCKED; `takeover` ile POS_TABLE_TAKEOVER yetkisi olan devralır,
   * olay günlüğüne ve işlem kaydına yazılır, eski terminale bildirim gider.
   */
  async lock(ctx: StaffCtx, id: string, takeover = false) {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
      const t = await this.load(tx, ctx, id);
      if (t.status !== 'OPEN') throw closedError(t);
      if (t.channel && t.channel !== 'QR_ORDER') throw new ConflictException('Paket adisyonu düzenleme kirası almaz.');
      await this.assertDeviceIdle(tx, ctx, t.id);
      const now = new Date();
      const held = lockView(t, now.getTime());
      let lost: { terminalId: string | null; sameStaff: boolean } | null = null;
      if (held && held.membershipId !== ctx.membershipId) {
        if (!takeover) throw lockedError(t, held);
        if (!ctx.access.coversBranch('POS_TABLE_TAKEOVER', { id: ctx.branchId, businessId: ctx.businessId })) {
          throw new ForbiddenException({ statusCode: 403, code: 'POS_TAKEOVER_NOT_ALLOWED', message: tmsg('Adisyonu {name} düzenliyor; devralma yetkiniz yok.', { name: held.name }) });
        }
        lost = { terminalId: held.terminalId, sameStaff: false };
        await tx.posTicketEvent.create({
          data: { accountId: ctx.accountId, ticketId: t.id, type: 'TAKEOVER', payload: { from: { membershipId: held.membershipId, name: held.name, terminalId: held.terminalId, terminalName: held.terminalName } }, versionAfter: t.version, terminalId: ctx.terminalId, membershipId: ctx.membershipId, actorName: ctx.staffName },
        });
        await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'pos.ticket_takeover', entityType: 'PosTicket', entityId: t.id, meta: { number: t.number, from: held.name, fromTerminal: held.terminalName, terminal: ctx.terminalName } });
      } else if (held && held.terminalId !== ctx.terminalId) {
        // Aynı kişi başka terminalde: kira bu terminale geçer.
        lost = { terminalId: held.terminalId, sameStaff: true };
      }
      const since = held && !lost ? held.since : now;
      // İstek yoldayken oturum bitti: yenileme, bırakılan kirayı geri almasın.
      if (await sessionEnded(tx, ctx)) throw noSession(tmsg('Oturum kapatıldı. PIN ile yeniden giriş yapın.'));
      await tx.posTicket.update({ where: { id: t.id }, data: { ...this.lease(ctx, now), lockSince: since } });
      return { ticket: ticketView(await this.load(tx, ctx, t.id)), lost, changed: !held || !!lost };
    });
    if (res.lost?.terminalId) {
      this.events.publish(ctx.branchId, { type: 'takeover', ticketId: id, tableId: res.ticket.tableId, terminalId: res.lost.terminalId, byName: ctx.staffName, byTerminalName: ctx.terminalName, sameStaff: res.lost.sameStaff });
    }
    if (res.changed) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: res.ticket.tableId, version: res.ticket.version });
    return { ticket: res.ticket };
  }

  private async assertDeviceIdle(tx: Tx, ctx: StaffCtx, ticketId: string) {
    const device = await tx.posFiscalTicket.findFirst({
      where: { accountId: ctx.accountId, branchId: ctx.branchId, ticketId, state: 'BUSY' },
      select: { owner: true },
    });
    if (device) throw new HttpException({
      statusCode: 423, code: 'TICKET_FISCAL_LOCKED', message: device.owner || tmsg('Cihaz işlem yapıyor.'),
    }, 423);
  }

  /**
   * Dış programın kirası (docs/sozlesme/dis-siparis.md). `holder` personel değil, anahtarın kimliğidir:
   * kasa adisyonu salt okunur açar, devralma yetkisi olan yine devralır. `until: null` bırakır.
   * Çağıran satırı kilitlemiş ve kiranın kendisinde ya da boşta olduğunu denetlemiştir.
   */
  async holdIn(tx: Tx, ctx: StaffCtx, t: TicketView, holder: string, until: Date | null): Promise<TicketView> {
    if (until) await this.assertDeviceIdle(tx, ctx, t.id);
    await tx.posTicket.update({
      where: { id: t.id },
      data: until ? { lockMembershipId: holder, lockName: ctx.staffName, lockTerminalId: null, lockTerminalName: null, lockSince: t.lock?.since ?? new Date(), lockExpiresAt: until } : NO_LOCK,
    });
    onCommit(() => this.events.publish(ctx.branchId, { type: 'ticket', ticketId: t.id, tableId: t.tableId, version: t.version }));
    return ticketView(await this.load(tx, ctx, t.id));
  }

  /** Kirayı bırak (adisyondan çıkınca, ekran kilitlenince). Yalnız kendi kirası; değilse dokunmaz. */
  async unlock(ctx: StaffCtx, id: string) {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE account_id = ${ctx.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
      const t = await this.load(tx, ctx, id);
      const mine = t.lockMembershipId === ctx.membershipId && t.lockTerminalId === ctx.terminalId;
      if (mine) {
        await tx.posTicket.update({ where: { id }, data: NO_LOCK });
        captureKitchenDrafts(tx, t);
        // POS-4: düzenleme oturumu kapandı: taslak kalemler kayda geçer.
        await tx.posTicketLine.updateMany({ where: { ticketId: id, sentAt: null, removedAt: null }, data: { sentAt: new Date() } });
        // POS-6: kayda geçen kalemler mutfağa gider (ayara ve marşa göre).
        await runKitchenHook({ tx, ctx, ticketId: id, type: 'UNLOCK', before: { tableId: t.tableId, tableName: t.table?.name ?? null, status: t.status, number: t.number } });
      }
      // D3-4: hiç kalem eklenmeden bırakılan masa adisyonu açık kalmaz.
      const discarded = mine ? await discardEmptyTickets(tx, { id, accountId: ctx.accountId, branchId: ctx.branchId }, 'released', { name: ctx.staffName, terminalId: ctx.terminalId, membershipId: ctx.membershipId }) : [];
      const after = mine ? await this.load(tx, ctx, id) : t;
      return { ticket: ticketView(after), seen: seesTicket(ctx, after), released: mine, discarded: discarded.length > 0 };
    });
    const { seen, ticket, ...done } = res;
    if (done.released) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: ticket.tableId, version: ticket.version });
    if (done.discarded) this.events.publish(ctx.branchId, { type: 'floor', tableId: ticket.tableId });
    // Adisyon bu arada başkasına geçtiyse kira yine bırakılır, içeriği gitmez: kasa onu kesinti kopyasına yazmasın.
    return seen ? { ticket, ...done } : { ticket: null, hidden: true as const, ...done };
  }

  private async byOp(ctx: StaffCtx, clientOpId: string, type: string, ticketId?: string, missing?: () => Error) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } }, select: { ticketId: true, type: true, payload: true } });
      if (!seen) throw missing ? missing() : new ConflictException('İşlem aynı anda iki kez gönderildi; yeniden deneyin.');
      assertSameOperation(seen, type, ticketId);
      return { ticket: ticketView(await this.load(tx, ctx, seen.ticketId)), duplicate: true, ...addedLines(seen), ...droppedNotesOf(seen.payload) };
    }, { snapshot: true });
  }

  /**
   * `relayedAt`: ana kasanın taşıdığı işlemin sınırlanmış anı (bkz. hub.service).
   * `appRefund`: komut uygulama ödemesinin iadesinden geliyor; iade kuralı üyeye dönecek tutarla, bir kez tartılır.
   */
  async command(ctx: StaffCtx, id: string, dto: TicketCommandDto, relayedAt: Date | null = null, appRefund: AppRefund | null = null) {
    try {
      return await this.runCommand(ctx, id, dto, relayedAt, appRefund);
    } catch (e) {
      if (e instanceof ConflictException && (e.getResponse() as { code?: string }).code === 'POS_PAYMENT_ABANDONED') {
        await this.noteLatePay(ctx, dto);
        // Kimlik elle kapatılmış olsa da nakit asıl ödemenin kalanıyla farka yazılmış olabilir: ileti yeniden girmeye çağırmasın.
        if ((await this.db.run({ accountId: ctx.accountId }, (tx) => restDiffs(tx, ctx, dto.clientOpId))).length) throw paidIntoDiff();
        const returned = await this.db.run({ accountId: ctx.accountId }, (tx) => closedReturn(tx, ctx, dto.clientOpId));
        if (returned) throw new ConflictException({ statusCode: 409, code: 'POS_PAYMENT_ABANDONED', returnedOnDevice: returned, message: tmsg('Bu kartın tutarı ödeme cihazından iade edilmiş. Yeniden iade etmeyin; ödeme alınacaksa kartı yeniden çekin.') });
      }
      if (dto.type === 'ADD_ITEM' && dto.barcode && !dto.offline && e instanceof BadRequestException && (e.getResponse() as { code?: string }).code === 'POS_ITEM_NOT_FOUND') await this.noteBarcode(ctx, dto.barcode);
      throw e;
    }
  }

  /** Bulunamayan barkod panelde listelenir. Kayıt yazılamazsa kasa yine asıl iletiyi alır. */
  private async noteBarcode(ctx: StaffCtx, barcode: string) {
    if (!isProductBarcode(barcode)) return;
    await this.db.run({ accountId: ctx.accountId }, (tx) => noteUnknownBarcode(tx, ctx.accountId, ctx.branchId, barcode)).catch((e: Error) => this.log.error(`Bulunamayan barkod kaydedilemedi: ${e.stack ?? e}`));
  }

  /**
   * "Alınmadı" diye kapatılmış kimlikle ödeme geldi: gerçek gönderen ve tutar denetim kaydına yazılır.
   * Kapatmadaki kişi ve tutar cihazın beyanıydı; ikisi burada karşılaştırılır. Ödemenin işlemi geri
   * alındığı için kayıt ayrı işlemdedir. Aynı gönderen ve tutar bir kez yazılır, kimlik başına satır
   * sınırlıdır. Kayıt yazılamazsa kasa yine asıl reddi alır.
   */
  async noteLatePay(ctx: StaffCtx, dto: TicketCommandDto): Promise<void> {
    const clientOpId = dto.clientOpId.toLowerCase();
    try {
      await this.db.run({ accountId: ctx.accountId }, async (tx) => {
        const closed = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } }, select: { ticketId: true, type: true, payload: true, actorName: true, createdAt: true } });
        if (closed?.type !== PAYMENT_ABANDONED) return;
        await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${closed.ticketId}::uuid FOR UPDATE`);
        const past = await tx.auditLog.findMany({
          where: { accountId: ctx.accountId, createdAt: { gte: new Date(closed.createdAt.getTime() - 60_000) }, action: 'pos.payment_abandoned_late', entityId: closed.ticketId, meta: { path: ['clientOpId'], equals: clientOpId } },
          select: { meta: true },
          take: LATE_PAY_LIMIT,
        });
        const sent = dto.amount ?? null;
        const same = (m: Prisma.JsonValue) => { const x = m as { membershipId?: string; sentAmount?: number | null }; return x.membershipId === ctx.membershipId && x.sentAmount === sent; };
        if (past.length >= LATE_PAY_LIMIT || past.some((p) => same(p.meta))) return;
        const t = await tx.posTicket.findUniqueOrThrow({ where: { id: closed.ticketId }, select: { number: true, total: true, paidTotal: true, pendingTotal: true } });
        const method = dto.paymentMethodId ? await tx.posPaymentMethod.findUnique({ where: { id: dto.paymentMethodId }, select: { name: true } }) : null;
        const mode = dto.mode ?? (dto.lines?.length ? 'ITEMS' : sent !== null ? 'AMOUNT' : 'FULL');
        const said = (closed.payload ?? {}) as { amount?: number; startedByName?: string };
        await audit(tx, { accountId: ctx.accountId, userId: ctx.userId || null }, {
          action: 'pos.payment_abandoned_late', entityType: 'PosTicket', entityId: closed.ticketId,
          meta: {
            clientOpId, ticketNumber: t.number, terminal: ctx.terminalName, staff: ctx.staffName, membershipId: ctx.membershipId, method: method?.name ?? null, mode, sentAmount: sent,
            amount: sent ?? (mode === 'FULL' ? Math.max(0, t.total - t.paidTotal - t.pendingTotal) : null), tip: dto.tip ?? 0, tendered: dto.tendered ?? null,
            abandonedBy: closed.actorName, abandonedAt: closed.createdAt.toISOString(), declaredAmount: said.amount ?? null, declaredStartedBy: said.startedByName ?? null,
          },
        });
      });
    } catch (e) {
      this.log.error(`Kapatılmış kimlikle gelen ödeme kayda geçirilemedi (${clientOpId}): ${(e as Error)?.stack ?? e}`);
    }
  }

  /**
   * Birkaç komutu tek veritabanı işleminde sırayla uygular: biri olmazsa hiçbiri yazılmaz.
   * Yalnız cihaza gitmeyen komutlar içindir. `last` aynı işlemde, son komuttan sonra koşar.
   */
  async commandChain(ctx: StaffCtx, id: string, version: number, steps: Omit<TicketCommandDto, 'clientOpId' | 'version'>[], approval: TicketCommandDto['approval'] | undefined, last: (tx: Tx, ticket: TicketView, ops: string[]) => Promise<void>) {
    let approver: MemberAccess | null = null;
    if (approval) {
      if (approval.membershipId === ctx.membershipId) throw bad('POS_APPROVER_SELF', tmsg('Kendi işleminizi onaylayamazsınız; başka bir yetkili PIN girmeli.'));
      const head = await this.db.run({ accountId: ctx.accountId }, (tx) => tx.posTicket.findUnique({ where: { id }, select: { id: true, number: true, branchId: true } }));
      approver = await verifyPin(this.db, ctx, approval.membershipId, approval.pin, steps.at(-1)!.type, head && head.branchId === ctx.branchId ? head : null);
    }
    const after = emptyAfter();
    const ops: string[] = [];
    let menuChanged = false;
    const ticket = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      let next = version;
      let view: TicketView | null = null;
      for (const step of steps) {
        const clientOpId = randomUUID();
        const res = await this.apply(tx, ctx, id, { ...step, clientOpId, version: next, ...(approval ? { approval } : {}) } as TicketCommandDto, approver, after);
        ops.push(clientOpId);
        view = res.ticket;
        next = view.version;
        menuChanged ||= !!res.menuChanged;
      }
      if (after.charges.length || after.voids.length || after.refunds.length) throw new Error('Cihaza giden komut zincire konmaz.');
      await last(tx, view!, ops);
      return view!;
    });
    this.announce(ctx, { ticket, duplicate: false, menuChanged });
    if (ticket.tableId) this.events.publish(ctx.branchId, { type: 'floor' });
    return ticket;
  }

  private async runCommand(ctx: StaffCtx, id: string, dto: TicketCommandDto, relayedAt: Date | null, appRefund: AppRefund | null) {
    // POS-4: yerinde onay — PIN ayrı işlemde doğrulanır (hatalı deneme komut reddedilse de sayılır).
    let approver: MemberAccess | null = appRefund?.approver ?? null;
    if (dto.approval && !approver) {
      if (dto.approval.membershipId === ctx.membershipId) throw bad('POS_APPROVER_SELF', tmsg('Kendi işleminizi onaylayamazsınız; başka bir yetkili PIN girmeli.'));
      const head = await this.db.run({ accountId: ctx.accountId }, (tx) => tx.posTicket.findUnique({ where: { id }, select: { id: true, number: true, branchId: true } }));
      approver = await verifyPin(this.db, ctx, dto.approval.membershipId, dto.approval.pin, dto.type === 'PAY' && dto.startedByMembershipId ? CHARGE_RECORD : dto.type, head && head.branchId === ctx.branchId ? head : null);
    }
    // Personel PIN'i ve sadakat kodu da ayrı işlemde denenir (ödeme reddedilse de sayılır).
    const proof = await paymentProof(this.db, ctx, id, dto);
    const couponLocked = await couponAttempt(this.db, ctx, id, dto);
    const after = emptyAfter();
    try {
      const res = await this.db.run({ accountId: ctx.accountId }, (tx) => this.apply(tx, ctx, id, dto, approver, after, proof, relayedAt, couponLocked, appRefund));
      if (!res.duplicate) {
        for (const o of res.others ?? []) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: o.id, tableId: o.tableId, version: o.version });
        if (res.floor) this.events.publish(ctx.branchId, { type: 'floor' });
      }
      const { others: _o, floor: _f, ...rest } = res;
      const announced = this.announce(ctx, rest);
      if (res.duplicate) return announced;
      // POS-5: kart terminali işlem bittikten sonra çağrılır, sonuç ikinci işlemde uygulanır.
      if (after.charges.length || after.voids.length || after.refunds.length) return this.afterCommand(ctx, id, after, rest);
      // POS-4b: ürün eklenince onu kapsayan elle kampanyalar (Kardo "Kampanya seçiniz"); terminal seçtirir.
      if (dto.type === 'ADD_ITEM' && !livePayments(res.ticket).length) return { ...announced, campaignChoices: await this.campaignChoices(ctx, res.ticket, dto.menuItemId) };
      return announced;
    } catch (e) {
      if (e instanceof LoyaltyRefusal) {
        // Ödeme işlemi geri alındı. Yalnız reddi, komut başına bir kez kaydet.
        await this.db.run({ accountId: ctx.accountId }, (tx) => tx.posLoyaltyRejection.createMany({
          data: [{ accountId: ctx.accountId, clientOpId: dto.clientOpId, memberId: e.memberId, branchId: ctx.branchId }], skipDuplicates: true,
        }));
      }
      // Aynı komut aynı anda iki kez geldi: ilki uygulandı, ikincisi güncel adisyonu alır.
      if (isUniqueClash(e)) return this.byOp(ctx, dto.clientOpId, dto.type, id);
      if (e instanceof PromoRightLost) throw await this.repriceLost(ctx, id, dto, e);
      throw e;
    }
  }

  /**
   * Kampanya hakkı ödeme sırasında başka kasada bitti; ödeme geri alındı.
   * Adisyon hakkı bitenler olmadan yeniden hesaplanıp kaydedilir: öteki kasa
   * para almadan yeni tutarı ve nedenini görür.
   */
  async repriceLost(ctx: StaffCtx, id: string, dto: TicketCommandDto, lost: PromoRightLost): Promise<Error> {
    const ticket = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
      const t = await this.load(tx, ctx, id);
      if (t.status !== 'OPEN') return ticketView(t);
      await this.commit(tx, ctx, t, {}, { clientOpId: null, type: 'PROMO_LOST', payload: { names: lost.names } }, true);
      return ticketView(await this.load(tx, ctx, id));
    });
    this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: ticket.tableId, version: ticket.version });
    const { total, remaining } = ticket;
    // Geri almada para zaten kasadadır; "ödeme alınmadı" demek yanıltır.
    const back = dto.type === 'PAYMENT_RESTORE' ? ticket.payments.find((p) => p.id === dto.paymentId) : undefined;
    // Kesintide alınan nakit kuyruktan geldiyse kasa bunu tutar farkı olarak çözer.
    return new ConflictException({
      statusCode: 409, code: dto.offline ? 'POS_OFFLINE_PAY_STALE' : 'POS_PROMO_CHANGED', ticket, total, remaining,
      message: back
        ? tmsg('{name}: kullanım hakkı doldu, yeni tutar {total}. Ödemeyi yeniden geri alın; ardından {rest} kalır.', { name: lost.names.join(', '), total: tl(total, { ctx }), rest: tl(Math.max(0, remaining - back.amount), { ctx }) })
        : tmsg('{name}: kullanım hakkı doldu. Yeni tutar {total}; ödeme alınmadı.', { name: lost.names.join(', '), total: tl(total, { ctx }) }),
      ...(dto.offline ? { expectedRemaining: dto.expectedRemaining, amount: dto.amount ?? null } : {}),
    });
  }

  // ---- POS-5: kart terminali (işlem dışında) ----

  /** Komutun işleminden sonra: terminal çekimleri, cihazda iptaller ve iadeler; güncel adisyonu döner. */
  private async afterCommand(ctx: StaffCtx, id: string, after: AfterOps, base: { ticket: TicketView; duplicate: boolean }) {
    let ticket = base.ticket;
    const terminal: { paymentId: string; outcome: string; qrPayload?: string | null; failureCode?: string | null; message?: string | null }[] = [];
    for (const c of after.charges) {
      let r: TerminalResult;
      try {
        r = await this.terminal.charge({ paymentId: c.paymentId, amount: c.amount, tip: c.tip, channel: c.channel, provider: c.provider, terminalId: ctx.terminalId });
      } catch (e) {
        // Yanıt alınamadı: ödeme bekleyende kalır ("Kontrol et" ile yoklanır).
        r = { outcome: 'TIMEOUT', failureCode: 'TERMINAL_ERROR', message: e instanceof Error ? e.message : 'Terminal yanıt vermedi.' };
      }
      ticket = (await this.settle(ctx, id, c.paymentId, r)).ticket;
      terminal.push({ paymentId: c.paymentId, outcome: r.outcome, ...(r.qrPayload ? { qrPayload: r.qrPayload } : {}), ...(r.outcome !== 'APPROVED' ? { failureCode: r.failureCode ?? null, message: r.message ?? null } : {}) });
    }
    for (const v of after.voids) {
      let r: TerminalResult;
      try {
        r = await this.terminal.void(v.paymentId, v.txId);
      } catch (e) {
        r = { outcome: 'TIMEOUT', failureCode: 'TERMINAL_ERROR', message: e instanceof Error ? e.message : 'Terminal yanıt vermedi.' };
      }
      ticket = await this.settleVoid(ctx, id, v.paymentId, r);
    }
    const refundIssues: { paymentId: string; amount: number; failureCode: string | null; message: string | null }[] = [];
    for (const rf of after.refunds) {
      if (!(await this.claimRefundPart(ctx, id, rf))) break;
      let r: TerminalResult;
      try {
        r = await this.terminal.refund(rf.paymentId, rf.txId, rf.amount);
      } catch (e) {
        r = { outcome: 'TIMEOUT', failureCode: 'TERMINAL_ERROR', message: e instanceof Error ? e.message : 'Terminal yanıt vermedi.' };
      }
      await this.settleRefundPart(ctx, id, rf, r);
      if (r.outcome !== 'APPROVED') {
        refundIssues.push({ paymentId: rf.paymentId, amount: rf.amount, failureCode: r.failureCode ?? r.outcome, message: r.message ?? 'Cihaz iadesi sonuçlandırılamadı.' });
        break;
      }
    }
    if (after.refunds.length) ticket = await this.get(ctx, id);
    if (ticket.version !== base.ticket.version) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: ticket.tableId, version: ticket.version });
    if (ticket.status !== base.ticket.status && ticket.tableId) this.events.publish(ctx.branchId, { type: 'floor' });
    const isPending = after.refunds.length > 0 && ticket.refundAttempts.some(r => r.id === after.refunds[0].refundId && r.status === 'PENDING');
    if (isPending || refundIssues.length) {
      throw new ConflictException({
        statusCode: 409, code: isPending ? 'POS_REFUND_PENDING' : 'POS_REFUND_FAILED',
        message: isPending ? 'Cihaz iadesi sonuçlandırılamadı. Yeniden göndermeden önce cihaz işlemlerini kontrol edin.' : 'Cihaz iadeyi reddetti.',
        ticket, refundIssues,
      });
    }
    return { ticket, duplicate: false, ...(terminal.length ? { terminal } : {}) };
  }

  /** Cihaz çağrısından önce gönderim hakkını kalıcı olarak ayır. */
  private claimRefundPart(ctx: StaffCtx, id: string, job: AfterOps['refunds'][number]) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
      const t = await this.load(tx, ctx, id);
      const row = t.refunds.find(r => r.id === job.refundId);
      if (!row || !refundInProgress(row)) return false;
      const parts = refundParts(row);
      const next = parts.find(p => p.deviceState && p.deviceState !== 'APPROVED');
      if (!next || next.paymentId !== job.paymentId || next.deviceState !== 'READY') return false;
      next.deviceState = 'SENT';
      await tx.posRefund.update({ where: { id: row.id }, data: { payments: parts as unknown as Prisma.InputJsonValue } });
      return true;
    });
  }

  private settleRefundPart(ctx: StaffCtx, id: string, job: AfterOps['refunds'][number], result: TerminalResult) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
      const t = await this.load(tx, ctx, id);
      const row = t.refunds.find(r => r.id === job.refundId);
      if (!row || !refundInProgress(row)) return;
      const parts = refundParts(row);
      const part = parts.find(p => p.paymentId === job.paymentId);
      if (part?.deviceState !== 'SENT' || part.failureCode) return;
      await lockReturn(tx, ctx, t.payments, row.kind !== OPEN_RETURN);

      if (result.outcome === 'APPROVED') part.deviceState = 'APPROVED';
      else {
        part.failureCode = result.failureCode ?? result.outcome;
        const rejected = result.outcome === 'DECLINED' || result.outcome === 'CANCELLED';
        // Başka bir parça cihazda iade edildiyse yeni bir istek çift iadeye yol açabilir.
        if (rejected && !parts.some(p => p.deviceState === 'APPROVED')) {
          for (const p of parts) p.status = 'FAILED';
        }
      }

      const completed = parts.every(p => !p.deviceState || p.deviceState === 'APPROVED');
      const ticketData: Prisma.PosTicketUncheckedUpdateInput = {};
      if (completed) {
        if (row.kind === OPEN_RETURN) {
          const cfg = await this.settingsFor(tx, ctx, t.revenueCenterId);
          await settleOpenReturn({ tx, ctx, t, ticketData, settings: cfg.settings, now: new Date(), effects: { menu: false, floor: false, others: [] } }, row, parts);
        } else {
          await postRefund({ tx, ctx, t, now: new Date(), notifications: this.notifications }, row, parts);
          ticketData.refundedTotal = t.refundedTotal + row.amount;
        }
      } else {
        await tx.posRefund.update({ where: { id: row.id }, data: { payments: parts as unknown as Prisma.InputJsonValue } });
      }
      const event: EventInfo = {
        clientOpId: null, type: 'REFUND_RESULT', amount: completed ? row.amount : null, approvalId: row.approvalId,
        payload: { refundId: row.id, paymentId: part.paymentId, outcome: result.outcome, completed },
      };
      if (completed) {
        await this.commit(tx, ctx, t, ticketData, event);
        if (row.kind !== OPEN_RETURN) await runKitchenHook({ tx, ctx, ticketId: id, type: 'REFUND', payload: { refundId: row.id } });
      } else {
        await this.commitRefundProgress(tx, ctx, t, event);
      }
    });
  }

  /**
   * Terminal sonucunu bekleyen ödemeye uygular (ikinci işlem): SUCCESS ya
   * da FAILED olur, toplamlar yeniden hesaplanır, kalan 0 ise adisyon
   * kapanır; olay günlüğüne `PAYMENT_RESULT` yazılır. Yanıt gelmediyse
   * (TIMEOUT/PENDING) değişmez.
   */
  private async settle(ctx: StaffCtx, id: string, paymentId: string, r: TerminalResult) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
      const t = await this.load(tx, ctx, id);
      const p = t.payments.find((x) => x.id === paymentId);
      if (!p) throw new NotFoundException({ statusCode: 404, code: 'POS_PAYMENT_NOT_FOUND', message: 'Ödeme bulunamadı.' });
      const now = new Date();
      // Banka QR: terminalin verdiği QR içeriği ödemeye yazılır (satış ekranı gösterir).
      const qr = r.qrPayload && r.qrPayload !== p.qrPayload && p.status === 'PENDING';
      if (qr) await tx.posTicketPayment.update({ where: { id: p.id }, data: { qrPayload: r.qrPayload } });
      if (!(await applyChargeResult(tx, p, r, now))) return { ticket: qr ? ticketView(await this.load(tx, ctx, id)) : ticketView(t), changed: false };
      const cfg = await this.settingsFor(tx, ctx, t.revenueCenterId);
      const ticketData: Prisma.PosTicketUncheckedUpdateInput = {};
      const effects = { menu: false, floor: false, others: [] };
      const done = await finishTotals({ tx, ctx, t, ticketData, settings: cfg.settings, now, effects }, pricingOf(t).total);
      await this.commit(tx, ctx, t, ticketData, {
        clientOpId: null,
        type: 'PAYMENT_RESULT',
        payload: { paymentId, name: p.name, amount: p.amount, tip: p.tip, outcome: r.outcome, ...(r.failureCode ? { failureCode: r.failureCode } : {}), ...(r.authCode ? { authCode: r.authCode } : {}), ...(done.closed ? { closed: true } : {}) },
      });
      if (r.outcome === 'APPROVED') {
        await runKitchenHook({
          tx, ctx,
          ticketId: id, type: 'PAYMENT_RESULT', dto: { clientOpId: paymentId },
          payload: { paymentId, paymentMethodId: p.paymentMethodId, status: 'SUCCESS', amount: p.amount },
        });
      }
      return { ticket: ticketView(await this.load(tx, ctx, id)), changed: true };
    });
  }

  /** Belirsiz cihaz iptali koruma altında kalır. Kesin ret başarılı ödemeye döner. */
  private async settleVoid(ctx: StaffCtx, id: string, paymentId: string, r: TerminalResult): Promise<TicketView> {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
      const t = await this.load(tx, ctx, id);
      const p = t.payments.find((x) => x.id === paymentId);
      if (!p || p.status !== 'PENDING_DEVICE_VOID') return { ticket: ticketView(t), decision: 'done' } as const;
      if (r.outcome === 'TIMEOUT' || r.outcome === 'PENDING') return { ticket: ticketView(t), decision: 'pending' } as const;
      const now = new Date();
      const ok = r.outcome === 'APPROVED';
      if (ok) await voidPaymentRow(tx, ctx, p, { at: now, reason: p.voidReason, note: p.voidNote, approvalId: null });
      else await tx.posTicketPayment.update({ where: { id: p.id }, data: { status: 'SUCCESS', voidReason: null, voidNote: null, voidedByName: null } });
      const cfg = await this.settingsFor(tx, ctx, t.revenueCenterId);
      const ticketData: Prisma.PosTicketUncheckedUpdateInput = {};
      await finishTotals({ tx, ctx, t, ticketData, settings: cfg.settings, now, effects: { menu: false, floor: false, others: [] } }, pricingOf(t).total);
      await this.commit(tx, ctx, t, ticketData, { clientOpId: null, type: 'PAYMENT_VOID_RESULT', payload: { paymentId, name: p.name, amount: p.amount, outcome: r.outcome, ...(r.failureCode ? { failureCode: r.failureCode } : {}) }, amount: ok ? null : -p.amount });
      return { ticket: ticketView(await this.load(tx, ctx, id)), decision: ok ? 'done' : 'failed' } as const;
    });
    if (res.decision === 'pending') {
      throw new ConflictException({
        statusCode: 409, code: 'PAYMENT_VOID_PENDING',
        message: 'Cihaz ödeme iptalini doğrulamadı. Yeni işlem yapmadan önce cihaz kayıtlarını kontrol edin.',
        ticket: res.ticket,
      });
    }
    if (res.decision === 'failed') {
      this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: res.ticket.tableId, version: res.ticket.version });
      throw new ConflictException({ statusCode: 409, code: 'PAYMENT_VOID_FAILED', message: r.message ? tmsg('Ödeme cihazda iptal edilemedi: {reason}; ödeme geçerli kaldı.', { reason: r.message }) : tmsg('Ödeme cihazda iptal edilemedi; ödeme geçerli kaldı.'), ticket: res.ticket });
    }
    return res.ticket;
  }

  private async pendingPayment(ctx: StaffCtx, id: string, paymentId: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const t = await tx.posTicket.findUnique({ where: { id }, select: { branchId: true } });
      if (!t || t.branchId !== ctx.branchId) throw new NotFoundException('Adisyon bulunamadı.');
      const p = await tx.posTicketPayment.findUnique({ where: { id: paymentId } });
      if (!p || p.ticketId !== id) throw new NotFoundException({ statusCode: 404, code: 'POS_PAYMENT_NOT_FOUND', message: 'Ödeme bulunamadı.' });
      return p;
    });
  }

  private paymentOut(view: TicketView, paymentId: string) {
    const p = view.payments.find((x) => x.id === paymentId);
    return p ? { id: p.id, status: p.status, failureCode: p.failureCode, failureMessage: p.failureMessage } : null;
  }

  /** QR geçerlilik süresi dolsa da ödeme sonucu cihazdan alınır. */
  async checkPayment(ctx: StaffCtx, id: string, paymentId: string) {
    const p = await this.pendingPayment(ctx, id, paymentId);
    if (p.status !== 'PENDING') {
      const ticket = await this.get(ctx, id);
      return { ticket, payment: this.paymentOut(ticket, paymentId) };
    }
    let r: TerminalResult;
    try {
      const qrExpiresAt = p.source === 'QR' && p.requestedAt ? new Date(+p.requestedAt + QR_TIMEOUT_MS) : undefined;
      r = await this.terminal.status(p.id, qrExpiresAt);
    } catch (e) {
      r = { outcome: 'TIMEOUT', failureCode: 'TERMINAL_ERROR', message: e instanceof Error ? e.message : 'Terminal yanıt vermedi.' };
    }
    const res = await this.settle(ctx, id, p.id, r);
    if (res.changed) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: res.ticket.tableId, version: res.ticket.version });
    return { ticket: res.ticket, payment: this.paymentOut(res.ticket, paymentId), outcome: r.outcome };
  }

  /** Bekleyen ödemeyi cihazda iptal et. Belirsiz sonuç tutarı beklemede bırakır. */
  async cancelPayment(ctx: StaffCtx, id: string, paymentId: string) {
    if (!ctx.access.coversBranch('POS_TAKE_PAYMENT', { id: ctx.branchId, businessId: ctx.businessId })) throw new ForbiddenException({ statusCode: 403, code: 'POS_PAYMENT_NOT_ALLOWED', message: 'Ödeme alma yetkiniz yok.' });
    const p = await this.pendingPayment(ctx, id, paymentId);
    if (p.status !== 'PENDING') throw bad('POS_PAYMENT_STATE', tmsg('Bu ödeme beklemede değil.'));
    let r: TerminalResult;
    try {
      r = this.terminal.available ? await this.terminal.cancel(p.id) : { outcome: 'TIMEOUT' };
    } catch {
      r = { outcome: 'TIMEOUT' };
    }
    if (r.outcome === 'CANCELLED') r = { ...r, failureCode: 'CANCELLED', message: `Ödeme ${ctx.staffName} tarafından iptal edildi.` };
    const res = await this.settle(ctx, id, p.id, r);
    if (res.changed) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: id, tableId: res.ticket.tableId, version: res.ticket.version });
    const payment = this.paymentOut(res.ticket, paymentId);
    if (payment?.status === 'PENDING') {
      throw new ConflictException({
        statusCode: 409, code: 'PAYMENT_PENDING',
        message: 'Cihaz iptali doğrulamadı. Ödeme durumunu kontrol edin.', ticket: res.ticket,
      });
    }
    return { ticket: res.ticket, payment };
  }

  /** Şubenin bekleyen terminal ödemeleri (10 sn'de "Kontrol et", 90 sn'de "Kapat"; QR 60 sn). */
  pendingPayments(ctx: StaffCtx) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const [rows, refunds] = await Promise.all([tx.posTicketPayment.findMany({
        where: { status: { in: ['PENDING', 'PENDING_DEVICE_VOID'] }, ticket: { branchId: ctx.branchId, ...visibleTickets(ctx) } },
        include: { ticket: { select: { id: true, number: true, tableId: true, table: { select: { name: true } }, total: true } } },
        orderBy: { createdAt: 'asc' },
        take: 200,
      }), tx.posRefund.findMany({
        where: { branchId: ctx.branchId, saleId: null, payments: { array_contains: [{ status: 'PENDING' }] }, ticket: visibleTickets(ctx) },
        include: { ticket: { select: { number: true, table: { select: { name: true } } } } },
        orderBy: { createdAt: 'asc' },
        take: 200,
      })]);
      const now = Date.now();
      return {
        payments: rows.map((p) => {
          const at = (p.requestedAt ?? p.createdAt).getTime();
          return {
            id: p.id,
            ticketId: p.ticketId,
            ticketNumber: p.ticket.number,
            tableName: p.ticket.table?.name ?? null,
            kind: p.kind,
            status: p.status,
            name: p.name,
            amount: p.amount,
            tip: p.tip,
            source: p.source,
            takenByName: p.takenByName,
            requestedAt: p.requestedAt,
            checkAfter: new Date(at + PENDING_CHECK_AFTER_MS),
            closeAfter: new Date(at + PENDING_CLOSE_AFTER_MS),
            canCheck: p.status === 'PENDING' && now - at >= PENDING_CHECK_AFTER_MS,
            canClose: p.status === 'PENDING' && now - at >= PENDING_CLOSE_AFTER_MS,
            ...(p.source === 'QR' ? { expiresAt: new Date(at + QR_TIMEOUT_MS) } : {}),
          };
        }),
        refunds: refunds.map(r => ({
          id: r.id, ticketId: r.ticketId, ticketNumber: r.ticket.number, tableName: r.ticket.table?.name ?? null,
          amount: r.amount, createdAt: r.createdAt, byName: r.byName, payments: refundParts(r),
        })),
      };
    });
  }

  /** POS-4b: son eklenen ürünü kapsayan/tetikleyen, seçili olmayan elle kampanyalar. */
  private async campaignChoices(ctx: StaffCtx, ticket: TicketView, menuItemId: string | undefined) {
    // Barkodla eklenende ürün kimliği yok: son eklenen kalem.
    const id = menuItemId ?? [...ticket.lines].filter((l) => l.menuItemId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]?.menuItemId;
    if (!id) return [];
    return this.db.run({ accountId: ctx.accountId }, (tx) => manualChoices(tx, ctx, ticket.id, { menuItemId: id }));
  }

  /** Ürünün şubedeki tanımıyla seçimi çözer (`choosable`: kasa seçim penceresi açar); seçim hatası 400 ve açıklamalı kod. */
  private async resolve(tx: Tx, ctx: StaffCtx, menuItemId: string, dto: TicketCommandDto, portionPick: string | null = null, channel = 'TAKEAWAY', place: PricePlace = {}, returned = false, centerId: string | null = null) {
    const defs = await loadMenuDefs(tx, ctx.businessId, ctx.branchId, [menuItemId], { returned });
    await applyCenterTaxes(tx, centerId, ctx.businessId, defs);
    await applyChannel(tx, ctx.branchId, channel, defs, place);
    const def = defs.items.get(menuItemId);
    if (!def) throw bad('POS_ITEM_NOT_FOUND', tmsg('Ürün bulunamadı.'));
    let options = dto.options;
    if (portionPick && !options) {
      // Okutulan boy, porsiyon grubunun varsayılanının yerine geçer.
      options = defaultOptions(def.groups, portionPick);
      // Gizli, tükenmiş ya da koşulu sağlanmayan boyu doğrulayıcı açıkça reddetsin.
      if (!options.some((o) => o.optionId === portionPick)) options.push({ optionId: portionPick });
    }
    try {
      return { ...resolveSelection(def, { options, components: dto.components }), taxRateBp: def.taxRateBp, choosable: def.kind === 'SET' || def.groups.length > 0 || def.slots.length > 0 };
    } catch (e) {
      if (e instanceof SelectionError) throw new BadRequestException({ statusCode: 400, code: e.code, message: e.message, menuItemId, ...(portionPick ? { portionPick } : {}), ...e.details });
      throw e;
    }
  }

  /** Alt satırları (ve bileşenlerin seçeneklerini) yazar. */
  private async createChildren(tx: Tx, ctx: StaffCtx, ticketId: string, parentId: string, categoryName: string | null, children: ResolvedChild[], parentQty: number, order: number): Promise<number> {
    let n = order;
    for (const c of children) {
      const qty = roundQty(parentQty * c.unitQuantity);
      const row = await tx.posTicketLine.create({
        data: {
          accountId: ctx.accountId,
          ticketId,
          parentLineId: parentId,
          menuItemId: c.menuItemId ?? null,
          kind: c.kind,
          name: c.name,
          code: c.code,
          productKey: c.productKey,
          categoryName: c.categoryName ?? categoryName,
          taxRateBp: c.taxRateBp,
          unitPrice: c.unitPrice,
          priceDelta: c.priceDelta,
          quantity: new Prisma.Decimal(qty),
          unitQuantity: new Prisma.Decimal(c.unitQuantity),
          portionMilli: c.portionMilli ?? null,
          total: amountOf(c.unitPrice, qty),
          optionGroupId: c.groupId ?? null,
          groupName: c.groupName ?? null,
          optionId: c.optionId ?? null,
          slotId: c.slotId ?? null,
          slotName: c.slotName ?? null,
          asSaleLine: c.asSaleLine,
          addedByMembershipId: ctx.membershipId,
          addedByName: ctx.staffName,
          sortOrder: n++,
        },
      });
      if (c.children.length) n = await this.createChildren(tx, ctx, ticketId, row.id, c.categoryName ?? categoryName, c.children, qty, n);
    }
    return n;
  }

  /** Üst satırın adedi değişince alt satırlar da (kendi birim miktarlarıyla) değişir. */
  private async setLineQuantity(tx: Tx, line: TicketRow['lines'][number], live: TicketRow['lines'], qty: number, measuredKg: number | null = null) {
    await tx.posTicketLine.update({ where: { id: line.id }, data: { measuredKg, quantity: new Prisma.Decimal(qty), total: amountOf(line.unitPrice, qty, qty > Number(line.quantity) ? line : undefined) } });
    for (const c of live.filter((x) => x.parentLineId === line.id)) {
      const q = roundQty(qty * (c.unitQuantity === null ? 1 : Number(c.unitQuantity)));
      await this.setLineQuantity(tx, c, live, q);
    }
  }

  private async removeDescendants(tx: Tx, parentId: string, live: TicketRow['lines'], at: Date, by: string) {
    const ids: string[] = [];
    const walk = (pid: string) => {
      for (const c of live.filter((x) => x.parentLineId === pid)) {
        ids.push(c.id);
        walk(c.id);
      }
    };
    walk(parentId);
    if (ids.length) await tx.posTicketLine.updateMany({ where: { id: { in: ids } }, data: { removedAt: at, removedByName: by } });
    return ids;
  }

  /** Komutun hedeflediği üst satır; seçenek ya da bileşen satırı doğrudan hedeflenemez. */
  private topLine(top: TicketRow['lines'], live: TicketRow['lines'], lineId: string | undefined) {
    const line = top.find((l) => l.id === lineId);
    if (line) return line;
    if (live.some((l) => l.id === lineId)) throw bad('POS_LINE_CHILD', tmsg('Seçenek satırı ayrıca değiştirilemez; kalemi düzenleyin.'));
    throw bad('POS_LINE_NOT_FOUND', tmsg('Kalem bulunamadı.'));
  }

  /**
   * d1c: birden çok ürüne bağlı porsiyon barkodunun adayları (Kardo
   * `barcode_search` seçim listesi): şubede satıştaki, tükenmemiş ve bu boyu
   * gizlemeyen ürünler; ad, boy ve o boyla birim fiyat.
   */
  private async barcodeCandidates(tx: Tx, ctx: StaffCtx, opt: { id: string; groupId: string }, channel: string, place: PricePlace) {
    const links = await tx.posMenuItemOptionGroup.findMany({
      where: { accountId: ctx.accountId, groupId: opt.groupId, item: { archivedAt: null, active: true, businessId: ctx.businessId } },
      select: { itemId: true, hiddenOptionIds: true, item: { select: { sortOrder: true, name: true } } },
    });
    const visible = links.filter((l) => !l.hiddenOptionIds.includes(opt.id));
    if (!visible.length) return [];
    // Aday listesi ve ekleme komutu aynı şube ve kanal fiyatlarını kullanır.
    const [defs, limits] = await Promise.all([
      loadMenuDefs(tx, ctx.businessId, ctx.branchId, visible.map((l) => l.itemId)),
      dailyLimits(tx, ctx),
    ]);
    await applyChannel(tx, ctx.branchId, channel, defs, place);
    if (defs.soldOutOptions.has(opt.id)) throw bad('POS_OPTION_UNAVAILABLE', tmsg('Okutulan boy tükendi.'));
    return visible
      .sort((a, b) => a.item.sortOrder - b.item.sortOrder || a.item.name.localeCompare(b.item.name, 'tr'))
      .flatMap(({ itemId }) => {
        const row = defs.rows.get(itemId);
        const item = defs.items.get(itemId);
        const portion = item?.groups.find((g) => g.id === opt.groupId)?.options.find((o) => o.id === opt.id);
        if (!row || !item || !portion?.active || defs.soldOutItems.has(itemId) || limits.get(itemId)?.remaining === 0 || !effectivePrice(row, row.prices[0]).available) return [];
        const unitPrice = item.price + portionDeltaOf(portion, item.price);
        return unitPrice < 0 ? [] : [{ menuItemId: itemId, name: item.name, portionName: portion.name, unitPrice }];
      });
  }

  /** Bir kalem ekler (aynı ürün aynı seçimle notsuz varsa adedini artırır); olay günlüğü kaydını döner. */
  /** k4-sadakat 4: kalem notunda kapsam dışı hazır notu ayıklar (bkz. note-presets.scopeLineNote). */
  private async scopeNote(tx: Tx, ctx: StaffCtx, menuItemId: string | null, note: string | null) {
    if (!note) return { note, dropped: [] as string[] };
    const item = menuItemId ? await tx.posMenuItem.findFirst({ where: { id: menuItemId, businessId: ctx.businessId }, select: { id: true, menuCategoryId: true } }) : null;
    return scopeLineNote(tx, ctx.businessId, item, note);
  }

  private async addItem(tx: Tx, ctx: StaffCtx, t: TicketRow, dto: TicketCommandDto, effects: AddEffects, channel = t.orderType, fromCart = false, scopeNotes = !fromCart, orderedAt: Date | null = null, own: Record<string, unknown>[] = []): Promise<Record<string, unknown>> {
    // Müşterinin siparişinde ve kesintide ekran denetimi yoktur; müşterinin gördüğü fiyatta adisyonun türü aranmaz.
    const place: PricePlace = fromCart ? { tableId: t.tableId, typeName: effects.typeName } : pricePlace(ctx, t, dto, orderedAt);
    // POS-6: tartı barkodu (27/28/29 önekli EAN-13): ürün ve kg miktarı barkoddan (kitchen/weighed-barcode.ts).
    if (dto.barcode && !dto.menuItemId) {
      const w = await resolveWeighedBarcode(tx, ctx.businessId, ctx.branchId, dto.barcode, channel, place);
      if (w) dto = { ...dto, barcode: undefined, menuItemId: w.menuItemId, quantity: w.quantity };
    }
    const live = t.lines.filter((l) => !l.removedAt);
    const top = live.filter((l) => !l.parentLineId);
    const qty = dto.quantity ?? 1;
    if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', tmsg('Adet 0\'dan büyük olmalı (en çok 3 ondalık).'));
    if (qty > MAX_ENTRY) throw bad('POS_QUANTITY_INVALID', tmsg('Tek seferde en fazla {MAX_ENTRY} ürün girilebilir.', { MAX_ENTRY }));
    if (!dto.menuItemId && !dto.barcode) throw bad('POS_COMMAND_INVALID', tmsg('Ürün seçin.'));
    // POS-1b: zamanı gelen ileri tarihli fiyat kaleme yeni fiyatla girer.
    await applyDuePrices(tx, ctx.accountId, ctx.businessId);
    let item = await tx.posMenuItem.findFirst({
      where: { businessId: ctx.businessId, ...(dto.menuItemId ? { id: dto.menuItemId } : { barcode: dto.barcode!, archivedAt: null }) },
      include: { prices: { where: { branchId: ctx.branchId } }, menuCategory: { select: { name: true } } },
    });
    // POS-1b: ek barkod.
    if (!item && dto.barcode && !dto.menuItemId) {
      const extra = await tx.posMenuItemBarcode.findFirst({ where: { businessId: ctx.businessId, barcode: dto.barcode, item: { archivedAt: null } }, select: { itemId: true } });
      if (extra) item = await tx.posMenuItem.findFirst({ where: { id: extra.itemId }, include: { prices: { where: { branchId: ctx.branchId } }, menuCategory: { select: { name: true } } } });
    }
    // POS-2: porsiyon barkodu → o boyla ürün (diğer gruplar varsayılanla).
    let portionPick: string | null = null;
    if (!item && dto.barcode && !dto.menuItemId) {
      const opt = await tx.posOption.findFirst({ where: { barcode: dto.barcode, archivedAt: null, active: true, group: { businessId: ctx.businessId, archivedAt: null, kind: 'PORTION' } }, select: { id: true, groupId: true } });
      if (opt) {
        const candidates = await this.barcodeCandidates(tx, ctx, opt, channel, place);
        if (candidates.length > 1) throw bad('POS_BARCODE_AMBIGUOUS', tmsg('Bu boy barkodu birden çok üründe; hangi ürün olduğunu seçin.'), { barcode: dto.barcode, candidates });
        if (!candidates.length) throw bad('POS_ITEM_UNAVAILABLE', tmsg('Bu boyda satışa açık ürün yok.'));
        portionPick = opt.id;
        item = await tx.posMenuItem.findFirst({ where: { businessId: ctx.businessId, id: candidates[0].menuItemId }, include: { prices: { where: { branchId: ctx.branchId } }, menuCategory: { select: { name: true } } } });
      }
    }
    if (!item) throw bad('POS_ITEM_NOT_FOUND', dto.barcode ? tmsg('Barkod bulunamadı: {barcode}', { barcode: dto.barcode }) : tmsg('Ürün bulunamadı.'));
    if (fromCart && item.saleUnit !== 'KG' && !Number.isInteger(qty)) {
      throw bad('POS_QUANTITY_INVALID', tmsg('Kesirli miktar yalnız kilogramla satılan ürünlerde kullanılabilir.'));
    }
    if (dto.measuredKg != null && (item.saleUnit !== 'KG' || !matchingWeight(dto.measuredKg, qty))) {
      throw bad('POS_QUANTITY_INVALID', tmsg('Ölçüm satış miktarıyla uyuşmuyor.'));
    }
    // d1c: barkodun adaylarından seçilen ürün (ürün + barkod birlikte) okutulan boyla eklenir.
    if (dto.menuItemId && dto.barcode && !dto.options && !portionPick) {
      const opt = await tx.posOption.findFirst({ where: { barcode: dto.barcode, archivedAt: null, active: true, group: { businessId: ctx.businessId, archivedAt: null, kind: 'PORTION', items: { some: { itemId: item.id } } } }, select: { id: true } });
      if (opt) portionPick = opt.id;
    }
    checkNights(item.saleUnit, qty);
    await assertWholePackage(tx, item.id, qty);
    const e = effectivePrice(item, item.prices[0]);
    if (!e.available && !effects.returned) throw bad('POS_ITEM_UNAVAILABLE', tmsg('{name} bu şubede satışa kapalı.', { name: item.name }));
    // Müşterinin sipariş kanallarında saati menü kuralları denetler; burada personelin girdiği satışta aranır.
    const saleAt = effects.waste || effects.returned ? undefined : fromCart ? effects.saleAt : orderedAt ?? new Date();
    if (saleAt) assertSaleWindow(item, ctx.timezone, saleAt);
    // Kesintide eklenmiş ürün ve müşterinin kendi siparişi geri çevrilmez.
    if (saleAt && !fromCart && !orderedAt) await assertCenterSells(tx, t.revenueCenterId, item);
    // POS-3: şubede tükendi işaretli ürün eklenemez; sayaçlıysa sayaç düşer (bütün terminallere anında yayılır).
    const limitStart = await this.consume(tx, ctx, item.id, item.name, qty, effects);
    const r = await this.resolve(tx, ctx, item.id, dto, portionPick, channel, place, effects.returned, t.revenueCenterId);
    if (saleAt) await assertSaleWindowOf(tx, ctx, r.children.map((c) => c.menuItemId), saleAt);
    // POS-4: açık fiyatlı ürün — fiyat satışta girilir (katalog fiyatı önerilen fiyattır).
    let listUnitPrice: number | null = null;
    if (item.openPrice) {
      if (dto.unitPrice === undefined) throw bad('POS_PRICE_REQUIRED', tmsg('{name} açık fiyatlı; fiyatı girin.', { name: item.name }), { menuItemId: item.id, suggested: r.unitPrice });
      listUnitPrice = r.unitPrice;
      r.unitPrice = dto.unitPrice;
    } else if (dto.unitPrice !== undefined) throw bad('POS_COMMAND_INVALID', tmsg('Fiyat yalnız açık fiyatlı üründe girilir; fiyatı değiştirmek için kalemde "Fiyat değiştir"i kullanın.'));
    // k4-sadakat 4: personelin yazdığı notta bu ürünün kapsamı dışındaki hazır not ayıklanır (reddedilmez).
    const scopedNote = scopeNotes ? await scopeLineNote(tx, ctx.businessId, item, dto.note?.trim() || null) : { note: dto.note?.trim() || null, dropped: [] };
    const note = scopedNote.note;
    // POS-1b: kilogramla satılan ürünün her tartımı ayrı kalemdir. POS-4: yalnız bu oturumun taslak kalemiyle,
    // ikram/indirimsiz kalemle birleşir; açık fiyatlı ürün her girişte ayrı kalemdir.
    const alike =
      item.saleUnit === 'KG' || item.openPrice || note
        ? []
        : top.filter((l) => l.menuItemId === item.id && l.unitPrice === r.unitPrice && l.name === r.name && (l.configKey ?? null) === r.configKey && l.portionMilli === (r.portionMilli ?? null) && !l.note && !l.treat && !l.discountType);
    // Kesintide kasanın gösterdiği kalemlere uyulur (§25): seçimi olan ürünün yalnız aynı komuttaki adetleri
    // (`own`) birleşir, iki ayrı komut aynı milisaniyede verilmiş olsa da ayrı kalır; yalın ürün kayda geçmemiş kaleme katılır (kira kesintide dolmuş olsa da).
    const joins = (l: LineRow) =>
      !orderedAt ? isDraft(l, t, ctx.membershipId) : r.choosable ? own.some((x) => x.lineId === l.id) : !l.sentAt;
    // Masa başka satış yerine geçtiyse yazılmış kalemin oranı kalır, yeni eklenen ayrı satıra yazılır.
    const same = alike.find((l) => l.taxRateBp === r.taxRateBp && (!limitStart || l.createdAt >= limitStart) && joins(l));
    if (same) {
      const q = Number(same.quantity) + qty;
      if (!isValidQuantity(q)) throw bad('POS_QUANTITY_INVALID', tmsg('Adet çok büyük.'));
      await this.setLineQuantity(tx, same, live, q);
      return { lineId: same.id, menuItemId: item.id, name: same.name, quantity: qty, merged: true, ...(scopedNote.dropped.length ? { droppedNotes: scopedNote.dropped } : {}) };
    } else {
      // M23: marş sistemi açık masada ürünün (yoksa kategori zincirinin) servis sırası varsayılan marştır.
      const course = await defaultCourse(tx, { businessId: ctx.businessId, tableId: t.tableId }, item);
      const line = await tx.posTicketLine.create({
        data: {
          ...(course ? { course } : {}),
          accountId: ctx.accountId,
          ticketId: t.id,
          menuItemId: item.id,
          kind: item.kind === 'SET' ? 'SET' : 'ITEM',
          name: r.name,
          code: item.code,
          productKey: item.productKey,
          categoryName: item.menuCategory?.name ?? null,
          taxRateBp: r.taxRateBp,
          unitPrice: r.unitPrice,
          quantity: new Prisma.Decimal(qty),
          portionMilli: r.portionMilli ?? null,
          measuredKg: dto.measuredKg,
          total: amountOf(r.unitPrice, qty),
          note,
          configKey: r.configKey,
          addedByMembershipId: ctx.membershipId,
          addedByName: ctx.staffName,
          sortOrder: t.lines.length,
          // Kesintide verilen siparişin anı; `createdAt` taslak, günlük sınır ve raporlar için kayıt anı kalır.
          orderedAt,
          ...(listUnitPrice !== null ? { listUnitPrice, priceReason: 'Açık fiyat' } : {}),
        },
      });
      await this.createChildren(tx, ctx, t.id, line.id, item.menuCategory?.name ?? null, r.children, qty, t.lines.length + 1);
      // POS-4b: açık fiyatlı ürün önerilen fiyattan farklı fiyatla satıldıysa fiyat değişikliği kaydı ("Açık fiyat").
      if (listUnitPrice !== null && listUnitPrice !== r.unitPrice && !effects.returned) {
        await recordPriceChanges(tx, { accountId: ctx.accountId, businessId: ctx.businessId }, [
          { externalId: `pos-line:${line.id}:${dto.clientOpId}`, productName: line.name, productCode: line.code, category: line.categoryName, oldPrice: listUnitPrice, newPrice: r.unitPrice, reason: 'Açık fiyat', changedById: ctx.membershipId, changedByName: ctx.staffName, changedAt: new Date(), branchId: ctx.branchId },
        ]);
      }
      return { lineId: line.id, menuItemId: item.id, name: r.name, quantity: qty, unitPrice: r.unitPrice, ...(r.children.length ? { selection: selectionLog(r.children) } : {}), ...(note ? { note } : {}), ...(scopedNote.dropped.length ? { droppedNotes: scopedNote.dropped } : {}) };
    }
  }

  /** Menüde olmayan ürün (custom-item.ts). Her giriş ayrı kalemdir. */
  private async addCustomItem(tx: Tx, ctx: StaffCtx, t: TicketRow, dto: TicketCommandDto, enabled: boolean, orderedAt: Date | null): Promise<Record<string, unknown>> {
    // Kesintide satılan ürünün parası alınmıştır: satış anında açık olan ayar sonradan kapansa da işlenir.
    if (!enabled && !(orderedAt && (await customItemsWereOn(tx, ctx.terminalId, orderedAt)))) throw new ForbiddenException({ statusCode: 403, code: 'POS_CUSTOM_ITEM_OFF', message: tmsg('Menüde olmayan ürün satışı kapalı. Satış ekranı ayarlarından açılabilir.') });
    if (dto.menuItemId || dto.barcode || dto.options || dto.components || dto.units || dto.unitPrice !== undefined || dto.measuredKg != null) throw bad('POS_COMMAND_INVALID', tmsg('Menüde olmayan üründe yalnız ad, fiyat, KDV, adet ve not girilir.'));
    const { name, price, taxRateBp } = dto.customItem!;
    if (!(await knownTaxRate(tx, ctx.businessId, taxRateBp))) throw bad('POS_TAX_RATE_INVALID', tmsg('Bu KDV oranı işletmede tanımlı değil.'));
    const qty = dto.quantity ?? 1;
    if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', tmsg('Adet 0\'dan büyük olmalı (en çok 3 ondalık).'));
    if (qty > MAX_ENTRY) throw bad('POS_QUANTITY_INVALID', tmsg('Tek seferde en fazla {MAX_ENTRY} ürün girilebilir.', { MAX_ENTRY }));
    const note = dto.note?.trim() || null;
    const productKey = customItemKey(name);
    const line = await tx.posTicketLine.create({ data: {
      accountId: ctx.accountId, ticketId: t.id, name, productKey, categoryName: CUSTOM_CATEGORY, taxRateBp,
      unitPrice: price, quantity: new Prisma.Decimal(qty), total: amountOf(price, qty, { productKey }), note,
      addedByMembershipId: ctx.membershipId, addedByName: ctx.staffName, sortOrder: t.lines.length, orderedAt,
    } });
    return { lineId: line.id, lineIds: [line.id], menuItemId: null, custom: true, name, quantity: qty, unitPrice: price, ...(note ? { note } : {}) };
  }

  /** Talep denemesi de aynı kapıdan geçer. Onaysız biten deneme mutlaka geri alınır. */
  async preview(tx: Tx, ctx: StaffCtx, id: string, dto: TicketCommandDto) {
    const payment = dto.type === 'PAYMENT_VOID' || dto.type === 'PAYMENT_RETURN' || PAID_TICKET_COMMANDS.has(dto.type);
    if (payment && !canTakePayment((await this.settingsFor(tx, ctx)).role)) throw new ForbiddenException('Ödeme işlemi için kasa gerekir.');
    if ((!POS4_COMMANDS.has(dto.type) && !payment) || dto.approval || dto.offline || dto.staffPin || dto.loyaltyCode || dto.couponCode || dto.skipDeviceValidation != null) throw bad('POS_COMMAND_INVALID', tmsg('Bu işlem için uzaktan onay istenemez.'));
    try {
      await this.apply(tx, ctx, id, dto);
    } catch (err) {
      if (err instanceof ApprovalNeeded) {
        const body = err.getResponse() as { code: string; action: string; amount: number; summary: string; reasons: string[]; percent?: number };
        if (body.code === 'POS_APPROVAL_REQUIRED' || body.code === 'POS_NO_APPROVER') return { ...body, allows: err.allows, ownerDecides: err.ownerDecides };
      }
      throw err;
    }
    throw bad('POS_APPROVAL_UNNECESSARY', tmsg('Bu işlem onay gerektirmiyor.'));
  }

  async applyRequest(tx: Tx, ctx: StaffCtx, id: string, dto: TicketCommandDto, approver: NonNullable<OpsEnv['approver']>) {
    const after = emptyAfter();
    const r = await this.apply(tx, ctx, id, dto, approver, after);
    if (r.duplicate) throw new ConflictException({ code: 'targets_changed' });
    onCommit(() => {
      this.announce(ctx, r);
      for (const o of r.others ?? []) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: o.id, tableId: o.tableId, version: o.version });
      if (r.floor) this.events.publish(ctx.branchId, { type: 'floor' });
    });
    // Cihaz işi yalnız başarılı veritabanı işleminden sonra başlatılır.
    if (after.voids.length || after.refunds.length) return () => this.afterCommand(ctx, id, after, r);
    return null;
  }

  /** Dış programın komutu: isteğin kaydıyla aynı işlemde yazılır. Cihaz çağrısı isteyen komut buradan geçmez. */
  async commandIn(tx: Tx, ctx: StaffCtx, id: string, dto: TicketCommandDto): Promise<TicketView> {
    const after = emptyAfter();
    const r = await this.apply(tx, ctx, id, dto, null, after);
    if (after.charges.length || after.voids.length || after.refunds.length) throw new ConflictException('Bu işlem kasadaki cihazdan yapılmalı.');
    onCommit(() => {
      this.announce(ctx, r);
      if (r.floor) this.events.publish(ctx.branchId, { type: 'floor' });
    });
    return r.ticket;
  }

  private async apply(
    tx: Tx,
    ctx: StaffCtx,
    id: string,
    dto: TicketCommandDto,
    approver: OpsEnv['approver'] = null,
    after: AfterOps = emptyAfter(),
    proof: PaymentProof = {},
    relayedAt: Date | null = null,
    couponLocked: Error | null = null,
    appRefund: AppRefund | null = null,
  ): Promise<{ ticket: TicketView; duplicate: boolean; addedLineIds?: string[]; menuChanged?: boolean; others?: { id: string; tableId: string | null; version: number }[]; floor?: boolean; eventId?: string; result?: Record<string, unknown>; undo?: UndoOffer }> {
    // Satır kilidi: aynı adisyona gelen eşzamanlı komutlar sırayla işlenir. İki adisyonu değiştiren
    // komutta iki satır kimlik sırasıyla kilitlenir (karşılıklı birleştirmede kilitlenme olmasın).
    // POS-4b: taşıma geri almada öbür adisyon olay kaydından bulunur.
    // Masaya ürün taşımada hedef, masadaki açık adisyondur: satırı masa kilidinden önce alınır.
    const peer = TWO_TICKET_COMMANDS.has(dto.type) ? (dto.targetTicketId ?? (dto.type === 'UNDO_MOVE' ? await undoPeer(tx, id, dto.eventId) : dto.type === 'MOVE_LINES' ? await tablePeer(tx, ctx, id, dto.tableId) : null)) : null;
    if (peer && peer !== id) {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id IN (${id}::uuid, ${peer}::uuid) ORDER BY id FOR UPDATE`);
    }
    await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`);
    if (dto.type === 'PAY') {
      await lockPayChain(tx, ctx.accountId, dto.clientOpId);
      // Kapatma ucu kimliğin ödeme olduğunu bilemez: aynı kilit ve aynı ret burada da geçer.
      await lockOperation(tx, ctx.accountId, dto.clientOpId);
    }
    // Beklediğimiz komut aynı işlem olabilir. Kilidi aldıktan sonra kontrol et
    // ki tekrar, sürüm çakışmasına düşmeden kayıtlı kalem kimliklerini alsın.
    const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: dto.clientOpId } }, select: { ticketId: true, type: true, payload: true } });
    if (seen) {
      assertSameOperation(seen, dto.type, id);
      const ticket = ticketView(await this.load(tx, ctx, seen.ticketId));
      const payload = seen.payload as { refundId?: string; paymentId?: string; device?: boolean } | null;
      const attempt = (seen.type === 'REFUND' || seen.type === 'PAYMENT_RETURN') && ticket.refundAttempts.find(row => row.id === payload?.refundId);
      if (attempt) {
        throw new ConflictException({
          statusCode: 409, code: attempt.status === 'PENDING' ? 'POS_REFUND_PENDING' : 'POS_REFUND_FAILED',
          message: attempt.status === 'PENDING' ? 'Cihaz iadesi henüz tamamlanmadı.' : 'Cihaz iadeyi reddetti.', ticket,
        });
      }
      if (seen.type === 'PAYMENT_VOID' && payload?.device) {
        const payment = ticket.payments.find(p => p.id === payload.paymentId);
        if (payment?.status === 'PENDING_DEVICE_VOID' || payment?.status === 'SUCCESS') {
          const pending = payment.status === 'PENDING_DEVICE_VOID';
          throw new ConflictException({
            statusCode: 409, code: pending ? 'PAYMENT_VOID_PENDING' : 'PAYMENT_VOID_FAILED',
            message: pending ? 'Cihaz ödeme iptalini henüz doğrulamadı.' : 'Ödeme cihazda iptal edilemedi.', ticket,
          });
        }
      }
      return { ticket, duplicate: true, ...addedLines(seen), ...droppedNotesOf(seen.payload) };
    }
    if (dto.type === 'PAY') await assertOperationOpen(tx, ctx.accountId, dto.clientOpId);
    if (dto.type === 'PAY' && (await inDeviceDiff(tx, ctx, dto, relayMarkStorage.getStore()?.clientOpId === dto.clientOpId))) throw paidIntoDiff();
    let t = await this.load(tx, ctx, id);
    // Paket durumunu, tutarını ve kurye hesabını yalnız paket komutu birlikte değiştirebilir.
    if (t.channel && t.channel !== 'QR_ORDER' || (TWO_TICKET_COMMANDS.has(dto.type) && dto.targetTicketId &&
        await tx.posDelivery.findFirst({ where: { branchId: ctx.branchId, ticketId: dto.targetTicketId } }))) {
      throw new ConflictException('Bu adisyonu paket panosundan yönetin.');
    }
    if (t.version !== dto.version) {
      throw new ConflictException({ statusCode: 409, code: 'TICKET_VERSION', message: 'Adisyon başka bir işlemle değişti; güncel hali yüklendi.', ticket: ticketView(t) });
    }
    // POS-5: ödenmiş adisyonda yalnız yeniden açma, iade ve ödeme düzeltme.
    if (t.status !== 'OPEN' && !(t.status === 'PAID' && PAID_TICKET_COMMANDS.has(dto.type))) throw closedError(t);
    const now = new Date();
    // POS-3: başka personelin etkin kirası varsa değiştirilemez; değilse kira bu terminale alınır/yenilenir.
    // POS-5: panel (terminalsiz bağlam) kirayı denetlemez ve almaz; kapanmış adisyonda kira yoktur.
    const editable = t.status === 'OPEN' || dto.type === 'REOPEN';
    const held = lockView(t, now.getTime());
    // Kesintide alınmış ödeme (ana kasanın taşıdığı ya da kasanın kendi kuyruğundaki) hiçbir kiraya takılmaz ve
    // ekrandaki kişinin kirasını almaz: para alınmıştır, tutarı `expectedRemaining` denetler.
    const relay = this.relayedBy();
    const taken = dto.type === 'PAY' && (!!relay || (!!dto.offline && dto.expectedRemaining !== undefined));
    const ordered = !!held && (taken || (!!relay && held.terminalId === relay));
    if (ctx.terminalId && editable && held && held.membershipId !== ctx.membershipId && !ordered) throw lockedError(t, held);
    const cfg = await this.settingsFor(tx, ctx, t.revenueCenterId);
    if (!canSell(cfg.role)) throw roleError(cfg.role, 'satış yapamaz');
    // Kesintide yapılan komutun kendi anı: yeni kalemin sipariş anı ve kampanya hesabı (§25). Çevrimdışı satışı
    // kapalı kasanın ve kuyruğa hiç girmeyen komutların (kampanya seçme, birleştirme, fiyat değiştirme…) beyanı okunmaz.
    const at = cfg.offline?.enabled && (!POS4_COMMANDS.has(dto.type) || OFFLINE_AMOUNT_COMMANDS.has(dto.type) || dto.type === 'MOVE_TABLE') ? offlineCommandAt(dto, now, t, relayedAt) : null;
    // Kesintide azaltılan ya da silinen kalem: kira kesintide dolsa ya da öteki kasa araya girse de, kayda geçmemiş
    // ve aynı kişinin eklediği kalem taslak kalır. Yoksa kasanın gösterdiği tutarla alınan nakit takılırdı (§25).
    const draft = (l: LineRow) => isDraft(l, t, ctx.membershipId) || (!!at && !l.sentAt && l.addedByMembershipId === ctx.membershipId);
    // Kira sahibinin, taşınan işlemden sonra yazdığı taslaklar: işlemi yapan onları görmedi; ne ürünü onlarla
    // birleşir ne de "mutfağa gönder"i onları gönderir.
    const unseen = new Set(relay && held && held.membershipId !== ctx.membershipId
      ? t.lines.filter((l) => !l.parentLineId && !l.removedAt && !l.sentAt && l.addedByMembershipId === held.membershipId && (l.orderedAt ?? l.createdAt) > (relayedAt ?? now)).map((l) => l.id)
      : []);
    if (at && dto.type === 'PAY') t = await this.withoutLimited(tx, ctx, t, dto, at);
    if (approver?.request && POS5_COMMANDS.has(dto.type) && !canTakePayment(cfg.role)) throw roleError(cfg.role, 'ödeme alamaz');
    let payload: Record<string, unknown> = {};
    const active = t.lines.filter((l) => !l.removedAt);
    const live = active;
    const top = active.filter((l) => !l.parentLineId);
    const effects = { menu: false, floor: false, others: [] as { id: string; tableId: string | null; version: number }[] };
    const ticketData: Prisma.PosTicketUncheckedUpdateInput = ctx.terminalId && !relay && !(taken && held && held.membershipId !== ctx.membershipId) && editable && dto.type !== 'SET_WAITER_HANDOVER' ? { ...this.lease(ctx, now), ...(held && held.terminalId === ctx.terminalId ? {} : { lockSince: now }) } : {};
    const event: { amount: number | null; approvalId: string | null } = { amount: null, approvalId: null };
    let bulk: NonNullable<OpsEnv['extra']> = [];
    // POS-4: işlemler ayrı dosyada (ticket-ops.ts).
    if (dto.offlineAmount !== undefined) {
      if (!dto.offline || !OFFLINE_AMOUNT_COMMANDS.has(dto.type)) throw bad('POS_COMMAND_INVALID', tmsg('Ekrandaki tutar yalnız kesintide yapılan indirim, ikram, iptal ve zayide gönderilir.'));
      if (!cfg.offline?.allowOps) throw new ForbiddenException({ statusCode: 403, code: 'POS_OFFLINE_OPS_DISABLED', message: tmsg('Bu işletmede kesintide indirim, ikram ve iptal kapalı.') });
    }
    if (POS4_COMMANDS.has(dto.type)) {
      const env: OpsEnv = { tx, ctx, currency: await saleCurrencyOf(tx, t), t, dto, now, at, settings: cfg.settings, live: [...live], top: [...top], ticketData, effects, approver, event, host: this.host, couponLocked, peer };
      payload = await runOp(env);
      bulk = env.extra ?? [];
    }
    // POS-5: ödeme komutları ayrı dosyada (payments.ts).
    const settles = dto.type === 'PAY' || dto.type === 'CLOSE' || dto.type === 'PAYMENT_RESTORE';
    if (settles) captureKitchenDrafts(tx, t);
    // Kesintide alınmış para bu yüzden geri çevrilmez; misafirin ve panelin ödemesi de sormaz.
    if (dto.type === 'PAY' && ctx.terminalId && !dto.offline && !t.typeName && !orderTypeExempt(t) && cfg.settings.orderTypeRequired && cfg.settings.orderTypes.length) {
      throw bad('POS_ORDER_TYPE_REQUIRED', tmsg('Ödemeden önce sipariş türünü seçin.'));
    }
    if (dto.type === 'PAY' && ctx.terminalId && !dto.offline && !t.boardingPass && !orderTypeExempt(t) && cfg.settings.boardingPass === 'REQUIRED') {
      throw bad('POS_BOARDING_PASS_REQUIRED', tmsg('Ödemeden önce biniş kartını okutun ya da uçuş numarasını yazın.'));
    }
    if (POS5_COMMANDS.has(dto.type)) {
      // Hak, sadakat ve kasa kayıtlarından önce kilitlenir; ters sıra iki ödemeyi birbirine kilitlerdi.
      if (settles && !holdsPromoRight(t, t.payments)) await claimPromoRights(tx, t);
      if ((t.status === 'OPEN' || PAID_TICKET_COMMANDS.has(dto.type)) && t.refunds.some(refundInProgress)) {
        throw new ConflictException({
          statusCode: 409, code: 'POS_REFUND_PENDING',
          message: 'Bu adisyon için bekleyen cihaz iadesi sonuçlandırılmalı.', ticket: ticketView(t),
        });
      }
      const env: PayEnv = { tx, ctx, currency: await saleCurrencyOf(tx, t), t, dto, now, settings: cfg.settings, live: [...live], top: [...top], ticketData, effects, approver, event, host: this.host, role: cfg.role, cardLaterAllowed: !!cfg.offline?.enabled && cfg.offline.cardLater, terminal: this.terminal, notifications: this.notifications, after, proof, appRefund, taken };
      payload = await runPayment(env);
    }
    // POS-6: mutfak komutları (gönder, marş, yeniden gönder, hesap fişi) ayrı dosyada.
    if (KITCHEN_COMMANDS.has(dto.type)) {
      const picked = dto.lineIds?.length ? new Set(dto.lineIds) : null;
      const wanted = relay && dto.type === 'SEND' ? top.filter((l) => (picked ? picked.has(l.id) : !unseen.has(l.id))) : [];
      const waiting = wanted.filter((l) => !l.sentAt);
      // Taşınan "gönder"in ürünleri bu arada mutfağa gitmiş (ör. kira sahibi adisyonu bırakınca): iş yapılmıştır.
      // Hata, arkasındaki ödemeyi de bekletirdi.
      if (wanted.length && !waiting.length && (!picked || wanted.length === picked.size)) payload = { lineIds: [], sent: 0, held: 0, alreadySent: true };
      else {
        const seen = unseen.size && !picked && waiting.length ? { ...dto, lineIds: waiting.map((l) => l.id) } : dto;
        payload = await runKitchenCommand({ tx, ctx, ticket: t, dto: seen as unknown as Record<string, unknown> & { type: string; clientOpId: string }, now, ticketData: ticketData as Record<string, unknown> });
      }
    }

    switch (dto.type) {
      case 'ADD_ITEM': {
        if (dto.customItem) {
          payload = await this.addCustomItem(tx, ctx, t, dto, cfg.settings.customItems, at);
          Object.assign(ticketData, { lastOrderAt: now, billRequestedAt: null, payingAt: null });
          break;
        }
        const seenBy = (row: TicketRow): TicketRow => (unseen.size ? { ...row, lines: row.lines.map((l) => (unseen.has(l.id) ? { ...l, sentAt: now } : l)) } : row);
        // POS-2b: "seçenekleri adet boyunca dağıt" — her adet kendi seçimiyle (aynı seçimler tek kalemde birleşir).
        const units = dto.units?.length ? dto.units : null;
        if (units && dto.quantity !== undefined && dto.quantity !== units.length) throw bad('POS_QUANTITY_INVALID', tmsg('Adet, adet adet seçim sayısına eşit olmalı.'));
        if (!units) {
          payload = await this.addItem(tx, ctx, seenBy(t), dto, effects, undefined, false, true, at);
          // POS-10a: eklenen/birleşen üst kalemler (istemcinin geçici kalem kimliklerini eşlemesi için).
          payload.lineIds = [payload.lineId];
          Object.assign(ticketData, { lastOrderAt: now, billRequestedAt: null, payingAt: null });
          break;
        }
        const logs: Record<string, unknown>[] = [];
        for (const [k, u] of units.entries()) {
          const cur = k === 0 ? t : await this.load(tx, ctx, t.id);
          logs.push(await this.addItem(tx, ctx, seenBy(cur), { ...dto, quantity: 1, options: u.options, components: u.components, note: u.note, units: undefined }, effects, undefined, false, true, at, logs));
        }
        Object.assign(ticketData, { lastOrderAt: now, billRequestedAt: null, payingAt: null });
        payload = { menuItemId: dto.menuItemId ?? null, quantity: units.length, units: logs, lineIds: [...new Set(logs.map((l) => l.lineId as string))] };
        break;
      }
      case 'UPDATE_LINE': {
        const line = this.topLine(top, live, dto.lineId);
        if (!draft(line) && (dto.quantity === undefined || dto.quantity < Number(line.quantity) || dto.options || dto.components)) throw sentError(line);
        if (!line.menuItemId) throw bad('POS_COMMAND_INVALID', tmsg('Bu kalemin seçimi değiştirilemez.'));
        paidGuard(line, Number(line.quantity));
        const qty = dto.quantity ?? Number(line.quantity);
        if (line.packageGrantId && (qty !== Number(line.quantity) || dto.options || dto.components)) throw packageLineError(line.name);
        if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', tmsg('Adet 0\'dan büyük olmalı (en çok 3 ondalık).'));
        await checkChangedQuantity(tx, ctx, line.menuItemId, qty);
        const parts = live.filter((l) => l.parentLineId === line.id).map((l) => l.menuItemId);
        if (qty > Number(line.quantity)) await assertSaleWindowOf(tx, ctx, [line.menuItemId, ...(draft(line) ? [] : parts)], at ?? now);
        const lineScope = dto.note === undefined ? { note: line.note, dropped: [] as string[] } : await this.scopeNote(tx, ctx, line.menuItemId, dto.note?.trim() || null);
        const note = lineScope.note;
        // An already sent line can only change quantity or note here. Keep its price (the ticket
        // may have moved to an area with another price list), selection, courses and kitchen identity.
        if (!draft(line)) {
          if (qty !== Number(line.quantity)) {
            await this.consume(tx, ctx, line.menuItemId, line.name, qty - Number(line.quantity), effects, line.createdAt);
            await this.setLineQuantity(tx, line, live, qty);
          }
          if (note !== line.note) await tx.posTicketLine.update({ where: { id: line.id }, data: { note } });
          payload = { lineId: line.id, name: line.name, from: { name: line.name, quantity: Number(line.quantity) }, quantity: qty, note, ...(lineScope.dropped.length ? { droppedNotes: lineScope.dropped } : {}) };
          break;
        }
        // Seçim gönderilmediyse ya da aynıysa fiyat da kalemdeki gibi kalır: not yazmak ya da adet değiştirmek fiyatı değiştirmez.
        const picked = dto.options || dto.components ? await this.resolve(tx, ctx, line.menuItemId, dto, null, t.orderType, pricePlace(ctx, t, dto, at), false, t.revenueCenterId) : null;
        if (!picked || (picked.configKey ?? null) === (line.configKey ?? null)) {
          if (qty > Number(line.quantity)) await assertSaleWindowOf(tx, ctx, parts, at ?? now);
          await this.consume(tx, ctx, line.menuItemId, line.name, qty - Number(line.quantity), effects, line.createdAt);
          if (qty !== Number(line.quantity)) await this.setLineQuantity(tx, line, live, qty);
          await tx.posTicketLine.update({ where: { id: line.id }, data: { note } });
          payload = { lineId: line.id, name: line.name, from: { name: line.name, quantity: Number(line.quantity) }, quantity: qty, note, ...(lineScope.dropped.length ? { droppedNotes: lineScope.dropped } : {}) };
          break;
        }
        const r = picked;
        // Adet artmadıkça yalnız yeni seçilen bileşenin saati aranır.
        await assertSaleWindowOf(tx, ctx, r.children.map((c) => c.menuItemId).filter((id) => qty > Number(line.quantity) || !parts.includes(id ?? null)), at ?? now);
        await this.consume(tx, ctx, line.menuItemId, line.name, qty - Number(line.quantity), effects, line.createdAt);
        await this.removeDescendants(tx, line.id, live, now, ctx.staffName);
        await tx.posTicketLine.update({ where: { id: line.id }, data: { name: r.name, unitPrice: r.unitPrice, quantity: new Prisma.Decimal(qty), total: amountOf(r.unitPrice, qty), portionMilli: r.portionMilli ?? null, taxRateBp: r.taxRateBp, configKey: r.configKey, note } });
        await this.createChildren(tx, ctx, t.id, line.id, line.categoryName, r.children, qty, t.lines.length);
        payload = { lineId: line.id, name: r.name, from: { name: line.name, quantity: Number(line.quantity) }, quantity: qty, ...(r.children.length ? { selection: selectionLog(r.children) } : {}), note, ...(lineScope.dropped.length ? { droppedNotes: lineScope.dropped } : {}) };
        break;
      }
      case 'SET_NOTE': {
        const line = this.topLine(top, live, dto.lineId);
        const { note, dropped } = await this.scopeNote(tx, ctx, line.menuItemId, dto.note?.trim() || null);
        await tx.posTicketLine.update({ where: { id: line.id }, data: { note } });
        payload = { lineId: line.id, name: line.name, from: line.note, note, ...(dropped.length ? { droppedNotes: dropped } : {}) };
        break;
      }
      case 'SET_QUANTITY': {
        const line = this.topLine(top, live, dto.lineId);
        const qty = dto.quantity;
        if (line.packageGrantId && qty !== 0) throw packageLineError(line.name);
        // POS-4: kayda geçmiş kalemin adedi düşürülemez; iptal ya da zayi ile çıkar.
        if (qty !== undefined && qty < Number(line.quantity) && !draft(line)) throw sentError(line);
        // POS-5: ödenmiş adet düşürülemez.
        if (qty !== undefined && qty < Number(line.quantity)) paidGuard(line, Number(line.quantity) - qty);
        if (line.menuItemId && qty !== undefined) await this.consume(tx, ctx, line.menuItemId, line.name, qty - Number(line.quantity), effects, line.createdAt);
        if (qty === 0) {
          await this.removeDescendants(tx, line.id, live, now, ctx.staffName);
          await tx.posTicketLine.update({ where: { id: line.id }, data: { removedAt: now, removedByName: ctx.staffName } });
          payload = { lineId: line.id, name: line.name, from: Number(line.quantity), to: 0 };
          break;
        }
        if (!isValidQuantity(qty)) throw bad('POS_QUANTITY_INVALID', tmsg('Adet 0\'dan büyük olmalı (en çok 3 ondalık).'));
        await checkChangedQuantity(tx, ctx, line.menuItemId, qty);
        if (qty > Number(line.quantity)) await assertSaleWindowOf(tx, ctx, [line.menuItemId, ...live.filter((l) => l.parentLineId === line.id).map((l) => l.menuItemId)], at ?? now);
        if (dto.measuredKg != null) {
          const product = line.menuItemId && await tx.posMenuItem.findFirst({
            where: { id: line.menuItemId, accountId: ctx.accountId, businessId: ctx.businessId, saleUnit: 'KG' }, select: { id: true },
          });
          if (!product || !matchingWeight(dto.measuredKg, qty)) throw bad('POS_QUANTITY_INVALID', tmsg('Ölçüm satış miktarıyla uyuşmuyor.'));
        }
        await this.setLineQuantity(tx, line, live, qty, dto.measuredKg);
        payload = { lineId: line.id, name: line.name, from: Number(line.quantity), to: qty };
        break;
      }
      case 'REMOVE_LINE': {
        const line = this.topLine(top, live, dto.lineId);
        if (!draft(line)) throw sentError(line);
        paidGuard(line, Number(line.quantity));
        if (line.menuItemId) await this.consume(tx, ctx, line.menuItemId, line.name, -Number(line.quantity), effects);
        const childIds = await this.removeDescendants(tx, line.id, live, now, ctx.staffName);
        await tx.posTicketLine.update({ where: { id: line.id }, data: { removedAt: now, removedByName: ctx.staffName, removedByMembershipId: ctx.membershipId, removeKind: 'DRAFT' } });
        // POS-4b: geri alma (UNDO_REMOVE) için çıkarılan satırlar.
        payload = { lineId: line.id, name: line.name, quantity: Number(line.quantity), total: line.total, rowIds: [line.id, ...childIds], ...discountTotalsOf(live) };
        break;
      }
      case 'SET_CUSTOMER': {
        if (t.payments.some((p) => p.kind === 'LOYALTY' && p.status === 'SUCCESS')) {
          throw new ConflictException('Üyeyi değiştirmeden önce sadakat ödemesini kaldırın.');
        }
        const raw = dto.customer?.trim() || null;
        if (!raw) {
          if (livePayments(t).length) await assertPromoCustomerFree(tx, t);
          ticketData.customerRef = null;
          ticketData.customerLabel = null;
          ticketData.customerErasedAt = null;
          payload = { cleared: true };
          break;
        }
        const ref = customerRefOf(raw);
        if (!ref) throw bad('POS_CUSTOMER_INVALID', tmsg('Cep telefonu (05xx) ya da sadakat kart kodu girin.'));
        const held = await holdMember(tx, ctx.businessId, { ref });
        // Silinmiş üyenin kartı (geç gelen çevrimdışı komut): kimliği yazılmaz, silinirken bu adisyondaysa durum değişmez.
        if (held?.deletedAt) {
          payload = { member: false, erased: true };
          if (t.customerErasedAt || !t.customerRef) break;
          if (livePayments(t).length) await assertPromoCustomerFree(tx, t);
          Object.assign(ticketData, { customerRef: null, customerLabel: null });
          break;
        }
        const member = held && await tx.loyaltyMember.findFirst({ where: { id: held.id, archivedAt: null }, select: { name: true } });
        if (ref !== t.customerRef && livePayments(t).length) await assertPromoCustomerFree(tx, t);
        const mask = maskCustomer(raw)!;
        ticketData.customerRef = ref;
        ticketData.customerErasedAt = null;
        ticketData.customerLabel = member ? `${shortName(member.name)} · ${mask}` : mask;
        payload = { member: !!member, label: ticketData.customerLabel };
        break;
      }
      case 'DISCARD': {
        if (top.length) throw bad('POS_TICKET_NOT_EMPTY', tmsg('Adisyonda ürün var; önce ürünleri çıkarın.'));
        Object.assign(ticketData, { status: 'CANCELLED', closedAt: now, closedByName: ctx.staffName, ...NO_LOCK });
        break;
      }
      // ---- POS-3 ----
      case 'SET_INFO': {
        const from = { guestCount: t.guestCount, customerName: t.customerName, ...(dto.typeName !== undefined ? { typeName: t.typeName } : {}), ...(dto.boardingPass !== undefined ? { boardingPass: t.boardingPass } : {}) };
        if (dto.guests) {
          const guests = readGuests(dto.guests, dto.guestCount);
          Object.assign(ticketData, { guestCount: guests.count, guestMix: { ...guests.mix } });
        } else if (dto.guestCount !== undefined) {
          if (dto.guestCount === null && t.tableId && cfg.settings.guestCountRequired) throw bad('POS_GUEST_COUNT_REQUIRED', tmsg('Kişi sayısı zorunlu.'));
          ticketData.guestCount = dto.guestCount;
          if (dto.guestCount !== t.guestCount) ticketData.guestMix = Prisma.DbNull;
        }
        if (dto.customerName !== undefined) {
          const name = dto.customerName?.trim() || null;
          // Aynı adı yeniden gönderen ya da adı silen kayıt, isme açma kapalıyken de geçer.
          if (name && name !== t.customerName && !t.tableId && t.orderType === 'TAKEAWAY' && t.waiterMembershipId) assertNamed(cfg, dto);
          ticketData.customerName = name;
        }
        if (dto.typeName !== undefined) ticketData.typeName = orderTypeName(dto, cfg.settings.orderTypes);
        if (dto.boardingPass !== undefined) ticketData.boardingPass = dto.boardingPass ? { ...dto.boardingPass } : Prisma.DbNull;
        if (dto.guestCount === undefined && !dto.guests && dto.customerName === undefined && dto.typeName === undefined && dto.boardingPass === undefined) throw bad('POS_COMMAND_INVALID', tmsg('Kişi sayısı ya da müşteri adı girin.'));
        payload = { from, to: { guestCount: ticketData.guestCount ?? from.guestCount, customerName: ticketData.customerName === undefined ? from.customerName : ticketData.customerName, ...(dto.guests ? { guests: { ...dto.guests } } : {}), ...(dto.typeName !== undefined ? { typeName: ticketData.typeName } : {}), ...(dto.boardingPass !== undefined ? { boardingPass: dto.boardingPass && { ...dto.boardingPass } } : {}) } };
        break;
      }
      case 'SET_WAITER_HANDOVER':
      case 'SET_WAITER': {
        if (dto.type === 'SET_WAITER_HANDOVER') {
          if (!ctx.access.coversBranch('POS_ASSIGN_WAITER', { id: ctx.branchId, businessId: ctx.businessId })) throw new ForbiddenException({ code: 'POS_ASSIGN_NOT_ALLOWED', message: 'Toplu devir yetkiniz yok.' });
          if (held) throw lockedError(t, held);
          if (t.payingAt || t.payments.some(p => p.status === 'PENDING' || p.status === 'PENDING_DEVICE_VOID') || t.refunds.some(refundInProgress)) {
            throw new ConflictException({ code: 'PAYMENT_PENDING', message: 'Ödeme veya iade işlemi süren adisyon devredilemez.' });
          }
        }
        if (!dto.membershipId) throw bad('POS_COMMAND_INVALID', tmsg('Personeli seçin.'));
        if (dto.membershipId !== ctx.membershipId && !ctx.access.coversBranch('POS_ASSIGN_WAITER', { id: ctx.branchId, businessId: ctx.businessId })) {
          throw new ForbiddenException({ statusCode: 403, code: 'POS_ASSIGN_NOT_ALLOWED', message: 'Masayı başka personele atama yetkiniz yok.' });
        }
        const [m] = await membersWithAccess(tx, ctx.accountId, { ids: [dto.membershipId] });
        if (!m || !m.access.coversBranch('POS_SELL', { id: ctx.branchId, businessId: ctx.businessId })) throw bad('POS_WAITER_INVALID', tmsg('Bu kişi bu şubede satış yapamaz.'));
        Object.assign(ticketData, { waiterMembershipId: m.membershipId, waiterName: m.fullName });
        payload = { from: { membershipId: t.waiterMembershipId, name: t.waiterName }, to: { membershipId: m.membershipId, name: m.fullName } };
        break;
      }
      // ---- POS-4 ----
      case 'SET_TICKET_NOTE': {
        const note = dto.ticketNote?.trim() || null;
        ticketData.ticketNote = note;
        payload = { from: t.ticketNote, note };
        break;
      }
      case 'SET_STAGE': {
        const stage = dto.stage;
        if (!stage) throw bad('POS_COMMAND_INVALID', tmsg('Durumu seçin.'));
        if (stage !== 'ORDERING' && !top.length) throw bad('POS_TICKET_EMPTY', tmsg('Adisyonda ürün yok.'));
        if (stage === 'PAYING' && !canTakePayment(cfg.role)) throw roleError(cfg.role, 'ödeme alamaz');
        Object.assign(ticketData, stage === 'ORDERING' ? { billRequestedAt: null, payingAt: null } : stage === 'BILL' ? { billRequestedAt: t.billRequestedAt ?? now, payingAt: null } : { payingAt: now });
        payload = { stage };
        break;
      }
    }

    if (approver?.request && event.approvalId !== approver.request.id) throw new ConflictException({ code: 'targets_changed' });
    const eventInfo: EventInfo = { clientOpId: dto.clientOpId, type: dto.type, payload, amount: event.amount, approvalId: event.approvalId, offline: !!dto.offline, clientAt: clientTime(dto.clientAt, now.getTime()), at };
    const done = after.refunds.length
      ? await this.commitRefundProgress(tx, ctx, t, eventInfo)
      : await this.commit(tx, ctx, t, ticketData, eventInfo);
    // Toplu işlem: öbür kalemlerin olayları aynı sürüm ve onayla, ilk olaya bağlı yazılır.
    for (const x of bulk) await this.writeTicketEvent(tx, ctx, t.id, done.version, { ...eventInfo, clientOpId: null, payload: { ...x.payload, bulkOf: done.eventId }, amount: x.amount });
    if (bulk.length && payload.lineId) payload = { ...payload, lineIds: [payload.lineId, ...bulk.map((x) => x.payload.lineId)] };
    // POS-6: mutfak kaydı ve fişler aynı işlemde (gönderim, iptal, taşıma, kapanış).
    await runKitchenHook({ tx, ctx, ticketId: t.id, type: dto.type, payload, before: { tableId: t.tableId, tableName: t.table?.name ?? null, status: t.status, number: t.number }, dto: dto as unknown as Record<string, unknown> });
    // İstek yoldayken oturum bittiyse komut uygulanır, kira komuttan önceki haline döner.
    if (ticketData.lockExpiresAt && (await sessionEnded(tx, ctx))) {
      const { lockMembershipId, lockName, lockTerminalId, lockTerminalName, lockSince, lockExpiresAt } = t;
      await tx.posTicket.update({ where: { id: t.id }, data: { lockMembershipId, lockName, lockTerminalId, lockTerminalName, lockSince, lockExpiresAt } });
    }
    const ticket = ticketView(await this.load(tx, ctx, t.id));
    return { ticket, duplicate: false, ...addedLines({ type: dto.type, payload }), menuChanged: effects.menu, others: effects.others, floor: effects.floor, eventId: done.eventId, result: eventPayloadFor(dto.type, payload, seesCost(ctx.access, [{ id: ctx.branchId, businessId: ctx.businessId }])), ...undoOffer(dto.type, payload, done.eventId, t.id, now), ...droppedNotesOf(payload) };
  }

  /** `ticket-ops` için yardımcılar. */
  private readonly host: OpsHost = {
    load: (tx, ctx, id) => this.load(tx, ctx, id),
    setLineQuantity: (tx, line, live, qty) => this.setLineQuantity(tx, line, live, qty),
    consume: async (tx, ctx, menuItemId, name, delta, effects) => { await this.consume(tx, ctx, menuItemId, name, delta, effects); },
    commitOther: async (tx, ctx, ticketId, data, ev) => {
      const o = await this.load(tx, ctx, ticketId);
      const { version } = await this.commit(tx, ctx, o, data, ev);
      return { id: o.id, tableId: data.tableId !== undefined ? (data.tableId as string | null) : o.tableId, version };
    },
    createTableTicket: (tx, ctx, tableId) => this.createTableTicket(tx, ctx, tableId),
    lockedError: (t, held) => lockedError(t as TicketRow, held),
  };

  private async writeTicketEvent(tx: Tx, ctx: StaffCtx, ticketId: string, version: number, ev: EventInfo) {
    return tx.posTicketEvent.create({
      data: {
        accountId: ctx.accountId,
        ticketId,
        clientOpId: ev.clientOpId,
        type: ev.type,
        payload: ev.payload as Prisma.InputJsonValue,
        versionAfter: version,
        terminalId: ctx.terminalId,
        membershipId: ctx.membershipId,
        actorName: ctx.staffName,
        amount: ev.amount ?? null,
        approvalId: ev.approvalId ?? null,
        offline: ev.offline ?? false,
        clientAt: ev.clientAt ?? null,
      },
    });
  }

  /** Cihaz iadesinin ara durumunda satış toplamı ve mali iş günü değişmez. */
  private async commitRefundProgress(tx: Tx, ctx: StaffCtx, t: TicketRow, ev: EventInfo) {
    const version = t.version + 1;
    await tx.posTicket.update({ where: { id: t.id }, data: { version } });
    const event = await this.writeTicketEvent(tx, ctx, t.id, version, ev);
    return { version, eventId: event.id };
  }

  /**
   * Adisyonu kaydeder: toplamlar (fiyatlama), sürüm, olay günlüğü ve satış
   * kaydı. Komutun adisyonu da, birleştirme/taşıma hedefi de buradan geçer.
   */
  private async commit(tx: Tx, ctx: StaffCtx, t: TicketRow, ticketData: Prisma.PosTicketUncheckedUpdateInput, ev: EventInfo, promoLost = false, mirror: Mirror = 'NOW', customerOnly = false): Promise<{ version: number; eventId: string }> {
    const pick = <K extends keyof TicketRow>(k: K): TicketRow[K] => ((ticketData as Record<string, unknown>)[k as string] !== undefined ? (ticketData as Record<string, unknown>)[k as string] : t[k]) as TicketRow[K];
    // POS-4: açık adisyonda otomatik promosyonlar yeniden değerlendirilir (ödeme/iptal anında donar).
    // POS-5: ilk ödemeden sonra da donar (ödenen tutar promosyon değişimiyle tutarsızlaşmasın).
    const paidRows = await tx.posTicketPayment.findMany({ where: { ticketId: t.id }, orderBy: { createdAt: 'asc' } });
    const paidSums = paymentSums(paidRows);
    // Kapanmış adisyonun tek adımda iptalinde donuk kalır: süresi dolan kampanya satılan tutarı değiştirmez.
    if (pick('status') === 'OPEN' && !livePayments({ payments: paidRows }).length && !ctx.cancelling) await this.evaluatePromotions(tx, ctx, t, ev.at ?? null, ticketData, { orderType: pick('orderType'), customerRef: pick('customerRef'), customerErasedAt: pick('customerErasedAt'), customerId: ev.customerId, selectedPromoIds: pick('selectedPromoIds') });
    // Hakkı biten kampanya, ödemesi duran (yeniden açılmış) adisyonda da düşer; öteki indirimler donuk kalır.
    else if (promoLost) await this.evaluatePromotions(tx, ctx, t, t.promoAt, ticketData, t, true);
    // Ödeme alan ya da kapanan adisyon kampanya hakkını burada kesin alır.
    else if (!holdsPromoRight(t, t.payments) && holdsPromoRight({ status: pick('status'), channel: t.channel, reopenedAt: pick('reopenedAt') }, paidRows)) {
      await claimPromoRights(tx, { id: t.id, businessId: t.businessId, promoNotes: pick('promoNotes'), customerRef: pick('customerRef'), customerErasedAt: pick('customerErasedAt') });
    }
    const lines = await tx.posTicketLine.findMany({ where: { ticketId: t.id }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    const after = lines.filter((l) => !l.removedAt);
    // Kaydedilmeden vazgeçilen adisyon (tutarsız iptal) iptal satış değildir: satış kaydı kalmaz, izi adisyonda ve olaylarındadır.
    const abandoned = ev.type === 'CANCEL_TICKET' && ev.amount == null && !t.reopenedAt && !paidRows.length;
    const pricing = pricingOf({ lines, discountType: pick('discountType'), discountValue: pick('discountValue'), discountMaxAmount: pick('discountMaxAmount'), extraDiscounts: pick('extraDiscounts'), serviceChargeType: pick('serviceChargeType'), serviceChargeValue: pick('serviceChargeValue'), guestCount: pick('guestCount'), promoDiscount: pick('promoDiscount') });
    fits(Math.max(pricing.subtotal, pricing.total));
    // POS-5: ödemeli açık adisyonun toplamı ödenenin altına düşemez (indirim, iptal, taşıma): önce ödeme silinir.
    if (['MERGED', 'CANCELLED'].includes(pick('status')) && livePayments({ payments: paidRows }).length) {
      throw new ConflictException({ statusCode: 409, code: 'POS_TICKET_PAID', message: 'Ödemeli adisyon boşaltılamaz.' });
    }
    if (pick('status') === 'OPEN' && paidSums.paid + paidSums.pending > pricing.total) {
      throw new ConflictException({ statusCode: 409, code: 'TICKET_OVERPAID', message: 'Bu işlemden sonra adisyon toplamı alınan ödemenin altına düşer; önce ödemeyi silin ya da iade edin.', total: pricing.total, paidTotal: paidSums.paid, pendingTotal: paidSums.pending });
    }
    const version = t.version + 1;
    const merged = pick('status') === 'MERGED';
    // Müşterisi silinen açık adisyonun kimliği yalnız kampanya hesabı içindir: satışa yazılmaz, adisyon kapanınca boşalır.
    // İşaret kalır: yeniden açılırsa uygulanmış kampanyası düşmez.
    const erased = !!pick('customerErasedAt');
    const updated = await tx.posTicket.update({
      where: { id: t.id },
      data: {
        ...ticketData,
        ...(erased && pick('status') !== 'OPEN' ? { customerRef: null, customerLabel: null } : {}),
        version,
        // Yalnız müşterisi yazılan kapanmış adisyonda tutarlara dokunulmaz: gün sonu alınmış gün kapısı tutar yazımını durdurur.
        ...(customerOnly && pricing.total === t.total && pricing.taxTotal === t.taxTotal ? {} : {
          total: merged ? 0 : pricing.total,
          taxTotal: merged ? 0 : pricing.taxTotal,
          subtotal: merged ? 0 : pricing.subtotal,
          discountTotal: merged ? 0 : pricing.discountTotal,
          treatTotal: merged ? 0 : pricing.treatTotal,
          serviceChargeTotal: merged ? 0 : pricing.serviceCharge,
        }),
      },
    });
    const event = await this.writeTicketEvent(tx, ctx, t.id, version, ev);

    const traced = lines.some((l) => l.removeKind === 'VOID' || l.removeKind === 'WASTE');
    // Satış kaydı: kalemi (ya da iptal/zayi izi) olan adisyon yazılır; kalmayan açık adisyonun kaydı silinir.
    if (mirror === 'NOW' && ((after.length && !abandoned) || updated.saleId || traced)) {
      const payments = paidRows;
      const mirrorPayments = payments.map((p) => ({ ...p, allocation: (p.allocation as { lineId: string; amount: number }[] | null) ?? null }));
      const itemIds = [...new Set(after.map((l) => l.menuItemId).filter((x): x is string => !!x))];
      const items = itemIds.length ? await tx.posMenuItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, productCategoryId: true } }) : [];
      const catOf = new Map(items.map((i) => [i.id, i.productCategoryId]));
      // D1b: ciro dışı kategorinin (ya da üst kategorisi ciro dışı olanın) ürünleri.
      const nonRevenueItems = new Set(
        itemIds.length
          ? (await tx.posMenuItem.findMany({ where: { id: { in: itemIds }, OR: [{ menuCategory: { kind: 'EXCLUDED' } }, { menuCategory: { parent: { kind: 'EXCLUDED' } } }] }, select: { id: true } })).map((i) => i.id)
          : [],
      );
      // Seçenek satırının rapor kategorisi üst ürününkidir.
      const byId = new Map(after.map((l) => [l.id, l]));
      const ownerItem = (l: (typeof after)[number]): string | null => (l.menuItemId ? l.menuItemId : l.parentLineId && byId.get(l.parentLineId) ? ownerItem(byId.get(l.parentLineId)!) : null);
      const staff = new Map<string, string>();
      if (updated.openedByMembershipId) staff.set(updated.openedByMembershipId, updated.openedByName);
      for (const l of after) if (l.addedByMembershipId) staff.set(l.addedByMembershipId, l.addedByName);
      for (const p of payments) if (p.takenByMembershipId) staff.set(p.takenByMembershipId, p.takenByName);
      const table = updated.tableId ? (updated.tableId === t.tableId ? t.table : await tx.posTable.findUnique({ where: { id: updated.tableId }, select: { id: true, name: true, areaId: true, area: { select: { name: true } } } })) : null;
      const sale = merged || (abandoned && !traced)
        ? null
        : ticketToSale(
            { ...updated, ...(erased ? { customerRef: null } : {}), status: updated.status as 'OPEN' | 'PAID' | 'CANCELLED', tableName: table?.name ?? null, areaName: table?.area.name ?? null },
            // Önceden gerçek iptali ya da zayisi olan adisyonun yalnız o izi kalır; vazgeçilen taslak kalemler yazılmaz.
            (abandoned ? lines.filter((l) => l.removedAt) : lines).map((l) => ({ ...l, quantity: Number(l.quantity), ...(l.menuItemId ? { nonRevenue: nonRevenueItems.has(l.menuItemId) } : {}) })),
            mirrorPayments,
            t.terminal?.name ?? null,
            abandoned ? pricingOf({ lines: [], extraDiscounts: null, promoDiscount: 0 }) : pricing,
          );
      // Kapanmış fişin ciro dışı işareti satıştaki gibi kalır: iade ya da ödeme düzeltmesi, sonradan değişen menü kategorisini geçmişe yazmaz.
      if (sale && t.status === 'PAID' && t.saleId) {
        const stored = await tx.saleItem.findMany({ where: { saleId: t.saleId }, select: { productKey: true, note: true, inBundle: true, nonRevenue: true } });
        const marks = new Map(stored.map((s) => [saleItemKey(s), s.nonRevenue]));
        for (const it of sale.items) it.nonRevenue = marks.get(saleItemKey(it)) ?? it.nonRevenue;
      }
      if (sale && updated.channel) sale.channel = LABELS[updated.channel] ?? updated.channel;
      else if (sale && updated.orderType === 'DINE_IN') sale.channel = LABELS.DINE_IN;
      const res = await writeMirror(
        tx,
        this.notifications,
        { accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, currency: ctx.currency },
        sale ?? { ...EMPTY_SALE, items: [], payments: [], externalId: t.id, branchId: ctx.branchId, soldAt: t.openedAt },
        {
          products: [
            ...new Map(
              (sale?.items ?? []).map((it) => {
                const l = after.find((x) => x.productKey === it.productKey && x.name === it.name) ?? after.find((x) => x.productKey === it.productKey);
                const owner = l ? ownerItem(l) : null;
                return [it.productKey!, { productKey: it.productKey!, label: it.name, productCategoryId: (owner && catOf.get(owner)) || null }] as const;
              }),
            ).values(),
          ],
          // Aynı ad + türle birden çok ödeme (kısmi ödemeler) eşlemede tek satırdır.
          payments: [...new Map(payments.map((p) => [`${p.kind}|${p.name}`, { label: p.name, kind: p.kind }])).values()],
          staff: [...staff].map(([membershipId, name]) => ({ membershipId, name })),
        },
        { existingSaleId: updated.saleId },
      );
      if (updated.status === 'PAID' && t.status !== 'PAID') await grantPackages(tx, ctx, updated, after.filter((l) => !l.removedAt && !l.parentLineId), updated.closedAt ?? new Date());
      if (res.saleId && updated.status === 'PAID' && updated.customerRef) {
        await settleProductEarn(tx, updated, res.saleId, after, pricing, payments);
      }
      if (res.saleId !== updated.saleId || (res.businessDate?.getTime() ?? null) !== (updated.businessDate?.getTime() ?? null)) {
        await tx.posTicket.update({ where: { id: t.id }, data: { saleId: res.saleId, businessDate: res.businessDate } });
      }
    }
    return { version, eventId: event.id };
  }

  /**
   * POS-4: promosyon motoru. Kalemlerin promosyon indirimi ve adisyonun
   * promosyon indirimi/açıklamaları güncellenir (`ticketData`'ya yazılır).
   * `opAt`: kesintide yapılan komutun anı; boşsa şimdi. Hesap anı adisyonda
   * geriye gitmez: geç gelen eski komut, sonra yapılmış işin sonucunu bozmaz.
   * `keepApplied`: yalnız uygulanmış kampanyalar yeniden bakılır (kapatılmış olsalar da).
   */
  private async evaluatePromotions(tx: Tx, ctx: StaffCtx, t: { id: string; promoAt: Date | null; channel: string | null; promoNotes: unknown }, opAt: Date | null, ticketData: Prisma.PosTicketUncheckedUpdateInput, info: { orderType: string; customerRef: string | null; customerErasedAt: Date | null; customerId?: string; selectedPromoIds: string[] }, keepApplied = false) {
    const at = new Date(Math.max((opAt ?? new Date()).getTime(), t.promoAt?.getTime() ?? 0));
    ticketData.promoAt = at;
    // POS-4b: etkinler + adisyonda seçili (elle/kupon) olanlar. Paket siparişi hakkı ödemede değil burada alır.
    const kept = keepApplied ? ((t.promoNotes ?? []) as unknown as PromoNote[]).filter((n) => n.applied).map((n) => n.promotionId) : null;
    const found = await ticketPromotions(tx, ctx, kept ?? info.selectedPromoIds, { customerRef: info.customerRef, customerId: info.customerId, ticketId: t.id, lock: holdsPromoRight({ status: 'OPEN', channel: t.channel, reopenedAt: null }, []),
      frozen: erasedNotes(info.customerErasedAt, t.promoNotes), offline: !!opAt && !keepApplied });
    const { usage, customerUsage, hasCustomer, customerTypeId, memberId, lostCoupons } = found;
    const promos = kept ? found.promos.filter((p) => kept.includes(p.id)).map((p) => ({ ...p, active: true })) : found.promos;
    const { tops, promoLines } = await ticketPromoLines(tx, t.id);
    const dirty = tops.filter((l) => l.promoDiscount || l.promoId);
    if (!promos.length) {
      for (const l of dirty) await tx.posTicketLine.update({ where: { id: l.id }, data: { promoDiscount: 0, promoId: null, promoName: null } });
      Object.assign(ticketData, { promoDiscount: 0, promoNotes: Prisma.DbNull });
      return;
    }
    const res = applyPromotions(promos, promoLines, {
      currency: ctx.currency,
      now: at,
      timezone: await branchTimezone(tx, ctx.branchId),
      orderType: info.orderType,
      branchId: ctx.branchId,
      hasCustomer,
      customerTypeId,
      memberId,
      selectedIds: info.selectedPromoIds,
      usage,
      customerUsage,
      lostCoupons,
      offline: !!opAt && !keepApplied,
    });
    for (const l of tops) {
      const p = res.lines.get(l.id);
      const amount = p?.amount ?? 0;
      if (amount !== l.promoDiscount || (p?.promotionId ?? null) !== l.promoId || (p?.name ?? null) !== l.promoName) {
        await tx.posTicketLine.update({ where: { id: l.id }, data: { promoDiscount: amount, promoId: p?.promotionId ?? null, promoName: p?.name ?? null } });
      }
    }
    Object.assign(ticketData, { promoDiscount: res.ticket.amount, promoNotes: res.notes.length ? (res.notes as unknown as Prisma.InputJsonValue) : Prisma.DbNull });
  }

  /**
   * Kasa kesintide sınırlı otomatik kampanyayı düşürüp nakdi o tutarla aldı:
   * adisyon ödemeden önce aynı kuralla hesaplanır. Kasanın gördüğü kalan zaten
   * tutuyorsa dokunulmaz; hak kaldıysa indirim de kalır.
   */
  private async withoutLimited(tx: Tx, ctx: StaffCtx, t: TicketRow, dto: TicketCommandDto, at: Date): Promise<TicketRow> {
    if (dto.expectedRemaining === undefined || livePayments(t).length || dto.expectedRemaining === ticketView(t).remaining) return t;
    if (!(await limitedApplied(tx, ctx.businessId, t.promoNotes)).some((p) => p.applyMode === 'AUTO')) return t;
    const data: Prisma.PosTicketUncheckedUpdateInput = {};
    await this.evaluatePromotions(tx, ctx, t, at, data, t);
    await tx.posTicket.update({ where: { id: t.id }, data });
    return this.load(tx, ctx, t.id);
  }

  /** POS-4: kalem taşımada boş masaya yeni adisyon (açılış kuralları `open` ile aynı). */
  private async createTableTicket(tx: Tx, ctx: StaffCtx, tableId: string): Promise<string> {
    const number = await this.nextNumber(tx, ctx.branchId);
    const now = new Date();
    const policy = await opsPolicy(tx, ctx.businessId);
    await guardPosOpening(tx,ctx);
    const t = await tx.posTicket.create({
      data: {
        accountId: ctx.accountId,
        businessId: ctx.businessId,
        branchId: ctx.branchId,
        terminalId: ctx.terminalId,
        number: number,
        orderType: 'DINE_IN',
        openedByMembershipId: ctx.membershipId,
        openedByName: ctx.staffName,
        tableId,
        waiterMembershipId: ctx.membershipId,
        waiterName: ctx.staffName,
        ...autoServiceCharge(policy, 'DINE_IN'),
      },
    });
    await tx.posTable.update({ where: { id: tableId }, data: { dirtyAt: null } });
    await tx.posTicketEvent.create({ data: { accountId: ctx.accountId, ticketId: t.id, type: 'OPEN', payload: { orderType: 'DINE_IN', tableId, by: 'MOVE_LINES' }, versionAfter: 1, terminalId: ctx.terminalId, membershipId: ctx.membershipId, actorName: ctx.staffName } });
    return t.id;
  }


  /**
   * Günlük sınır ve elle konan sayaç. Mevcut kalemin açılış zamanı hem
   * iş günü denetimi hem de sayaç hatasında 409 ayrımı için kullanılır.
   * Satış sayacı düşürür, iade artırır. Değişiklikte `menu` olayı yayılır.
   */
  private async consume(tx: Tx, ctx: StaffCtx, menuItemId: string, name: string, delta: number, effects: AddEffects, createdAt?: Date) {
    if (!delta || effects.returned) return;
    const limitStart = effects.waste ? undefined : await checkDailyLimit(tx, ctx, menuItemId, name, delta, effects, createdAt);
    // Read both fields under the same lock. Concurrent terminals must see the last committed gram.
    const [row] = await tx.$queryRaw<{ id: string; remaining: number | null; remainingMilli: number }[]>`
      SELECT id, remaining, remaining_milli AS "remainingMilli" FROM pos_stock_outs
      WHERE account_id = ${ctx.accountId}::uuid AND branch_id = ${ctx.branchId}::uuid
        AND menu_item_id = ${menuItemId}::uuid FOR UPDATE`;
    if (!row) return limitStart;
    const { remaining, soldOut } = counterState(row);
    if (effects.waste) {
      const taken = Math.min(delta, remaining ?? 0);
      if (taken <= 0) return;
      await tx.posStockOut.update({ where: { id: row.id }, data: counterFields((toMilli(remaining!) - toMilli(taken)) / QTY_SCALE) });
      effects.waste.set(menuItemId, (toMilli(effects.waste.get(menuItemId) ?? 0) + toMilli(taken)) / QTY_SCALE);
      effects.menu = true;
      return;
    }
    const existingLine = createdAt !== undefined;
    const refuse = existingLine ? conflictError : bad;
    if (delta > 0 && soldOut) throw refuse('POS_ITEM_UNAVAILABLE', existingLine ? tmsg('{name} tükendi; adedi artırılamaz.', { name }) : tmsg('{name} tükendi.', { name }), { soldOut: true, menuItemId });
    if (remaining === null) return limitStart;
    const next = toMilli(remaining) - toMilli(delta);
    if (next < 0) throw refuse('POS_ITEM_UNAVAILABLE', tmsg('{name}: yalnız {remaining} kaldı.', { name, remaining: remaining.toLocaleString('tr-TR') }), { soldOut: false, remaining, menuItemId });
    await tx.posStockOut.update({ where: { id: row.id }, data: counterFields(next / QTY_SCALE) });
    effects.menu = true;
    return limitStart;
  }
}

/** D3-8: var olan kalemin adet artışı reddi (409). */
function conflictError(code: string, message: string, extra: object = {}) {
  return new ConflictException({ statusCode: 409, code, message, ...extra });
}

/** Olay günlüğü için seçimin kısa dökümü. */
function selectionLog(children: ResolvedChild[]): unknown[] {
  return children.map((c) => ({ kind: c.kind, name: c.name, ...(c.groupName ? { group: c.groupName } : {}), ...(c.slotName ? { slot: c.slotName } : {}), ...(c.unitQuantity !== 1 ? { quantity: c.unitQuantity } : {}), ...(c.priceDelta ? { priceDelta: c.priceDelta } : {}), ...(c.children.length ? { options: selectionLog(c.children) } : {}) }));
}

/** Binde bire yuvarlanmış adet (alt satır = üst adet × birim miktar). */
const roundQty = (q: number) => Math.round(q * 1000) / 1000;

export function shortName(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}

// Aynı anahtarın farklı adisyon veya komutta kullanılması başarılı bir tekrar değildir.
// Bu denetim hem normal sorguda hem de eşzamanlı benzersizlik ihlalinde yapılır.
function assertSameOperation(seen: { ticketId: string; type: string; payload?: Prisma.JsonValue }, type: string, ticketId?: string) {
  if (seen.type === PAYMENT_ABANDONED && type === 'PAY') {
    throw new ConflictException({
      statusCode: 409, code: 'POS_PAYMENT_ABANDONED',
      // Kalan nakit farka yazılırken kapanan türetilmiş kimlik (`restOf`): yeniden girilirse para iki kez sayılır.
      message: (seen.payload as { restOf?: string } | null | undefined)?.restOf
        ? tmsg('Bu nakit kasa farkına yazılmış; ödemeyi yeniden girmeyin. Kasa farkını kontrol edin.')
        : tmsg('Bu ödeme "alınmadı" diye kapatılmış. Para alındıysa ödemeyi yeniden girin.'),
    });
  }
  if (seen.type !== type || (ticketId && seen.ticketId !== ticketId.toLowerCase())) {
    throw new ConflictException({
      statusCode: 409, code: 'POS_OPERATION_CONFLICT',
      message: 'İşlem kimliği başka bir işlemde kullanılmış. Tekrar denemeden önce adisyonu ve ödemeleri kontrol edin.',
    });
  }
}

function isUniqueClash(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

/** Kalemi kalmamış adisyonun satış kaydı silinir (yazma yolu boş fişi siler). */
const EMPTY_SALE = { receiptNo: null, type: 'SALE' as const, status: 'OPEN' as const, total: 0, discountTotal: 0, taxTotal: 0 };

/** İşletmenin otomatik servis ücreti bu sipariş türüne uygulanır mı. */
export function autoServiceCharge(policy: { serviceChargeType: string; serviceChargeValue: number; serviceChargeAuto: boolean; serviceChargeOrderTypes: string[] }, orderType: string) {
  return policy.serviceChargeAuto && policy.serviceChargeType !== 'NONE' && policy.serviceChargeValue > 0 && policy.serviceChargeOrderTypes.includes(orderType)
    ? { serviceChargeType: policy.serviceChargeType, serviceChargeValue: policy.serviceChargeValue }
    : {};
}

/**
 * POS-10a: ADD_ITEM'in eklediği ya da birleştirdiği üst kalemler, eklenme sırasıyla
 * (`units`'te aynı seçimli adetler tek kalem: ilk görünüş sırası). Tekrar gelen
 * (duplicate) istekte kayıtlı olay yükünden okunur. İstemci kuyruktaki geçici
 * kalem kimliklerini (`tmp-<clientOpId>[-k]`) bunlarla eşler.
 */
/** k5-kapanis (9): sunucunun ayıkladığı kapsam dışı hazır not; hangi satır/ürün, hangi not. */
export interface DroppedNote {
  lineId: string;
  menuItemId: string | null;
  name: string;
  notes: string[];
}

/**
 * k5-kapanis (9): olay yükündeki `droppedNotes` (kalem ekleme, not düzeltme,
 * kalem değiştirme; paket siparişinde her kalem) yanıta ek alan olarak çıkar.
 * Ayıklanan not yoksa alan hiç yazılmaz; var olan yanıt biçimi değişmez.
 */
export function droppedNotesOf(payload: unknown): { droppedNotes?: DroppedNote[] } {
  const p = (payload ?? {}) as { lines?: unknown };
  const entries = [payload, ...(Array.isArray(p.lines) ? p.lines : [])];
  const out: DroppedNote[] = [];
  for (const e of entries) {
    const x = (e ?? {}) as { lineId?: unknown; menuItemId?: unknown; name?: unknown; droppedNotes?: unknown };
    const notes = Array.isArray(x.droppedNotes) ? x.droppedNotes.filter((n): n is string => typeof n === 'string' && !!n) : [];
    if (!notes.length || typeof x.lineId !== 'string') continue;
    out.push({ lineId: x.lineId, menuItemId: typeof x.menuItemId === 'string' ? x.menuItemId : null, name: typeof x.name === 'string' ? x.name : '', notes });
  }
  return out.length ? { droppedNotes: out } : {};
}

export function addedLines(ev: { type: string; payload: unknown }): { addedLineIds?: string[] } {
  if (ev.type !== 'ADD_ITEM') return {};
  const p = (ev.payload ?? {}) as { lineIds?: unknown; lineId?: unknown; units?: { lineId?: unknown }[] };
  const ids = Array.isArray(p.lineIds)
    ? p.lineIds
    : Array.isArray(p.units)
      ? [...new Set(p.units.map((u) => u.lineId))]
      : p.lineId
        ? [p.lineId]
        : [];
  const out = ids.filter((x): x is string => typeof x === 'string');
  return out.length ? { addedLineIds: out } : {};
}

/** POS-4b: komut yanıtında "Geri al" önerisi (hangi komut, hangi olay, hangi adisyona, ne zamana kadar). */
export interface UndoOffer {
  type: 'UNDO_REMOVE' | 'UNDO_MOVE';
  eventId: string;
  /** Geri alma komutunun gönderileceği adisyon (ürün taşımada kaynak boşaldıysa hedef). */
  ticketId: string;
  expiresAt: Date;
  /** Terminalin düğmeyi gösterdiği süre (kalem çıkarmada; sunucu payı ağ gecikmesi için daha uzun). */
  buttonSeconds?: number;
}

function undoOffer(type: string, payload: Record<string, unknown>, eventId: string, ticketId: string, now: Date): { undo?: UndoOffer } {
  const kind = UNDO_OF[type];
  if (!kind) return {};
  if (kind === 'UNDO_REMOVE') {
    if (!Array.isArray(payload.rowIds)) return {};
    return { undo: { type: kind, eventId, ticketId, expiresAt: new Date(now.getTime() + UNDO_REMOVE_MS), buttonSeconds: UNDO_REMOVE_BUTTON_SECONDS } };
  }
  const to = (payload.to ?? {}) as { ticketId?: string };
  const target = type === 'MOVE_LINES' && payload.emptied && to.ticketId ? to.ticketId : ticketId;
  return { undo: { type: kind, eventId, ticketId: target, expiresAt: new Date(now.getTime() + MOVE_UNDO_MS) } };
}
