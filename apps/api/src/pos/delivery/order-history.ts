/**
 * Geçmiş paket siparişleri: süzgeçli, sunucu sayfalamalı liste, aynı
 * süzgeçlerle istatistik özeti, XLSX dışa aktarma ve teslim edilmiş siparişte
 * ödeme yöntemini düzeltme ("ödeme atama").
 *
 * Kişisel veri (müşteri adı, telefon) günlüğe ve denetim kaydına yazılmaz.
 */
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Prisma, SalePaymentMethod } from '@prisma/client';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { changed } from '../../audit/changes';
import type { Tx } from '../../db/prisma.service';
import { t } from '../../i18n/dictionary';
import type { Lang } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { openConnectionSecret } from '../../pos-hub/secret';
import { paymentKeyOf } from '../../sales/normalized';
import { buildXlsx } from '../../timesheet/xlsx';
import { mobilePaymentOf } from '../../mobile-app/mobile-refund';
import { mobileEditRefusal } from '../payments';
import { ensurePosSource, seedMappings } from '../sales-bridge';
import { lastCourierReceipt } from './courier';
import { addressContact } from './customers';
import { PAYMENTS } from './delivery.dto';
import { connectionId } from './drivers';
import { BranchScope, settings } from './settings';
import { deliveryReportRange } from './reports';
import { deliveryTimeSource, GROUPS, LABELS } from './workflow';
import { trContains } from '../../db/tr-search';

export const HISTORY_GROUPS = ['PENDING', 'PREPARING', 'ROAD', 'DONE', 'CANCELLED'] as const;
export const COURIER_STATES = ['UNASSIGNED', 'ASSIGNED', 'ROAD', 'DELIVERED'] as const;
export type CourierState = (typeof COURIER_STATES)[number] | 'NONE';
export const HISTORY_PAGE_SIZE = 25;
export const HISTORY_EXPORT_LIMIT = 20000;
/** Teslimde yazılan tahsilat adları (`payments.ts` recordDeliveryPayment ile aynı). */
export const DELIVERY_PAYMENT_NAMES: Record<string, string> = { ONLINE: 'Çevrimiçi ödendi', CARD: 'Teslimde kart', CASH: 'Teslimde nakit' };

export interface HistoryQuery {
  all: boolean; from?: string; to?: string;
  channels: string[]; groups: string[]; couriers: CourierState[]; payments: string[];
  q: string; page: number; pageSize: number;
}

const listOf = (v: unknown) => (Array.isArray(v) ? v.join(',') : typeof v === 'string' ? v : '').split(',').map(s => s.trim()).filter(Boolean);

/** Sorgu dizgesini doğrular; bilinmeyen değer 400 döner. */
export function parseHistoryQuery(raw: Record<string, unknown>): HistoryQuery {
  const pick = <T extends string>(key: string, allowed: readonly T[], message: string): T[] => {
    const values = [...new Set(listOf(raw[key]))];
    const bad = values.find(v => !allowed.includes(v as T));
    if (bad) throw new BadRequestException(message);
    return values as T[];
  };
  const channels = [...new Set(listOf(raw.channel))];
  if (channels.some(c => !/^[A-Z][A-Z_]{1,29}$/.test(c))) throw new BadRequestException('Geçersiz kanal süzgeci.');
  const page = typeof raw.page === 'string' && /^\d{1,6}$/.test(raw.page) ? Number(raw.page) : 0;
  const size = typeof raw.pageSize === 'string' && /^\d{1,3}$/.test(raw.pageSize) ? Number(raw.pageSize) : HISTORY_PAGE_SIZE;
  const q = typeof raw.q === 'string' ? raw.q.trim().slice(0, 60) : '';
  const day = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  return {
    all: raw.all === '1' || raw.all === 'true',
    from: day(raw.from), to: day(raw.to),
    channels, groups: pick('status', HISTORY_GROUPS, tmsg('Geçersiz durum süzgeci.')), couriers: pick('courier', COURIER_STATES, tmsg('Geçersiz kurye durumu süzgeci.')),
    payments: pick('payment', PAYMENTS, tmsg('Geçersiz ödeme yöntemi süzgeci.')), q, page, pageSize: Math.min(Math.max(size, 1), 100),
  };
}

