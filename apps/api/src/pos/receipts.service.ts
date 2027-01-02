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
import { PrismaService, type Tx } from '../db/prisma.service';
import { eventPayloadFor, seesCost } from '../stock/cost-access';
import { assertClosedVisible, visibleClosed } from './closed-visibility';
import { TERMINAL_EVENT_LABEL } from './event-labels';
import type { StaffCtx } from './pos-auth.service';
import { assertTicketsVisible, visibleTickets } from './ticket-visibility';
import type { ReceiptQueryDto } from './pos-d1a.dto';
import { PAID_STATUSES, refundInProgress } from './payments';
import { openLines, quoteRefund, refundablePayments, type RefundTicket } from './refund-quote';
import { prepareLanguage } from '../i18n/language';
import { TICKET_INCLUDE as INCLUDE, removedRows, ticketView, withSaleCurrency } from './tickets.service';
import { labelText } from '../i18n/label-text';

export const RECEIPT_PAGE_SIZE = 20;
/** Tarih verilmezse son 7 gün. Bir sorguda en çok 92 gün. */
export const RECEIPT_DEFAULT_DAYS = 7;
export const RECEIPT_MAX_DAYS = 92;
/** İade için adisyon ararken bakılan gün, gösterilen adisyon ve bir okumadaki adisyon sayısı. */
export const MATCH_DAYS = 30;
const MATCH_ROWS = 3;
const MATCH_CHUNK = 1000;
/** Tam okunan en çok adisyon: bedeli iade edilemeyen adisyonlar aramayı uzatmasın. */
const MATCH_READS = 100;

/**
 * Fiyatı değiştiren komutlar (detayda "fiyat değişiklikleri"). POS-4 ile
 * gelenler (indirim, ikram, fiyat değiştirme, servis ücreti) dahil.
 */
export const PRICE_EVENT_TYPES = ['PRICE_OVERRIDE', 'DISCOUNT', 'REMOVE_DISCOUNT', 'TREAT', 'UNTREAT', 'SERVICE_CHARGE'] as const;

