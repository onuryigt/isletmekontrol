import { cancellationReason, afterCancellation, wasCancelled } from './marketplace-cancellations';
import { localClock, recordedClock, zonedInstant } from '../../common/clock';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { CsvColumn, toCsv } from '../../reports/csv';
import type { Access } from '../../access/access';
import { seesCost } from '../../stock/cost-access';
import type { Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import { t } from '../../i18n/dictionary';
import type { Lang } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { openConnectionSecret } from '../../pos-hub/secret';
import { imageUrlOf } from '../catalog-extras';
import { effectivePrice } from '../catalog.service';
import { tillExpired } from '../drawer/session-day';
import { loadMenuDefs } from '../option-defs';
import { StaffCtx } from '../pos-auth.service';
import { terminalSettings } from '../profiles.service';
import { callReceivers, receivesCalls } from '../call-receivers';
import { CONTENT_CHANNELS, contentOf } from '../qr/channel-content';
import { PRICE_SOURCES, priceSourceOf } from '../qr/price-source';
import { storedCart } from '../qr/cart';
import { offerReport } from '../qr/offer-stats';
import { tableCodes } from '../qr/table-codes';
import { shownShares } from '../qr/call-shares';
import { seenView } from '../qr/feedback-seen';
import { lookedNotSold } from '../qr/looked-not-sold';
import { dissatisfied, feedbackTopics, ownWords, topicsOf } from '../qr/feedback-topics';
import { feedbackBills } from '../qr/low-scores';
import { orderTypesOf } from '../qr/kiosk-settings';
import { menuLinks } from '../qr/menu';
import { hiddenByCategory, hiddenCategoryIds, loadVisibilityCategories } from '../qr/visibility';
import { bridgeMode, bridgeReasons, marketplaces } from './bridge';
import { busyNow } from './busy';
import { applyChannel, channelPrices } from './channels';
import { commissionView, orderRate, OWN_CHANNEL, ownChannelView } from './commission';
import { lastCourierReceipt } from './courier';
import { addressContact } from './customers';
import { PAYMENTS, PLATFORMS, PREP_MINUTES, PROVIDERS } from './delivery.dto';
import { connectionId, DeliveryDrivers, deliveryDemoEnabled, type Connection } from './drivers';
import { allowedReasons, manager } from './orders.service';
import { BranchScope, settings, staffList } from './settings';
import { effectivePrintSettings, effectiveRules, targetsFor } from '../printing/print-settings';
import { placeName, together, type TogetherOrder } from './together';
import { matchZone, zonesOn } from './zones';
import { courierWait, deliveryTimeSource, LABELS, nextActions, timing } from './workflow';

function compatible(c: Connection) {
  return c.driver === 'bridge' ? bridgeMode() && marketplaces.includes(c.platform) : deliveryDemoEnabled();
}

/** Bağlantının kasada ve panelde görünen durumu. */
export const connectionState = (c?: Connection) => !c || !compatible(c) ? 'NONE' : c.enabled ? 'OPEN' : 'CLOSED';

const mean = (values: number[]) => values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const count = (values: string[]) => Object.fromEntries([...new Set(values)].map(v => [v, values.filter(x => x === v).length]));
export async function tables(tx: Tx, s: BranchScope) {
  return tx.posTable.findMany({ where: { branchId: s.branchId, archivedAt: null, area: { archivedAt: null } }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
}

/** Gün aralığı; `shift` iş günü kaymasıdır (`recordedDayShift`), 0 takvim günüdür. */
export function deliveryReportRange(from: string | undefined, to: string | undefined, timezone: string, now = new Date(), shift = 0) {
  const today = recordedClock(now, timezone, shift).day;
  const start = from ?? today;
  const end = to ?? today;
  const validDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day + 'T00:00:00Z')) && new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) === day;
  if (!validDay(start) || !validDay(end) || start > end) throw new BadRequestException('Geçerli başlangıç ve bitiş tarihi seçin.');
  const fromAt = zonedInstant(start, shift, timezone);
  const [year, month, day] = end.split('-').map(Number);
  const nextDay = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  const until = zonedInstant(nextDay, shift, timezone);
  if ((Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86400000 >= 366) throw new BadRequestException('Rapor aralığı en fazla 366 gün olabilir.');
  return { from: start, to: end, fromAt, until };
}

type Waiting = TogetherSource & { addressId: string | null; zoneId: string | null; zoneName: string | null; ticket: { number: number }; promisedAt: Date | null; acceptedAt: Date | null; timeline: Prisma.JsonValue };
type TogetherSource = Pick<TogetherOrder, 'id' | 'status' | 'courier' | 'shiftId' | 'stopped' | 'scheduled' | 'createdAt'>;
/** Adres ve bölge yalnız kuryeye verilecek paket varsa okunur. */
async function togetherOf(tx: Tx, branchId: string, all: Waiting[], shifts: { id: string; full: boolean }[], now: Date) {
  const open = all.filter(d => d.courier === 'OWN' && ['ACCEPTED', 'READY', 'CALLED'].includes(d.status));
  if (open.length < 2) return null;
  const ids = [...new Set(open.flatMap(d => d.addressId ?? []))];
  const places = await tx.posAddress.findMany({ where: { branchId, id: { in: ids } }, select: { id: true, neighborhood: true, address: true } });
  const zones = await tx.posDeliveryZone.findMany({ where: { branchId, active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  return together(open.map(d => {
    const address = places.find(a => a.id === d.addressId);
    const listed = address && matchZone(zones, address);
    return {
      id: d.id, number: d.ticket.number, status: d.status, courier: d.courier, shiftId: d.shiftId, stopped: d.stopped, scheduled: d.scheduled, createdAt: d.createdAt,
      // Müşterinin seçtiği saat teslim saatidir; mutfağın bitireceği anı yalnız onaydaki süre söyler.
      readyAt: deliveryTimeSource(d) === 'ESTIMATED' ? d.promisedAt : null,
      // İşletmenin mahalle listesinde bulunan ad geçer: yazımı farklı adresler de aynı mahallede buluşur.
      place: listed?.zone && listed.neighborhood ? listed.neighborhood : address ? placeName(address) : null,
      // Mahallesiz bölge "öteki bütün adresler" demektir; aynı yönü göstermez.
      address: address?.address ?? null, zoneId: d.zoneId, zone: zones.some(z => z.id === d.zoneId && z.neighborhoods.length) ? d.zoneName : null,
    };
  }), shifts, now);
}

export async function board(tx: Tx, s: BranchScope, drivers: DeliveryDrivers, filter = 'ALL', page = 0, ctx?: StaffCtx, mine = false, from?: string, to?: string) {
  const cfg = await settings(tx, s);
  const now = new Date();
  const shift = s.dayShift ?? 0;
  const today = zonedInstant(recordedClock(now, s.timezone, shift).day, shift, s.timezone);
  const branchId = s.branchId;
  const reportRange = deliveryReportRange(from, to, s.timezone, now, shift);
  const assigned = mine && ctx ? { shift: { membershipId: ctx.membershipId, closedAt: null } } : {};
  const rows = await tx.posDelivery.findMany({
    where: { branchId, ...assigned, OR: [{ completedAt: null }, { completedAt: { gte: today } }] },
    include: { ticket: { select: { number: true, total: true, taxTotal: true, orderType: true, typeName: true, status: true } }, externalOrders: { select: { externalId: true, raw:true } } }, orderBy: { createdAt: 'desc' }
  });
  const all = rows.map(d => ({ ...d, ...timing(d, now, cfg.platforms[d.channel]?.alertMinutes ?? cfg.branch.alertMinutes) }));
  const platformCancelled = (d: typeof all[number]) => d.externalOrders.some(row => wasCancelled(row.raw));
  // Platformun iptal ettiği paket yola çıkmayacak; kurye beklemez.
  const waiting = (d: typeof all[number]) => {
    const minutes = cfg.branch.assign && !platformCancelled(d) ? courierWait(d, now) : null;
    return { courierWait: minutes, courierLate: minutes !== null && !!cfg.branch.courierMinutes && minutes >= cfg.branch.courierMinutes };
  };
  const keys = ['ALL', 'REMOTE_STOP', 'PENDING', 'PREPARING', 'ROAD', 'DONE', 'CANCELLED', 'SCHEDULED', 'LATE'];
  const matches = (d: typeof all[number], key: string) => key === 'ALL' || (key === 'REMOTE_STOP' && !d.completedAt && platformCancelled(d)) || key === d.group || (key === 'SCHEDULED' && d.scheduled) || (key === 'LATE' && d.late);
  const counts = Object.fromEntries(keys.map(key => [key, all.filter(d => matches(d, key)).length]));
  const filtered = all.filter(d => matches(d, filter));
  const slice = filtered.slice(page * 25, page * 25 + 25);
  const addresses = await tx.posAddress.findMany({ where: { branchId, id: { in: slice.flatMap(d => d.addressId ? [d.addressId] : []) } } });
  const clients = await tx.posCustomer.findMany({ where: { branchId, id: { in: slice.flatMap(d => d.customerId ? [d.customerId] : []) } } });
  const lines = await tx.posTicketLine.findMany({ where: { ticketId: { in: slice.map(d => d.ticketId) }, removedAt: null }, orderBy: { sortOrder: 'asc' }, select: { ticketId: true, menuItemId: true, name: true, quantity: true, total: true, note: true, kind: true } });
  const lineItemIds = [...new Set(lines.flatMap(l => l.menuItemId ? [l.menuItemId] : []))];
  const weighed = new Set(lineItemIds.length ? (await tx.posMenuItem.findMany({
    where: { businessId: s.businessId, id: { in: lineItemIds }, saleUnit: 'KG' }, select: { id: true },
  })).map(i => i.id) : []);
  const shifts = await tx.posCourierShift.findMany({ where: { branchId, ...(mine && ctx ? { membershipId: ctx.membershipId } : {}), OR: [{ closedAt: null }, { closedAt: { gte: today } }] } });
  const activeOf = (id: string) => all.filter(d => d.shiftId === id && !d.completedAt).length;
  const full = (c: { id: string; closedAt: Date | null }) => !c.closedAt && !!cfg.branch.courierLimit && activeOf(c.id) >= cfg.branch.courierLimit;
  const pairs = cfg.branch.assign && !mine ? await togetherOf(tx, branchId, all.map(d => ({ ...d, stopped: platformCancelled(d) })), shifts.filter(c => !c.closedAt).map(c => ({ id: c.id, full: full(c) })), now) : null;
  const orders = slice.map(d => {
    const remoteCancelled = platformCancelled(d);
    const actions = nextActions(d, cfg.branch.assign);
    const customer = clients.find(c => c.id === d.customerId);
    const address = addresses.find(a => a.id === d.addressId);
    return {
      id: d.id, ticketId: d.ticketId, ...d.ticket, ticketStatus: d.ticket.status, externalId: d.externalOrders[0]?.externalId,
      channel: d.channel, status: d.status, group: d.group, paymentChannel: d.paymentChannel, collected: d.collected,
      name: customer?.name, phone: customer ? openConnectionSecret<string>(connectionId(s, customer.id), customer.phoneCipher) : null,
      addressLabel: address?.label, contact: address && addressContact(s, address), address: address?.address, location: address?.location, addressNote: address?.note, note: d.note,
      zoneName: d.zoneName, deliveryFee: d.deliveryFee,
      scheduled: d.scheduled, age: d.age, late: d.late, urgent: d.urgent, ...waiting(d), together: pairs?.get(d.id) ?? null, promisedAt: d.promisedAt, timeSource: deliveryTimeSource(d), kitchenAt: d.kitchenAt, kitchenDue: d.kitchenDue,
      timeline: d.timeline, courierReceipt: lastCourierReceipt(d.timeline), reason: d.reason, courier: d.courier, shiftId: d.shiftId,
      lines: lines.filter(l => l.ticketId === d.ticketId).map(({ menuItemId, ...l }) => ({ ...l, quantity: Number(l.quantity), ...(menuItemId && weighed.has(menuItemId) ? { saleUnit: 'KG' } : {}) })),
      ...(remoteCancelled ? {remoteCancelled:true}:{}), nextActions: remoteCancelled ? afterCancellation(actions,!ctx || manager(ctx)) : actions,
      reasons: remoteCancelled ? [cancellationReason,...bridgeReasons] : allowedReasons(drivers, s, cfg, d)
    };
  });
  // Teslimat sürerken nakit yalnız süresi dolan kasada devredilir (`OrdersService.shift`).
  const expired = shifts.some(c => !c.closedAt && c.cash > 0 && activeOf(c.id)) && await tillExpired(tx, s.accountId, branchId);
  const couriers = shifts.map(shift => {
    const assigned = all.filter(d => d.shiftId === shift.id);
    const active = activeOf(shift.id);
    return {
      ...shift, active, full: full(shift), canHandOver: !shift.closedAt && (!active || (expired && shift.cash > 0)), daily: all.filter(d => d.status === 'DELIVERED' && d.completedAt && d.completedAt >= today && shifts.some(other => other.id === d.shiftId && other.membershipId === shift.membershipId)).length,
      averageMinutes: mean(assigned.filter(d => d.status === 'DELIVERED').map(d => (Number(d.completedAt) - Number(d.createdAt)) / 60000))
    };
  });
  const platforms = PROVIDERS.map(platform => {
    const c = cfg.platforms[platform];
    const state = connectionState(c);
    return { platform, state, ...(state !== 'NONE' && PLATFORMS.includes(platform) ? { minutes: c.minutes } : {}) };
  });
  const staff = (await staffList(tx, s)).filter(m => cfg.branch.couriers.includes(m.membershipId) && (!mine || m.membershipId === ctx?.membershipId));
  const base = {
    bridgeMode: bridgeMode(),
    bridgePlatforms: bridgeMode() ? marketplaces.filter(p => cfg.platforms[p]?.enabled && cfg.platforms[p].driver === 'bridge') : [],
    counts, orders, couriers, staff, platforms, branch: cfg.branch, timezone: s.timezone, labels: LABELS,
    acceptsTypeName: true, acceptsPrepTime: true, acceptsBusy: true, busy: busyNow(cfg), prepMinutes: PREP_MINUTES, acceptsZones: true, acceptsEverywhereZone: true, acceptsCustomerCards: true, acceptsCustomerDetails: true, acceptsCustomerTaxes: true, zonesActive: await zonesOn(tx, s),
    canManage: !ctx || manager(ctx), urgent: all.filter(d => d.urgent).map(d => d.id), courierLate: all.filter(d => waiting(d).courierLate).map(d => d.id)
  };
  if (ctx) return base;

  const reportRows = await tx.posDelivery.findMany({
    where: { branchId, createdAt: { gte: reportRange.fromAt, lt: reportRange.until } },
    include: { ticket: { select: { total: true, taxTotal: true } } },
  });
  const reportAll = reportRows.map(d => ({ ...d, ...timing(d, now, cfg.platforms[d.channel]?.alertMinutes ?? cfg.branch.alertMinutes) }));
  const done = reportAll.filter(d => d.group === 'DONE');
  const channels = [...new Set(reportAll.map(d => d.channel))].map(channel => {
    const list = reportAll.filter(d => d.channel === channel);
    const delivered = list.filter(d => d.group === 'DONE');
    const gross = sum(delivered.map(d => d.ticket.total));
    // isletme-48: oranı girilmemiş siparişin komisyonu bilinmez ve toplamlara girmez;
    // `commissionMissing` sıfırdan büyükse komisyon, net ve kâr eksiktir. Tutarlar sayı
    // kalır: bu alanı tanımayan ekran boş değeri 0 ya da "maliyet eksik" diye gösterir.
    const commissionMissing = delivered.filter(d => orderRate(d) === null).length;
    const commission = sum(delivered.map(d => Math.round(d.ticket.total * (orderRate(d) ?? 0) / 10000)));
    const net = gross - commission;
    const cancelled = list.filter(d => d.status === 'CANCELLED');
    return {
      channel, count: list.length, deliveryFee: sum(delivered.map(d => d.deliveryFee)), deliveryFeeTax: sum(delivered.map(d => d.deliveryFeeTax)), shareBp: Math.round(list.length * 10000 / reportAll.length), gross, commission, net, commissionMissing,
      profit: delivered.some(d => d.cost === null) ? null : net - sum(delivered.map(d => d.ticket.taxTotal + (d.cost ?? 0))),
      acceptSeconds: mean(list.filter(d => d.acceptedAt).map(d => (Number(d.acceptedAt) - Number(d.createdAt)) / 1000)),
      rejected: list.filter(d => d.status === 'REJECTED').length, cancelled: cancelled.length, cancelBp: Math.round(cancelled.length * 10000 / list.length),
      reasons: count(list.filter(d => d.reason).map(d => d.status + ' · ' + d.reason))
    };
  });
  const closing = {
    cashFromCouriers: sum(shifts.filter(d => d.closedAt).map(d => d.cash)),
    payments: PAYMENTS.map(paymentChannel => ({ paymentChannel, total: sum(done.filter(d => d.paymentChannel === paymentChannel).map(d => d.ticket.total)) }))
  };
  // Kendi kanalın komisyonu siparişe yazılmaz; bu tablo onu bilmez, ekran söyler.
  const ownCommission = (await tx.posChannelCommission.count({ where: { branchId: s.branchId, platform: { startsWith: OWN_CHANNEL }, rateBp: { gt: 0 } } })) > 0;
  return { ...base, channels, ...(ownCommission ? { ownCommission } : {}), closing, reportRange: { from: reportRange.from, to: reportRange.to } };
}

/** Kanal kârı reçete maliyetinden çıkar; stok değerini göremeyen kişiye boş gider. */
export function channelProfit<T extends object>(access: Access, s: BranchScope, data: T): T {
  if (!('channels' in data) || seesCost(access, [{ id: s.branchId, businessId: s.businessId }])) return data;
  return { ...data, channels: (data.channels as DeliveryChannelSummary[]).map(c => ({ ...c, profit: null })) };
}

type DeliveryChannelSummary = { channel: string; count: number; shareBp: number; gross: number; commission: number; net: number; commissionMissing?: number; profit: number | null; acceptSeconds: number | null; rejected: number; cancelled: number; cancelBp: number; deliveryFee?: number; deliveryFeeTax?: number };
/** Komisyon oranı girilmemiş kanalın dışa aktarımdaki karşılığı. */
const RATE_MISSING = 'Oran girilmedi';
export const deliveryChannelCsvColumns: CsvColumn<DeliveryChannelSummary>[] = [
  { header: 'Kanal', value: r => LABELS[r.channel] ?? r.channel }, { header: 'Sipariş', value: r => r.count },
  { header: 'Sipariş payı (%)', value: r => r.shareBp / 100 }, { header: 'İade öncesi brüt ciro (kuruş)', value: r => r.gross },
  { header: 'Tahmini komisyon (kuruş)', value: r => r.commissionMissing ? RATE_MISSING : r.commission }, { header: 'Tahmini net ciro (kuruş, platform ödemesini doğrulamaz)', value: r => r.commissionMissing ? RATE_MISSING : r.net },
  { header: 'Tahmini kâr (kuruş)', value: r => r.commissionMissing ? null : r.profit }, { header: 'Kabul süresi (sn)', value: r => r.acceptSeconds },
  { header: 'Ret', value: r => r.rejected }, { header: 'İptal', value: r => r.cancelled }, { header: 'İptal oranı (%)', value: r => r.cancelBp / 100 },
];
/** Yalnız aralıkta teslimat ücreti alındıysa eklenir. */
const feeCsvColumns: CsvColumn<DeliveryChannelSummary>[] = [
  { header: 'Teslimat ücreti (kuruş, brüt içinde)', value: r => r.deliveryFee ?? 0 }, { header: 'Teslimat ücreti KDV (kuruş)', value: r => r.deliveryFeeTax ?? 0 },
];
/** Sütun başlıkları ve kanal adları istek dilinde; Türkçede eskisiyle aynı. */
export function deliveryChannelCsvColumnsFor(lang: Lang = 'tr', fees = false): CsvColumn<DeliveryChannelSummary>[] {
  const columns = fees ? [...deliveryChannelCsvColumns, ...feeCsvColumns] : deliveryChannelCsvColumns;
  if (lang === 'tr') return columns;
  return columns.map((c, i) => ({
    header: t(lang, c.header),
    value: i === 0 ? (r: DeliveryChannelSummary) => (LABELS[r.channel] ? t(lang, LABELS[r.channel]) : r.channel)
      : (r: DeliveryChannelSummary) => { const v = c.value(r); return v === RATE_MISSING ? t(lang, v) : v; },
  }));
}
export function deliveryChannelCsv(channels: DeliveryChannelSummary[], from: string, to: string, lang: Lang = 'tr') {
  return { filename: `teslimat_kanal_${from}_${to}.csv`, body: toCsv(deliveryChannelCsvColumnsFor(lang, channels.some(c => c.deliveryFee)), channels) };
}

async function marketplaceInbox(tx: Tx, { accountId, branchId }: StaffCtx, platforms: Record<string, Connection>) {
  const channels = marketplaces.filter(key => {
    const connection = platforms[key];
    return connection?.enabled && connection.driver === 'bridge' && connection.platform === key;
  });
  // Only active channels can pull. Previously imported deliveries still need
  // attention after a channel is disabled. Count each delivery once, giving
  // an unresolved remote cancellation priority over a pending approval.
  const [{ pending, cancelled }] = await tx.$queryRaw<{ pending: number; cancelled: number }[]>`
    SELECT count(*) FILTER (WHERE status = 'PENDING' AND NOT stopped)::int AS pending,
           count(*) FILTER (WHERE stopped)::int AS cancelled
    FROM (
      SELECT d.id, d.status, bool_or(o.raw @> '{"remoteCancelled":true}'::jsonb) AS stopped
      FROM pos_deliveries d
      JOIN pos_external_orders o
        ON (o.account_id, o.branch_id, o.delivery_id, o.platform) = (d.account_id, d.branch_id, d.id, d.channel)
      WHERE d.account_id = ${accountId}::uuid AND d.branch_id = ${branchId}::uuid
        AND d.completed_at IS NULL AND d.channel = ANY(${marketplaces}::text[])
        AND o.raw->>'source' = 'bridge-v1'
      GROUP BY d.id, d.status
    ) AS open_orders`;
  return channels.length || pending || cancelled ? { channels, pending, cancelled } : undefined;
}

/** Gelen arama bu süre boyunca kartta görünür, sonra kaçan aramalara geçer. */
const CALL_LIVE_MS = 5 * 60_000;
const MISSED_CALL_MS = 24 * 60 * 60_000;
const MISSED_CALL_LIMIT = 50;

/** Son 24 saatte yanıtlanmadan süresi geçen telefon aramaları, en yenisi önce. */
async function missedCalls(tx: Tx, s: { accountId: string; branchId: string }, now = Date.now()) {
  const rows = await tx.posServiceCall.findMany({
    where: { branchId: s.branchId, kind: 'PHONE', answeredAt: null, phoneCipher: { not: null }, createdAt: { gte: new Date(now - MISSED_CALL_MS), lt: new Date(now - CALL_LIVE_MS) } },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: MISSED_CALL_LIMIT,
  });
  return rows.map((c) => ({ id: c.id, phone: openConnectionSecret<string>(connectionId(s, c.id), c.phoneCipher!), createdAt: c.createdAt }));
}

/** Bir numaraya dönülünce aynı numaranın daha eski yanıtsız aramaları da kapanır. Numara şifreli durduğu için tek tek açılıp bakılır. */
export async function closeOlderCalls(tx: Tx, s: { accountId: string; branchId: string }, id: string) {
  const call = await tx.posServiceCall.findFirst({ where: { id, branchId: s.branchId, kind: 'PHONE', phoneCipher: { not: null } } });
  if (!call) return;
  const phoneOf = (c: { id: string; phoneCipher: string | null }) => openConnectionSecret<string>(connectionId(s, c.id), c.phoneCipher!);
  const phone = phoneOf(call);
  const older = await tx.posServiceCall.findMany({ where: { branchId: s.branchId, kind: 'PHONE', answeredAt: null, phoneCipher: { not: null }, createdAt: { lte: call.createdAt } }, orderBy: { createdAt: 'desc' }, take: 500 });
  const same = older.filter((c) => phoneOf(c) === phone).map((c) => c.id);
  if (same.length) await tx.posServiceCall.updateMany({ where: { branchId: s.branchId, id: { in: same }, answeredAt: null }, data: { answeredAt: new Date() } });
}

export async function inbox(tx: Tx, ctx: StaffCtx) {
  const { branchId } = ctx;
  const { settings: prefs } = await terminalSettings(tx, ctx.terminalId);
  // A·S-04. Zil için şubedeki açık siparişlerin yalnız kimliği yeterli.
  const orders = prefs.orderBell ? await tx.posDelivery.findMany({
    where: { accountId: ctx.accountId, branchId, completedAt: null }, select: { id: true },
  }) : [];
  const cfg = await settings(tx, ctx);
  const marketplace = prefs.marketplaceWatch && bridgeMode()
    ? await marketplaceInbox(tx, ctx, cfg.platforms)
    : undefined;
  const receives = await receivesCalls(tx, branchId, ctx.terminalId);
  const calls = await tx.posServiceCall.findMany({
    where: { branchId, answeredAt: null, OR: [
      ...(receives ? [{ kind: { not: 'PHONE' } }] : []),
      ...(cfg.branch.phone ? [{ kind: 'PHONE', createdAt: { gte: new Date(Date.now() - CALL_LIVE_MS) } }] : []),
    ] },
    orderBy: { createdAt: 'asc' },
  });
  const requests = await tx.posQrRequest.findMany({ where: { branchId, status: 'PENDING', ticket: { status: 'OPEN' } }, include: { ticket: { select: { tableId: true, number: true } } } });
  const ids = requests.flatMap(r => storedCart(r.selection).flatMap(l => [l.menuItemId, ...(l.components ?? []).map(c => c.menuItemId)]));
  const names = new Map((await tx.posMenuItem.findMany({
    where: { businessId: ctx.businessId, id: { in: ids } }, select: { name: true, id: true, saleUnit: true },
  })).map(i => [i.id, i]));
  // Hesap çağrısındaki ödeme biçimi ve kişi sayısı, onu söyleyen misafirin adisyonu açıkken yazar.
  const wished = calls.filter((c) => c.tableId && (c.payBy || c.people)).map((c) => c.tableId!);
  const seated = wished.length ? await tx.posTicket.findMany({ where: { branchId, tableId: { in: wished }, status: 'OPEN' }, select: { tableId: true, openedAt: true } }) : [];
  const currency = wished.length ? (await tx.business.findUniqueOrThrow({ where: { id: ctx.businessId }, select: { currency: true } })).currency : undefined;
  const wish = (c: (typeof calls)[number]) => {
    if (!seated.some((t) => t.tableId === c.tableId && t.openedAt <= c.createdAt)) return { payBy: null, people: null };
    const shares = shownShares(c.shares);
    return { payBy: c.payBy, people: c.people, ...(shares.length ? { shares, currency } : {}) };
  };
  const list = await tables(tx, ctx);
  const name = (id: string | null) => list.find(t => t.id === id)?.name;
  return {
    ...(marketplace ? { marketplace } : {}),
    bell: prefs.waiterCallBell, tables: list,
    orderBellIds: prefs.orderBell ? [...orders.map(d => d.id), ...requests.map(r => r.id)] : [],
    calls: calls.filter(c => c.kind !== 'PHONE' || cfg.branch.phone).map(c => ({
      id: c.id, kind: c.kind, tableId: c.tableId, table: name(c.tableId), createdAt: c.createdAt, ...wish(c),
      phone: c.phoneCipher ? openConnectionSecret<string>(connectionId(ctx, c.id), c.phoneCipher) : null
    })),
    ...(cfg.branch.phone ? { missedCalls: await missedCalls(tx, ctx) } : {}),
    requests: requests.map(r => ({ id: r.id, selection: storedCart(r.selection)[0],
      lines: storedCart(r.selection).map(l => {
        const item = names.get(l.menuItemId);
        return { ...l, name: item?.name, saleUnit: item?.saleUnit,
          componentText: l.components?.map(c => (c.quantity ?? 1) + ' × ' + (names.get(c.menuItemId)?.name ?? 'Ürün')).join(' · ') };
      }), number: r.ticket.number, table: name(r.ticket.tableId), name: names.get(r.itemId)?.name, guestName: r.guestName ?? undefined }))
  };
}

/** Show the same business switches and event/channel rule matches as KitchenService.flushPrints. */
export function deliveryPrintPolicy(row: { settings: unknown; rules: unknown } | null) {
  const v = effectivePrintSettings(row?.settings);
  const { rules } = effectiveRules(row?.rules, v);
  function status(enabled: boolean, event: 'DELIVERY_CONFIRM' | 'TAKEAWAY' | 'VOID', channel: 'DELIVERY' | 'TAKEAWAY') {
    if (!enabled) return 'OFF';
    return targetsFor(rules, event, channel).length ? 'ON' : 'NO_RULE';
  }
  return {
    delivery: status(v.printOnDeliveryConfirm, 'DELIVERY_CONFIRM', 'DELIVERY'),
    takeaway: status(v.printOnTakeaway, 'TAKEAWAY', 'TAKEAWAY'),
    cancelDelivery: status(v.printOnVoid, 'VOID', 'DELIVERY'),
    cancelTakeaway: status(v.printOnVoid, 'VOID', 'TAKEAWAY'),
  };
}

export async function panel(tx: Tx, s: BranchScope) {
  const { branchId, businessId } = s;
  const cfg = await settings(tx, s);
  const defs = await loadMenuDefs(tx, businessId, branchId, null);
  const items = await tx.posMenuItem.findMany({ where: { businessId, active: true, archivedAt: null }, select: { id: true, name: true, imageKey: true } });
  const runs = bridgeMode() ? await tx.$queryRaw<{
    platform: string; store: string; samples: { externalId: string; receivedAt: string; conflict: boolean }[]; lastOk: Date | null; failed: boolean; waiting: number; conflicts: number;
  }[]>`
    SELECT r.platform,r.remote_branch AS store,r.last_ok AS "lastOk",r.failed,
      count(q.external_id) FILTER (WHERE NOT q.conflict)::int AS waiting,
      count(q.external_id) FILTER (WHERE q.conflict)::int AS conflicts,
      ARRAY(SELECT jsonb_build_object('externalId',x.external_id,'receivedAt',x.received_at,'conflict',x.conflict)
        FROM pos_marketplace_receipts x
        WHERE (x.account_id,x.branch_id,x.platform,x.remote_branch)=(r.account_id,r.branch_id,r.platform,r.remote_branch)
        ORDER BY x.conflict DESC,x.received_at,x.external_id LIMIT 10) AS samples
    FROM pos_marketplace_runs r LEFT JOIN pos_marketplace_receipts q
      USING (account_id,branch_id,platform,remote_branch)
    WHERE r.account_id=${s.accountId}::uuid AND r.branch_id=${branchId}::uuid
    GROUP BY r.account_id,r.branch_id,r.platform` : [];
  const last = await tx.posExternalOrder.groupBy({ by: ['platform'], where: { branchId }, _max: { createdAt: true } });
  const rates = await commissionView(tx, s, cfg.platforms);
  const platforms = PROVIDERS.map(platform => {
    const c = cfg.platforms[platform];
    const rate = rates.get(platform);
    const { secret, ...safe } = c ?? {};
    const run = runs.find(r => r.platform === platform && r.store === c?.remoteBranch);
    return {
      ...(run ? { serverStatus: { lastOk: run.lastOk, failed: run.failed, waiting: run.waiting, conflicts: run.conflicts, samples: run.samples } } : {}),
      ...safe, ...(rate ? { ...(c ? { commissionBp: rate.rateBp ?? 0 } : {}), commission: rate } : {}), platform, configured: !!secret && compatible(c), enabled: !!c?.enabled && compatible(c), last: last.find(r => r.platform === platform)?._max.createdAt,
      unmatched: items.filter(i => !c?.mappings.some(m => m.itemId === i.id)).length
    };
  });
  const terminals = await callReceivers(tx, branchId);
  const receivers = terminals.filter(t => t.chosen).map(t => t.name);
  /** Seçili alıcı olmadığı için çağrıyı alan terminaller. */
  const fallbackReceivers = terminals.filter(t => !t.chosen).map(t => t.name);
  return {
    printPolicy: deliveryPrintPolicy(await tx.posPrintSettings.findUnique({ where: { businessId }, select: { settings: true, rules: true } })),
    bridgeMode: bridgeMode(), acceptsMappingEditor: true, missedCallReport: true, courierLimitAdvice: true, acceptsZones: true, acceptsEverywhereZone: true, channelRank: true, acceptsCustomerCards: true, acceptsCustomerDetails: true, acceptsCustomerTaxes: true, acceptsKioskSettings: true, acceptsKioskMembers: true, acceptsAppSettings: true, acceptsWideImage: true, acceptsSalesCounter: true, contentChannels: CONTENT_CHANNELS, acceptsMenuDraft: true, acceptsForeignPrices: true, acceptsGuestBill: true, priceSources: PRICE_SOURCES, zonesActive: await zonesOn(tx, s), branch: { ...cfg.branch, courierMinutes: cfg.branch.courierMinutes ?? 0 }, qr: cfg.qr, labels: LABELS, platforms, ownChannels: await ownChannelView(tx, s, await orderTypesOf(tx, s.businessId)), receivers, fallbackReceivers, staff: await staffList(tx, s), links: menuLinks(s, await tables(tx, s)),
    targets: channelPrices(defs.items.values(), new Map()), prices: await tx.posChannelPrice.findMany({ where: { branchId } }),
    items: items.map(i => ({ id: i.id, name: i.name, imageUrl: imageUrlOf(i.imageKey) }))
  };
}

/** Rapora bakılacak ürünler: virgülle ayrılmış kimlikler. Boşsa süzgeç yoktur. */
const REPORT_ITEMS_MAX = 100;
export function reportItems(raw: unknown): string[] {
  if (raw === undefined || raw === '') return [];
  const ids = [...new Set(String(raw).split(',').map(v => v.trim().toLowerCase()).filter(Boolean))];
  if (typeof raw !== 'string' || ids.some(id => !isUUID(id))) throw new BadRequestException('Ürün süzgeci geçersiz.');
  if (ids.length > REPORT_ITEMS_MAX) throw new BadRequestException(tmsg('Raporda en çok {max} ürün seçin.', { max: REPORT_ITEMS_MAX }));
  return ids;
}

/** Raporun menü süzgeci: görünüm kimliği ya da ana menü için `main`. */
export function reportMenu(raw: unknown): string | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (raw !== 'main' && !isUUID(raw)) throw new BadRequestException('Menü süzgeci geçersiz.');
  return String(raw).toLowerCase();
}

/** Bakılan ürünlerin şubedeki bütün satışıyla karşılaştırması; misafirin menüde görmediği ürün girmez. */
async function lookedItems(tx: Tx, s: BranchScope, range: { fromAt: Date; until: Date }, products: { itemId: string; views: number }[]) {
  if (!products.length) return null;
  const { qr } = await settings(tx, s);
  const metaOf = new Map(qr.products.map(p => [p.itemId, p]));
  const hiddenCats = hiddenCategoryIds(await loadVisibilityCategories(tx, s.businessId), 'QR');
  const rows = (await tx.posMenuItem.findMany({
    where: { businessId: s.businessId, active: true, archivedAt: null, openPrice: false },
    select: { id: true, name: true, menuCategoryId: true, saleUnit: true, price: true, active: true, archivedAt: true, imageKey: true, description: true, prices: { where: { branchId: s.branchId }, select: { price: true, available: true } } },
  })).filter(row => effectivePrice(row, row.prices[0]).available && !metaOf.get(row.id)?.hidden && !hiddenByCategory(hiddenCats, row.menuCategoryId));
  // Fiyat misafirin menüde gördüğüdür. Kilo fiyatı porsiyonla karşılaştırılmaz.
  const defs = qr.showRequestPrice ? await loadMenuDefs(tx, s.businessId, s.branchId, null) : null;
  if (defs) await applyChannel(tx, s.branchId, priceSourceOf({ qr }, 'QR'), defs);
  const priceOf = (row: (typeof rows)[number]) => row.saleUnit === 'PIECE' ? defs?.items.get(row.id)?.price ?? null : null;
  // Tartılı ürünün kilosu adet değildir; her satırı bir satış sayılır.
  const sales = await tx.$queryRaw<{ id: string; n: number }[]>`
    SELECT l.menu_item_id AS id, sum(CASE WHEN m.sale_unit = 'KG' THEN 1 ELSE greatest(l.quantity - l.refunded_quantity, 0) END)::float8 AS n
    FROM pos_ticket_lines l JOIN pos_tickets t ON t.id = l.ticket_id JOIN pos_menu_items m ON m.id = l.menu_item_id
    WHERE t.branch_id = ${s.branchId}::uuid AND t.status = 'PAID' AND t.closed_at >= ${range.fromAt} AND t.closed_at < ${range.until}
      AND l.menu_item_id = ANY(${products.map(p => p.itemId)}::uuid[]) AND l.removed_at IS NULL
    GROUP BY l.menu_item_id`;
  const sold = new Map(sales.map(x => [x.id, x.n])), views = new Map(products.map(p => [p.itemId, p.views]));
  return lookedNotSold(rows.flatMap(row => {
    const meta = metaOf.get(row.id), seen = views.get(row.id);
    return seen ? [{
      itemId: row.id, name: row.name, categoryId: row.menuCategoryId, views: seen, sold: Math.round(sold.get(row.id) ?? 0), price: priceOf(row),
      photo: !!(contentOf(meta, 'QR').imageUrl || meta?.wideImageUrl || row.imageKey), text: !!(meta?.description?.trim() || row.description?.trim()),
    }] : [];
  }), rows.flatMap(row => { const price = priceOf(row); return price === null ? [] : [{ itemId: row.id, categoryId: row.menuCategoryId, price }]; }));
}

/**
 * QR menü raporu. `items` verilirse tıklama, ürün, kategori ve saat sayıları yalnız
 * o ürünleri sayar; menü açılışı, doluluk ve görüşler ürüne bağlı olmadığından değişmez.
 * `menu` açılış, tıklama, oturum ve saatleri tek menüye daraltır; görüşler menüye bağlı değildir.
 */
export async function qrReport(tx: Tx, s: BranchScope, from?: string, to?: string, items: string[] = [], seen?: boolean, menu?: string) {
  const asOf = new Date();
  const { branchId } = s;
  if (items.length && await tx.posMenuItem.count({ where: { businessId: s.businessId, id: { in: items } } }) !== items.length) throw new NotFoundException('Ürün bulunamadı.');
  const views = await tx.posQrMenuView.findMany({ where: { accountId: s.accountId, branchId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true, archivedAt: true } });
  if (menu && menu !== 'main' && !views.some(v => v.id === menu)) throw new NotFoundException('Menü görünümü bulunamadı.');
  const today = localClock(new Date(), s.timezone).day;
  const [y, m, d] = today.split('-').map(Number);
  const range = deliveryReportRange(from ?? (to ? undefined : new Date(Date.UTC(y, m - 1, d - 29)).toISOString().slice(0, 10)), to, s.timezone);
  const createdAt = { gte: range.fromAt, lt: range.until };
  const perMenu = await tx.posQrVisit.groupBy({ by: ['menuKnown', 'menuId'], where: { branchId, createdAt }, _count: { _all: true, itemId: true } });
  const menuRow = (id: string | null, name: string | null) => {
    const n = perMenu.find(x => x.menuKnown && x.menuId === id)?._count;
    return { id, name, opens: (n?._all ?? 0) - (n?.itemId ?? 0), clicks: n?.itemId ?? 0 };
  };
  // Kaldırılan görünüm ancak bu aralıkta kaydı varsa listelenir.
  const menus = [menuRow(null, null), ...views.map(v => ({ ...menuRow(v.id, v.name), gone: !!v.archivedAt })).filter(v => !v.gone || v.opens + v.clicks).map(({ gone: _gone, ...v }) => v)];
  const menuUnknown = perMenu.filter(x => !x.menuKnown).reduce((n, x) => n + x._count._all, 0);
  const visits = await tx.posQrVisit.findMany({
    where: { branchId, createdAt, ...(menu ? { menuKnown: true, menuId: menu === 'main' ? null : menu } : {}), ...(items.length ? { OR: [{ itemId: null }, { itemId: { in: items } }] } : {}) },
    select: { itemId: true, sessionHash: true, occupancyBp: true, createdAt: true },
  });
  const allFeedback = await tx.posQrFeedback.findMany({
    where: { accountId: s.accountId, branchId, createdAt }, orderBy: { createdAt: 'desc' },
    select: { id: true, stars: true, mood: true, recommend: true, comment: true, formId: true, createdAt: true, tableId: true, seenAt: true, seenByName: true },
  });
  // Görüldü süzgeci yalnız listeyi daraltır; toplamlar aralığın bütün görüşlerinindir.
  const listed = allFeedback.filter(f => seen === undefined || !!f.seenAt === seen).slice(0, 300);
  const complaints = new Map((await tx.posComplaint.findMany({
    where: { accountId: s.accountId, feedbackId: { in: listed.map(f => f.id) } }, select: { id: true, number: true, feedbackId: true },
  })).map(c => [c.feedbackId!, c]));
  const [{ n: complained }] = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM pos_qr_feedback f JOIN pos_complaints c ON c.feedback_id = f.id AND c.account_id = f.account_id
    WHERE f.account_id = ${s.accountId}::uuid AND f.branch_id = ${branchId}::uuid AND f.created_at >= ${range.fromAt} AND f.created_at < ${range.until}`;
  const tableIds = [...new Set(allFeedback.flatMap(f => f.tableId ? [f.tableId] : []))];
  const tableNames = new Map((tableIds.length ? await tx.posTable.findMany({ where: { branchId, id: { in: tableIds } }, select: { id: true, name: true } }) : []).map(t => [t.id, t.name]));
  const { bills, causes } = await feedbackBills(tx, s, allFeedback);
  const words = await ownWords(tx, { accountId: s.accountId, branchId, createdAt, formId: { not: null } }, allFeedback);
  const feedback = listed.map(({ tableId, formId: _form, seenAt, seenByName, ...f }) => ({
    ...f, ...seenView({ seenAt, seenByName }), table: tableId ? tableNames.get(tableId) ?? null : null,
    complaint: complaints.has(f.id) ? { id: complaints.get(f.id)!.id, number: complaints.get(f.id)!.number } : null,
    bill: bills.get(f.id) ?? null, topics: dissatisfied(f) ? topicsOf(words.get(f.id)!.comment) : [],
  }));
  const rated = allFeedback.filter(f => f.stars != null);
  const recommended = allFeedback.filter(f => f.recommend != null);
  const rows = await tx.posQrRequest.findMany({ where: { accountId: s.accountId, branchId, kiosk: false, status: 'APPROVED', createdAt },
    select: { selection: true, lineIds: true, lineId: true, sessionHash: true, ticket: { select: { status: true } } } });
  const requests = rows.flatMap(r => storedCart(r.selection).map((l, i) => ({
    itemId: l.menuItemId, lineId: r.lineIds[i] ?? r.lineId, sessionHash: r.sessionHash, ticket: r.ticket,
  })));
  const paid = new Set((await tx.posTicketLine.findMany({
    where: {
      id: { in: requests.flatMap(r => r.lineId && r.ticket.status === 'PAID' ? [r.lineId] : []) }, removedAt: null, treat: false,
    }, select: { id: true }
  })).map(l => l.id));
  const products = await tx.posMenuItem.findMany({
    where: { businessId: s.businessId, id: { in: [...new Set(visits.flatMap(v => v.itemId ? [v.itemId] : []))] } },
    select: { id: true, name: true, menuCategory: { select: { name: true } } },
  });
  const calls = await tx.posServiceCall.findMany({ where: { branchId, answeredAt: { not: null }, tableId: { not: null }, createdAt } });
  const hitsOf = new Map<string, typeof visits>();
  for (const v of visits) if (v.itemId) (hitsOf.get(v.itemId) ?? hitsOf.set(v.itemId, []).get(v.itemId)!).push(v);
  const boughtBy = new Map<string, Set<string>>();
  for (const q of requests) if (q.lineId && paid.has(q.lineId)) (boughtBy.get(q.itemId) ?? boughtBy.set(q.itemId, new Set()).get(q.itemId)!).add(q.sessionHash);
  const buckets = Array.from({ length: 24 }, (_, hour) => ({ hour, opens: 0, clicks: 0, occupancy: [] as number[] }));
  // Saat dilimi çevirisi pahalıdır (200 bin kayıtta 15 sn); aynı çeyrek saatin yerel saati birdir, bir kez çevrilir.
  const hourOf = new Map<number, number>();
  for (const v of visits) {
    const quarter = Math.floor(v.createdAt.getTime() / 900_000);
    let hour = hourOf.get(quarter);
    if (hour === undefined) hourOf.set(quarter, hour = Math.floor(localClock(v.createdAt, s.timezone).minute / 60));
    const bucket = buckets[hour];
    bucket[v.itemId ? 'clicks' : 'opens']++;
    if (v.occupancyBp !== null) bucket.occupancy.push(v.occupancyBp);
  }
  const opens = visits.filter(v => !v.itemId).length;
  const clicks = visits.length - opens;
  const share = (n: number, total: number) => total ? Math.round(n * 10000 / total) : 0;
  const hours = buckets.map(({ occupancy, ...row }) => ({ ...row, occupancyBp: mean(occupancy), shareBp: items.length ? share(row.clicks, clicks) : share(row.opens + row.clicks, visits.length) }));
  const productRows = products.map(p => {
    const hits = hitsOf.get(p.id)!;
    const seen = new Set(hits.map(v => v.sessionHash));
    const bought = new Set([...boughtBy.get(p.id) ?? []].filter(h => seen.has(h)));
    return { itemId: p.id, name: p.name, category: p.menuCategory?.name ?? null, clicks: hits.length, views: seen.size, bought: bought.size,
      missedBp: Math.round((seen.size - bought.size) * 10000 / seen.size) };
  }).sort((a, b) => b.clicks - a.clicks || a.name.localeCompare(b.name, 'tr'));
  const byCategory = new Map<string, number>();
  for (const p of productRows) byCategory.set(p.category ?? '', (byCategory.get(p.category ?? '') ?? 0) + p.clicks);
  return {
    range: { from: range.from, to: range.to }, items, menu: menu ?? null, menuName: views.find(v => v.id === menu)?.name ?? null, menus, menuUnknown, asOf,
    totals: {
      opens, clicks, sessions: new Set(visits.filter(v => !items.length || v.itemId).map(v => v.sessionHash)).size, feedback: allFeedback.length, unseen: allFeedback.filter(f => !f.seenAt).length,
      avgStars: rated.length ? Math.round(rated.reduce((n, f) => n + f.stars!, 0) * 10 / rated.length) / 10 : null,
      recommendBp: recommended.length ? share(recommended.filter(f => f.recommend).length, recommended.length) : null,
      moods: { GOOD: allFeedback.filter(f => f.mood === 'GOOD').length, OK: allFeedback.filter(f => f.mood === 'OK').length, BAD: allFeedback.filter(f => f.mood === 'BAD').length },
      complaints: complained,
    },
    categories: [...byCategory].map(([name, n]) => ({ name: name || null, clicks: n, shareBp: share(n, clicks) })).sort((a, b) => b.clicks - a.clicks),
    /** Düşük puanlı hesaplarda öne çıkanlar; üçten azsa `null`. */
    lowScores: causes, topics: feedbackTopics([...words.values()]),
    feedback, timezone: s.timezone, hours, answerSeconds: mean(calls.map(c => (Number(c.answeredAt) - Number(c.createdAt)) / 1000)),
    products: productRows,
    /** "Yanına ister misiniz?" sonucu. Ürüne ya da menüye daraltılan raporda ve öneri gösterilmediyse `null`. */
    offers: items.length || menu ? null : await offerReport(tx, s, range),
    /** Karekodu az okutulan masalar. Daraltılan raporda ve masa kaydı yokken `null`. */
    tableCodes: items.length || menu ? null : await tableCodes(tx, s, range),
    // Satış hangi menüden geldiğini bilmez ve olağan oran bütün ürünlerle bulunur: süzgeçte hesaplanmaz.
    // Aralığın ortasında açılan menüde önceki satışlar sayılmaz.
    looked: items.length || menu || !visits.length ? null
      : await lookedItems(tx, s, { fromAt: visits.reduce((at, v) => v.createdAt < at ? v.createdAt : at, visits[0].createdAt), until: range.until }, productRows),
  };
}