/** Durum grubunun ham durumları (`workflow.GROUPS`). */
export function statusesOf(groups: string[]) {
  return Object.entries(GROUPS).filter(([, g]) => groups.includes(g)).map(([s]) => s);
}

/** Kurye durumu, mevcut alanlardan türetilir: vardiya ataması, durum ve kurye türü. */
export function courierState(d: { status: string; shiftId: string | null; courier: string }): CourierState {
  if (d.status === 'DELIVERED') return d.courier === 'PICKUP' ? 'NONE' : 'DELIVERED';
  if (GROUPS[d.status] === 'CANCELLED' || d.courier === 'PICKUP') return 'NONE';
  if (d.status === 'HANDOVER' || d.status === 'ARRIVED') return 'ROAD';
  if (d.status === 'CALLED' || d.shiftId) return 'ASSIGNED';
  return 'UNASSIGNED';
}

/** `courierState` ile aynı kuralın veritabanı koşulu. */
export function courierWhere(states: CourierState[]): Prisma.PosDeliveryWhereInput | undefined {
  if (!states.length) return undefined;
  const notPickup = { courier: { not: 'PICKUP' } };
  const parts: Prisma.PosDeliveryWhereInput[] = [];
  if (states.includes('DELIVERED')) parts.push({ status: 'DELIVERED', ...notPickup });
  if (states.includes('ROAD')) parts.push({ status: { in: ['HANDOVER', 'ARRIVED'] }, ...notPickup });
  if (states.includes('ASSIGNED')) parts.push({ ...notPickup, OR: [{ status: 'CALLED' }, { status: { in: ['PENDING', 'ACCEPTED', 'READY'] }, shiftId: { not: null } }] });
  if (states.includes('UNASSIGNED')) parts.push({ ...notPickup, status: { in: ['PENDING', 'ACCEPTED', 'READY'] }, shiftId: null });
  return parts.length === 1 ? parts[0] : { OR: parts };
}

/** Metin aramasından eşleşen müşteri kimlikleri (telefonlar şifreli; şubede açılıp süzülür, günlüğe yazılmaz). */
async function matchingCustomers(tx: Tx, s: BranchScope, q: string) {
  const digits = /^[+()0-9 -]+$/.test(q) ? q.replace(/\D/g, '') : '';
  if (digits && digits.length < 4) return [];
  const rows = await tx.posCustomer.findMany({ where: { branchId: s.branchId, ...(digits ? {} : trContains('name', q)) }, select: { id: true, name: true, phoneCipher: true } });
  if (!digits) return rows.map(r => r.id);
  return rows.filter(r => {
    try { return openConnectionSecret<string>(connectionId(s, r.id), r.phoneCipher).endsWith(digits); } catch { return false; }
  }).map(r => r.id);
}

