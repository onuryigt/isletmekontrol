import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { addDays, localClock, zonedInstant } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import type { FinBranch } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { currencyCode, resolve } from '../../sales/currency';
import { receiptIssues } from '../../pos-hub/reconcile';
import { PLATFORMS } from '../delivery/delivery.dto';
import { LABELS } from '../delivery/workflow';
import { OPEN_RETURN, PAID_STATUSES, TAKEN_STATUSES } from '../payments';
import { FREE_ITEM_REASON } from '../mirror';
import type { PromoNote } from '../promotions';
import { effectiveSettings } from '../settings';
import { attention, mean, money, sum, treatWarning } from './rules';
import { tillCash } from './till-cash';
import { branchTills, inTill, listTills, type TillScope } from './tills';
import type { ReportFilter, TicketState } from './drawer.dto';
import { undoneEvents } from '../undone-events';
import { soldOptions } from './option-items';
import { dayWindow } from './session-day';
import { paymentBreakdown } from './breakdown';

export function group(rows: { name: string; total: number; quantity?: number }[]) {
  const groups = new Map<string, { name: string; total: number; quantity: number }>();
  for (const r of rows) {
    const g = groups.get(r.name) ?? { name: r.name, total: 0, quantity: 0 };
    g.total += r.total;
    g.quantity = Math.round((g.quantity + (r.quantity ?? 1)) * 1000) / 1000;
    groups.set(r.name, g);
  }
  const total = sum(rows, r => r.total);
  return [...groups.values()].map(r => ({ ...r, percent: total ? Math.round(1000 * r.total / total) / 10 : 0 }));
}

export async function period(tx: Tx, branch: FinBranch, now: Date, day?: string, filter: ReportFilter = {}) {
  const b = await tx.branch.findUniqueOrThrow({ where: { id: branch.id }, select: { dayCutoffHour: true } });
  const site = { ...branch, shift: b.dayCutoffHour == null ? branch.shift : b.dayCutoffHour * 60 };
  const w = await dayWindow(tx, site, now, day);
  const parse = (s: string) => {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s)) throw new BadRequestException('Şube saatini girin.');
    return zonedInstant(s.slice(0, 10), Number(s.slice(11, 13)) * 60 + Number(s.slice(14)), site.tz);
  };
  const from = filter.from ? parse(filter.from) : w.from;
  const to = filter.to ? parse(filter.to) : w.to;
  if ((filter.from || filter.to) && (!(to > from) || +to - +from > 93 * 86400000)) throw new BadRequestException('Geçerli bir tarih aralığı seçin (en çok 92 gün).');
  return { site, day: w.day, from, to };
}

/** Raporun süzgeci. `tables`: seçilen salonun masaları; tanımsızsa salon süzgeci yoktur. */
export type ReportScope = Pick<ReportFilter, 'memberId' | 'terminalId' | 'ticketState'> & { tables?: string[] };
/** Seçilen salon ve (kaldırılmış olanlarla birlikte) masaları. Başka şubenin salonu bulunmaz. */
export async function reportArea(tx: Tx, accountId: string, branchId: string, areaId?: string | null) {
  if (!areaId) return null;
  const area = await tx.posArea.findFirst({ where: { id: areaId, accountId, branchId }, select: { name: true, tables: { select: { id: true } } } });
  if (!area) throw new NotFoundException({ statusCode: 404, code: 'POS_AREA_NOT_FOUND', message: tmsg('Salon bulunamadı.') });
  return { name: area.name, tables: area.tables.map(t => t.id) };
}
export const inTables = (column: Prisma.Sql, tables?: string[]) => tables ? Prisma.sql`AND ${column} = ANY(${tables}::uuid[])` : Prisma.empty;

export const inState = (column: Prisma.Sql, state?: TicketState) => state ? Prisma.sql`AND (${column} = 'OPEN') = ${state === 'OPEN'}` : Prisma.empty;

export type Period = Awaited<ReturnType<typeof period>>;
/** `till`: yalnız bu kasanın bekleyen ödemesi, iadesi ve kurye nakdi (çok kasalı şubede kasa sayımı). */
export async function checks(tx: Tx, p: Period, now: Date, till?: { scope: TillScope; sessionId: string }) {
  const { site, from, to } = p;
  const branchId = site.id;
  const settings = await tx.posSettings.findUnique({ where: { businessId: site.businessId } });
  const { staleMinutes, colorRules } = effectiveSettings({ business: settings?.settings }).values;
  const tickets = await tx.posTicket.findMany({ where: { branchId, status: 'OPEN', openedAt: { lt: to } }, orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, number: true, tableId: true, table: { select: { name: true } }, openedAt: true, total: true, paidTotal: true, terminalId: true, openedByMembershipId: true } });
  const open = tickets.map(t => ({ id: t.id, tableId: t.tableId, name: t.table?.name ?? '#' + t.number, openedAt: t.openedAt, total: t.total,
    unpaid: t.total - t.paidTotal, stale: attention(t.openedAt, now, staleMinutes), terminalId: t.terminalId, memberId: t.openedByMembershipId }));
  const pending = await tx.posTicketPayment.groupBy({ by: ['status'], where: { ticket: { branchId }, status: { in: ['PENDING', 'PENDING_DEVICE_VOID'] }, ...inTill(till?.scope ?? null) }, _count: true });
  const pendingRefund = await tx.posRefund.count({ where: { branchId, payments: { array_contains: [{ status: 'PENDING' }] }, ...inTill(till?.scope ?? null) } });
  const approvals = await tx.posApprovalRequest.count({ where: { branchId, OR: [
    { decision: 'PENDING', expiresAt: { gt: now } }, { decision: 'APPROVED', result: null },
  ] } });
  const couriers = till?.scope ? await sessionCouriers(tx, p, till.sessionId)
    : await tx.posCourierShift.count({ where: { branchId, closedAt: null, cash: { gt: 0 }, createdAt: { lt: to } } });
  const manual = await tx.posTicketPayment.count({ where: { ticket: { branchId }, status: 'SUCCESS', source: { in: ['MANUAL','PANEL'] },
    kind: { in: ['CARD','MOBILE','MEAL_CARD'] }, createdAt: { gte: from, lt: to } } });
  return { open, staleMinutes, couriers, tableMinutes: colorRules[0]?.minutes ?? null, pending: (pending.find(r => r.status === 'PENDING')?._count ?? 0) + pendingRefund,
    pendingVoid: pending.find(r => r.status === 'PENDING_DEVICE_VOID')?._count ?? 0, approvals, manual };
}

