import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { addDays, formatHm, localClock, parseHm, zonedInstant } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { businessToday, FinBranch, mustDay } from '../finance/finance-common';
import { currencyCode } from '../sales/currency';
import { valueOf } from '../stock/stock';
import { LABELS } from './delivery/workflow';
import { soldOptions } from './drawer/option-items';
import { bySaleItem, group, groupBy, net } from './drawer/report';
import { sum } from './drawer/rules';
import { allocate } from './money';
import type { PromoNote } from './promotions';
import { undoneEvents } from './undone-events';

export class MobilePeriod {
  @IsIn(['today', 'yesterday', 'week', 'month', 'custom']) period!: string;
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() to?: string;
}

/** Yerel saatle başlangıç dahil, bitiş hariç. Yaz saati değişiminde de 45 takvim günü. */
export function mobilePeriod(site: FinBranch, query: MobilePeriod, now: Date) {
  const today = businessToday(site, now);
  const day = query.period === 'yesterday' ? addDays(today, -1) : today;
  const first = query.period === 'month' ? day.slice(0, 8) + '01' :
    query.period === 'week' ? addDays(day, -(new Date(day).getUTCDay() + 6) % 7) : day;
  const custom = query.period === 'custom';
  const parse = (s: string | undefined) => {
    if (!s || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s)) throw new BadRequestException('Tarihi ve şube saatini girin.');
    const date = mustDay(s.slice(0, 10));
    const minutes = parseHm(s.slice(11));
    if (minutes === null) throw new BadRequestException('Geçersiz saat.');
    const instant = zonedInstant(date, minutes, site.tz);
    const local = localClock(instant, site.tz);
    if (local.day !== date || local.minute !== minutes) throw new BadRequestException('Bu saat şubede geçerli değil.');
    return { instant, local: s };
  };
  const start = parse(custom ? query.from : first + 'T' + formatHm(site.shift));
  const end = parse(custom ? query.to : addDays(day, 1) + 'T' + formatHm(site.shift));
  if (end.instant <= start.instant || end.local > addDays(start.local.slice(0, 10), 45) + start.local.slice(10)) {
    throw new BadRequestException('Bitiş başlangıçtan sonra ve aralık en fazla 45 gün olmalı.');
  }
  return { from: start.instant, to: end.instant, localFrom: start.local, localTo: end.local, timezone: site.tz };
}

const kinds: Record<string, string> = { VOID_LINE: 'İptal', CANCEL_TICKET: 'İptal', WASTE_LINE: 'Zayi', TREAT: 'İkram', DISCOUNT: 'İndirim' };
export function operation(e: { type: string; amount: number | null; actorName: string; createdAt: Date; ticketId: string; ticket: { number: number }; payload: unknown }) {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  return {
    wholeTicket: e.type === 'CANCEL_TICKET', kind: kinds[e.type], ticketId: e.ticketId, number: e.ticket.number, at: e.createdAt, staff: e.actorName,
    name: String(p.name ?? 'Adisyon'), reason: String(p.reason ?? ''), note: String(p.note ?? ''),
    quantity: Number(p.quantity ?? 1), total: e.amount ?? 0,
  };
}

export const mask = (last: string | null) => last && /^\d{4}$/.test(last) ? '•••• ' + last : null;

const summaryWhere = (accountId: string, { id: branchId, businessId }: FinBranch, from: Date, to: Date) =>
  ({ accountId, businessId, branchId, source: { accountId, kind: 'POS' }, status: 'COMPLETED', soldAt: { gte: from, lt: to } }) satisfies Prisma.SaleWhereInput;

// Keep the small mobile view on the same business day and revenue definition
// as mobileReport, without loading any ticket, line, payment or staff detail.
export async function mobileSummary(tx: Tx, accountId: string, branch: FinBranch, now: Date) {
  const { id: branchId, businessId } = branch;
  const { localFrom, localTo, from, to } = mobilePeriod(branch, { period: 'today' }, now);
  const rows = await tx.sale.groupBy({
    by: ['type', 'currency'],
    where: summaryWhere(accountId, branch, from, to),
    _count: true,
    _sum: { total: true, nonRevenueTotal: true },
  });
  const { currency, currencies, revenue, receipts } = byCurrency(rows.map(row => ({
    currency: currencyCode(row.currency), receipts: row.type === 'SALE' ? row._count : 0,
    revenue: net({ type: row.type, total: row._sum.total ?? 0, nonRevenueTotal: row._sum.nonRevenueTotal ?? 0 }),
  })));
  return { accountId, branchId, businessId, localFrom, localTo, currency: currencies.length ? currency : branch.currency, currencies: currencies.length ? currencies : [branch.currency], revenue, receipts };
}