function eventLabel(type: string, payload: Prisma.JsonValue) {
  const from = (payload as { from?: { number?: number } } | null)?.from;
  if (type === 'MERGE_IN' && from?.number) return 'Birleştirme · #' + from.number;
  return TERMINAL_EVENT_LABEL[type] ?? type;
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
    const amount = { gte: q.amountMin, lte: q.amountMax };
    // Aynı alana bakan süzgeçler birbirini ezmesin diye ayrı koşullardır.
    const marks: Prisma.PosTicketWhereInput[] = [
      visibleTickets(ctx),
      ...(q.amountMin !== undefined || q.amountMax !== undefined ? [{ OR: [{ total: amount }, { payments: { some: { amount, status: { in: PAID_STATUSES } } } }] }] : []),
      ...(q.split ? [{ payments: { some: { mode: { in: ['SPLIT', 'ITEMS'] }, status: { in: PAID_STATUSES } } } }] : []),
      ...(q.service ? [{ serviceChargeTotal: { gt: 0 } }] : []),
      ...(q.discount ? [{ OR: [{ discountTotal: { gt: 0 } }, { promoDiscount: { gt: 0 } }, { lines: { some: { promoDiscount: { gt: 0 }, removedAt: null } } }] }] : []),
      ...(q.refunded ? [{ refundedTotal: { gt: 0 } }] : []),
      // POS-10b: çevrimdışı işareti (adisyon çevrimdışı açıldı ya da ödemesi çevrimdışı alındı).
      ...(q.offline === 'only' ? [{ OR: [{ offline: true }, { payments: { some: { offline: true } } }] }] : q.offline === 'exclude' ? [{ offline: false, payments: { none: { offline: true } } }] : []),
    ];
    const where: Prisma.PosTicketWhereInput = {
      accountId: ctx.accountId,
      branchId: ctx.branchId,
      status: { in: status },
      closedAt: { gte: range.from, lt: range.to },
      ...(q.table === 'QUICK' ? { tableId: null } : q.table ? { tableId: q.table } : {}),
      ...(q.number ? { number: q.number } : {}),
      ...(q.method ? { payments: { some: { paymentMethodId: q.method, status: { in: PAID_STATUSES } } } } : {}),
      ...(q.staff ? { OR: [{ openedByMembershipId: q.staff }, { waiterMembershipId: q.staff }, { payments: { some: { takenByMembershipId: q.staff, status: { in: PAID_STATUSES } } } }] } : {}),
      AND: marks,
    };
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      marks.push(await visibleClosed(tx, ctx, now));
      if (q.merged) {
        // Geri alınan birleştirmenin olayı kalır; ölçü, bu adisyonu hâlâ gösteren kaynak adisyondur.
        const targets = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT DISTINCT t.id::text AS id FROM pos_tickets t
          JOIN pos_tickets m ON m.account_id = t.account_id AND m.merged_into_id = t.id
          WHERE t.account_id = ${ctx.accountId}::uuid AND t.branch_id = ${ctx.branchId}::uuid AND t.closed_at >= ${range.from}::timestamptz AT TIME ZONE 'UTC' AND t.closed_at < ${range.to}::timestamptz AT TIME ZONE 'UTC'`);
        marks.push({ id: { in: targets.map((t) => t.id) } });
      }
      await prepareLanguage(tx);
      const [total, rows, sums] = await Promise.all([
        tx.posTicket.count({ where }),
        tx.posTicket.findMany({ where, include: INCLUDE, orderBy: [{ closedAt: 'desc' }, { number: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
        tx.posTicket.aggregate({ where: { ...where, status: { in: status.filter(s => s === 'PAID') } }, _sum: { total: true, paidTotal: true, refundedTotal: true }, _count: true }),
      ]);
      const currency = sums._count ? await sharedCurrency(tx, where) : null;
      return {
        from: range.fromDay,
        to: range.toDay,
        page,
        pageSize,
        total,
        pages: Math.max(1, Math.ceil(total / pageSize)),
        /** Süzgece uyan ödenmiş adisyonların toplamı (sayfadan bağımsız). */
        summary: { ...(currency ? { currency } : {}), paidCount: sums._count, total: sums._sum.total ?? 0, paidTotal: sums._sum.paidTotal ?? 0,
          ...(sums._sum.refundedTotal ? { refundedTotal: sums._sum.refundedTotal, netTotal: (sums._sum.total ?? 0) - sums._sum.refundedTotal } : {}) },
        rows: (await withSaleCurrency(tx, rows)).map((t) => receiptRow(ticketView(t))),
      };
    });
  }

  /**
   * İade edilecek ürünlerin hepsini, iade edilebilir adediyle içeren ödenmiş adisyonlar; en yenisi önce.
   * `amount` o kalemler iade edilirse dönecek tutardır; hangi kalem olduğu belli değilse gelmez. Yalnız kişinin görebildiği adisyonlar gelir.
   * `blocked`: ürünün satıldığı ama iadesi yapılmış ya da süren adisyonlar; para ikinci kez verilmesin.
   */
  match(ctx: StaffCtx, items: string, now = new Date()) {
    const wanted = wantedOf(items);
    const totals = new Map<string, number>();
    for (const w of wanted) totals.set(w.item, round3((totals.get(w.item) ?? 0) + w.quantity));
    const picks = [...new Set(wanted.flatMap((w) => w.picks))];
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const tickets = await tx.posTicket.findMany({
        where: {
          accountId: ctx.accountId, branchId: ctx.branchId, status: 'PAID', total: { gt: 0 }, closedAt: { gte: new Date(now.getTime() - MATCH_DAYS * 86_400_000) },
          // Paket ve platform siparişi kasadan iade edilmez; kendi panosundan yönetilir.
          OR: [{ channel: null }, { channel: 'QR_ORDER' }],
          AND: [visibleTickets(ctx), await visibleClosed(tx, ctx, now)],
        },
        select: { id: true }, orderBy: [{ closedAt: 'desc' }, { number: 'desc' }],
      });
      await prepareLanguage(tx);
      const rows: object[] = [];
      const blocked: object[] = [];
      let reads = 0;
      for (let i = 0; i < tickets.length && rows.length < MATCH_ROWS && reads < MATCH_READS; i += MATCH_CHUNK) {
        const ids = tickets.slice(i, i + MATCH_CHUNK).map((t) => t.id);
        const lines = await tx.posTicketLine.findMany({
          where: { accountId: ctx.accountId, ticketId: { in: ids }, menuItemId: { in: [...totals.keys()] }, parentLineId: null, removedAt: null, treat: false },
          select: { ticketId: true, menuItemId: true, quantity: true },
        });
        // Seçeneği hiç geçmeyen adisyon baştan elenir; tam okuma sınırı boşa harcanmasın.
        const children = picks.length ? await tx.posTicketLine.findMany({
          where: { accountId: ctx.accountId, ticketId: { in: ids }, parentLineId: { not: null }, removedAt: null, OR: [{ optionId: { in: picks } }, { menuItemId: { in: picks } }] },
          select: { ticketId: true, optionId: true, menuItemId: true },
        }) : [];
        const chosen = new Set(children.flatMap((c) => [`${c.ticketId}:${c.optionId}`, `${c.ticketId}:${c.menuItemId}`]));
        const sold = new Map<string, number>();
        for (const l of lines) {
          const key = `${l.ticketId}:${l.menuItemId}`;
          sold.set(key, round3((sold.get(key) ?? 0) + Number(l.quantity)));
        }
        const fits = ids.filter((id) => [...totals].every(([item, q]) => (sold.get(`${id}:${item}`) ?? 0) >= q) && picks.every((p) => chosen.has(`${id}:${p}`)));
        for (let j = 0; j < fits.length && rows.length < MATCH_ROWS && reads < MATCH_READS; j += 10) {
          const part = fits.slice(j, j + 10);
          reads += part.length;
          const found = new Map((await withSaleCurrency(tx, await tx.posTicket.findMany({ where: { id: { in: part } }, include: INCLUDE }))).map((t) => [t.id, t]));
          for (const id of part) {
            const t = found.get(id);
            const result = t && rows.length < MATCH_ROWS && backFor(t, wanted);
            if (!result) continue;
            const { number, tableName, customerLabel, total, currency, closedAt, paymentNames } = receiptRow(ticketView(t));
            const base = { id, number, tableName, customerLabel, closedAt };
            if ('reason' in result) { if (blocked.length < MATCH_ROWS) blocked.push({ ...base, ...result }); }
            else rows.push({ ...base, total, paymentNames, ...result, ...(currency ? { currency } : {}) });
          }
        }
      }
      return { days: MATCH_DAYS, rows, blocked };
    });
  }

  detail(ctx: StaffCtx, id: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const t = await tx.posTicket.findFirst({ where: { id, accountId: ctx.accountId, branchId: ctx.branchId, status: { in: ['PAID', 'CANCELLED'] } }, include: INCLUDE });
      if (!t) throw new NotFoundException('Adisyon bulunamadı.');
      await assertTicketsVisible(tx, ctx, [t.id]);
      await assertClosedVisible(tx, ctx, t.id);
      await prepareLanguage(tx);
      const events = await tx.posTicketEvent.findMany({ where: { accountId: ctx.accountId, ticketId: id }, orderBy: [{ createdAt: 'asc' }, { versionAfter: 'asc' }] });
      const approvalIds = [...new Set(events.map((e) => e.approvalId).filter((x): x is string => !!x))];
      const approverOf = new Map((approvalIds.length ? await tx.posApproval.findMany({ where: { id: { in: approvalIds } }, select: { id: true, approverName: true } }) : []).map((a) => [a.id, a.approverName]));
      const branch = { id: ctx.branchId, businessId: ctx.businessId };
      const showCost = seesCost(ctx.access, [branch]);
      await withSaleCurrency(tx, [t]);
      const view = ticketView(t);
      const removed = removedRows(t.lines)
        .map((l) => ({ id: l.id, name: l.name, quantity: Number(l.quantity), total: l.total, removedAt: l.removedAt, removedByName: l.removedByName, addedByName: l.addedByName }));
      return {
        ...receiptRow(view),
        ticket: view,
        removedLines: removed,
        entries: lineEntries(t.lines),
        events: events.map((e) => ({ id: e.id, type: e.type, label: eventLabel(e.type, e.payload), actorName: e.actorName, createdAt: e.createdAt, payload: eventPayloadFor(e.type, e.payload, showCost), amount: e.amount,
          approverName: e.approvalId ? (approverOf.get(e.approvalId) ?? null) : null,
          /** "Alınmadı" diye kapatılan ödemeyi başlatan (cihazın bildirdiği kişi). */
          startedByName: (e.payload as { startedByName?: string } | null)?.startedByName ?? null })),
        priceChanges: events
          .filter((e) => (PRICE_EVENT_TYPES as readonly string[]).includes(e.type))
          .map((e) => ({ id: e.id, type: e.type, label: labelText(TERMINAL_EVENT_LABEL[e.type]) ?? e.type, actorName: e.actorName, createdAt: e.createdAt, payload: eventPayloadFor(e.type, e.payload, showCost), amount: e.amount })),
        can: {
          reprint: ctx.access.coversBranch('POS_REPRINT', branch),
          reopen: t.status === 'PAID' && !t.refundedTotal && ctx.access.coversBranch('POS_REOPEN', branch),
          refund: t.status === 'PAID' && view.refundableTotal > 0 && ctx.access.coversBranch('POS_REFUND', branch),
          /** İade yetkisi yok ama yönetici onayıyla yapılabilir. */
          refundByApproval: t.status === 'PAID' && view.refundableTotal > 0 && !ctx.access.coversBranch('POS_REFUND', branch),
        },
      };
    }, { snapshot: true });
  }
}

/** Süzgece uyan bütün ödenmiş fişlerin ortak birimi; biri farklıysa ya da satış kaydı yoksa null. */
async function sharedCurrency(tx: Tx, where: Prisma.PosTicketWhereInput): Promise<string | null> {
  const paid = await tx.posTicket.findMany({ where: { AND: [where, { status: 'PAID' }] }, select: { saleId: true } });
  if (paid.some((t) => !t.saleId)) return null;
  const found = await tx.$queryRaw<{ currency: string }[]>(Prisma.sql`SELECT DISTINCT currency FROM sales WHERE id = ANY(${paid.map((t) => t.saleId)}::uuid[])`);
  return found.length === 1 ? found[0].currency : null;
}

/**
 * Her üst kalemi kimin, ne zaman, kaçıncı siparişte girdiği. Sipariş, birlikte
 * kayda geçen kalemlerdir (`sentAt`); çıkarılanlar da sayılır ki sıra kaymasın.
 * Kesintide girilen kalemin saati cihazınkidir.
 */
export function lineEntries(lines: { id: string; parentLineId: string | null; addedByName: string; createdAt: Date; orderedAt: Date | null; sentAt: Date | null }[]) {
  const tops = lines.filter((l) => !l.parentLineId);
  const rounds = [...new Set(tops.flatMap((l) => (l.sentAt ? [l.sentAt.getTime()] : [])))].sort((a, b) => a - b);
  return tops.map((l) => ({ lineId: l.id, byName: l.addedByName, at: l.orderedAt ?? l.createdAt, round: l.sentAt ? rounds.indexOf(l.sentAt.getTime()) + 1 : null, deviceTime: !!l.orderedAt }));
}

type View = ReturnType<typeof ticketView>;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Aranan bir satır. `picks`: seçilen seçenekler ve menü bileşenleri; `price`: elle yazılan birim fiyat. */
interface Wanted { item: string; quantity: number; picks: string[]; price: number | null }

/** Seçimi belli olan önce gelir: belirsiz satır onun kalemini harcamasın. */
function wantedOf(items: string): Wanted[] {
  const rows = new Map<string, Wanted>();
  for (const part of items.toLowerCase().split(',')) {
    const [body, price] = part.split('@'), [item, quantity, chosen] = body.split(':');
    const picks = chosen ? [...new Set(chosen.split('_'))].sort() : [], key = `${item}:${picks.join('_')}@${price ?? ''}`;
    const row = rows.get(key);
    if (row) row.quantity = round3(row.quantity + Number(quantity));
    else rows.set(key, { item, quantity: Number(quantity), picks, price: price === undefined ? null : Number(price) });
  }
  return [...rows.values()].sort((a, b) => b.picks.length - a.picks.length || Number(b.price !== null) - Number(a.price !== null));
}

/** Kalemin altındaki bütün seçenek ve bileşenler (menü bileşeninin kendi seçenekleri dahil). */
function picksOf(lines: RefundTicket['lines'], id: string): Set<string> {
  const found = new Set<string>();
  for (const c of lines) {
    if (c.parentLineId !== id || c.removedAt) continue;
    for (const x of [c.optionId, c.menuItemId, ...picksOf(lines, c.id)]) if (x) found.add(x);
  }
  return found;
}

/**
 * İstenen adetler bu adisyondan iade edilirse dönecek tutar ve kalemler (kasadaki iadeyle aynı hesap).
 * Uyan kalemler birbirinden farklıysa hangisinin geri geldiği bilinmez: kalem ve tutar verilmez, kasiyer seçer.
 * İadesi yapılmış ya da süren satışta nedeni; müşteriden para alınmamışsa null.
 */
function backFor(t: RefundTicket & { refunds: (Parameters<typeof refundInProgress>[0] & Parameters<typeof openLines>[1][number] & { createdAt: Date })[] }, wanted: Wanted[]) {
  const at = t.refunds.reduce<Date | null>((a, r) => (!a || r.createdAt > a ? r.createdAt : a), null);
  if (t.refunds.some(refundInProgress)) return { reason: 'PENDING' as const, at };
  const refunded = at ? { reason: 'REFUNDED' as const, at } : null;
  if (refundablePayments(t).left <= 0) return refunded;
  const open = openLines(t, t.refunds).lines.filter((l) => l.open > 0 && l.amount > 0);
  const free = new Map(open.map((l) => [l.line.id, l.open]));
  const take = new Map<string, number>();
  let unsure = false;
  for (const w of wanted) {
    const fits = open.filter((l) => {
      if (l.line.menuItemId !== w.item || !free.get(l.line.id)) return false;
      const has = w.picks.length ? picksOf(t.lines, l.line.id) : null;
      return w.picks.every((p) => has!.has(p));
    });
    const exact = w.price === null ? fits : fits.filter((l) => l.line.unitPrice === w.price);
    const enough = (list: typeof fits) => round3(list.reduce((n, l) => n + free.get(l.line.id)!, 0)) >= w.quantity;
    if (!enough(fits)) return refunded;
    const from = enough(exact) ? exact : fits;
    const kinds = new Set(from.map((l) => JSON.stringify([l.line.unitPrice, l.line.configKey, l.line.name, l.line.discountType, l.line.discountValue, !!l.line.promoDiscount])));
    const all = round3(from.reduce((n, l) => n + free.get(l.line.id)!, 0)) === w.quantity;
    if (from !== exact || (kinds.size > 1 && !all)) unsure = true;
    let left = w.quantity;
    for (const l of from) {
      if (left <= 0) break;
      const n = Math.min(left, free.get(l.line.id)!);
      take.set(l.line.id, round3((take.get(l.line.id) ?? 0) + n));
      free.set(l.line.id, round3(free.get(l.line.id)! - n));
      left = round3(left - n);
    }
  }
  if (unsure) return { lines: [] };
  const lines = [...take].map(([lineId, quantity]) => ({ lineId, quantity }));
  return { amount: quoteRefund(t, t.refunds, lines).amount, lines };
}

/** Liste satırı: Adisyon No, Masa, Ürünler, Ürün toplamı, Tutar, Ödeme toplamı, Kapanma. */
export function receiptRow(v: View) {
  const productTotal = v.lines.reduce((a, l) => a + l.displayTotal, 0);
  const counted = v.payments.filter((p) => PAID_STATUSES.includes(p.status ?? 'SUCCESS'));
  const paid = counted.reduce((a, p) => a + p.amount, 0);
  return {
    id: v.id,
    number: v.number,
    status: v.status,
    ...(v.currency ? { currency: v.currency } : {}),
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