/**
 * POS-10b (docs/pos-cevrimdisi.md §16): gün sonunda çevrimdışı ödemeler.
 * `queues`: kuyruğunda gönderilmemiş ödeme bildiren cihazlar (Z alınırsa bu
 * ödemeler güne yazılamaz, kasa farkına düşer); `payments`: o iş günü
 * çevrimdışı alınıp işlenen ödemeler (beklenen nakde dahil); `unmatched`:
 * eşlenecek "sonra eşle" kartlar; `diffs`: adisyona işlenemeyen nakit.
 * `scope` verilirse hepsi yalnız o kasanındır. Farkta kasa yazmaz, farkı
 * kaydeden cihazın kasası sayılır.
 */
export async function offlineChecks(tx: Tx, p: Period, scope: TillScope = null) {
  const branchId = p.site.id;
  const date = new Date(p.day);
  const queues = await tx.posTerminal.findMany({ where: { branchId, revokedAt: null, queuePayments: { gt: 0 }, ...inTill(scope) },
    select: { id: true, name: true, queuePayments: true, queuePaymentTotal: true, queueReportedAt: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  const paid = await tx.posTicketPayment.aggregate({ where: { offline: true, status: 'SUCCESS', ticket: { branchId, businessDate: date }, ...inTill(scope) }, _count: true, _sum: { amount: true } });
  const unmatched = await tx.posTicketPayment.aggregate({ where: { matchStatus: 'UNMATCHED', status: 'SUCCESS', ticket: { branchId, businessDate: date }, ...inTill(scope) }, _count: true, _sum: { amount: true } });
  const allDiffs = await tx.posCashDiff.findMany({ where: { branchId, createdAt: { gte: p.from, lt: p.to } }, select: { amount: true, resolution: true, terminalId: true } });
  const devices = scope && allDiffs.length ? new Set((await tx.posTerminal.findMany({ where: { branchId, ...inTill(scope) }, select: { id: true } })).map(t => t.id)) : null;
  // Cihazı bilinmeyen fark Ana kasanındır.
  const diffs = devices ? allDiffs.filter(d => d.terminalId ? devices.has(d.terminalId) : !!scope?.except) : allDiffs;
  return {
    queues: queues.map(q => ({ terminalId: q.id, name: q.name, payments: q.queuePayments, amount: q.queuePaymentTotal, reportedAt: q.queueReportedAt })),
    payments: { count: paid._count, amount: paid._sum.amount ?? 0 },
    unmatched: { count: unmatched._count, amount: unmatched._sum.amount ?? 0 },
    diffs: { count: diffs.length, kept: sum(diffs.filter(d => d.resolution === 'KEPT'), d => d.amount), refunded: sum(diffs.filter(d => d.resolution === 'REFUNDED'), d => d.amount) },
  };
}

interface SaleLine { productKey: string | null; name: string; category: string | null; quantity: number; total: number; note: string | null; treat: boolean }
interface SaleTender { amount: number; method: string }

/** Satış kaleminin sıra numarası saklanmaz; bir fişin kalemleri ada, aynı adda kategoriye göre dizilir. */
export const bySaleItem = (a: { name: string; category: string | null }, b: { name: string; category: string | null }) =>
  a.name.localeCompare(b.name, 'tr') || (a.category ?? '').localeCompare(b.category ?? '', 'tr');

export function groupBy<T, K>(rows: T[], keyOf: (row: T) => K) {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyOf(row), list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

/**
 * Kalem ve ödemeler ilişki seçimiyle değil şube ve tarih birleşimiyle okunur:
 * ilişki seçimi her fiş için parametre üretir, uzun aralıkta sorgu sınırını aşar.
 */
export async function sales(tx: Tx, p: Period, open?: { externalId: { in: string[] } }) {
  // Açık adisyonun kaydı açılış anını taşır: gün başından önce açılmış masa da okunur.
  const from = open ? new Date(0) : p.from;
  const status = open ? 'OPEN' as const : 'COMPLETED' as const;
  const heads = await tx.sale.findMany({ where: { branchId: p.site.id, status, soldAt: { gte: from, lt: p.to }, ...open, ...(open && { source: { kind: 'POS' } }) },
    // Tutarı eşit satırlar her okumada aynı sırada çıksın.
    orderBy: [{ soldAt: 'asc' }, { id: 'asc' }],
    select: { id: true, externalId: true, currency: true, type: true, receiptNo: true, soldAt: true, openedAt: true, closedAt: true, staffName: true, staffMembershipId: true,
      channel: true, orderType: true, source: { select: { kind: true, reconcileTolerance: true } }, status: true,
      total: true, nonRevenueTotal: true, serviceCharge: true, tableName: true, guestCount: true, discountTotal: true, treatTotal: true } });
  if (!heads.length) return [];
  const inRange = Prisma.sql`s.branch_id = ${p.site.id}::uuid AND s.status = ${status}::"SaleStatus" AND s.sold_at >= ${from} AND s.sold_at < ${p.to}`;
  const items = groupBy(await tx.$queryRaw<(SaleLine & { saleId: string })[]>(Prisma.sql`
    SELECT i.sale_id AS "saleId", i.product_key AS "productKey", i.name, i.category, i.quantity::float8 AS quantity, i.total, i.note, i.treat
    FROM sales s
    JOIN sale_items i ON i.sale_id = s.id AND i.account_id = s.account_id
    WHERE ${inRange}
  `), i => i.saleId);
  const payments = groupBy(await tx.$queryRaw<(SaleTender & { saleId: string })[]>(Prisma.sql`
    SELECT y.sale_id AS "saleId", y.amount, y.method::text AS method
    FROM sales s
    JOIN sale_payments y ON y.sale_id = s.id AND y.account_id = s.account_id
    WHERE ${inRange}
  `), y => y.saleId);
  return heads.map(s => ({ ...s, items: ((items.get(s.id) ?? []) as SaleLine[]).sort(bySaleItem), payments: (payments.get(s.id) ?? []) as SaleTender[] }));
}
type Sale = Awaited<ReturnType<typeof sales>>[number];

/**
 * Satışın birimi saklanan koddan, açık adisyonunki işletmenin bugünkü ayarından
 * okunur: adisyon satışa dönüşünce o ayarla yazılır.
 */
export async function drawerCurrency(tx: Tx, businessId: string, rows: Pick<Sale, 'currency'>[]) {
  const { currency } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true } });
  return { ...resolve(rows.map(r => r.currency), [currency]), openCurrency: currencyCode(currency) };
}
/** Birden çok birim varsa her birimin cirosu ayrı; tek birimde boş (tutar zaten toplamdadır). */
export const currencyRevenue = (currencies: string[], rows: Sale[]) => currencies.length > 1 ? currencies.map(currency => ({ currency,
  total: money(sum(rows.filter(s => currencyCode(s.currency) === currency), net)) })) : [];
export const net = (s: Pick<Sale, 'type' | 'total' | 'nonRevenueTotal'>) => (s.type === 'RETURN' ? -1 : 1) * (s.total - s.nonRevenueTotal);

// Kasa mutabakatında ciro dışı kalem için alınan para da fişin parçasıdır.
export const receiptAmount = (row: Pick<Sale, 'type' | 'total'>) => row.type === 'RETURN' ? -row.total : row.total;
export const receiptTotal = (rows: Pick<Sale, 'type' | 'total'>[]) => money(sum(rows, receiptAmount));

export async function mismatches(tx: Tx, branchId: string, rows: Sale[]) {
  const errors = rows.filter(r => receiptIssues(r, r.source.kind === 'POS' ? 0 : r.source.reconcileTolerance).length);
  const notes = errors.length ? await tx.posCashMovement.findMany({ where: { branchId, kind: 'RESOLVE', reference: { in: errors.map(r => r.id) } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }) : [];
  return errors.map(r => {
    const types = receiptIssues(r, r.source.kind === 'POS' ? 0 : r.source.reconcileTolerance);
    const itemDiff = sum(r.items, t => t.total) + r.serviceCharge - r.total;
    const diff = types.includes('PAYMENTS') ? sum(r.payments, t => t.amount) - r.total :
      Math.abs(itemDiff) < Math.abs(itemDiff - r.discountTotal) ? itemDiff : itemDiff - r.discountTotal;
    return { id: r.id, receipt: r.receiptNo ?? r.externalId, types, diff, note: notes.find(n => n.reference === r.id)?.reason };
  });
}

interface TicketPayment {
  kind: string; name: string; amount: number; tip: number; bankName: string | null; tendered: number | null; change: number; source: string;
  takenByName: string; takenByMembershipId: string | null; createdAt: Date; number: number; courierShift: boolean; currency: string | null;
  /** Yalnız dövizle alınan nakitte bulunur. */
  foreignCode?: string | null; foreignAmount?: number | null;
}

// Kimliği bulunmayan eski kayıtları aynı isimli üyelerle birleştirme.
// Ekran ve CSV için tek raporda geçerli bir etiket üret, üyelik kimliğini dışarı verme.
export type StaffRef = { id?: string | null; name?: string | null; at: Date };
export function staffLabels(records: StaffRef[]) {
  const keyOf = (r: StaffRef) => r.id ? 'member:' + r.id : 'legacy:' + (r.name?.trim() || '—');
  const latest = new Map<string, StaffRef>();
  for (const row of records) {
    const key = keyOf(row);
    const prev = latest.get(key);
    if (!prev || (row.name?.trim() && (!prev.name?.trim() || row.at > prev.at))) latest.set(key, row);
  }
  const counts = new Map<string, number>();
  for (const { name } of latest.values()) {
    const label = name?.trim() || '—';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const labels = new Map<string, { name: string; index: number }>();
  const numbers = new Map<string, number>();
  // Adı zaten “Ece · 1” olan bir kişi varsa bu etiketi başka birine verme.
  for (const key of [...latest.keys()].sort()) {
    const base = latest.get(key)!.name?.trim() || '—';
    let name = base;
    if (counts.get(base)! > 1) {
      let n = numbers.get(base) ?? 0;
      do { name = base + ' · ' + (++n); } while (counts.has(name));
      numbers.set(base, n);
    }
    labels.set(key, { name, index: labels.size + 1 });
  }
  return { label: (row: StaffRef) => labels.get(keyOf(row))!, duplicateStaffNames: numbers.size > 0 };
}

const VOIDS = ['VOID_LINE', 'CANCEL_TICKET'];
/** Mutfağa ve kayda gitmeden vazgeçilen kalem ya da adisyon: tutarı yazılmaz, iptal sayılmaz. */
const draftOnly = (e: { type: string; amount: number | null }) => VOIDS.includes(e.type) && e.amount === null;

/** Para satırlarının seçimi: `y` ödeme, `t` adisyon, `r` iade, `s` iadenin satışı. */
export interface TenderWhere { payments: Prisma.Sql; refunds: Prisma.Sql; collections: Prisma.PosAccountEntryWhereInput }

interface RefundRow { paymentId?: string; kind: string; name?: string; amount: number; status: string }
/** Şubenin seçilen ödeme, iade ve cari tahsilat satırları. `noTill`: para hiçbir kasaya girmedi (pos_payment_no_till, pos_refund_no_till). */
export async function tenderRows(tx: Tx, branchId: string, where: TenderWhere) {
  const payments = await tx.$queryRaw<(TicketPayment & { drawerId: string | null; noTill: boolean })[]>(Prisma.sql`
    SELECT y.kind::text AS kind, y.name, y.amount, y.tip, y.bank_name AS "bankName", y.tendered, y.change, y.source,
      y.foreign_code AS "foreignCode", y.foreign_amount AS "foreignAmount",
      y.taken_by_name AS "takenByName", y.taken_by_membership_id AS "takenByMembershipId", y.created_at AS "createdAt",
      t.number, d.shift_id IS NOT NULL AS "courierShift", x.currency, y.drawer_id AS "drawerId", pos_payment_no_till(y.kind::text, y.source, y.terminal_id) AS "noTill"
    FROM pos_tickets t
    JOIN pos_ticket_payments y ON y.ticket_id = t.id AND y.account_id = t.account_id
    LEFT JOIN pos_deliveries d ON d.ticket_id = t.id AND d.account_id = t.account_id
    LEFT JOIN sales x ON x.id = t.sale_id AND x.account_id = t.account_id
    WHERE t.branch_id = ${branchId}::uuid AND y.status IN (${Prisma.join(TAKEN_STATUSES)}) ${where.payments}
    ORDER BY y.created_at, y.id
  `);
  const refunds = await tx.$queryRaw<{ payments: Prisma.JsonValue; currency: string | null; drawerId: string | null; noTill: boolean; outside: boolean[] }[]>(Prisma.sql`
    SELECT r.payments, r.drawer_id AS "drawerId", COALESCE(s.currency, CASE WHEN r.kind = ${OPEN_RETURN} THEN COALESCE(x.currency, b.currency) END) AS currency, pos_refund_no_till(r.account_id, r.payments, r.terminal_id) AS "noTill",
      ARRAY(SELECT pos_refund_part_no_till(r.account_id, q) FROM jsonb_array_elements(r.payments) WITH ORDINALITY x(q, n) ORDER BY n) AS outside
    FROM pos_refunds r
    JOIN businesses b ON b.id = r.business_id
    JOIN pos_tickets o ON o.id = r.ticket_id AND o.account_id = r.account_id
    LEFT JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id
    LEFT JOIN sales x ON x.id = o.sale_id AND x.account_id = o.account_id
    WHERE r.branch_id = ${branchId}::uuid ${where.refunds}
    ORDER BY r.created_at, r.id
  `);
  const collections = await tx.posAccountEntry.findMany({ where: { branchId, kind: 'COLLECTION', reversedAt: null, ...where.collections }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { amount: true, method: true, terminalId: true, drawerId: true } });
  const own = payments.map(({ foreignCode, foreignAmount, ...p }): typeof payments[number] => (foreignCode ? { ...p, foreignCode, foreignAmount } : p));
  return { payments: own, collections, refunds: refunds.map(({ payments: parts, outside, ...r }) => ({ ...r,
    parts: (parts as unknown as RefundRow[]).map((part, i) => ({ ...part, noTill: Boolean(outside?.[i]) })) })) };
}

/** İş gününün para satırları. Onaylanan iade satışla aynı zaman aralığında sayılır; satış kaydı olmayan eski iade istek zamanını kullanır. */
export const dayRows = ({ from, to }: Pick<Period, 'from' | 'to'>): TenderWhere => ({
  payments: Prisma.sql`AND COALESCE(y.settled_at, y.created_at) >= ${from} AND COALESCE(y.settled_at, y.created_at) < ${to}`,
  refunds: Prisma.sql`AND COALESCE(s.sold_at, r.created_at) >= ${from} AND COALESCE(s.sold_at, r.created_at) < ${to}`,
  collections: { createdAt: { gte: from, lt: to } },
});

/** Aralığın ödeme, iade ve cari tahsilat satırları. Gün sonu, X ve ara sayım kasadaki parayı bu satırlardan hesaplar. */
export async function tenders(tx: Tx, p: Period, { memberId, terminalId, tables, ticketState }: ReportScope = {}) {
  const w = dayRows(p);
  const only = (column: Prisma.Sql, id?: string) => id ? Prisma.sql`AND ${column} = ${id}::uuid` : Prisma.empty;
  const rows = await tenderRows(tx, p.site.id, {
    payments: Prisma.sql`${w.payments} ${only(Prisma.sql`t.terminal_id`, terminalId)} ${only(Prisma.sql`y.taken_by_membership_id`, memberId)} ${inTables(Prisma.sql`t.table_id`, tables)} ${inState(Prisma.sql`t.status`, ticketState)}`,
    refunds: Prisma.sql`${w.refunds} ${only(Prisma.sql`r.terminal_id`, terminalId)} ${only(Prisma.sql`r.by_membership_id`, memberId)} ${inTables(Prisma.sql`o.table_id`, tables)} ${inState(Prisma.sql`o.status`, ticketState)}`,
    collections: { ...w.collections, terminalId, byMembershipId: memberId, ...((tables || ticketState) && { AND: [{ id: { in: [] } }] }) },
  });
  return {
    payments: rows.payments.map(({ noTill: _, drawerId: _drawer, ...payment }): TicketPayment => payment),
    refunds: rows.refunds.flatMap(r => r.parts.map(({ noTill: _, ...part }) => ({ ...part, currency: r.currency }))),
    collections: rows.collections.map(({ amount, method }) => ({ amount, method })),
  };
}

/** Vardiyası süren kuryelerin üzerindeki teslimat nakdi. `sessionId`: yalnız bu açılışa yazılan. Beklenen kasa nakdine dahildir, para henüz çekmecede değildir. */
export async function courierOutside(tx: Tx, p: Period, sessionId?: string) {
  const [row] = await tx.$queryRaw<{ cash: number }[]>(Prisma.sql`
    SELECT COALESCE(SUM(y.amount), 0)::float8 AS cash
    FROM pos_tickets t
    JOIN pos_ticket_payments y ON y.ticket_id = t.id AND y.account_id = t.account_id
    JOIN pos_deliveries d ON d.ticket_id = t.id AND d.account_id = t.account_id
    JOIN pos_courier_shifts c ON c.id = d.shift_id AND c.account_id = d.account_id AND c.closed_at IS NULL
    WHERE t.branch_id = ${p.site.id}::uuid AND y.kind = 'CASH' AND y.source = 'DELIVERY' AND y.status IN (${Prisma.join(TAKEN_STATUSES)})
      AND COALESCE(y.settled_at, y.created_at) >= ${p.from} AND COALESCE(y.settled_at, y.created_at) < ${p.to}
      ${sessionId ? Prisma.sql`AND y.drawer_session_id = ${sessionId}::uuid` : Prisma.empty}
  `);
  return money(row.cash);
}

/** Üzerinde bu açılışın nakdi olan, vardiyası süren kurye sayısı. */
async function sessionCouriers(tx: Tx, p: Period, sessionId: string) {
  const [row] = await tx.$queryRaw<{ count: number }[]>(Prisma.sql`
    SELECT count(DISTINCT c.id)::int AS count
    FROM pos_ticket_payments y
    JOIN pos_deliveries d ON d.ticket_id = y.ticket_id AND d.account_id = y.account_id
    JOIN pos_courier_shifts c ON c.id = d.shift_id AND c.account_id = d.account_id AND c.closed_at IS NULL
    WHERE d.branch_id = ${p.site.id}::uuid AND y.drawer_session_id = ${sessionId}::uuid AND y.kind = 'CASH' AND y.source = 'DELIVERY'
      AND y.status IN (${Prisma.join(TAKEN_STATUSES)}) AND y.amount > 0
  `);
  return row.count;
}

/** `all`: aralığın önceden okunmuş satışları; verilmezse burada okunur. */
export async function report(tx: Tx, p: Period, now: Date, filter: ReportScope = {}, all?: Sale[]) {
  const { from, to, site } = p;
  const branchId = site.id;
  const range = { gte: from, lt: to };
  const { memberId, terminalId, tables, ticketState } = filter;
  const tickets = await tx.posTicket.findMany({ where: { branchId, closedAt: range },
    select: { id: true, tableId: true, terminalId: true, openedByMembershipId: true, serviceChargeType: true, serviceChargeValue: true, promoNotes: true } });
  const closed = Prisma.sql`t.branch_id = ${branchId}::uuid AND t.closed_at >= ${from} AND t.closed_at < ${to}`;
  const deliveries = new Map((tickets.length ? await tx.$queryRaw<{ ticketId: string; channel: string }[]>(Prisma.sql`
    SELECT d.ticket_id AS "ticketId", d.channel
    FROM pos_tickets t
    JOIN pos_deliveries d ON d.ticket_id = t.id AND d.account_id = t.account_id
    WHERE ${closed}
  `) : []).map(d => [d.ticketId, d.channel]));
  // Fişi tahsil edenler yalnız kişi süzgecinde gerekir.
  const takers = groupBy(tickets.length && memberId ? await tx.$queryRaw<{ ticketId: string; memberId: string | null }[]>(Prisma.sql`
    SELECT DISTINCT y.ticket_id AS "ticketId", y.taken_by_membership_id AS "memberId"
    FROM pos_tickets t
    JOIN pos_ticket_payments y ON y.ticket_id = t.id AND y.account_id = t.account_id
    WHERE ${closed} AND y.status IN (${Prisma.join(PAID_STATUSES)})
  `) : [], y => y.ticketId);
  const byId = new Map(tickets.map(t => [t.id, t]));
  // İade, fişin değil iadeyi yapan terminalindir: fiş başka günde ya da başka terminalde kapanmış olabilir.
  // Açık adisyon satış değildir: ciro sıfır kalır, tutarı "Açık masa tutarı"ndadır.
  const sold = ticketState === 'OPEN' ? [] : all ?? await sales(tx, p);
  const refundedAt = new Map((terminalId && sold.some(s => s.type === 'RETURN') ? await tx.$queryRaw<{ saleId: string; terminalId: string }[]>(Prisma.sql`
    SELECT r.sale_id AS "saleId", r.terminal_id AS "terminalId"
    FROM pos_refunds r
    JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id
    WHERE r.branch_id = ${branchId}::uuid AND r.terminal_id IS NOT NULL AND s.sold_at >= ${from} AND s.sold_at < ${to}
  `) : []).map(r => [r.saleId, r.terminalId]));
  // Bu aralıktaki iadenin adisyonu daha önce kapanmış olabilir; masası iade kaydından okunur.
  const areaReturns = new Set((tables && sold.some(s => s.type === 'RETURN') ? await tx.$queryRaw<{ saleId: string }[]>(Prisma.sql`
    SELECT r.sale_id AS "saleId"
    FROM pos_refunds r
    JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id
    JOIN pos_tickets o ON o.id = r.ticket_id AND o.account_id = r.account_id
    WHERE r.branch_id = ${branchId}::uuid AND s.sold_at >= ${from} AND s.sold_at < ${to} ${inTables(Prisma.sql`o.table_id`, tables)}
  `) : []).map(r => r.saleId));
  const inArea = (r: Sale, tableId?: string | null) => !tables || (r.type === 'RETURN' ? areaReturns.has(r.id) : !!tableId && tables.includes(tableId));
  const rows = sold.filter(r => {
    const t = byId.get(r.externalId.split(':')[0]);
    const paidBy = t && takers.get(t.id);
    return r.source.kind === 'POS' && inArea(r, t?.tableId) && (!terminalId || (refundedAt.get(r.id) ?? t?.terminalId) === terminalId) && (!memberId || (paidBy ?
      paidBy.some(v => v.memberId === memberId) : (t?.openedByMembershipId ?? r.staffMembershipId) === memberId));
  });
  const completed = rows.filter(s => s.type === 'SALE');
  const { payments, refunds, collections } = await tenders(tx, p, filter);
  const logged = await tx.posTicketEvent.findMany({ where: { ticket: { branchId, ...(tables && { tableId: { in: tables } }), ...(ticketState && { status: ticketState === 'OPEN' ? 'OPEN' as const : { not: 'OPEN' as const } }) }, createdAt: range, terminalId, membershipId: memberId,
    type: { in: ['TREAT','VOID_LINE','CANCEL_TICKET','PRICE_OVERRIDE','DISCOUNT','WASTE_LINE' ] } },
    orderBy: [{ createdAt: 'asc' }, { versionAfter: 'asc' }, { id: 'asc' }],
    select: { id: true, type: true, payload: true, actorName: true, membershipId: true, createdAt: true, amount: true } });
  const undone = logged.some(e => VOIDS.includes(e.type) || e.type === 'WASTE_LINE') ? await undoneEvents(tx, { ticket: { branchId } }, from, to) : new Set<string>();
  const events = logged.filter(e => !undone.has(e.id));
  // İptal edilen satırın adisyonu bu aralıkta satışa dönüşmemiş olabilir; birimi kendi satışından okunur.
  const voidIds = events.filter(e => VOIDS.includes(e.type) && e.amount).map(e => e.id);
  const voidUnits = voidIds.length ? await tx.$queryRaw<{ currency: string | null }[]>(Prisma.sql`
    SELECT DISTINCT x.currency
    FROM pos_ticket_events e
    JOIN pos_tickets t ON t.id = e.ticket_id AND t.account_id = e.account_id
    LEFT JOIN sales x ON x.id = t.sale_id AND x.account_id = t.account_id
    WHERE t.branch_id = ${branchId}::uuid AND e.id = ANY(${voidIds}::uuid[])
  `) : [];
  const seller = (s: Sale) => ({ id: s.staffMembershipId ?? byId.get(s.externalId)?.openedByMembershipId, name: s.staffName, at: s.soldAt });
  const actor = (e: typeof events[number]) => ({ id: e.membershipId, name: e.actorName, at: e.createdAt });
  const cashier = (p: typeof payments[number]) => ({ id: p.takenByMembershipId, name: p.takenByName, at: p.createdAt });
  const { label, duplicateStaffNames } = staffLabels([...completed.map(seller), ...events.map(actor), ...payments.map(cashier)]);
  const operations = events.map(e => {
    const data = (e.payload ?? {}) as Record<string, unknown>;
    return { type: draftOnly(e) ? 'DRAFT' : e.type, staff: label(actor(e)).name, name: String(data.name ?? ''), reason: String(data.reason ?? '—'), quantity: Number(data.quantity ?? 1),
      total: e.amount ?? 0, cost: typeof data.cost === 'number' ? data.cost : null };
  });
  for (const sale of completed) {
    const notes = (byId.get(sale.externalId)?.promoNotes ?? []) as unknown as PromoNote[];
    for (const n of notes.filter(n => n.applied)) operations.push({
      type: 'APPLY_PROMOTION', staff: label(seller(sale)).name, name: n.name, quantity: n.quantity ?? 1,
      total: n.amount, reason: n.mode === 'COUPON' ? 'Kupon' : 'Kampanya', cost: null,
    }, ...(n.free ? [{ type: 'TREAT', staff: label(seller(sale)).name, name: n.name, quantity: n.quantity ?? 1, total: n.amount, reason: FREE_ITEM_REASON, cost: null }] : []));
  }
  const policy = await tx.posOpsPolicy.findUnique({ where: { businessId: site.businessId } });
  const control = await checks(tx, p, now);
  const open = ticketState === 'CLOSED' ? [] : control.open.filter(t => (!terminalId || t.terminalId === terminalId) && (!memberId || t.memberId === memberId) && (!tables || (!!t.tableId && tables.includes(t.tableId))));
  const items = completed.flatMap(s => s.items);
  // Seçenek ayrı ürün değildir: adetlere girmez, tutarı girer.
  const options = await soldOptions(tx, branchId, p, completed);
  const products = items.filter(i => !options.has(i));
  const voids = operations.filter(e => VOIDS.includes(e.type));
  const returns = rows.filter(s => s.type === 'RETURN');
  const drafts = operations.filter(e => e.type === 'DRAFT').length;
  const revenue = money(sum(rows, net));
  const cards = [
    { label: 'Toplam ciro', value: revenue }, { label: 'Açık masa tutarı', value: sum(open, o => o.total) },
    { label: 'Ürün adedi', value: Math.round(sum(products, i => Number(i.quantity)) * 1000) / 1000, count: true }, { label: 'Ürün tutarı', value: sum(items, i => i.total) },
    { label: 'İkram', value: sum(completed, r => r.treatTotal) }, { label: 'İptal ve iade adedi', value: voids.length + returns.length, count: true },
    ...(drafts ? [{ label: 'Taslakta vazgeçilen', value: drafts, count: true }] : []),
    { label: 'İptal ve iade tutarı', value: sum(voids, v => v.total) + sum(returns, r => r.total) }, { label: 'İndirim', value: sum(completed, r => r.discountTotal) },
    { label: 'Ödeme adedi', value: payments.length, count: true }, { label: 'Ödeme tutarı', value: sum(payments, t => t.amount) },
  ];
  const channel = (s: Sale) => {
    const key = deliveries.get(s.externalId) ?? s.channel ?? s.orderType ?? 'Diğer';
    return LABELS[key] ?? key;
  };
  const weighed = new Set((await tx.posMenuItem.findMany({ where: { businessId: site.businessId, saleUnit: 'KG' },
    select: { productKey: true } })).map(i => i.productKey));
  const kg = Math.round(sum(products, i => i.productKey && weighed.has(i.productKey) ? Number(i.quantity) : 0) * 1000) / 1000;
  const covers = completed.filter(s => byId.get(s.externalId)?.serviceChargeType === 'PER_GUEST' && s.serviceCharge > 0);
  const hourly = (s: Sale) => String(Math.floor(localClock(s.soldAt, site.tz).minute / 60)).padStart(2, '0') + ':00';
  const staffRows = new Map<number, { name: string; receipts: number; items: number; total: number; treat: number; discount: number; waste: number }>();
  const staffRow = (person: StaffRef) => {
    const { name, index } = label(person);
    if (!staffRows.has(index)) staffRows.set(index,{ name, receipts: 0, items: 0, total: 0, treat: 0, discount: 0, waste: 0 });
    return staffRows.get(index)!;
  };
  for (const sale of completed) {
    const row = staffRow(seller(sale));
    row.receipts++;
    row.total += net(sale);
    row.items += sum(sale.items, i => options.has(i) ? 0 : Number(i.quantity));
    row.treat += sale.treatTotal;
    row.discount += sale.discountTotal;
  }
  for (const e of events) if (e.type === 'WASTE_LINE') staffRow(actor(e)).waste += e.amount ?? 0;
  const staffDetail = [...staffRows.values()].map(r => ({ ...r, items: Math.round(1000*r.items)/1000,
    average: r.receipts ? Math.round(r.total/r.receipts) : 0, perReceipt: r.receipts ? Math.round(100*r.items/r.receipts)/100 : 0 }));
  const coverHours = group(completed.filter(s => s.guestCount).map(s => ({ name: hourly(s), total: net(s), quantity: s.guestCount! })))
    .map(h => ({ ...h, average: Math.round(h.total / h.quantity) })).sort((a,b) => a.name.localeCompare(b.name));
  const seating = group(completed.filter(s => s.tableName && s.openedAt && s.closedAt)
    .map(s => ({ name: s.tableName!, total: +s.closedAt! - +s.openedAt! })))
    .map(r => ({ name: r.name, minutes: Math.round(r.total / r.quantity / 60000) }));
  const units = await drawerCurrency(tx, site.businessId, rows);
  // Ödeme ve iptal, satışı bu aralıkta olmayan adisyona da ait olabilir; birimleri ciroyla aynı olmayabilir.
  const unitsOf = (codes: (string | null)[]) => [...new Set(codes.map(c => currencyCode(c || units.openCurrency)))].sort();
  const stats = {
    ...units, currencyTotals: currencyRevenue(units.currencies, rows),
    paymentCurrencies: unitsOf(payments.filter(t => t.amount).map(t => t.currency)),
    voidCurrencies: unitsOf([...voidUnits, ...returns].map(r => r.currency)),
    staffDetail, duplicateStaffNames, coverHours, seating, tableMinutes: control.tableMinutes,
    day: p.day, from, to, timezone: site.tz, cards, kg, open: open.map(({ memberId: _member, ...ticket }) => ticket), revenue, receiptTotal: receiptTotal(rows), receipts: completed.length,
    average: mean(completed.map(r => ({ total: net(r), treat: !!r.treatTotal, account: r.payments.some(t => t.method === 'ACCOUNT') })), policy),
    categories: group(items.map(i => ({ name: i.category ?? 'Kategorisiz', quantity: options.has(i) ? 0 : Number(i.quantity), total: i.total }))),
    methods: group(payments.map(t => ({ name: t.name, total: t.amount }))),
    paymentBreakdown: paymentBreakdown(payments, refunds,
      units.openCurrency, units.currencies.length > 1),
    staff: group(staffDetail.filter(r => r.receipts).map(r => ({ name: r.name, total: r.total, quantity: r.receipts }))),
    hours: group(completed.map(s => ({ name: hourly(s), total: net(s) }))).sort((a, b) => a.name.localeCompare(b.name)),
    platforms: group(completed.filter(s => s.orderType === 'DELIVERY' || deliveries.has(s.externalId)).map(s => ({ name: channel(s), total: net(s) }))),
    channels: group(completed.map(s => ({ name: channel(s), total: net(s) }))),
    tables: group(completed.map(s => ({ name: s.tableName ?? 'Masasız', total: net(s) }))),
    covers: group(covers.map(s => ({ name: String(byId.get(s.externalId)?.serviceChargeValue ?? 0), quantity: s.guestCount ?? 0, total: s.serviceCharge }))),
    waste: group(operations.filter(o => o.type === 'WASTE_LINE').map(o => ({ ...o, name: o.name + ' · ' + o.reason }))),
    // Ücretsiz ürün kuponu ikram listesinde de durur; nedenlerde bir kez sayılır.
    reasons: group(operations.filter(o => o.reason !== FREE_ITEM_REASON && o.type !== 'DRAFT').map(o => ({ ...o, name: o.reason }))),
    operations, payments: payments.map(payment => {
      const { number, takenByMembershipId: _id, currency: _currency, ...rest } = payment;
      const person = label(cashier(payment));
      return { ...rest, cashierIndex: person.index, takenByName: person.name, ticket: { number } };
    }), collections, refunds: refunds.map(({ currency: _, ...part }) => part),
  };
  // Ürün listesi seçilen adisyonlarındır.
  return { stats, control, rows: ticketState === 'OPEN' ? await sales(tx, p, { externalId: { in: open.map(t => t.id) } }) : rows };
}

export async function warnings(tx: Tx, p: Period, now: Date) {
  const { site, day } = p;
  const branchId = site.id;
  const settings = await tx.posSettings.findUnique({ where: { businessId: site.businessId } });
  const { staleMinutes } = effectiveSettings({ business: settings?.settings }).values;
  const staleCount = await tx.posTicket.count({ where: { branchId, status: 'OPEN', openedAt: { lte: new Date(+now - staleMinutes * 60000) } } });
  // Gün içinde kasa birden çok kez sayılmış olabilir; fark bütün sayımların toplamıdır.
  const counted = (await tx.posDrawerSession.findMany({ where: { branchId, businessDate: new Date(day), closedAt: { not: null } }, select: { snapshot: true } }))
    .flatMap(s => s.snapshot ? [s.snapshot as unknown as { totalDiff: number; diff: Record<string, number> }] : []);
  const drawers = await listTills(tx, branchId);
  const drawer = drawers.find(d => d.main) ?? null;
  const history = await tx.sale.aggregate({ where: { branchId, type: 'SALE', status: 'COMPLETED', source: { kind: 'POS' },
    businessDate: { gte: new Date(addDays(day, -28)), lt: new Date(day) } }, _sum: { total: true, treatTotal: true } });
  const current = await tx.sale.aggregate({ where: { branchId, type: 'SALE', status: 'COMPLETED', source: { kind: 'POS' },
    businessDate: new Date(day) }, _sum: { total: true, treatTotal: true } });
  const rate = (t: number, n: number) => t + n ? 100 * t / (t + n) : 0;
  const ratio = rate(current._sum.treatTotal ?? 0, current._sum.total ?? 0);
  const past = rate(history._sum.treatTotal ?? 0, history._sum.total ?? 0);
  const noSale = await tx.posDeviceCommand.count({ where: { branchId, type: 'DRAWER_OPEN', status: 'OK', reason: 'NO_SALE', createdAt: { gte: p.from, lt: p.to } } });
  const { tills, late } = await branchTills(tx, site, now, drawers);
  const alerts: ('POS_LONG_OPEN' | 'POS_TREAT_RATE' | 'POS_NO_SALE' | 'POS_CASH_DIFF' | 'POS_TILL_OPEN' | 'POS_TILL_CASH')[] = [];
  if (staleCount) alerts.push('POS_LONG_OPEN');
  if (treatWarning(ratio, past, drawer?.treatPoints ?? 5, drawer?.deviation ?? 50)) alerts.push('POS_TREAT_RATE');
  if (noSale > (drawer?.noSaleLimit ?? 3)) alerts.push('POS_NO_SALE');
  if (counted.some(c => Object.values(c.diff).some(Boolean))) alerts.push('POS_CASH_DIFF');
  if (late.length) alerts.push('POS_TILL_OPEN');
  // Birden çok kasa açıksa sınırı en çok aşanın durumu gösterilir.
  let till: Awaited<ReturnType<typeof tillCash>> = null;
  for (const session of await tx.posDrawerSession.findMany({ where: { branchId, closedAt: null }, orderBy: [{ openedAt: 'asc' }, { id: 'asc' }] })) {
    const cash = await tillCash(tx, site, session, now);
    if (cash && (!till || cash.cash - cash.limit > till.cash - till.limit)) till = cash;
  }
  if (till?.over) alerts.push('POS_TILL_CASH');
  return { ...(till ? { tillCash: till } : {}), alerts, staleCount, staleMinutes, ratio, past, noSale, diff: sum(counted, c => c.totalDiff), drawer, tills, late };
}

// Aynı ürün gün içinde farklı fişlere girmiş olabilir. Takipsiz ürün sayısı tekildir.
export function pulseCounts(open: { tableId?: string | null }[], syncs: { lines: unknown }[]) {
  const products = new Set<string>();
  for (const sync of syncs) {
    if (!Array.isArray(sync.lines)) continue;
    for (const line of sync.lines) {
      if ((line?.status === 'NO_RECIPE' || line?.status === 'IGNORED') && (line.key || line.name)) products.add(line.key || line.name);
    }
  }
  return { openTables: new Set(open.flatMap(t => t.tableId ? [t.tableId] : [])).size, untracked: products.size };
}

export async function pulse(tx: Tx, p: Period, now: Date) {
  const { site, day } = p;
  const branchId = site.id;
  const { open } = await checks(tx, p, now);
  const rows = await sales(tx, p);
  const { late, ...warning } = await warnings(tx, p, now);
  const syncs = await tx.stockSaleSync.findMany({ where: { branchId, businessDate: new Date(day), status: { not: 'REVERSED' } }, select: { lines: true } });
  const missing = sum(syncs, r => Array.isArray(r.lines) ? r.lines.filter(l => (l as { status?: string } | null)?.status === 'NO_RECIPE').length : 0);
  const units = await drawerCurrency(tx, site.businessId, rows);
  const mixed = units.currencies.length > 1;
  const channels = group([...['Satış ekranı','Kasa','Pazar yeri'].map(name => ({ name, total: 0, quantity: 0 })),
    ...rows.map(s => ({ name: PLATFORMS.some(k => k === s.channel || LABELS[k] === s.channel) || (s.source.kind !== 'POS' && s.orderType === 'DELIVERY') ? 'Pazar yeri' :
      s.source.kind === 'POS' ? 'Satış ekranı' : 'Kasa', total: net(s) }))])
    // Farklı birimler toplanmaz; adet kalır, tutar birim başına ayrıca verilir.
    .map(c => mixed ? { ...c, total: null, percent: null } : c);
  const currencyTotals = currencyRevenue(units.currencies, rows);
  const closing = await tx.cashClosing.findFirst({ where: { branchId, businessDate: new Date(day) }, select: { status: true } });
  const z = await tx.posDayClose.findMany({ where: { branchId, businessDate: new Date(day) }, select: { zNo: true, total: true } });
  const issues = await mismatches(tx, branchId, rows);
  return { ...units, currencyTotals, branchId, name: site.name, timezone: site.tz, day, open, ...pulseCounts(open, syncs), ...warning, openTooLong: late.length, drawer: warning.drawer && { noSaleLimit: warning.drawer.noSaleLimit, treatPoints: warning.drawer.treatPoints,
      deviation: warning.drawer.deviation, resetStock: warning.drawer.resetStock, maxOpenHours: warning.drawer.maxOpenHours }, total: sum(open, t => t.total), unpaid: sum(open, t => t.unpaid),
    channels, missing, z, closing: closing?.status, issues };
}