/**
 * Yetkili olunan şubelerin toplamı. Her şube kendi iş günü ve saatiyle okunur
 * (`mobileReport` ile aynı ciro ve fiş tanımı); farklı para birimi toplanmaz,
 * her birimin toplamı `currencyTotals` içindedir.
 */
export async function mobileTotal(tx: Tx, accountId: string, branches: FinBranch[], query: MobilePeriod, now: Date) {
  const list = [];
  for (const branch of branches) {
    const { from, to, localFrom, localTo, timezone } = mobilePeriod(branch, query, now);
    const rows = await tx.sale.groupBy({
      by: ['type', 'currency'], where: summaryWhere(accountId, branch, from, to), _count: true, _sum: { total: true, nonRevenueTotal: true },
    });
    list.push({
      branchId: branch.id, branch: branch.name, businessId: branch.businessId, business: branch.businessName, localFrom, localTo, timezone,
      ...byCurrency(rows.map(row => ({
        currency: currencyCode(row.currency), receipts: row.type === 'SALE' ? row._count : 0,
        revenue: net({ type: row.type, total: row._sum.total ?? 0, nonRevenueTotal: row._sum.nonRevenueTotal ?? 0 }),
      }))),
    });
  }
  return { accountId, period: query.period, ...byCurrency(list.flatMap(b => b.currencyTotals)), branches: list };
}

function byCurrency(parts: { currency: string; revenue: number; receipts: number }[]) {
  const currencies = [...new Set(parts.map(p => p.currency))].sort();
  const currencyTotals = currencies.map(currency => {
    const own = parts.filter(p => p.currency === currency);
    return { currency, revenue: sum(own, p => p.revenue), receipts: sum(own, p => p.receipts) };
  });
  return {
    currency: currencies.length === 1 ? currencies[0] : null, currencies,
    // Birden çok birimde ortak tutar yoktur; fiş sayısı birimden bağımsızdır.
    revenue: currencies.length > 1 ? null : sum(currencyTotals, p => p.revenue),
    receipts: sum(currencyTotals, p => p.receipts), currencyTotals,
  };
}

/** Her satışın kayıtlı birimi; kimlikler parça parça okunur. */
async function saleUnits(tx: Tx, scope: { accountId: string; branchId: string }, ids: string[]) {
  const units = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 5000) {
    const rows = await tx.sale.findMany({ where: { ...scope, id: { in: ids.slice(i, i + 5000) } }, select: { id: true, currency: true } });
    for (const row of rows) units.set(row.id, currencyCode(row.currency));
  }
  return units;
}

/** Aynı ad farklı birimde ayrı satırdır; pay da kendi birimi içinde hesaplanır. */
const groupUnits = (rows: { name: string; total: number; quantity?: number; currency: string }[]) =>
  [...groupBy(rows, r => r.currency)].flatMap(([currency, own]) => group(own).map(g => ({ ...g, currency })));

/**
 * Satış kapanışa, kayıp işleme, paket siparişe, tahsilat ödeme zamanına göre sayılır.
 * Satışı yazılmış adisyonun tutarı satışın kayıtlı biriminde, öbürü işletmenin
 * bugünkü birimindedir; farklı birimler toplanmaz.
 */
