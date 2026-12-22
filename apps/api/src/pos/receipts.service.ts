/**
 * D1-2: satış ekranında "Önceki adisyonlar" (Kardo `/receipt_history`).
 * Şubenin kapanmış (ödenmiş ya da iptal) adisyonları sayfalı; tarih
 * aralığı, masa, personel, ödeme yöntemi, durum ve numara süzgeçleri.
 * Detay: fiş görünümü, açan/kapatan, fiyat değişiklikleri, ödemeler,
 * çıkarılan kalemler ve olay günlüğü.
 */
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { zonedInstant } from '../common/clock';
import { PrismaService } from '../db/prisma.service';
import { eventPayloadFor, seesCost } from '../stock/cost-access';
import type { StaffCtx } from './pos-auth.service';
import type { ReceiptQueryDto } from './pos-d1a.dto';
import { PAID_STATUSES } from './payments';
import { TICKET_INCLUDE as INCLUDE, removedRows, ticketView } from './tickets.service';
import { assertVisible, seesAll, seesTotals, visibleWhere } from './ticket-scope';

export const RECEIPT_PAGE_SIZE = 20;
/** Tarih verilmezse son 7 gün. Bir sorguda en çok 92 gün. */
export const RECEIPT_DEFAULT_DAYS = 7;
export const RECEIPT_MAX_DAYS = 92;

/**
 * Fiyatı değiştiren komutlar (detayda "fiyat değişiklikleri"). POS-4 ile
 * gelenler (indirim, ikram, fiyat değiştirme, servis ücreti) dahil.
 */
export const PRICE_EVENT_TYPES = ['PRICE_OVERRIDE', 'DISCOUNT', 'REMOVE_DISCOUNT', 'TREAT', 'UNTREAT', 'SERVICE_CHARGE'] as const;

/** Olay türlerinin Türkçe adı (detaydaki işlem geçmişi). */
export const EVENT_LABEL: Record<string, string> = {
  OPEN: 'Adisyon açıldı',
  ADD_ITEM: 'Ürün eklendi',
  SET_QUANTITY: 'Adet değişti',
  REMOVE_LINE: 'Kalem çıkarıldı',
  SET_CUSTOMER: 'Müşteri',
  PAY: 'Ödeme alındı',
  PAYMENT_VOID: 'Ödeme silindi',
  PAYMENT_EDIT: 'Ödeme düzeltildi',
  REOPEN: 'Adisyon yeniden açıldı',
  REFUND: 'İade alındı',
  CLOSE: 'Adisyon kapatıldı',
  SET_SPLIT: 'Hesap bölümü değişti',
  DISCARD: 'Adisyon iptal edildi',
  UPDATE_LINE: 'Kalem düzenlendi',
  SET_NOTE: 'Kalem notu',
  SET_INFO: 'Kişi / müşteri bilgisi',
  SET_WAITER: 'Garson değişti',
  SET_WAITER_HANDOVER: 'Garson devredildi',
  SET_HELPERS: 'Yardımcılar değişti',
  SET_STAGE: 'Masa durumu',
  TAKEOVER: 'Adisyon devralındı',
  PRICE_OVERRIDE: 'Fiyat değiştirildi',
  DISCOUNT: 'İndirim uygulandı',
  REMOVE_DISCOUNT: 'İndirim kaldırıldı',
  TREAT: 'İkram',
  UNTREAT: 'İkram geri alındı',
  SERVICE_CHARGE: 'Servis ücreti',
  VOID_LINE: 'Kalem iptal edildi',
  WASTE_LINE: 'Zayi',
  CANCEL_TICKET: 'Adisyon iptal edildi',
  MOVE_TABLE: 'Masa taşındı',
  MERGE_IN: 'Birleştirme',
  MERGE: 'Adisyonlar birleştirildi',
  UNDO_MERGE: 'Birleştirme geri alındı',
  MOVE_LINES: 'Kalem taşındı',
  SET_TICKET_NOTE: 'Adisyon notu',
};

function eventLabel(type: string, payload: Prisma.JsonValue) {
  const from = (payload as { from?: { number?: number } } | null)?.from;
  if (type === 'MERGE_IN' && from?.number) return 'Birleştirme · #' + from.number;
  return EVENT_LABEL[type] ?? type;
}

