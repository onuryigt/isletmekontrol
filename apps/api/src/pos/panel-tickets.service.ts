/**
 * POS-5: panelden adisyon düzeltme (Kardo "Adisyon Detayı", D·P14).
 *
 * Panel kullanıcısı satış ekranı motorunu (`PosTicketsService.command`) kendi
 * üyeliğiyle kullanır: terminalsiz bir personel bağlamı kurulur
 * (`terminalId: null`, `terminalName: 'Panel'`). Böylece ödeme, kapatma,
 * kalem iptali, yeniden açma ve ödeme silme terminaldeki kuralların aynısıyla
 * (yetki, onay kuralı, tutar eşitliği, ödenmiş kalem koruması) işler ve olay
 * günlüğüne yazılır.
 *
 * Panele özgü kurallar:
 *  - o şube ve iş gününün kasa kapanışı onaylıysa parasal düzeltme yapılmaz
 *    (409 CLOSING_LOCKED);
 *  - kapanmış adisyonda kalem kaldırma ve geri alma kapanıştan/kaldırmadan
 *    sonra 14 gün içinde (409 POS_EDIT_WINDOW);
 *  - kapanmış adisyonda kalem kaldırma: REOPEN → VOID_LINE → CLOSE zinciri,
 *    olaylar "panel düzeltmesi" olarak işaretlenir.
 *  - kapanmış adisyonu iptal: REOPEN → PAYMENT_VOID… → CANCEL_TICKET tek
 *    veritabanı işleminde (docs/sozlesme/kapali-adisyon-iptali.md);
 *  - satılmış kalemin ürününü değiştirme (Kardo `receipt_items[change_product]`):
 *    adet korunur, yeni ürün şube ve kanal fiyatıyla (ya da "fiyatı koru"
 *    seçilirse eski tutarla) yazılır; önizleme eski/yeni tutarı, adisyon
 *    toplamını ve ödeme farkını gösterir. Stok, satış kaydı yeniden
 *    yazıldığında fiş başına uzlaştırmayla düzelir (eski reçete geri alınır,
 *    yenisi düşülür; çift düşüm olmaz). Zorunlu gerekçe, olay günlüğü ve
 *    işlem kaydı (`pos.line_product_changed`).
 */
import { paymentMethodAvailable } from '../mobile-app/mobile-pay';
import { mobilePaymentOf } from '../mobile-app/mobile-refund';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { moduleDisabled } from '../modules/errors';
import { eventPayloadFor, seesCost } from '../stock/cost-access';
import { effectivePrice } from './catalog.service';
import { applyChannel } from './delivery/channels';
import { EVENT_LABEL } from './event-labels';
import { amountOf, fits } from './line-amount';
import { loadMenuDefs } from './option-defs';
import { OPEN_RETURN, refundInProgress, refundParts, returnablePayments, TERMINAL_SOURCES } from './payments';
import type { ApprovalPinDto, TicketCommandDto } from './pos.dto';
import { PANEL_TERMINAL_NAME, panelCtx } from './panel-ctx';
import type { StaffCtx } from './pos-auth.service';
import { applyDuePrices } from './price-schedule';
import { type ResolvedChild, resolveSelection, SelectionError } from './selection';
import { currencyCode } from '../sales/currency';
import { reasonOptions } from './ticket-ops';
import { lineEntries } from './receipts.service';
import { pricingOf, PosTicketsService } from './tickets.service';
import { treatCostOf } from './treat-cost';
import { tmsg } from '../i18n/msg';
import { foldTr } from '../db/tr-search';
import { assertNotPackageLine } from './packages/packages';
import { applyCenterTaxes } from './revenue-centers/center-taxes';

/** Kapanmış adisyonda panelden düzeltme süresi (Kardo: 14 gün). */
export const PANEL_EDIT_WINDOW_DAYS = 14;
/** Kapanmış adisyonu tek adımda iptal, üç işlemin yetkisini birlikte ister. */
const CANCEL_PERMISSIONS = ['POS_TICKET_CANCEL', 'POS_REOPEN', 'POS_PAYMENT_VOID'];
const DAY_MS = 86_400_000;

const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });

/** Yetkiyi yalnız bu istekte genişletir (panel düzeltme zincirinin iç adımları için). */
function elevated(access: Access, extra: string[]): Access {
  const plus = new Set(extra);
  const a = Object.create(access) as Access;
  Object.defineProperty(a, 'has', { value: (p: string) => plus.has(p) || access.has(p) });
  Object.defineProperty(a, 'coversBranch', { value: (p: string, b: { id: string; businessId: string }) => plus.has(p) || access.coversBranch(p, b) });
  Object.defineProperty(a, 'coversBusiness', { value: (p: string, id: string) => plus.has(p) || access.coversBusiness(p, id) });
  return a;
}

interface Head {
  id: string;
  number: number;
  status: string;
  version: number;
  businessId: string;
  branchId: string;
  closedAt: Date | null;
  businessDate: Date | null;
  saleId: string | null;
  ticketNote: string | null;
}

export interface PaymentBody {
  clientRequestId?: string | null;
  paymentMethodId: string;
  amount?: number;
  note?: string | null;
}
export interface ReasonBody {
  reason: string;
  reasonNote?: string | null;
}
export interface RemoveBody extends ReasonBody {
  quantity?: number;
}
/** Satılmış kalemin ürününü değiştirme. */
export interface ChangeProductPick {
  menuItemId: string;
  /** Kalemin eski tutarını koru (yeni ürünün liste fiyatı kayda "liste fiyatı" olarak geçer). */
  keepPrice?: boolean;
}
export interface ChangeProductBody extends ChangeProductPick, ReasonBody {}

const roundQty = (q: number) => Math.round(q * 1000) / 1000;
type LineRow = Prisma.PosTicketLineGetPayload<object>;
type TicketFull = Prisma.PosTicketGetPayload<object>;

/** Değişimin hesabı (önizleme ve uygulama aynı hesabı kullanır). */
interface ChangePlan {
  line: LineRow;
  /** Kalemin değişmeden önceki canlı alt satırları. */
  oldChildren: LineRow[];
  item: { id: string; name: string; code: string | null; productKey: string; taxRateBp: number; kind: string; categoryName: string | null };
  name: string;
  unitPrice: number;
  listUnitPrice: number;
  portionMilli: number | null;
  configKey: string | null;
  children: ResolvedChild[];
  quantity: number;
  keepPrice: boolean;
  from: { menuItemId: string | null; name: string; unitPrice: number; amount: number };
  to: { menuItemId: string; name: string; unitPrice: number; listUnitPrice: number; amount: number };
  totalBefore: number;
  totalAfter: number;
  diff: number;
  paid: number;
  pending: number;
}

/** POS-10b: "sonra eşle" kart ödemesinin sonucu. */
export interface MatchBody {
  result: 'MATCHED' | 'NOT_FOUND';
  cardLast4?: string | null;
  authCode?: string | null;
  note?: string | null;
}