export async function mobileReport(tx: Tx, accountId: string, branch: Pick<FinBranch, 'id' | 'currency'>, dates: ReturnType<typeof mobilePeriod>, showCost: boolean) {
  const branchId = branch.id;
  const scope = { accountId, branchId };
  const range = { gte: dates.from, lt: dates.to };
  const open = await tx.posTicket.findMany({ where: { ...scope, status: 'OPEN' }, orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, number: true, tableId: true, openedAt: true, total: true, paidTotal: true, waiterName: true, openedByName: true } });
  const tables = await tx.posTable.findMany({ where: { ...scope, id: { in: open.flatMap(t => t.tableId ? [t.tableId] : []) } },
    select: { id: true, name: true } });
  const names = new Map(tables.map(t => [t.id, t.name]));
  const events = await tx.posTicketEvent.findMany({
    where: { accountId, ticket: scope, type: { in: Object.keys(kinds) }, amount: { not: null }, createdAt: range },
    orderBy: [{ createdAt: 'desc' }, { versionAfter: 'desc' }, { id: 'asc' }], select: { id: true, type: true, amount: true, actorName: true, payload: true, createdAt: true, ticketId: true, ticket: { select: { number: true, saleId: true } } },
  });
  const undone = await undoneEvents(tx, { accountId, ticket: scope }, dates.from, dates.to);
  const orders = await tx.posDelivery.findMany({ where: { ...scope, ticket: scope, createdAt: range }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    select: { ticketId: true, channel: true, courier: true, status: true, collected: true, paymentChannel: true, note: true, reason: true,
      createdAt: true, promisedAt: true, completedAt: true, ticket: { select: { number: true, total: true, saleId: true } } } });
  const payments = await tx.posTicketPayment.findMany({ where: { accountId, ticket: scope, OR: [{ settledAt: range }, { settledAt: null, createdAt: range }] },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { ticketId: true, ticket: { select: { number: true, saleId: true } }, name: true, amount: true, status: true,
      staffName: true, kind: true, bankName: true, cardLast4: true, createdAt: true, settledAt: true, refundedAmount: true } });
  const units = await saleUnits(tx, scope, [...new Set([...events, ...orders, ...payments].flatMap(r => r.ticket.saleId ?? []))]);
  const unit = (t: { saleId: string | null }) => units.get(t.saleId ?? '') ?? branch.currency;
  const losses = events.filter(e => !undone.has(e.id)).map(e => ({ ...operation(e), currency: unit(e.ticket) }));
  // Adisyon iptalinde kalemler silinmez. Tek olayın tutarını ürünlere bir kez dağıt.
  const cancelledIds = losses.filter(l => l.wholeTicket).map(l => l.ticketId);
  const cancelled = cancelledIds.length ? await tx.posTicket.findMany({
    where: { ...scope, id: { in: cancelledIds }, status: 'CANCELLED' },
    select: { id: true, lines: { where: { accountId, removedAt: null, parentLineId: null }, orderBy: { id: 'asc' },
      select: { name: true, total: true, quantity: true } } },
  }) : [];
  const byTicket = new Map(cancelled.map(t => [t.id, t.lines]));
  const cancellations = losses.filter(l => l.kind === 'İptal').flatMap(l => {
    const lines = l.wholeTicket && byTicket.get(l.ticketId);
    if (!lines || !lines.length) return [{ name: l.name, quantity: l.quantity, total: l.total, currency: l.currency }];
    const amounts = allocate(l.total, lines.map(line => line.total));
    return lines.map((line, i) => ({ name: line.name, quantity: Number(line.quantity), total: amounts[i], currency: l.currency }));
  });
  const sales = await tx.sale.findMany({ where: { ...scope, source: { accountId, kind: 'POS' }, status: 'COMPLETED', soldAt: range }, orderBy: [{ soldAt: 'asc' }, { id: 'asc' }],
    select: { id: true, externalId: true, currency: true, type: true, total: true, nonRevenueTotal: true, channel: true, staffName: true,
      items: { where: { accountId }, select: { name: true, category: true, productKey: true, note: true, total: true, quantity: true, discountTotal: true } } } });
  // İade seçili dönemde, asıl satış daha önce olabilir.
  const refunded = sales.filter(s => s.type === 'RETURN').map(s => s.externalId.split(':')[0]).filter(id => /^[0-9a-f-]{36}$/i.test(id));
  const tickets = await tx.posTicket.findMany({ where: { ...scope, OR: [{ closedAt: range }, { id: { in: refunded } }], status: 'PAID' }, orderBy: [{ closedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, promoNotes: true, deliveries: { where: scope, select: { channel: true } } } });
  const channels = new Map(tickets.map(t => [t.id, t.deliveries[0]?.channel]));
  const completed = sales.filter(s => s.type === 'SALE');
  const soldUnits = new Map(completed.map(s => [s.externalId, currencyCode(s.currency)]));
  const items = completed.flatMap(s => [...s.items].sort(bySaleItem).map(i => ({ ...i, quantity: Number(i.quantity), currency: currencyCode(s.currency) })));
  const options = await soldOptions(tx, branchId, dates, completed);
  const sold = sum(completed, s => sum(s.items, i => options.has(i) ? 0 : Number(i.quantity)));
  const totals = byCurrency(sales.map(s => ({ currency: currencyCode(s.currency), receipts: s.type === 'SALE' ? 1 : 0, revenue: net(s) })));
  // Birim maliyet işletmenin bugünkü birimindedir; başka birimli satışın yanında gösterilmez.
  const cost = showCost && totals.currencies.every(c => c === branch.currency) ? await stockCost(tx, scope, sales.map(s => s.id)) : null;
  const breakdowns = {
    'Ürünler': groupUnits(items),
    'İndirimli ürünler': groupUnits(items.filter(i => i.discountTotal > 0).map(i => ({ ...i, total: i.discountTotal }))),
    'İptal edilenler': groupUnits(cancellations),
    'İndirim sebepleri': groupUnits(losses.filter(l => l.kind === 'İndirim').map(l => ({ ...l, name: l.reason || 'Belirtilmedi' }))),
    'Ödeme tipleri': groupUnits(payments.filter(p => p.status === 'SUCCESS' || p.status === 'RETURNED').map(p => ({ name: p.name, total: p.amount, currency: unit(p.ticket) }))),
    'Kampanyalar': groupUnits(tickets.filter(t => soldUnits.has(t.id)).flatMap(t => ((t.promoNotes ?? []) as unknown as PromoNote[]).filter(n => n.applied)
      .map(n => ({ name: n.name, quantity: n.quantity, total: n.amount, currency: soldUnits.get(t.id)! })))),
    'Kanallar': groupUnits(sales.map(s => {
      const channel = channels.get(s.externalId.split(':')[0]) ?? s.channel;
      return { name: !channel || channel === 'Satış ekranı' ? 'POS' : LABELS[channel] ?? channel, total: net(s), currency: currencyCode(s.currency) };
    })),
    'Personel satışları': groupUnits(sales.map(s => ({ name: s.staffName || 'Belirtilmedi', total: net(s), currency: currencyCode(s.currency) }))),
  };
  return {
    ...dates, ...totals, currency: totals.currencies.length ? totals.currency : branch.currency, perReceipt: completed.length ? Math.round(100 * sold / completed.length) / 100 : 0,
    cost, breakdowns, losses, lossTotals: groupUnits(losses.map(l => ({ name: l.kind, total: l.total, currency: l.currency }))),
    open: open.map(t => ({ ticketId: t.id, number: t.number, name: names.get(t.tableId ?? '') ?? 'Masasız',
      at: t.openedAt, staff: t.waiterName ?? t.openedByName, total: t.total, unpaid: t.total - t.paidTotal, currency: branch.currency })),
    orders: orders.map(({ channel, ticket: { saleId, ...ticket }, ...o }) => ({ ...o, ...ticket, currency: unit({ saleId }), channel: LABELS[channel] ?? channel })),
    payments: payments.map(({ ticket: { saleId, ...ticket }, cardLast4, ...p }) => ({ ...p, ...ticket, currency: unit({ saleId }), card: mask(cardLast4) })),
  };
}

async function stockCost(tx: Tx, scope: { accountId: string; branchId: string }, ids: string[]) {
  let amount = 0;
  let missing = 0;
  const covered = new Set<string>();
  for (let i = 0; i < ids.length; i += 5000) {
    const rows = await tx.stockMovement.findMany({ where: { ...scope, sourceType: 'SALE', sourceId: { in: ids.slice(i, i + 5000) } },
      select: { sourceId: true, quantity: true, unitCost: true } });
    for (const row of rows) {
      const cost = valueOf(row.quantity, row.unitCost);
      if (cost == null) missing++;
      else amount -= cost;
      if (row.sourceId) covered.add(row.sourceId);
    }
  }
  return { amount, missing, untracked: ids.length - covered.size };
}
