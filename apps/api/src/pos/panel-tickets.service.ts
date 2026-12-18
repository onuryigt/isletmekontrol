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
 */
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { moduleDisabled } from '../modules/errors';
import { actorName } from '../stock/stock-common';
import type { TicketCommandDto } from './pos.dto';
import type { StaffCtx } from './pos-auth.service';
import { reasonOptions } from './ticket-ops';
import { pricingOf, PosTicketsService } from './tickets.service';

/** Kapanmış adisyonda panelden düzeltme süresi (Kardo: 14 gün). */
export const PANEL_EDIT_WINDOW_DAYS = 14;
const DAY_MS = 86_400_000;
const PANEL_TERMINAL_NAME = 'Panel';
/** Motor terminalsiz bağlamı (`terminalId: null`) panel işlemi sayar. */
const NO_TERMINAL = null as unknown as StaffCtx['terminalId'];

const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });

/** Olay günlüğü türlerinin panel etiketleri. */
export const EVENT_LABEL: Record<string, string> = {
  OPEN: 'Adisyon açıldı',
  ADD_ITEM: 'Ürün eklendi',
  SET_QUANTITY: 'Adet değişti',
  REMOVE_LINE: 'Taslak kalem çıkarıldı',
  SET_CUSTOMER: 'Müşteri',
  PAY: 'Ödeme alındı',
  DISCARD: 'Boş adisyon kapatıldı',
  UPDATE_LINE: 'Kalem seçimi değişti',
  SET_NOTE: 'Kalem notu',
  SET_INFO: 'Kişi / müşteri adı',
  SET_WAITER: 'Garson atandı',
  SET_WAITER_HANDOVER: 'Garson devredildi',
  SET_STAGE: 'Masa durumu',
  SET_TICKET_NOTE: 'Adisyon notu',
  TAKEOVER: 'Adisyon devralındı',
  TREAT: 'İkram',
  UNTREAT: 'İkram kaldırıldı',
  VOID_LINE: 'Kalem iptali',
  WASTE_LINE: 'Zayi',
  DISCOUNT: 'İndirim',
  REMOVE_DISCOUNT: 'İndirim kaldırıldı',
  SERVICE_CHARGE: 'Servis ücreti',
  PRICE_OVERRIDE: 'Fiyat değişikliği',
  CANCEL_TICKET: 'Adisyon iptali',
  MOVE_TABLE: 'Masa taşıma',
  MERGE: 'Birleştirme',
  UNDO_MERGE: 'Birleştirme geri alındı',
  MOVE_LINES: 'Ürün taşıma',
  SET_SPLIT: 'Hesap bölme',
  CLOSE: 'Adisyon kapatıldı',
  PAYMENT_VOID: 'Ödeme silindi',
  PAYMENT_EDIT: 'Ödeme düzeltildi',
  REOPEN: 'Adisyon yeniden açıldı',
  REFUND: 'İade',
  REFUND_RESULT: 'Cihaz iade sonucu',
  RESTORE_LINE: 'Kaldırılan kalem geri alındı',
  PANEL_CORRECTION: 'Panel düzeltmesi',
  PAYMENT_RESULT: 'Terminal yanıtı',
  PAYMENT_VOID_RESULT: 'Cihazda iptal yanıtı',
  PAYMENT_CHECK: 'Terminal sorgusu',
  // POS-10b
  PAYMENT_MATCH: 'Kart ödemesi eşlendi (sonra eşle)',
  PAYMENT_CANCEL: 'Terminal isteği iptal edildi',
};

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
  private async ctxFor(tx: Tx, access: Access, t: { branchId: string; businessId: string }): Promise<StaffCtx> {
    const branch = await tx.branch.findUnique({
      where: { id: t.branchId },
      select: { name: true, timezone: true, business: { select: { name: true, timezone: true, currency: true } } },
    });
    if (!branch) throw new NotFoundException('Şube bulunamadı.');
    return {
      accountId: access.accountId,
      businessId: t.businessId,
      branchId: t.branchId,
      terminalId: NO_TERMINAL,
      terminalName: PANEL_TERMINAL_NAME,
      branchName: branch.name,
      businessName: branch.business.name,
      timezone: branch.timezone ?? branch.business.timezone,
      currency: branch.business.currency,
      membershipId: access.membershipId,
      userId: access.userId,
      staffName: (await actorName(tx, access)) || 'Panel',
      access,
    };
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
      throw conflict('CLOSING_LOCKED', `${locked.businessDate} gününün kasa kapanışı onaylandı; bu adisyonda parasal düzeltme yapılamaz. Önce kapanışın onayı geri alınmalı.`, { businessDate: locked.businessDate });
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

  private run(ctx: StaffCtx, id: string, version: number, body: Omit<TicketCommandDto, 'clientOpId' | 'version'>) {
    const clientOpId = randomUUID();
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

  // ---- okuma ----

  /** Satış kaydından POS adisyonu: adisyon, olay günlüğü (zaman çizelgesi), iadeler, düzenleme durumu. */
  async bySale(access: Access, saleId: string) {
    this.assertModule(access);
    return this.db.run({ accountId: access.accountId }, async (tx) => {
      let t = await tx.posTicket.findFirst({ where: { saleId }, select: { id: true } });
      if (!t) {
        // İade fişi (RETURN) → adisyon.
        const r = await tx.posRefund.findFirst({ where: { saleId }, select: { ticketId: true } });
        if (r) t = { id: r.ticketId };
      }
      if (!t) throw new NotFoundException({ statusCode: 404, code: 'POS_TICKET_NOT_FOUND', message: 'Bu fiş satış ekranından gelmiyor.' });
      return this.detailIn(tx, access, t.id);
    });
  }

  /** Adisyon kimliğiyle aynı görünüm. */
  async detail(access: Access, id: string) {
    this.assertModule(access);
    return this.db.run({ accountId: access.accountId }, (tx) => this.detailIn(tx, access, id));
  }

  private async detailIn(tx: Tx, access: Access, id: string) {
    const head = await this.head(tx, id);
    if (!access.coversBranch('SALES_VIEW', { id: head.branchId, businessId: head.businessId })) {
      throw new ForbiddenException('Bu şubenin satışlarını göremezsiniz.');
    }
    const ctx = await this.ctxFor(tx, access, head);
    const [ticket, events, refunds, locked, methods] = await Promise.all([
      this.tickets.get(ctx, id),
      tx.posTicketEvent.findMany({ where: { ticketId: id }, orderBy: [{ createdAt: 'asc' }, { versionAfter: 'asc' }] }),
      tx.posRefund.findMany({ where: { ticketId: id, saleId: { not: null } }, orderBy: { seq: 'asc' } }),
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
    const removedLines = await tx.posTicketLine.findMany({
      where: { ticketId: id, parentLineId: null, removeKind: 'VOID', removedAt: { not: null } },
      select: { id: true, removedAt: true },
    });
    const has = (p: string) => access.coversBranch(p, { id: head.branchId, businessId: head.businessId });
    // Kalem geri almada toplamları yeniden hesaplatan iç komut zaman çizelgesinde gösterilmez.
    const hidden = new Set(events.filter((e) => e.type === 'RESTORE_LINE').map((e) => (e.payload as Record<string, unknown> | null)?.recalcOpId).filter((x): x is string => typeof x === 'string'));
    return {
      ticket,
      events: events.filter((e) => !e.clientOpId || !hidden.has(e.clientOpId)).map((e) => {
        const payload = (e.payload ?? null) as Record<string, unknown> | null;
        return {
          id: e.id,
          at: e.createdAt,
          type: e.type,
          label: e.type === 'REFUND' && payload?.pendingDeviceRefund === true ? 'Cihaz iade isteği' : (EVENT_LABEL[e.type] ?? e.type),
          actorName: e.actorName,
          membershipId: e.membershipId,
          terminalName: e.terminalId ? (termName.get(e.terminalId) ?? null) : PANEL_TERMINAL_NAME,
          amount: e.amount,
          approverName: e.approvalId ? (approverOf.get(e.approvalId) ?? null) : null,
          panel: !e.terminalId || payload?.panel === true,
          version: e.versionAfter,
          payload,
        };
      }),
      refunds: refunds.map((r) => ({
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
      paymentMethods: methods,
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
          /** POS-10b: "sonra eşle" kart ödemesini eşleme. */
          matchPayment: has('POS_PAYMENT_EDIT'),
        },
        /** POS-6: fiş yazdırma. */
        printable: false,
      },
    };
  }

  // ---- yazma ----

  /** Ödeme ekle (kaynak PANEL). Tutar verilmezse kalanın tamamı. */
  async addPayment(access: Access, id: string, body: PaymentBody) {
    const { t, ctx } = await this.prepare(access, id, 'POS_TAKE_PAYMENT', { money: true });
    const before = await this.db.run({ accountId: access.accountId }, (tx) => tx.posTicketPayment.findMany({ where: { ticketId: id }, select: { id: true } }));
    const known = new Set(before.map((p) => p.id));
    const dto: Omit<TicketCommandDto, 'clientOpId' | 'version'> = { type: 'PAY', paymentMethodId: body.paymentMethodId } as TicketCommandDto;
    if (body.amount !== undefined) Object.assign(dto, { mode: 'AMOUNT', amount: body.amount });
    else Object.assign(dto, { mode: 'FULL' });
    if (body.note) Object.assign(dto, { note: body.note });
    try {
      const res = await this.run(ctx, id, t.version, dto);
      // Kaynak ve not: motor panel bağlamında yazmadıysa burada tamamlanır.
      await this.db.run({ accountId: access.accountId }, async (tx) => {
        const added = (await tx.posTicketPayment.findMany({ where: { ticketId: id }, select: { id: true, source: true, note: true } })).filter((p) => !known.has(p.id));
        for (const p of added) {
          if (p.source !== 'PANEL' || (body.note && !p.note)) await tx.posTicketPayment.update({ where: { id: p.id }, data: { source: 'PANEL', ...(body.note && !p.note ? { note: body.note } : {}) } });
        }
      });
      return { ticket: await this.fresh(ctx, id) };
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
      if (!p.matchStatus) throw conflict('POS_PAYMENT_NOT_MATCHABLE', 'Bu ödeme "sonra eşle" ile alınmadı; eşlenecek bir şey yok.');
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

  /** Ödeme sil (yalnız açık adisyonda; motor kuralları). */
  async voidPayment(access: Access, id: string, paymentId: string, body: ReasonBody) {
    const { t, ctx } = await this.prepare(access, id, 'POS_PAYMENT_VOID', { money: true });
    try {
      const res = await this.run(ctx, id, t.version, { type: 'PAYMENT_VOID', paymentId, reason: body.reason, reasonNote: body.reasonNote ?? null } as TicketCommandDto);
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
        throw conflict('LINE_PAID', `${line.name} kaleminin ${Number(line.paidQuantity)} adedi ödendi; önce ödemeyi silin.`, { lineId });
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
        if (total < paid) throw conflict('TICKET_OVERPAID', 'Kalem çıkarılınca adisyon toplamı ödenenin altına düşer; önce iade yapın ya da ödemeyi silin.', { total, paid });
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
    if (t.status !== 'PAID') throw conflict('TICKET_CLOSED', 'Bu adisyon iptal edilmiş ya da birleştirilmiş; düzeltilemez.');
    if (!t.closedAt || t.closedAt.getTime() + PANEL_EDIT_WINDOW_DAYS * DAY_MS < this.now().getTime()) {
      throw conflict('POS_EDIT_WINDOW', `Kapanmış adisyon kapanıştan sonra ${PANEL_EDIT_WINDOW_DAYS} gün içinde düzeltilebilir.`);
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
    what: { kind: 'REMOVE_LINE' | 'RESTORE_LINE'; lineId: string; name: string; quantity: number; reason?: string },
    step: (version: number) => Promise<{ clientOpId: string; version: number; type: string }>,
  ) {
    const inner: StaffCtx = { ...ctx, access: elevated(access, ['POS_REOPEN', 'POS_APPROVE', 'POS_TAKE_PAYMENT']) };
    const label = what.kind === 'REMOVE_LINE' ? `kalem kaldırma: ${what.name}` : `kalem geri alma: ${what.name}`;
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
      if (!line.removedAt || line.removeKind !== 'VOID') throw conflict('POS_RESTORE_INVALID', 'Yalnız iptal edilmiş kalem geri alınabilir.');
      if (line.removedAt.getTime() + PANEL_EDIT_WINDOW_DAYS * DAY_MS < this.now().getTime()) {
        throw conflict('POS_EDIT_WINDOW', `İptal edilen kalem ${PANEL_EDIT_WINDOW_DAYS} gün içinde geri alınabilir.`);
      }
      return { name: line.name, quantity: Number(line.quantity), removedAt: line.removedAt };
    });
    if (t.status !== 'OPEN' && t.status !== 'PAID') throw conflict('TICKET_CLOSED', 'Bu adisyon iptal edilmiş ya da birleştirilmiş; düzeltilemez.');
    if (t.status === 'PAID' && (!t.closedAt || t.closedAt.getTime() + PANEL_EDIT_WINDOW_DAYS * DAY_MS < this.now().getTime())) {
      throw conflict('POS_EDIT_WINDOW', `Kapanmış adisyon kapanıştan sonra ${PANEL_EDIT_WINDOW_DAYS} gün içinde düzeltilebilir.`);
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
}