@Injectable()
export class PosPanelTicketsService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly tickets: PosTicketsService,
  ) {}

  // ---- ortak ----

  private assertModule(access: Access) {
    if (!access.moduleEnabled('POS')) throw moduleDisabled('POS');
  }

  private async head(tx: Tx, id: string): Promise<Head> {
    const t = await tx.posTicket.findUnique({
      where: { id },
      select: { id: true, number: true, status: true, version: true, businessId: true, branchId: true, closedAt: true, businessDate: true, saleId: true, ticketNote: true },
    });
    if (!t) throw new NotFoundException('Adisyon bulunamadı.');
    return t;
  }

  private assertScope(access: Access, permission: string, t: { branchId: string; businessId: string }) {
    if (!access.coversBranch(permission, { id: t.branchId, businessId: t.businessId })) {
      throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'Bu şubenin adisyonunda bu işlemi yapma yetkiniz yok.' });
    }
  }

  /** Panel kullanıcısının adisyonun şubesindeki personel bağlamı. */
  private ctxFor(tx: Tx, access: Access, t: { branchId: string }): Promise<StaffCtx> {
    return panelCtx(tx, access, t.branchId);
  }

  /** O şube + iş gününün kasa kapanışı onaylıysa 409 CLOSING_LOCKED. */
  private async closingLocked(tx: Tx, t: Head): Promise<{ businessDate: string; approvedByName: string | null } | null> {
    if (!t.businessDate) return null;
    const c = await tx.cashClosing.findUnique({ where: { branchId_businessDate: { branchId: t.branchId, businessDate: t.businessDate } }, select: { status: true, approvedByName: true } });
    return c && c.status === 'APPROVED' ? { businessDate: t.businessDate.toISOString().slice(0, 10), approvedByName: c.approvedByName } : null;
  }

  private async assertNotLocked(tx: Tx, t: Head) {
    const locked = await this.closingLocked(tx, t);
    if (locked) {
      throw conflict('CLOSING_LOCKED', tmsg('{businessDate} gününün kasa kapanışı onaylandı; bu adisyonda parasal düzeltme yapılamaz. Önce kapanışın onayı geri alınmalı.', { businessDate: locked.businessDate }), { businessDate: locked.businessDate });
    }
  }

  /** Hazırlık: modül, adisyon, şube kapsamı, bağlam. */
  private async prepare(access: Access, id: string, permission: string, opts: { money?: boolean } = {}) {
    this.assertModule(access);
    return this.db.run({ accountId: access.accountId }, async (tx) => {
      const t = await this.head(tx, id);
      this.assertScope(access, permission, t);
      if (opts.money) await this.assertNotLocked(tx, t);
      const ctx = await this.ctxFor(tx, access, t);
      return { t, ctx };
    });
  }

  private run(ctx: StaffCtx, id: string, version: number, body: Omit<TicketCommandDto, 'clientOpId' | 'version'>, clientOpId: string = randomUUID()) {
    return this.tickets.command(ctx, id, { clientOpId, version, ...body } as TicketCommandDto).then((r) => ({ ...r, clientOpId }));
  }

  /** Panel işlemi düzenleme kirası bırakmaz (terminaldeki personel beklemesin). */
  private async release(ctx: StaffCtx, id: string) {
    try {
      await this.tickets.unlock(ctx, id);
    } catch {
      /* kira bırakılamadıysa süresi dolunca düşer */
    }
  }

  /**
   * Panelin kendi olay kaydı (olay günlüğü değiştirilemez: motorun yazdığı
   * olaylar olduğu gibi kalır; terminalsiz olay zaten panel işlemidir).
   */
  private async logEvent(ctx: StaffCtx, ticketId: string, type: string, payload: Record<string, unknown>, amount: number | null = null) {
    await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const t = await tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { version: true } });
      await tx.posTicketEvent.create({
        data: { accountId: ctx.accountId, ticketId, type, payload: { panel: true, ...payload } as Prisma.InputJsonValue, versionAfter: t.version, terminalId: null, membershipId: ctx.membershipId, actorName: ctx.staffName, amount },
      });
    });
  }

  private async fresh(ctx: StaffCtx, id: string) {
    return this.tickets.get(ctx, id);
  }

  /** Kapanmış adisyonun panelden neden tek adımda iptal edilemediği; edilebiliyorsa null. Hiçbir şey yazmaz. */
  private async cancelBlocker(tx: Tx, id: string): Promise<string | null> {
    const t = await tx.posTicket.findUniqueOrThrow({ where: { id }, select: { channel: true, refundedTotal: true, payments: { where: { status: { in: ['SUCCESS', 'PENDING', 'PENDING_DEVICE_VOID'] } } }, refunds: true } });
    if (t.channel && t.channel !== 'QR_ORDER') return tmsg('Bu adisyonu paket panosundan yönetin.');
    if (t.refundedTotal > 0 || t.refunds.some(refundInProgress)) return tmsg('Bu adisyonda iade var. Kalan tutarı da iade edin.');
    if (t.payments.some((p) => p.status !== 'SUCCESS')) return tmsg('Sonucu beklenen ödeme var. Önce ödemeyi sonuçlandırın.');
    if (t.payments.some((p) => TERMINAL_SOURCES.includes(p.source))) return tmsg('Ödeme cihazından alınan ödeme var. Adisyonu satış ekranından iade edin.');
    for (const p of t.payments) if (await mobilePaymentOf(tx, p)) return tmsg('Uygulamadan alınan ödeme var. Adisyonu satış ekranından iade edin.');
    if ((await returnablePayments(tx, id, 'PAID')).length) return tmsg('Bu ödemenin kasası sayıldı. Adisyonu satış ekranından iade edin.');
    const [docs, device, transfers] = [
      await tx.posFiscalDocument.count({ where: { ticketId: id, status: { in: ['OK', 'UNMATCHED'] }, kind: { in: ['ARCHIVE', 'INVOICE', 'ADDITION', 'RECEIPT', 'REFUND'] } } }),
      await tx.posFiscalTicket.count({ where: { ticketId: id, state: { in: ['BUSY', 'UNMATCHED'] } } }),
      await tx.posAccountingTransfer.count({ where: { ticketId: id, status: 'OK' } }),
    ];
    if (docs || device) return tmsg('Bu adisyonun mali belgesi kesilmiş. Adisyonu satış ekranından iade edin.');
    if (transfers) return tmsg('Bu adisyon muhasebeye aktarılmış. Adisyonu satış ekranından iade edin.');
    return null;
  }

  // ---- okuma ----

  /** Satış kaydından POS adisyonu: adisyon, olay günlüğü (zaman çizelgesi), iadeler, düzenleme durumu. */
  async bySale(access: Access, saleId: string) {
    this.assertModule(access);
    return this.db.run({ accountId: access.accountId }, async (tx) => {
      let t = await tx.posTicket.findFirst({ where: { saleId }, select: { id: true, saleId: true } });
      if (!t) {
        // İade fişi (RETURN) → adisyon.
        const r = await tx.posRefund.findFirst({ where: { saleId }, select: { ticketId: true } });
        if (r) t = await tx.posTicket.findUnique({ where: { id: r.ticketId }, select: { id: true, saleId: true } });
      }
      if (!t) throw new NotFoundException({ statusCode: 404, code: 'POS_TICKET_NOT_FOUND', message: 'Bu fiş satış ekranından gelmiyor.' });
      const detail = await this.detailIn(tx, access, t.id);
      // Asıl satışın kayıtlı para birimi; iade fişinden gelindiğinde de satışınki.
      const sale = await tx.sale.findFirst({ where: { id: t.saleId ?? saleId }, select: { currency: true } });
      return { ...detail, currency: sale!.currency };
    }, { snapshot: true });
  }

  /** Adisyon kimliğiyle aynı görünüm. */
  async detail(access: Access, id: string) {
    this.assertModule(access);
    return this.db.run({ accountId: access.accountId }, (tx) => this.detailIn(tx, access, id), { snapshot: true });
  }

  private async detailIn(tx: Tx, access: Access, id: string) {
    const head = await this.head(tx, id);
    if (!access.coversBranch('SALES_VIEW', { id: head.branchId, businessId: head.businessId })) {
      throw new ForbiddenException('Bu şubenin satışlarını göremezsiniz.');
    }
    const ctx = await this.ctxFor(tx, access, head);
    const [ticket, events, refunds, locked, methods] = await Promise.all([
      this.tickets.viewIn(tx, ctx, id),
      tx.posTicketEvent.findMany({ where: { ticketId: id }, orderBy: [{ createdAt: 'asc' }, { versionAfter: 'asc' }] }),
      tx.posRefund.findMany({ where: { ticketId: id, OR: [{ saleId: { not: null } }, { kind: OPEN_RETURN }] }, orderBy: { seq: 'asc' } }),
      this.closingLocked(tx, head),
      tx.posPaymentMethod.findMany({
        where: { businessId: head.businessId, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, kind: true, name: true, provider: true, terminalType: true, allowCloseWithoutIntegration: true },
      }),
    ]);
    const terminalIds = [...new Set(events.map((e) => e.terminalId).filter((x): x is string => !!x))];
    const approvalIds = [...new Set([...events.map((e) => e.approvalId), ...refunds.map((r) => r.approvalId)].filter((x): x is string => !!x))];
    const [terminals, approvals] = await Promise.all([
      terminalIds.length ? tx.posTerminal.findMany({ where: { id: { in: terminalIds } }, select: { id: true, name: true } }) : [],
      approvalIds.length ? tx.posApproval.findMany({ where: { id: { in: approvalIds } }, select: { id: true, approverName: true } }) : [],
    ]);
    const termName = new Map(terminals.map((x) => [x.id, x.name]));
    const approverOf = new Map(approvals.map((x) => [x.id, x.approverName]));
    const now = this.now().getTime();
    const editUntil = head.status === 'PAID' && head.closedAt ? new Date(head.closedAt.getTime() + PANEL_EDIT_WINDOW_DAYS * DAY_MS) : null;
    const topLines = await tx.posTicketLine.findMany({
      where: { ticketId: id, parentLineId: null },
      select: { id: true, parentLineId: true, addedByName: true, createdAt: true, orderedAt: true, sentAt: true, removeKind: true, removedAt: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const removedLines = topLines.filter((l) => l.removeKind === 'VOID' && l.removedAt);
    const has = (p: string) => access.coversBranch(p, { id: head.branchId, businessId: head.businessId });
    const mayCancel = CANCEL_PERMISSIONS.every(has);
    const inWindow = !!editUntil && editUntil.getTime() > now;
    const cancelReason = mayCancel && inWindow && !locked ? await this.cancelBlocker(tx, id) : null;
    const showCost = seesCost(access, [{ id: head.branchId, businessId: head.businessId }]);
    // Kalem geri almada toplamları yeniden hesaplatan iç komut zaman çizelgesinde gösterilmez.
    const hidden = new Set(events.filter((e) => e.type === 'RESTORE_LINE' || e.type === 'CHANGE_PRODUCT').map((e) => (e.payload as Record<string, unknown> | null)?.recalcOpId).filter((x): x is string => typeof x === 'string'));
    return {
      ticket,
      /** Kalemi kim, ne zaman, kaçıncı siparişte girdi (kasadaki fiş geçmişiyle aynı hesap). */
      entries: lineEntries(topLines),
      /** Satışın kayıtlı birimi; satışı yoksa işletmenin bugünkü birimi. */
      currency: ticket.currency ?? currencyCode(ctx.currency),
      events: events.filter((e) => !e.clientOpId || !hidden.has(e.clientOpId)).map((e) => {
        const payload = (e.payload ?? null) as Record<string, unknown> | null;
        return {
          id: e.id,
          at: e.createdAt,
          type: e.type,
          label: (e.type === 'REFUND' || e.type === 'PAYMENT_RETURN') && payload?.pendingDeviceRefund === true ? 'Cihaz iade isteği' : (EVENT_LABEL[e.type] ?? e.type),
          actorName: e.actorName,
          membershipId: e.membershipId,
          terminalName: e.terminalId ? (termName.get(e.terminalId) ?? null) : PANEL_TERMINAL_NAME,
          amount: e.amount,
          approverName: e.approvalId ? (approverOf.get(e.approvalId) ?? null) : null,
          /** "Alınmadı" diye kapatılan ödemeyi başlatan (cihazın bildirdiği kişi). */
          startedByName: typeof payload?.startedByName === 'string' ? payload.startedByName : null,
          panel: !e.terminalId || payload?.panel === true,
          version: e.versionAfter,
          payload: eventPayloadFor(e.type, payload, showCost),
        };
      }),
      // Sonucu gelmeyen ya da cihazın reddettiği iade para çıkarmadı.
      refunds: refunds.filter((r) => r.saleId || refundParts(r).every((p) => p.status === 'SUCCESS')).map((r) => ({
        id: r.id,
        seq: r.seq,
        kind: r.kind,
        amount: r.amount,
        reason: r.reason,
        note: r.note,
        byName: r.byName,
        approverName: r.approvalId ? (approverOf.get(r.approvalId) ?? null) : null,
        restock: r.restock,
        lines: r.lines,
        payments: r.payments,
        saleId: r.saleId,
        createdAt: r.createdAt,
      })),
      /** İşletmenin etkin ödeme yöntemleri ("Ödeme ekle" çekmecesi). */
      paymentMethods: methods.filter(paymentMethodAvailable),
      panel: {
        closingLocked: !!locked,
        closingApprovedByName: locked?.approvedByName ?? null,
        editWindowDays: PANEL_EDIT_WINDOW_DAYS,
        /** Kapanmış adisyonda kalem kaldırma/geri almanın son anı (açık adisyonda null). */
        editUntil,
        editable: (head.status === 'OPEN' || (head.status === 'PAID' && !!editUntil && editUntil.getTime() > now)) && !locked,
        /** Geri alınabilir (14 gün içinde iptal edilmiş) kalemler. */
        restorable: removedLines.filter((l) => l.removedAt && l.removedAt.getTime() + PANEL_EDIT_WINDOW_DAYS * DAY_MS > now).map((l) => l.id),
        can: {
          addPayment: has('POS_TAKE_PAYMENT'),
          close: has('POS_TAKE_PAYMENT'),
          removeLine: has('POS_VOID'),
          reopen: has('POS_REOPEN'),
          voidPayment: has('POS_PAYMENT_VOID'),
          returnPayment: has('POS_REFUND'),
          /** POS-10b: "sonra eşle" kart ödemesini eşleme. */
          matchPayment: has('POS_PAYMENT_EDIT'),
          /** Satılmış kalemin ürününü değiştir: iptal + fiyat değiştirme yetkisi birlikte. */
          changeProduct: has('POS_VOID') && has('POS_PRICE_OVERRIDE'),
        },
        /** Kapanmış adisyonu tek adımda iptal; yetkisi ya da süresi yoksa null, engeli varsa `reason` söyler. */
        cancel: mayCancel && inWindow && !locked
          ? { allowed: !cancelReason, reason: cancelReason, reasons: (await reasonOptions(tx, head.businessId, 'CANCEL')).map((r) => ({ name: r.name, needsNote: r.needsNote })) }
          : null,
        /** POS-6: fiş yazdırma. */
        printable: false,
        /** Ödeme ekleme `clientRequestId` alır; yanıtı kaybolan istek aynı kimlikle yinelenebilir. */
        acceptsRequestId: true,
      },
    };
  }

  // ---- yazma ----

  /** Aynı kimlikle daha önce yazılmış panel ödemesi mi? Başka içerik, işlem ya da adisyon 409 REQUEST_ID_REUSED. */
  private async paymentSeen(tx: Tx, accountId: string, id: string, body: PaymentBody): Promise<boolean> {
    if (!body.clientRequestId) return false;
    const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId, clientOpId: body.clientRequestId } }, select: { ticketId: true, type: true, payload: true } });
    if (!seen) return false;
    const p = (seen.payload ?? {}) as { paymentId?: string; paymentMethodId?: string; mode?: string; amount?: number };
    const row = p.paymentId ? await tx.posTicketPayment.findUnique({ where: { id: p.paymentId }, select: { note: true } }) : null;
    const sameAmount = body.amount === undefined ? p.mode === 'FULL' : p.mode === 'AMOUNT' && p.amount === body.amount;
    if (seen.type !== 'PAY' || seen.ticketId !== id.toLowerCase() || p.paymentMethodId !== body.paymentMethodId.toLowerCase() || !sameAmount || (row?.note ?? null) !== (body.note || null)) {
      throw conflict('REQUEST_ID_REUSED', tmsg('Bu istek kimliği daha önce başka bir kayıtta kullanılmış. Kayıtları kontrol edin; işlem yoksa yeniden girin.'));
    }
    return true;
  }

  /**
   * Ödeme ekle (kaynak PANEL). Tutar verilmezse kalanın tamamı. `clientRequestId` ile yinelenen istek
   * ikinci ödeme yazmaz; güncel adisyonu `duplicate: true` ile alır (docs/pos-8.md "Panelden ödemenin tekrarı").
   */
  async addPayment(access: Access, id: string, body: PaymentBody) {
    this.assertModule(access);
    const { t, ctx, seen } = await this.db.run({ accountId: access.accountId }, async (tx) => {
      const t = await this.head(tx, id);
      this.assertScope(access, 'POS_TAKE_PAYMENT', t);
      const seen = await this.paymentSeen(tx, access.accountId, id, body);
      if (!seen) await this.assertNotLocked(tx, t);
      return { t, ctx: await this.ctxFor(tx, access, t), seen };
    });
    if (seen) return { ticket: await this.fresh(ctx, id), duplicate: true };
    const dto: Omit<TicketCommandDto, 'clientOpId' | 'version'> = { type: 'PAY', paymentMethodId: body.paymentMethodId } as TicketCommandDto;
    if (body.amount !== undefined) Object.assign(dto, { mode: 'AMOUNT', amount: body.amount });
    else Object.assign(dto, { mode: 'FULL' });
    if (body.note) Object.assign(dto, { note: body.note });
    try {
      const res = await this.run(ctx, id, t.version, dto, body.clientRequestId ?? undefined);
      // Aynı anda gelen iki istekten sonra işleneni: içerik burada da karşılaştırılır.
      if (res.duplicate) await this.db.run({ accountId: access.accountId }, (tx) => this.paymentSeen(tx, access.accountId, id, body));
      return { ticket: await this.fresh(ctx, id), ...(res.duplicate ? { duplicate: true } : {}) };
    } finally {
      await this.release(ctx, id);
    }
  }

  /**
   * POS-10b: çevrimdışıyken bağımsız cihazdan çekilen ("sonra eşle") kart
   * ödemesini cihazın gün sonu kaydıyla eşler. MATCHED: son 4 hane / onay
   * kodu yazılır. NOT_FOUND: cihaz kaydında yok — ödeme silinmez (adisyon
   * kapanmış olabilir); yönetici iade ya da ödeme silme ile düzeltir, durum
   * raporda kalır. Para tutarı değişmediğinden kasa kapanışı kilidi aranmaz.
   */
  async matchPayment(access: Access, id: string, paymentId: string, body: MatchBody) {
    this.assertModule(access);
    const ctx = await this.db.run({ accountId: access.accountId }, async (tx) => {
      const head = await this.head(tx, id);
      this.assertScope(access, 'POS_PAYMENT_EDIT', head);
      const ctx = await this.ctxFor(tx, access, head);
      const p = await tx.posTicketPayment.findUnique({ where: { id: paymentId }, select: { ticketId: true, matchStatus: true, name: true, amount: true } });
      if (!p || p.ticketId !== id) throw new NotFoundException({ statusCode: 404, code: 'POS_PAYMENT_NOT_FOUND', message: 'Ödeme bulunamadı.' });
      if (!p.matchStatus) throw conflict('POS_PAYMENT_NOT_MATCHABLE', tmsg('Bu ödeme "sonra eşle" ile alınmadı; eşlenecek bir şey yok.'));
      const at = this.now();
      await tx.posTicketPayment.update({
        where: { id: paymentId },
        data: {
          matchStatus: body.result,
          matchedAt: at,
          matchedByName: ctx.staffName,
          matchNote: body.note?.trim() || null,
          ...(body.result === 'MATCHED' && body.cardLast4 ? { cardLast4: body.cardLast4 } : {}),
          ...(body.result === 'MATCHED' && body.authCode ? { authCode: body.authCode } : {}),
        },
      });
      await audit(tx, access, { action: 'pos.offline_card_matched', entityType: 'PosTicketPayment', entityId: paymentId, meta: { ticketId: id, from: p.matchStatus, to: body.result, amount: p.amount, name: p.name } });
      return ctx;
    });
    await this.logEvent(ctx, id, 'PAYMENT_MATCH', { paymentId, result: body.result, ...(body.note ? { note: body.note } : {}) });
    return { ticket: await this.fresh(ctx, id) };
  }

  /** Adisyonu kapat: kalan 0 olmalı (409 TICKET_UNBALANCED / PAYMENT_PENDING). */
  async close(access: Access, id: string) {
    const { t, ctx } = await this.prepare(access, id, 'POS_TAKE_PAYMENT');
    try {
      const res = await this.run(ctx, id, t.version, { type: 'CLOSE' } as TicketCommandDto);
      return { ticket: res.ticket };
    } finally {
      await this.release(ctx, id);
    }
  }

  /** Kapanmış adisyonu yeniden aç (onay kuralı: POS_APPROVE'lu yönetici muaf, değilse 403 POS_APPROVAL_REQUIRED). */
  async reopen(access: Access, id: string, body: ReasonBody) {
    const { t, ctx } = await this.prepare(access, id, 'POS_REOPEN');
    try {
      const res = await this.run(ctx, id, t.version, { type: 'REOPEN', reason: body.reason, reasonNote: body.reasonNote ?? null } as TicketCommandDto);
      return { ticket: res.ticket };
    } finally {
      await this.release(ctx, id);
    }
  }

  /**
   * Kapanmış adisyonu iptal et: yeniden açılır, ödemeleri silinir, adisyon iptal olur. Hepsi tek
   * veritabanı işlemindedir; yetki, sebep ve onay kuralları adım adım yapıldığındaki gibidir.
   */
  async cancel(access: Access, id: string, body: ReasonBody & { expectedVersion: number; approval?: ApprovalPinDto }) {
    const { t, ctx } = await this.prepare(access, id, 'POS_TICKET_CANCEL', { money: true });
    for (const p of CANCEL_PERMISSIONS) this.assertScope(access, p, t);
    if (t.status === 'OPEN') throw conflict('POS_TICKET_OPEN', tmsg('Adisyon zaten açık.'));
    if (t.status !== 'PAID') throw conflict('TICKET_CLOSED', tmsg('Bu adisyon iptal edilmiş ya da birleştirilmiş; düzeltilemez.'));
    if (!t.closedAt || t.closedAt.getTime() + PANEL_EDIT_WINDOW_DAYS * DAY_MS < this.now().getTime()) {
      throw conflict('POS_EDIT_WINDOW', tmsg('Kapanmış adisyon kapanıştan sonra {PANEL_EDIT_WINDOW_DAYS} gün içinde düzeltilebilir.', { PANEL_EDIT_WINDOW_DAYS }));
    }
    const steps = await this.db.run({ accountId: access.accountId }, async (tx) => {
      const blocked = await this.cancelBlocker(tx, id);
      if (blocked) throw conflict('POS_CANCEL_BLOCKED', blocked);
      const inner = async (kind: 'REOPEN' | 'PAYMENT_VOID') => {
        const options = await reasonOptions(tx, ctx.businessId, kind);
        return { reason: (options.find((o) => o.name === 'Diğer') ?? options[0])?.name ?? 'Diğer', reasonNote: `Kapalı adisyon iptali: ${body.reason}`.slice(0, 200) };
      };
      const voidReason = await inner('PAYMENT_VOID');
      const payments = await tx.posTicketPayment.findMany({ where: { ticketId: id, status: 'SUCCESS' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
      return [
        { type: 'REOPEN', ...(await inner('REOPEN')) },
        ...payments.map((p) => ({ type: 'PAYMENT_VOID', paymentId: p.id, ...voidReason })),
        { type: 'CANCEL_TICKET', reason: body.reason, reasonNote: body.reasonNote ?? null },
      ] as Omit<TicketCommandDto, 'clientOpId' | 'version'>[];
    });
    const chain = steps.map((s) => s.type);
    await this.tickets.commandChain({ ...ctx, cancelling: true }, id, body.expectedVersion, steps, body.approval, async (tx, ticket, ops) => {
      // Okuma ile yazma arasında kesilen belge de iptali durdurur.
      const docs = await tx.posFiscalDocument.count({ where: { ticketId: id, status: { in: ['OK', 'UNMATCHED'] }, kind: { in: ['ARCHIVE', 'INVOICE', 'ADDITION', 'RECEIPT', 'REFUND'] } } });
      if (docs) throw conflict('POS_CANCEL_BLOCKED', tmsg('Bu adisyonun mali belgesi kesilmiş. Adisyonu satış ekranından iade edin.'));
      await tx.posTicketEvent.create({
        data: { accountId: ctx.accountId, ticketId: id, type: 'PANEL_CORRECTION', payload: { panel: true, kind: 'CANCEL_CLOSED', reason: body.reason, chain, ops } as Prisma.InputJsonValue, versionAfter: ticket.version, terminalId: null, membershipId: ctx.membershipId, actorName: ctx.staffName },
      });
      await audit(tx, access, {
        action: 'pos.closed_ticket_cancelled',
        entityType: 'PosTicket',
        entityId: id,
        meta: { ticketNumber: t.number, branchId: t.branchId, total: ticket.total, payments: steps.length - 2, reason: body.reason, ...(body.reasonNote ? { reasonNote: body.reasonNote } : {}) },
      });
    });
    return { ticket: await this.fresh(ctx, id), chain };
  }

  /** Ödeme sil (yalnız açık adisyonda; motor kuralları). */
  async voidPayment(access: Access, id: string, paymentId: string, body: ReasonBody & { approval?: ApprovalPinDto; expectedVersion?: number }) {
    const { t, ctx } = await this.prepare(access, id, 'POS_PAYMENT_VOID', { money: true });
    try {
      const res = await this.run(ctx, id, body.expectedVersion ?? t.version, { type: 'PAYMENT_VOID', paymentId, reason: body.reason, reasonNote: body.reasonNote ?? null, ...(body.approval ? { approval: body.approval } : {}) } as TicketCommandDto);
      return { ticket: res.ticket };
    } finally {
      await this.release(ctx, id);
    }
  }

  /** Yanlışlıkla silinen ödemeyi geri getirir (motor kuralları). */
  async restorePayment(access: Access, id: string, paymentId: string, expectedVersion?: number) {
    const { t, ctx } = await this.prepare(access, id, 'POS_PAYMENT_VOID', { money: true });
    try {
      return { ticket: (await this.run(ctx, id, expectedVersion ?? t.version, { type: 'PAYMENT_RESTORE', paymentId } as TicketCommandDto)).ticket };
    } finally {
      await this.release(ctx, id);
    }
  }

  /**
   * Kasası sayılmış ödemeyi açık adisyonda iade et (iadenin yetkisi ve onay
   * kuralı). Para bugünden çıktığı için onaylı eski kapanış buna engel değildir.
   */
  async returnPayment(access: Access, id: string, paymentId: string, body: ReasonBody & { approval?: ApprovalPinDto; expectedVersion?: number }) {
    const { t, ctx } = await this.prepare(access, id, 'POS_REFUND');
    try {
      const res = await this.run(ctx, id, body.expectedVersion ?? t.version, { type: 'PAYMENT_RETURN', paymentId, reason: body.reason, reasonNote: body.reasonNote ?? null, ...(body.approval ? { approval: body.approval } : {}) } as TicketCommandDto);
      return { ticket: res.ticket };
    } finally {
      await this.release(ctx, id);
    }
  }

  /**
   * Kalem kaldır (iptal). Açık adisyonda doğrudan VOID_LINE; kapanmış
   * adisyonda 14 gün içinde REOPEN → VOID_LINE → CLOSE (tek istekte).
   */
  async removeLine(access: Access, id: string, lineId: string, body: RemoveBody) {
    const { t, ctx } = await this.prepare(access, id, 'POS_VOID', { money: true });
    const check = await this.db.run({ accountId: access.accountId }, async (tx) => {
      const lines = await tx.posTicketLine.findMany({ where: { ticketId: id } });
      const line = lines.find((l) => l.id === lineId);
      if (!line || line.parentLineId || line.removedAt) throw new NotFoundException({ statusCode: 404, code: 'POS_LINE_NOT_FOUND', message: 'Kalem bulunamadı.' });
      const full = Number(line.quantity);
      const qty = body.quantity !== undefined && body.quantity < full ? body.quantity : full;
      const unpaid = full - Number(line.paidQuantity);
      if (Number(line.paidQuantity) > 0 && qty > unpaid + 1e-9) {
        throw conflict('LINE_PAID', tmsg('{name} kaleminin {paidQuantity} adedi ödendi; önce ödemeyi silin ya da iade edin.', { name: line.name, paidQuantity: Number(line.paidQuantity) }), { lineId });
      }
      if (t.status === 'PAID') {
        // Kalem çıkınca toplam ödenenin altına düşüyorsa (önce iade/ödeme silme).
        const ticket = await tx.posTicket.findUniqueOrThrow({ where: { id } });
        const payments = await tx.posTicketPayment.findMany({ where: { ticketId: id, status: 'SUCCESS' }, select: { amount: true } });
        const paid = payments.reduce((a, p) => a + p.amount, 0);
        const ratio = 1 - qty / full;
        const subtree = new Set<string>([line.id]);
        for (let grew = true; grew; ) {
          grew = false;
          for (const l of lines) {
            if (l.parentLineId && subtree.has(l.parentLineId) && !subtree.has(l.id)) {
              subtree.add(l.id);
              grew = true;
            }
          }
        }
        const after = lines
          .filter((l) => !l.removedAt && (ratio > 0 || !subtree.has(l.id)))
          .map((l) => (subtree.has(l.id) ? { ...l, quantity: new Prisma.Decimal(Number(l.quantity) * ratio) } : l));
        const total = pricingOf({ ...ticket, lines: after }).total;
        if (total < paid) throw conflict('TICKET_OVERPAID', tmsg('Kalem çıkarılınca adisyon toplamı ödenenin altına düşer; önce iade yapın ya da ödemeyi silin.'), { total, paid });
      }
      return { name: line.name, quantity: qty };
    });

    const reason = { reason: body.reason, reasonNote: body.reasonNote ?? null };
    if (t.status === 'OPEN') {
      try {
        const res = await this.run(ctx, id, t.version, { type: 'VOID_LINE', lineId, quantity: check.quantity, ...reason } as TicketCommandDto);
        return { ticket: await this.fresh(ctx, id), chain: ['VOID_LINE'] };
      } finally {
        await this.release(ctx, id);
      }
    }
    if (t.status !== 'PAID') throw conflict('TICKET_CLOSED', tmsg('Bu adisyon iptal edilmiş ya da birleştirilmiş; düzeltilemez.'));
    if (!t.closedAt || t.closedAt.getTime() + PANEL_EDIT_WINDOW_DAYS * DAY_MS < this.now().getTime()) {
      throw conflict('POS_EDIT_WINDOW', tmsg('Kapanmış adisyon kapanıştan sonra {PANEL_EDIT_WINDOW_DAYS} gün içinde düzeltilebilir.', { PANEL_EDIT_WINDOW_DAYS }));
    }
    return this.correctClosed(access, ctx, id, t.version, { kind: 'REMOVE_LINE', lineId, name: check.name, quantity: check.quantity, reason: body.reason }, async (version) => {
      const res = await this.run(ctx, id, version, { type: 'VOID_LINE', lineId, quantity: check.quantity, ...reason } as TicketCommandDto);
      return { clientOpId: res.clientOpId, version: res.ticket.version, type: 'VOID_LINE' };
    });
  }

  /**
   * Kapanmış adisyonda düzeltme zinciri: REOPEN (iç adım, yetki genişletilir)
   * → düzeltme → kalan 0 ise CLOSE. Düzeltme başarısızsa adisyon yeniden
   * kapatılır. Sonunda `PANEL_CORRECTION` olayı zinciri ve adımların
   * `clientOpId`'lerini kaydeder.
   */
  private async correctClosed(
    access: Access,
    ctx: StaffCtx,
    id: string,
    version: number,
    what: { kind: 'REMOVE_LINE' | 'RESTORE_LINE' | 'CHANGE_PRODUCT'; lineId: string; name: string; quantity: number; reason?: string; toName?: string },
    step: (version: number) => Promise<{ clientOpId: string; version: number; type: string }>,
  ) {
    const inner: StaffCtx = { ...ctx, access: elevated(access, ['POS_REOPEN', 'POS_APPROVE', 'POS_TAKE_PAYMENT']) };
    const label =
      what.kind === 'REMOVE_LINE' ? `kalem kaldırma: ${what.name}` : what.kind === 'CHANGE_PRODUCT' ? `ürün değişimi: ${what.name} → ${what.toName ?? ''}` : `kalem geri alma: ${what.name}`;
    const ops: string[] = [];
    const chain: string[] = [];
    const originalClosedAt = (await this.db.run({ accountId: ctx.accountId }, (tx) => this.head(tx, id))).closedAt;
    try {
      // İç yeniden açmanın sebebi: işletmenin listesinde "Diğer" varsa o (açıklamayla), yoksa ilk sebep.
      const options = await this.db.run({ accountId: ctx.accountId }, (tx) => reasonOptions(tx, ctx.businessId, 'REOPEN'));
      const reopenReason = (options.find((o) => o.name === 'Diğer') ?? options[0])?.name ?? 'Diğer';
      const reopened = await this.run(inner, id, version, { type: 'REOPEN', reason: reopenReason, reasonNote: `Panel düzeltmesi (${label})`.slice(0, 200) } as TicketCommandDto);
      ops.push(reopened.clientOpId);
      chain.push('REOPEN');
      let done: Awaited<ReturnType<typeof step>>;
      try {
        done = await step(reopened.ticket.version);
      } catch (e) {
        // Geri al: adisyon yeniden kapanır (tutar değişmedi).
        try {
          const back = await this.run(inner, id, reopened.ticket.version, { type: 'CLOSE' } as TicketCommandDto);
          ops.push(back.clientOpId);
          chain.push('CLOSE');
          if (originalClosedAt) await this.db.run({ accountId: ctx.accountId }, (tx) => tx.posTicket.update({ where: { id }, data: { closedAt: originalClosedAt } }));
          await this.logEvent(ctx, id, 'PANEL_CORRECTION', { ...what, failed: true, chain, ops });
        } catch {
          /* kapatılamadıysa açık kalır; olay günlüğünde görünür */
        }
        throw e;
      }
      ops.push(done.clientOpId);
      chain.push(done.type);
      const v = (await this.fresh(ctx, id)) as unknown as { status: string; version: number; remaining?: number; total: number; paidTotal: number; pendingTotal?: number };
      const remaining = v.remaining ?? v.total - v.paidTotal - (v.pendingTotal ?? 0);
      if (v.status === 'OPEN' && remaining === 0 && !(v.pendingTotal ?? 0)) {
        const closed = await this.run(inner, id, v.version, { type: 'CLOSE' } as TicketCommandDto);
        ops.push(closed.clientOpId);
        chain.push('CLOSE');
        // 14 günlük düzeltme süresi ilk kapanıştan sayılır: düzeltme süreyi uzatmaz.
        if (originalClosedAt) await this.db.run({ accountId: ctx.accountId }, (tx) => tx.posTicket.update({ where: { id }, data: { closedAt: originalClosedAt } }));
      }
      await this.logEvent(ctx, id, 'PANEL_CORRECTION', { ...what, chain, ops });
      return { ticket: await this.fresh(ctx, id), chain };
    } finally {
      await this.release(ctx, id);
    }
  }

  /** 14 gün içinde iptal edilen kalemi geri al. */
  async restoreLine(access: Access, id: string, lineId: string) {
    const { t, ctx } = await this.prepare(access, id, 'POS_VOID', { money: true });
    const info = await this.db.run({ accountId: access.accountId }, async (tx) => {
      const line = await tx.posTicketLine.findUnique({ where: { id: lineId } });
      if (!line || line.ticketId !== id || line.parentLineId) throw new NotFoundException({ statusCode: 404, code: 'POS_LINE_NOT_FOUND', message: 'Kalem bulunamadı.' });
      if (!line.removedAt || line.removeKind !== 'VOID') throw conflict('POS_RESTORE_INVALID', tmsg('Yalnız iptal edilmiş kalem geri alınabilir.'));
      if (line.removedAt.getTime() + PANEL_EDIT_WINDOW_DAYS * DAY_MS < this.now().getTime()) {
        throw conflict('POS_EDIT_WINDOW', tmsg('İptal edilen kalem {PANEL_EDIT_WINDOW_DAYS} gün içinde geri alınabilir.', { PANEL_EDIT_WINDOW_DAYS }));
      }
      return { name: line.name, quantity: Number(line.quantity), removedAt: line.removedAt };
    });
    if (t.status !== 'OPEN' && t.status !== 'PAID') throw conflict('TICKET_CLOSED', tmsg('Bu adisyon iptal edilmiş ya da birleştirilmiş; düzeltilemez.'));
    if (t.status === 'PAID' && (!t.closedAt || t.closedAt.getTime() + PANEL_EDIT_WINDOW_DAYS * DAY_MS < this.now().getTime())) {
      throw conflict('POS_EDIT_WINDOW', tmsg('Kapanmış adisyon kapanıştan sonra {PANEL_EDIT_WINDOW_DAYS} gün içinde düzeltilebilir.', { PANEL_EDIT_WINDOW_DAYS }));
    }

    const step = async (version: number) => {
      // Kalem ve aynı anda kaldırılan alt satırları geri gelir; toplamlar ve satış kaydı
      // motorun kaydıyla yeniden hesaplanır (değişmeyen adisyon notu komutu).
      const rows = await this.db.run({ accountId: access.accountId }, async (tx) => {
        const all = await tx.posTicketLine.findMany({
          where: { ticketId: id },
          select: { id: true, parentLineId: true, removedAt: true, removeKind: true, removeReason: true, removeNote: true, removedByName: true, removedByMembershipId: true, total: true },
        });
        const ids = new Set([lineId]);
        for (let grew = true; grew; ) {
          grew = false;
          for (const l of all) {
            if (l.parentLineId && ids.has(l.parentLineId) && !ids.has(l.id) && l.removedAt?.getTime() === info.removedAt.getTime()) {
              ids.add(l.id);
              grew = true;
            }
          }
        }
        const picked = all.filter((l) => ids.has(l.id));
        await tx.posTicketLine.updateMany({ where: { id: { in: [...ids] } }, data: { removedAt: null, removedByName: null, removedByMembershipId: null, removeKind: null, removeReason: null, removeNote: null } });
        return picked;
      });
      const amount = rows.reduce((a, r) => a + r.total, 0);
      try {
        const cur = await this.db.run({ accountId: access.accountId }, (tx) => this.head(tx, id));
        const res = await this.run(ctx, id, version, { type: 'SET_TICKET_NOTE', ticketNote: cur.ticketNote } as TicketCommandDto);
        await this.logEvent(ctx, id, 'RESTORE_LINE', { lineId, name: info.name, quantity: info.quantity, recalcOpId: res.clientOpId }, amount);
        return { clientOpId: res.clientOpId, version: res.ticket.version, type: 'RESTORE_LINE' };
      } catch (e) {
        // Geri al: kalem yeniden kaldırılmış olur.
        await this.db.run({ accountId: access.accountId }, async (tx) => {
          for (const r of rows) {
            await tx.posTicketLine.update({ where: { id: r.id }, data: { removedAt: r.removedAt, removedByName: r.removedByName, removedByMembershipId: r.removedByMembershipId, removeKind: r.removeKind, removeReason: r.removeReason, removeNote: r.removeNote } });
          }
        });
        throw e;
      }
    };

    if (t.status === 'OPEN') {
      try {
        await step(t.version);
        return { ticket: await this.fresh(ctx, id), chain: ['RESTORE_LINE'] };
      } finally {
        await this.release(ctx, id);
      }
    }
    return this.correctClosed(access, ctx, id, t.version, { kind: 'RESTORE_LINE', lineId, name: info.name, quantity: info.quantity }, step);
  }

  // ---- ürün değiştirme ----

  /** Ürün değiştirmenin ortak kapısı: modül, şube kapsamı (iptal + fiyat), kasa kilidi, durum ve 14 gün. */
  private async prepareChange(access: Access, id: string) {
    const prep = await this.prepare(access, id, 'POS_VOID', { money: true });
    this.assertScope(access, 'POS_PRICE_OVERRIDE', prep.t);
    const t = prep.t;
    if (t.status !== 'OPEN' && t.status !== 'PAID') throw conflict('TICKET_CLOSED', tmsg('Bu adisyon iptal edilmiş ya da birleştirilmiş; düzeltilemez.'));
    if (t.status === 'PAID' && (!t.closedAt || t.closedAt.getTime() + PANEL_EDIT_WINDOW_DAYS * DAY_MS < this.now().getTime())) {
      throw conflict('POS_EDIT_WINDOW', tmsg('Kapanmış adisyon kapanıştan sonra {PANEL_EDIT_WINDOW_DAYS} gün içinde düzeltilebilir.', { PANEL_EDIT_WINDOW_DAYS }));
    }
    return prep;
  }

  /**
   * Değişimin hesabı. Kalem üst satır olmalı, ödenmiş ya da iade edilmiş adedi
   * olmamalı; yeni ürün aynı işletmede, şubede satışa açık, açık fiyatsız,
   * aynı satış birimiyle ve seçimsiz (varsayılan seçimlerle) satılabilir olmalı.
   */
  private async plan(tx: Tx, ctx: StaffCtx, ticketId: string, lineId: string, pick: ChangeProductPick): Promise<ChangePlan> {
    const ticket: TicketFull = await tx.posTicket.findUniqueOrThrow({ where: { id: ticketId } });
    const lines = await tx.posTicketLine.findMany({ where: { ticketId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    const line = lines.find((l) => l.id === lineId);
    if (!line || line.parentLineId || line.removedAt) throw new NotFoundException({ statusCode: 404, code: 'POS_LINE_NOT_FOUND', message: 'Kalem bulunamadı.' });
    if (line.menuItemId === pick.menuItemId) throw new BadRequestException({ statusCode: 400, code: 'POS_SAME_PRODUCT', message: 'Kalem zaten bu ürün; başka bir ürün seçin.' });
    if (Number(line.paidQuantity) > 0) throw conflict('LINE_PAID', tmsg('{name} kalemine ürün bazlı ödeme alındı; önce ödemeyi silin ya da iade edin.', { name: line.name }), { lineId });
    if (Number(line.refundedQuantity) > 0) throw conflict('LINE_REFUNDED', tmsg('{name} kaleminde iade var; ürünü değiştirilemez.', { name: line.name }), { lineId });

    await assertNotPackageLine(tx, line);

    const item = await tx.posMenuItem.findFirst({
      where: { id: pick.menuItemId, businessId: ctx.businessId },
      select: { id: true, name: true, code: true, productKey: true, kind: true, saleUnit: true, openPrice: true, menuCategory: { select: { name: true } } },
    });
    if (!item) throw new NotFoundException({ statusCode: 404, code: 'POS_ITEM_NOT_FOUND', message: 'Ürün bulunamadı.' });
    if (item.openPrice) throw new BadRequestException({ statusCode: 400, code: 'POS_OPEN_PRICE', message: tmsg('{name} açık fiyatlı; satış ekranından fiyat girilerek satılır.', { name: item.name }) });
    if (line.menuItemId) {
      const old = await tx.posMenuItem.findUnique({ where: { id: line.menuItemId }, select: { saleUnit: true } });
      if (old && old.saleUnit !== item.saleUnit) throw new BadRequestException({ statusCode: 400, code: 'POS_UNIT_MISMATCH', message: 'Satış birimi farklı ürüne (adet ↔ kilogram) değiştirilemez.' });
    }
    // Fiyat: satıştaki kuralın aynısı (zamanı gelen ileri tarihli fiyat, şube fiyatı, kanal fiyatı).
    await applyDuePrices(tx, ctx.accountId, ctx.businessId);
    const defs = await loadMenuDefs(tx, ctx.businessId, ctx.branchId, [item.id]);
    await applyCenterTaxes(tx, ticket.revenueCenterId, ctx.businessId, defs);
    await applyChannel(tx, ctx.branchId, ticket.orderType, defs, ticket);
    const def = defs.items.get(item.id);
    const row = defs.rows.get(item.id);
    if (!def || !row || !effectivePrice(row, row.prices[0]).available) throw conflict('POS_ITEM_UNAVAILABLE', tmsg('{name} bu şubede satışa kapalı.', { name: item.name }));
    let r: ReturnType<typeof resolveSelection>;
    try {
      r = resolveSelection(def, {});
    } catch (e) {
      if (e instanceof SelectionError) throw new BadRequestException({ statusCode: 400, code: 'POS_SELECTION_REQUIRED', message: tmsg('{name} seçim istiyor (boy ya da menü bileşeni); bu ürüne satış ekranından geçin.', { name: item.name }) });
      throw e;
    }

    const qty = Number(line.quantity);
    const live = lines.filter((l) => !l.removedAt);
    const subtreeIds = new Set([line.id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const l of live) {
        if (l.parentLineId && subtreeIds.has(l.parentLineId) && !subtreeIds.has(l.id)) {
          subtreeIds.add(l.id);
          grew = true;
        }
      }
    }
    const oldChildren = live.filter((l) => l.id !== line.id && subtreeIds.has(l.id));
    const oldAmount = line.total + oldChildren.reduce((a, c) => a + c.total, 0);

    // Yeni alt satırlar (bellekte; yazım `writeChildren` ile aynı kuralla).
    const fakeChildren: LineRow[] = [];
    const flatten = (list: ResolvedChild[], parentId: string, parentQty: number) => {
      for (const c of list) {
        const q = roundQty(parentQty * c.unitQuantity);
        const fid = randomUUID();
        fakeChildren.push({ ...line, id: fid, parentLineId: parentId, menuItemId: c.menuItemId ?? null, kind: c.kind, name: c.name, productKey: c.productKey, taxRateBp: c.taxRateBp, unitPrice: c.unitPrice, quantity: new Prisma.Decimal(q), portionMilli: c.portionMilli ?? null, total: amountOf(c.unitPrice, q), treat: false, discountType: null, discountValue: null, discountMaxAmount: null, promoDiscount: 0, removedAt: null });
        flatten(c.children, fid, q);
      }
    };
    flatten(r.children, line.id, qty);
    const childAmount = fakeChildren.reduce((a, c) => a + c.total, 0);
    const listUnitPrice = r.unitPrice;
    let unitPrice = r.unitPrice;
    const keepPrice = !!pick.keepPrice;
    if (keepPrice) {
      unitPrice = Math.round((oldAmount - childAmount) / qty);
      if (unitPrice < 0) throw new BadRequestException({ statusCode: 400, code: 'POS_KEEP_PRICE_IMPOSSIBLE', message: 'Yeni ürünün seçim tutarı eski kalem tutarını aşıyor; fiyat korunamaz.' });
    }
    const newTop: LineRow = { ...line, menuItemId: item.id, name: r.name, unitPrice, total: amountOf(unitPrice, qty), portionMilli: r.portionMilli ?? null, taxRateBp: def.taxRateBp, promoDiscount: 0 };
    const before = pricingOf({ ...ticket, lines });
    const after = pricingOf({ ...ticket, lines: [...lines.filter((l) => !subtreeIds.has(l.id)), newTop, ...fakeChildren] });
    fits(after.total);
    const payments = await tx.posTicketPayment.findMany({ where: { ticketId }, select: { amount: true, status: true } });
    const paid = payments.filter((p) => p.status === 'SUCCESS').reduce((a, p) => a + p.amount, 0);
    const pending = payments.filter((p) => p.status === 'PENDING').reduce((a, p) => a + p.amount, 0);
    const newAmount = newTop.total + childAmount;
    return {
      line,
      oldChildren,
      item: { id: item.id, name: item.name, code: item.code, productKey: item.productKey, taxRateBp: def.taxRateBp, kind: item.kind, categoryName: item.menuCategory?.name ?? null },
      name: r.name,
      unitPrice,
      listUnitPrice,
      portionMilli: r.portionMilli ?? null,
      configKey: r.configKey,
      children: r.children,
      quantity: qty,
      keepPrice,
      from: { menuItemId: line.menuItemId, name: line.name, unitPrice: line.unitPrice, amount: oldAmount },
      to: { menuItemId: item.id, name: r.name, unitPrice, listUnitPrice, amount: newAmount },
      totalBefore: before.total,
      totalAfter: after.total,
      diff: after.total - before.total,
      paid,
      pending,
    };
  }

  /** Önizlemenin ödeme ve stok özeti. */
  private async describe(tx: Tx, ctx: StaffCtx, status: string, p: ChangePlan) {
    const covered = p.paid + p.pending;
    const outcome = p.totalAfter < covered ? 'BLOCKED' : status === 'PAID' ? (p.totalAfter === covered ? 'STAYS_CLOSED' : 'REOPENS') : 'OPEN';
    const keys = [p.line.productKey, p.item.productKey];
    const [setting, recipes] = await Promise.all([
      tx.stockSettings.findUnique({ where: { businessId: ctx.businessId }, select: { saleDeduction: true } }),
      tx.stockRecipe.findMany({ where: { businessId: ctx.businessId, kind: 'MENU', archivedAt: null, ignored: false, productKey: { in: keys } }, select: { productKey: true } }),
    ]);
    const has = new Set(recipes.map((x) => x.productKey));
    return {
      lineId: p.line.id,
      quantity: p.quantity,
      keepPrice: p.keepPrice,
      from: p.from,
      to: p.to,
      lineDiff: p.to.amount - p.from.amount,
      ticket: {
        status,
        totalBefore: p.totalBefore,
        totalAfter: p.totalAfter,
        diff: p.diff,
        paid: p.paid,
        pending: p.pending,
        /** Değişimden sonra ödenmesi gereken (artı) ya da fazla ödenmiş (eksi) tutar. */
        balanceAfter: p.totalAfter - covered,
        /** OPEN: açık adisyon; STAYS_CLOSED: kapalı kalır; REOPENS: kalan için açık kalır; BLOCKED: toplam ödenenin altına düşer. */
        outcome,
      },
      stock: {
        saleDeduction: !!setting?.saleDeduction,
        fromRecipe: has.has(p.line.productKey),
        toRecipe: has.has(p.item.productKey),
      },
      /** Bu değişim için gereken ek yetki (fiyat artışı). */
      needsIncrease: p.diff > 0,
    };
  }

  /** Kalemin yerine geçebilecek ürünler: şubede satışta, açık fiyatsız, aynı satış birimi; şube/kanal fiyatıyla. */
  async productCandidates(access: Access, id: string, lineId: string, q?: string) {
    const { ctx } = await this.prepareChange(access, id);
    return this.db.run({ accountId: access.accountId }, async (tx) => {
      const line = await tx.posTicketLine.findUnique({ where: { id: lineId }, select: { ticketId: true, parentLineId: true, removedAt: true, menuItemId: true, quantity: true, unitPrice: true, total: true } });
      if (!line || line.ticketId !== id || line.parentLineId || line.removedAt) throw new NotFoundException({ statusCode: 404, code: 'POS_LINE_NOT_FOUND', message: 'Kalem bulunamadı.' });
      const ticket = await tx.posTicket.findUniqueOrThrow({ where: { id }, select: { orderType: true, tableId: true } });
      const unit = line.menuItemId ? (await tx.posMenuItem.findUnique({ where: { id: line.menuItemId }, select: { saleUnit: true } }))?.saleUnit : null;
      const needle = foldTr(q ?? '');
      const rows = await tx.posMenuItem.findMany({
        where: { businessId: ctx.businessId, archivedAt: null, active: true, openPrice: false, ...(unit ? { saleUnit: unit } : {}), ...(line.menuItemId ? { id: { not: line.menuItemId } } : {}) },
        select: { id: true, name: true, code: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      const hits = rows.filter((x) => !needle || foldTr(x.name).includes(needle) || foldTr(x.code ?? '').includes(needle)).slice(0, 40);
      if (!hits.length) return { items: [], current: { unitPrice: line.unitPrice, quantity: Number(line.quantity) } };
      const defs = await loadMenuDefs(tx, ctx.businessId, ctx.branchId, hits.map((h) => h.id));
      await applyChannel(tx, ctx.branchId, ticket.orderType, defs, ticket);
      const items = hits.flatMap((h) => {
        const def = defs.items.get(h.id);
        const row = defs.rows.get(h.id);
        if (!def || !row || !effectivePrice(row, row.prices[0]).available) return [];
        try {
          const r = resolveSelection(def, {});
          return [{ menuItemId: h.id, name: h.name, code: h.code, categoryName: row.menuCategory?.name ?? null, unitPrice: r.unitTotal, needsSelection: false }];
        } catch (e) {
          if (e instanceof SelectionError) return [{ menuItemId: h.id, name: h.name, code: h.code, categoryName: row.menuCategory?.name ?? null, unitPrice: def.price, needsSelection: true }];
          throw e;
        }
      });
      return { items, current: { unitPrice: line.unitPrice, quantity: Number(line.quantity) } };
    });
  }

  /** Değişimi uygulamadan hesaplar: eski/yeni tutar, adisyon toplamı, ödeme farkı ve stok etkisi. */
  async previewChangeProduct(access: Access, id: string, lineId: string, pick: ChangeProductPick) {
    const { t, ctx } = await this.prepareChange(access, id);
    return this.db.run({ accountId: access.accountId }, async (tx) => {
      const p = await this.plan(tx, ctx, id, lineId, pick);
      const d = await this.describe(tx, ctx, t.status, p);
      return { ...d, allowed: !(d.needsIncrease && !access.coversBranch('POS_PRICE_INCREASE', { id: t.branchId, businessId: t.businessId })) };
    });
  }

  /** Alt satırları yazar (satış motorundaki `createChildren` kuralıyla). */
  private async writeChildren(tx: Tx, ctx: StaffCtx, ticketId: string, parentId: string, categoryName: string | null, children: ResolvedChild[], parentQty: number, order: number, treat: boolean): Promise<number> {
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
          treat,
          sentAt: new Date(),
        },
      });
      if (c.children.length) n = await this.writeChildren(tx, ctx, ticketId, row.id, c.categoryName ?? categoryName, c.children, qty, n, treat);
    }
    return n;
  }

  /**
   * Satılmış kalemin ürününü değiştir. Açık adisyonda doğrudan; kapanmış
   * adisyonda 14 gün içinde REOPEN → değişim → (kalan 0 ise) CLOSE. Toplam
   * ödenenin altına düşerse 409 TICKET_OVERPAID (önce iade ya da "fiyatı koru").
   * Toplam artarsa `POS_PRICE_INCREASE` de gerekir; kapanmış adisyon kalan
   * ödenene kadar açık kalır.
   */
  async changeProduct(access: Access, id: string, lineId: string, body: ChangeProductBody) {
    const { t, ctx } = await this.prepareChange(access, id);
    const first = await this.db.run({ accountId: access.accountId }, async (tx) => {
      const p = await this.plan(tx, ctx, id, lineId, body);
      return { p, d: await this.describe(tx, ctx, t.status, p) };
    });
    if (first.d.needsIncrease) this.assertScope(access, 'POS_PRICE_INCREASE', t);
    if (first.d.ticket.outcome === 'BLOCKED') {
      throw conflict('TICKET_OVERPAID', tmsg('Ürün değişince adisyon toplamı ödenenin altına düşer; "fiyatı koru"yu seçin ya da önce iade yapın.'), { total: first.p.totalAfter, paid: first.p.paid });
    }
    const reason = body.reason.trim();
    const reasonNote = body.reasonNote?.trim() || null;
    let applied: ChangePlan | null = null;

    const step = async (version: number) => {
      // Adisyon yeniden açılmış olabilir: hesap güncel satırlarla yeniden yapılır.
      const written = await this.db.run({ accountId: access.accountId }, async (tx) => {
        const p = await this.plan(tx, ctx, id, lineId, body);
        const now = this.now();
        const oldIds = p.oldChildren.map((c) => c.id);
        if (oldIds.length) await tx.posTicketLine.updateMany({ where: { id: { in: oldIds } }, data: { removedAt: now, removedByName: ctx.staffName, removedByMembershipId: ctx.membershipId, removeKind: 'REPLACED', removeReason: reason, removeNote: reasonNote } });
        const maxOrder = await tx.posTicketLine.aggregate({ where: { ticketId: id }, _max: { sortOrder: true } });
        const created: string[] = [];
        const before = new Set((await tx.posTicketLine.findMany({ where: { ticketId: id }, select: { id: true } })).map((x) => x.id));
        await this.writeChildren(tx, ctx, id, p.line.id, p.item.categoryName, p.children, p.quantity, (maxOrder._max.sortOrder ?? 0) + 1, p.line.treat);
        for (const x of await tx.posTicketLine.findMany({ where: { ticketId: id }, select: { id: true } })) if (!before.has(x.id)) created.push(x.id);
        let treatCost: number | null = p.line.treatCost;
        if (p.line.treat) {
          const kids = await tx.posTicketLine.findMany({ where: { id: { in: created } }, select: { productKey: true, quantity: true, portionMilli: true } });
          treatCost = await treatCostOf(tx, ctx.businessId, [{ productKey: p.item.productKey, quantity: p.quantity, portionMilli: p.portionMilli }, ...kids]);
        }
        await tx.posTicketLine.update({
          where: { id: p.line.id },
          data: {
            menuItemId: p.item.id,
            kind: p.item.kind === 'SET' ? 'SET' : 'ITEM',
            name: p.name,
            code: p.item.code,
            productKey: p.item.productKey,
            categoryName: p.item.categoryName,
            taxRateBp: p.item.taxRateBp,
            unitPrice: p.unitPrice,
            total: amountOf(p.unitPrice, p.quantity),
            portionMilli: p.portionMilli,
            configKey: p.configKey,
            listUnitPrice: p.keepPrice && p.listUnitPrice !== p.unitPrice ? p.listUnitPrice : null,
            priceReason: p.keepPrice && p.listUnitPrice !== p.unitPrice ? 'Ürün değişimi (tutar korundu)' : null,
            treatCost,
            promoDiscount: 0,
            promoId: null,
            promoName: null,
          },
        });
        return { p, created };
      });
      const revert = () =>
        this.db.run({ accountId: access.accountId }, async (tx) => {
          const o = written.p.line;
          await tx.posTicketLine.deleteMany({ where: { id: { in: written.created } } });
          if (written.p.oldChildren.length) {
            for (const c of written.p.oldChildren) {
              await tx.posTicketLine.update({ where: { id: c.id }, data: { removedAt: null, removedByName: null, removedByMembershipId: null, removeKind: null, removeReason: null, removeNote: null } });
            }
          }
          await tx.posTicketLine.update({
            where: { id: o.id },
            data: { menuItemId: o.menuItemId, kind: o.kind, name: o.name, code: o.code, productKey: o.productKey, categoryName: o.categoryName, taxRateBp: o.taxRateBp, unitPrice: o.unitPrice, total: o.total, portionMilli: o.portionMilli, configKey: o.configKey, listUnitPrice: o.listUnitPrice, priceReason: o.priceReason, treatCost: o.treatCost, promoDiscount: o.promoDiscount, promoId: o.promoId, promoName: o.promoName },
          });
        });
      try {
        // Toplamlar, satış kaydı ve stok uzlaştırması motorun kaydıyla (değişmeyen adisyon notu komutu).
        const cur = await this.db.run({ accountId: access.accountId }, (tx) => this.head(tx, id));
        const res = await this.run(ctx, id, version, { type: 'SET_TICKET_NOTE', ticketNote: cur.ticketNote } as TicketCommandDto);
        const p = written.p;
        await this.logEvent(
          ctx,
          id,
          'CHANGE_PRODUCT',
          { lineId, name: p.from.name, quantity: p.quantity, from: p.from, to: p.to, keepPrice: p.keepPrice, totalBefore: p.totalBefore, totalAfter: p.totalAfter, reason, reasonNote, recalcOpId: res.clientOpId },
          p.diff,
        );
        applied = p;
        return { clientOpId: res.clientOpId, version: res.ticket.version, type: 'CHANGE_PRODUCT' };
      } catch (e) {
        await revert();
        throw e;
      }
    };

    const result =
      t.status === 'OPEN'
        ? await (async () => {
            try {
              await step(t.version);
              return { ticket: await this.fresh(ctx, id), chain: ['CHANGE_PRODUCT'] };
            } finally {
              await this.release(ctx, id);
            }
          })()
        : await this.correctClosed(access, ctx, id, t.version, { kind: 'CHANGE_PRODUCT', lineId, name: first.p.from.name, toName: first.p.to.name, quantity: first.p.quantity, reason }, step);

    const p = applied as ChangePlan | null;
    if (p) {
      await this.db.run({ accountId: access.accountId }, async (tx) => {
        const head = await this.head(tx, id);
        await audit(tx, access, {
          action: 'pos.line_product_changed',
          entityType: 'PosTicketLine',
          entityId: lineId,
          meta: {
            ticketId: id,
            ticketNumber: head.number,
            branchId: head.branchId,
            quantity: p.quantity,
            from: { menuItemId: p.from.menuItemId, name: p.from.name, amount: p.from.amount },
            to: { menuItemId: p.to.menuItemId, name: p.to.name, amount: p.to.amount, listUnitPrice: p.to.listUnitPrice },
            keepPrice: p.keepPrice,
            totalBefore: p.totalBefore,
            totalAfter: p.totalAfter,
            diff: p.diff,
            statusAfter: head.status,
            reason,
            ...(reasonNote ? { reasonNote } : {}),
          },
        });
      });
    }
    return { ...result, change: p ? { from: p.from, to: p.to, diff: p.diff, totalBefore: p.totalBefore, totalAfter: p.totalAfter } : null };
  }
}