/** Gün aralığı → [başlangıç, bitiş) anları (şubenin saat diliminde, uçlar dahil). */
export function dayRange(q: { from?: string; to?: string }, timeZone: string, now = new Date()): { from: Date; to: Date; fromDay: string; toDay: string } {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  let toDay = q.to ?? (q.from && q.from > today ? q.from : today);
  let fromDay = q.from ?? shift(toDay, -(RECEIPT_DEFAULT_DAYS - 1));
  if (fromDay > toDay) [fromDay, toDay] = [toDay, fromDay];
  if (shift(fromDay, RECEIPT_MAX_DAYS - 1) < toDay) fromDay = shift(toDay, -(RECEIPT_MAX_DAYS - 1));
  return { from: zonedInstant(fromDay, 0, timeZone), to: zonedInstant(shift(toDay, 1), 0, timeZone), fromDay, toDay };
}

@Injectable()
export class PosReceiptsService {
  constructor(private readonly db: PrismaService) {}

  list(ctx: StaffCtx, q: ReceiptQueryDto, now = new Date()) {
    const range = dayRange(q, ctx.timezone, now);
    const pageSize = q.pageSize ?? RECEIPT_PAGE_SIZE;
    const page = q.page ?? 1;
    const status = q.status === 'PAID' ? ['PAID' as const] : q.status === 'CANCELLED' ? ['CANCELLED' as const] : ['PAID' as const, 'CANCELLED' as const];
    const where: Prisma.PosTicketWhereInput = {
      accountId: ctx.accountId,
      branchId: ctx.branchId,
      status: { in: status },
      closedAt: { gte: range.from, lt: range.to },
      ...(q.table === 'QUICK' ? { tableId: null } : q.table ? { tableId: q.table } : {}),
      ...(q.number ? { number: q.number } : {}),
      ...(q.method ? { payments: { some: { paymentMethodId: q.method, status: { in: PAID_STATUSES } } } } : {}),
      ...(q.staff ? { OR: [{ openedByMembershipId: q.staff }, { waiterMembershipId: q.staff }, { payments: { some: { takenByMembershipId: q.staff, status: { in: PAID_STATUSES } } } }] } : {}),
      // POS-10b: çevrimdışı işareti (adisyon çevrimdışı açıldı ya da ödemesi çevrimdışı alındı).
      ...(q.offline === 'only' ? { AND: [{ OR: [{ offline: true }, { payments: { some: { offline: true } } }] }] } : q.offline === 'exclude' ? { offline: false, payments: { none: { offline: true } } } : {}),
    };
    // Kendi adisyonları sınırı personel süzgecinin yanına eklenir; süzgeç onu genişletemez.
    const own: Prisma.PosTicketWhereInput = seesAll(ctx) ? where : { AND: [where, visibleWhere(ctx)] };
    const totals = seesTotals(ctx);
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const [total, rows, sums] = await Promise.all([
        tx.posTicket.count({ where: own }),
        tx.posTicket.findMany({ where: own, include: INCLUDE, orderBy: [{ closedAt: 'desc' }, { number: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
        tx.posTicket.aggregate({ where: { ...(totals ? where : own), status: { in: status.filter(s => s === 'PAID') } }, _sum: { total: true, paidTotal: true, refundedTotal: true }, _count: true }),
      ]);
      return {
        from: range.fromDay,
        to: range.toDay,
        page,
        pageSize,
        total,
        pages: Math.max(1, Math.ceil(total / pageSize)),
        /** Süzgece uyan ödenmiş adisyonların toplamı (sayfadan bağımsız). */
        summary: !totals
          ? { paidCount: sums._count, total: null, paidTotal: null, refundedTotal: null, netTotal: null, hidden: true as const }
          : { paidCount: sums._count, ...(seesAll(ctx) ? {} : { scope: 'BRANCH' as const }), total: sums._sum.total ?? 0, paidTotal: sums._sum.paidTotal ?? 0,
          ...(sums._sum.refundedTotal ? { refundedTotal: sums._sum.refundedTotal, netTotal: (sums._sum.total ?? 0) - sums._sum.refundedTotal } : {}) },
        rows: rows.map((t) => receiptRow(ticketView(t))),
      };
    });
  }

  detail(ctx: StaffCtx, id: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const t = await tx.posTicket.findFirst({ where: { id, accountId: ctx.accountId, branchId: ctx.branchId, status: { in: ['PAID', 'CANCELLED'] } }, include: INCLUDE });
      if (!t) throw new NotFoundException('Adisyon bulunamadı.');
      await assertVisible(tx, ctx, id);
      const events = await tx.posTicketEvent.findMany({ where: { accountId: ctx.accountId, ticketId: id }, orderBy: [{ createdAt: 'asc' }, { versionAfter: 'asc' }] });
      const branch = { id: ctx.branchId, businessId: ctx.businessId };
      const showCost = seesCost(ctx.access, [branch]);
      const view = ticketView(t);
      const removed = removedRows(t.lines)
        .map((l) => ({ id: l.id, name: l.name, quantity: Number(l.quantity), total: l.total, removedAt: l.removedAt, removedByName: l.removedByName, addedByName: l.addedByName }));
      return {
        ...receiptRow(view),
        ticket: view,
        removedLines: removed,
        events: events.map((e) => ({ id: e.id, type: e.type, label: eventLabel(e.type, e.payload), actorName: e.actorName, createdAt: e.createdAt, payload: eventPayloadFor(e.type, e.payload, showCost), amount: e.amount })),
        priceChanges: events
          .filter((e) => (PRICE_EVENT_TYPES as readonly string[]).includes(e.type))
          .map((e) => ({ id: e.id, type: e.type, label: EVENT_LABEL[e.type] ?? e.type, actorName: e.actorName, createdAt: e.createdAt, payload: eventPayloadFor(e.type, e.payload, showCost), amount: e.amount })),
        can: {
          reprint: ctx.access.coversBranch('POS_REPRINT', branch),
          reopen: t.status === 'PAID' && !t.refundedTotal && ctx.access.coversBranch('POS_REOPEN', branch),
          refund: t.status === 'PAID' && view.refundableTotal > 0 && ctx.access.coversBranch('POS_REFUND', branch),
        },
      };
    });
  }
}