export async function historyWhere(tx: Tx, s: BranchScope, f: HistoryQuery) {
  const and: Prisma.PosDeliveryWhereInput[] = [{ branchId: s.branchId }];
  let range: { from: string; to: string } | null = null;
  if (!f.all) {
    const r = deliveryReportRange(f.from, f.to, s.timezone, new Date(), s.dayShift ?? 0);
    range = { from: r.from, to: r.to };
    and.push({ createdAt: { gte: r.fromAt, lt: r.until } });
  }
  if (f.channels.length) and.push({ channel: { in: f.channels } });
  if (f.groups.length) and.push({ status: { in: statusesOf(f.groups) } });
  if (f.payments.length) and.push({ paymentChannel: { in: f.payments } });
  const courier = courierWhere(f.couriers);
  if (courier) and.push(courier);
  if (f.q) {
    const number = /^#?\d{1,9}$/.test(f.q) ? Number(f.q.replace('#', '')) : null;
    const ids = await matchingCustomers(tx, s, f.q.replace(/^#/, ''));
    and.push({ OR: [
      ...(number !== null ? [{ ticket: { number } }] : []),
      ...(ids.length ? [{ customerId: { in: ids } }] : []),
      { externalOrders: { some: trContains('externalId', f.q) } },
    ] });
  }
  return { where: { AND: and } satisfies Prisma.PosDeliveryWhereInput, range };
}

type StatRow = { channel: string; status: string; paymentChannel: string; ticket: { total: number } };
/** İstatistik: adet, ciro (yalnız teslim edilen), ortalama sepet, iptal oranı, dağılımlar. */
export function historyStats(rows: StatRow[]) {
  const done = rows.filter(r => GROUPS[r.status] === 'DONE');
  const cancelled = rows.filter(r => GROUPS[r.status] === 'CANCELLED');
  const revenue = done.reduce((n, r) => n + r.ticket.total, 0);
  const tally = <K extends string>(key: (r: StatRow) => K) => {
    const map = new Map<K, { count: number; revenue: number }>();
    for (const r of rows) {
      const k = key(r);
      const e = map.get(k) ?? { count: 0, revenue: 0 };
      e.count++;
      if (GROUPS[r.status] === 'DONE') e.revenue += r.ticket.total;
      map.set(k, e);
    }
    return [...map].map(([k, v]) => ({ key: k, ...v })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  };
  return {
    count: rows.length, delivered: done.length, cancelled: cancelled.length, revenue,
    averageBasket: done.length ? Math.round(revenue / done.length) : null,
    cancelBp: rows.length ? Math.round(cancelled.length * 10000 / rows.length) : 0,
    byChannel: tally(r => r.channel), byStatus: tally(r => GROUPS[r.status] ?? r.status), byPayment: tally(r => r.paymentChannel),
  };
}

const include = {
  ticket: { select: { number: true, total: true, status: true, orderType: true } },
  externalOrders: { select: { externalId: true }, take: 1 },
  shift: { select: { name: true } },
} satisfies Prisma.PosDeliveryInclude;

export function canFixPayment(access: Access, s: BranchScope) {
  return access.coversBranch('POS_PAYMENT_EDIT', { id: s.branchId, businessId: s.businessId });
}

export async function orderHistory(tx: Tx, s: BranchScope, access: Access, raw: Record<string, unknown>) {
  const f = parseHistoryQuery(raw);
  const { where, range } = await historyWhere(tx, s, f);
  const [total, rows, all, cfg] = await Promise.all([
    tx.posDelivery.count({ where }),
    tx.posDelivery.findMany({ where, include, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: f.page * f.pageSize, take: f.pageSize }),
    tx.posDelivery.findMany({ where, select: { channel: true, status: true, paymentChannel: true, ticket: { select: { total: true } } } }),
    settings(tx, s),
  ]);
  const names = new Map((await tx.posCustomer.findMany({ where: { branchId: s.branchId, id: { in: rows.flatMap(r => r.customerId ? [r.customerId] : []) } }, select: { id: true, name: true } })).map(c => [c.id, c.name]));
  const channels = (await tx.posDelivery.findMany({ where: { branchId: s.branchId }, distinct: ['channel'], select: { channel: true } })).map(r => r.channel).sort();
  return {
    page: f.page, pageSize: f.pageSize, total, range, timezone: s.timezone, labels: LABELS, channels,
    branch: { assign: cfg.branch.assign }, canFixPayment: canFixPayment(access, s),
    stats: historyStats(all),
    orders: rows.map(d => ({
      id: d.id, number: d.ticket.number, total: d.ticket.total, createdAt: d.createdAt, completedAt: d.completedAt,
      channel: d.channel, status: d.status, group: GROUPS[d.status], paymentChannel: d.paymentChannel, collected: d.collected,
      courier: d.courier, courierName: d.shift?.name ?? null, courierState: courierState(d),
      ...(d.zoneName ? { zoneName: d.zoneName, deliveryFee: d.deliveryFee } : {}),
      externalId: d.externalOrders[0]?.externalId ?? null, name: d.customerId ? names.get(d.customerId) ?? null : null,
    })),
  };
}

/** Satırdan ayrıntı: `shared.Detail` bileşeninin beklediği sipariş biçimi. */
export async function historyDetail(tx: Tx, s: BranchScope, access: Access, id: string) {
  const d = await tx.posDelivery.findFirst({ where: { branchId: s.branchId, id }, include: { ...include, externalOrders: { select: { externalId: true }, take: 1 } } });
  if (!d) throw new NotFoundException('Sipariş bulunamadı.');
  const [customer, address, lines] = await Promise.all([
    d.customerId ? tx.posCustomer.findFirst({ where: { branchId: s.branchId, id: d.customerId } }) : null,
    d.addressId ? tx.posAddress.findFirst({ where: { branchId: s.branchId, id: d.addressId } }) : null,
    tx.posTicketLine.findMany({ where: { ticketId: d.ticketId, removedAt: null }, orderBy: { sortOrder: 'asc' }, select: { name: true, quantity: true, total: true, note: true } }),
  ]);
  return {
    id: d.id, ticketId: d.ticketId, number: d.ticket.number, total: d.ticket.total, orderType: d.ticket.orderType, ticketStatus: d.ticket.status, externalId: d.externalOrders[0]?.externalId,
    channel: d.channel, status: d.status, group: GROUPS[d.status], paymentChannel: d.paymentChannel, collected: d.collected,
    name: customer?.name, phone: customer ? openConnectionSecret<string>(connectionId(s, customer.id), customer.phoneCipher) : undefined,
    addressLabel: address?.label ?? undefined, contact: address ? addressContact(s, address) || undefined : undefined, address: address?.address, location: address?.location, addressNote: address?.note,
    ...(d.zoneName ? { zoneName: d.zoneName, deliveryFee: d.deliveryFee, deliveryFeeTax: d.deliveryFeeTax } : {}),
    note: d.note, scheduled: false, age: 0, late: false, urgent: false, promisedAt: d.promisedAt, timeSource: deliveryTimeSource(d), kitchenAt: d.kitchenAt, kitchenDue: d.kitchenDue,
    timeline: d.timeline, courierReceipt: lastCourierReceipt(d.timeline), reason: d.reason ?? undefined, courier: d.courier, shiftId: d.shiftId ?? undefined,
    shift: d.shiftId ? { id: d.shiftId, name: d.shift?.name ?? '' } : null, courierState: courierState(d), createdAt: d.createdAt, completedAt: d.completedAt,
    lines: lines.map(l => ({ ...l, quantity: Number(l.quantity), note: l.note ?? undefined })), nextActions: [] as string[], reasons: [] as string[],
    canFixPayment: canFixPayment(access, s) && d.status === 'DELIVERED' && d.ticket.status === 'PAID',
  };
}

const STATUS_TEXT: Record<string, string> = { PENDING: 'Bekleyen', ACCEPTED: 'Onaylandı', READY: 'Hazır', CALLED: 'Kurye çağrıldı', HANDOVER: 'Yolda', ARRIVED: 'Ulaştı', DELIVERED: 'Teslim edildi', FAILED: 'Teslim başarısız', REJECTED: 'Reddedildi', CANCELLED: 'İptal' };
const COURIER_TEXT: Record<CourierState, string> = { UNASSIGNED: 'Atanmamış', ASSIGNED: 'Atanmış', ROAD: 'Yolda', DELIVERED: 'Teslim etti', NONE: '—' };
const PAYMENT_TEXT: Record<string, string> = { ONLINE: 'Çevrimiçi', CASH: 'Kapıda nakit', CARD: 'Kapıda kart' };

/** Aynı süzgeçlerle XLSX (en çok 20.000 satır). Telefon yazılmaz. */
export async function historyXlsx(tx: Tx, s: BranchScope, raw: Record<string, unknown>, lang: Lang = 'tr') {
  const T = (key: string) => t(lang, key);
  const label = (map: Record<string, string>, key: string) => (map[key] ? T(map[key]) : key);
  const f = parseHistoryQuery(raw);
  const { where, range } = await historyWhere(tx, s, f);
  const rows = await tx.posDelivery.findMany({ where, include, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: HISTORY_EXPORT_LIMIT + 1 });
  if (rows.length > HISTORY_EXPORT_LIMIT) throw new BadRequestException('Dışa aktarma en çok 20.000 sipariş içerebilir; süzgeçleri daraltın.');
  const names = new Map((await tx.posCustomer.findMany({ where: { branchId: s.branchId, id: { in: rows.flatMap(r => r.customerId ? [r.customerId] : []) } }, select: { id: true, name: true } })).map(c => [c.id, c.name]));
  const fmt = (d: Date | null) => d ? d.toLocaleString('tr-TR', { timeZone: s.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const stats = historyStats(rows.map(r => ({ channel: r.channel, status: r.status, paymentChannel: r.paymentChannel, ticket: { total: r.ticket.total } })));
  const body = rows.map(d => [
    fmt(d.createdAt), d.ticket.number, d.externalOrders[0]?.externalId ?? '', label(LABELS, d.channel), label(STATUS_TEXT, d.status),
    T(COURIER_TEXT[courierState(d)]), d.shift?.name ?? '', label(PAYMENT_TEXT, d.paymentChannel), d.collected ? T('Evet') : T('Hayır'),
    d.ticket.total / 100, d.customerId ? names.get(d.customerId) ?? '' : '', fmt(d.completedAt),
  ]);
  const summary = [
    [T('Aralık'), range ? `${range.from} – ${range.to}` : T('Tüm zamanlar')], [T('Sipariş'), stats.count], [T('Teslim edilen'), stats.delivered], [T('İptal/ret'), stats.cancelled],
    [T('Ciro (TL, teslim edilen)'), stats.revenue / 100], [T('Ortalama sepet (TL)'), stats.averageBasket == null ? '' : stats.averageBasket / 100], [T('İptal oranı (%)'), stats.cancelBp / 100],
  ];
  const file = buildXlsx([
    { name: T('Siparişler'), rows: [[T('Tarih'), T('Sipariş no'), T('Platform no'), T('Kanal'), T('Durum'), T('Kurye durumu'), T('Kurye'), T('Ödeme'), T('Tahsil'), T('Tutar (TL)'), T('Müşteri'), T('Kapanış')], ...body], widths: [18, 10, 18, 16, 16, 14, 18, 14, 8, 12, 24, 18] },
    { name: T('Özet'), rows: summary, widths: [28, 18] },
  ]);
  return { file, filename: `paket_gecmisi_${range ? range.from + '_' + range.to : 'tum'}.xlsx` };
}

export class PaymentFixDto {
  @IsIn(PAYMENTS) paymentChannel!: string;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

/** Ödeme düzeltmesine engel olan durumlar (saf kural; sırayla ilk engel döner). */
export function paymentFixBlocker(d: {
  status: string; from: string; to: string; ticketStatus: string; refunded: number; closingApproved: boolean; payments: number; shiftClosed: boolean;
}): string | null {
  if (d.status !== 'DELIVERED' || d.ticketStatus !== 'PAID') return tmsg('Yalnız teslim edilmiş ve kapanmış siparişin ödemesi düzeltilebilir.');
  if (d.from === d.to) return tmsg('Sipariş zaten bu ödeme yöntemiyle kayıtlı.');
  if (d.closingApproved) return tmsg('Bu günün kasa kapanışı onaylandı; önce kapanış onayı geri alınmalı.');
  if (d.refunded > 0) return tmsg('İadesi olan siparişte ödeme yöntemi değiştirilemez.');
  if (d.payments !== 1) return tmsg('Siparişte tek bir paket tahsilatı bulunamadı; adisyon ekranından düzeltin.');
  if (d.shiftClosed && (d.from === 'CASH' || d.to === 'CASH')) return tmsg('Kurye vardiyası kapanmış; nakit devri değişeceği için düzeltilemez.');
  return null;
}

/**
 * Ödeme atama: teslim edilmiş paket siparişin ödeme yöntemini düzeltir.
 * Siparişi, adisyon tahsilat satırını, satış kaydının ödeme satırını ve açık
 * kurye vardiyasının nakit toplamını aynı işlemde günceller; denetim kaydı yazar.
 */
export async function fixPayment(tx: Tx, s: BranchScope, access: Access, id: string, dto: PaymentFixDto) {
  if (!canFixPayment(access, s)) throw new ForbiddenException('Ödeme düzeltme yetkiniz yok.');
  // Vardiya kapanışı ve teslimle aynı sıra: önce şube kilidi, sonra sipariş satırı. Aşağıda okunan vardiya işlem bitene dek kapanamaz.
  await settings(tx, s, true);
  await tx.$queryRaw`SELECT id FROM pos_deliveries WHERE account_id = ${s.accountId}::uuid AND branch_id = ${s.branchId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  const d = await tx.posDelivery.findFirst({ where: { branchId: s.branchId, id }, include: { ticket: { select: { id: true, number: true, status: true, total: true, saleId: true, businessDate: true, refundedTotal: true } }, shift: { select: { closedAt: true } } } });
  if (!d) throw new NotFoundException('Sipariş bulunamadı.');
  const closing = d.ticket.businessDate
    ? await tx.cashClosing.findUnique({ where: { branchId_businessDate: { branchId: s.branchId, businessDate: d.ticket.businessDate } }, select: { status: true } })
    : null;
  const payments = await tx.posTicketPayment.findMany({ where: { ticketId: d.ticketId, source: 'DELIVERY', status: 'SUCCESS' } });
  const from = d.paymentChannel, to = dto.paymentChannel;
  const blocker = paymentFixBlocker({
    status: d.status, from, to, ticketStatus: d.ticket.status, refunded: d.ticket.refundedTotal,
    closingApproved: closing?.status === 'APPROVED', payments: payments.length, shiftClosed: !!d.shift?.closedAt,
  });
  if (blocker) throw new ConflictException({ statusCode: 409, code: 'DELIVERY_PAYMENT_LOCKED', message: blocker });
  const p = payments[0];
  if (await mobilePaymentOf(tx, p)) throw mobileEditRefusal();
  const name = DELIVERY_PAYMENT_NAMES[to];
  await tx.posTicketPayment.update({ where: { id: p.id }, data: { kind: to as SalePaymentMethod, name, tendered: to === 'CASH' ? p.amount : null } });
  if (d.ticket.saleId) {
    const sourceId = await ensurePosSource(tx, s.accountId, s.businessId, s.branchId);
    // Önce eşleme (kaynak kilidi), sonra satış satırı: eşleme düzeltmesiyle aynı sıra.
    await seedMappings(tx, s.accountId, sourceId, { products: [], staff: [], payments: [{ label: name, kind: to as SalePaymentMethod }] });
    await tx.salePayment.updateMany({
      where: { saleId: d.ticket.saleId, method: from as SalePaymentMethod, label: p.name },
      data: { method: to as SalePaymentMethod, label: name, labelKey: paymentKeyOf(name, to as SalePaymentMethod) },
    });
  }
  if (d.shiftId && d.shift && !d.shift.closedAt) {
    const delta = (to === 'CASH' ? p.amount : 0) - (from === 'CASH' ? p.amount : 0);
    if (delta) await tx.posCourierShift.update({ where: { id: d.shiftId, branchId: s.branchId, closedAt: null }, data: { cash: { increment: delta } } });
  }
  await tx.posDelivery.update({ where: { id: d.id }, data: { paymentChannel: to, collected: true } });
  await audit(tx, access, {
    action: 'pos.delivery_payment_fixed', entityType: 'PosDelivery', entityId: d.id,
    meta: { ticketId: d.ticketId, number: d.ticket.number, from, to, ...changed({ paymentMethod: from }, { paymentMethod: to }), amount: p.amount, ...(dto.reason?.trim() ? { reason: dto.reason.trim().slice(0, 200) } : {}) },
  });
  return { id: d.id, paymentChannel: to };
}