type View = ReturnType<typeof ticketView>;

/** Liste satırı: Adisyon No, Masa, Ürünler, Ürün toplamı, Tutar, Ödeme toplamı, Kapanma. */
export function receiptRow(v: View) {
  const productTotal = v.lines.reduce((a, l) => a + l.displayTotal, 0);
  const counted = v.payments.filter((p) => PAID_STATUSES.includes(p.status ?? 'SUCCESS'));
  const paid = counted.reduce((a, p) => a + p.amount, 0);
  return {
    id: v.id,
    number: v.number,
    status: v.status,
    tableName: v.tableName,
    areaName: v.areaName,
    customerLabel: v.customerLabel,
    customerName: v.customerName,
    guestCount: v.guestCount,
    items: v.lines.map((l) => ({ name: l.name, quantity: l.quantity })),
    itemCount: v.itemCount,
    /** Kalemlerin toplamı (indirim/ikram/servis öncesi). */
    productTotal,
    /** Adisyon tutarı (ödenecek). */
    total: v.total,
    /** Ödemelerin toplamı (adisyona sayılan). */
    paymentTotal: paid,
    refundedTotal: v.refundedTotal,
    netTotal: v.total - (v.refundedTotal ?? 0),
    changeGiven: v.changeGiven,
    /** Ödeme ile tutar farkı: +fazla, −eksik (iptalde 0). */
    paymentDiff: v.status === 'PAID' ? paid - v.total : 0,
    paymentNames: [...new Set(counted.map((p) => p.name))],
    openedAt: v.openedAt,
    openedByName: v.openedByName,
    closedAt: v.closedAt,
    closedByName: v.closedByName,
    waiterName: v.waiterName,
    terminalName: v.terminalName,
    /** POS-10a/10b: adisyon çevrimdışı açıldı ya da ödemesi çevrimdışı alındı ("Çevrimdışı" işareti). */
    offline: v.offline || v.payments.some((p) => p.offline),
  };
}
