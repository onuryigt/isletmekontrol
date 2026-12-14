/**
 * Adisyon → satış kaydı (POS-1). Satış ekranı satışı kendi yazmaz: adisyonu
 * kasadan gelen her fiş gibi `NormalizedSale` biçimine çevirir ve var olan
 * yazma yolundan (`sales-writer.upsert`) geçirir. Böylece raporlar, şüpheli
 * işlem, stok düşümü, sadakat ve prim hiç değişmeden POS satışını görür.
 *
 * POS-2: seçimli kalem. Ek fiyatlı ya da stok reçetesine bağlı seçenek
 * ayrı satış satırıdır (ürün anahtarı seçeneğin satış anahtarı: stok
 * düşümü reçetedeki opsiyonla eşleşir); fiyatsız ve bağsız seçenekler üst
 * satırın notuna yazılır. Set menünün başlığı satış satırı değildir: fiyatı
 * bileşenlere paylaştırılmıştır ve her bileşen "menü içinde" (`inBundle`)
 * kendi KDV'si ve reçetesiyle yazılır.
 *
 * Saf mantık: veritabanına dokunmaz.
 */
import type { SalePaymentMethod } from '@prisma/client';

import type { NormalizedRemovedItem, NormalizedSale } from '../sales/normalized';
import { totalsOf } from './money';
import type { Pricing } from './pricing';

export interface MirrorTicket {
  id: string;
  number: number;
  branchId: string;
  status: 'OPEN' | 'PAID' | 'CANCELLED';
  // POS-4
  promoNotes?: unknown;
  discountName?: string | null;
  discountReason?: string | null;
  cancelReason?: string | null;
  cancelNote?: string | null;
  cancelledByName?: string | null;
  orderType: string;
  openedAt: Date;
  closedAt: Date | null;
  openedByMembershipId: string | null;
  openedByName: string;
  closedByName: string | null;
  customerRef: string | null;
  // POS-3: masa
  tableId?: string | null;
  tableName?: string | null;
  areaName?: string | null;
  guestCount?: number | null;
  waiterMembershipId?: string | null;
  waiterName?: string | null;
}

export interface MirrorLine {
  id?: string;
  parentLineId?: string | null;
  /** ITEM, SET, OPTION, PORTION, COMPONENT (POS-1 satırları ITEM). */
  kind?: string;
  asSaleLine?: boolean;
  note?: string | null;
  name: string;
  code: string | null;
  productKey: string;
  categoryName: string | null;
  taxRateBp: number;
  unitPrice: number;
  quantity: number;
  addedByMembershipId: string | null;
  addedByName: string;
  removedAt: Date | null;
  /** D1b: ciro dışı kategoriden satıldı (seçenek satırı belirtilmezse üst satırınkini alır). */
  nonRevenue?: boolean;
  // POS-4
  treat?: boolean;
  discountName?: string | null;
  discountReason?: string | null;
  promoName?: string | null;
  removeKind?: string | null;
  removeReason?: string | null;
  removeNote?: string | null;
  removedByMembershipId?: string | null;
  removedByName?: string | null;
  sentAt?: Date | null;
}

export interface MirrorPayment {
  kind: SalePaymentMethod;
  name: string;
  amount: number;
  takenByMembershipId: string | null;
  takenByName: string;
  createdAt: Date;
}

/** Satış kaydında POS masasının anahtarı: masa kimliği (ad ya da bölüm değişse de masa aynı kalır). */
export const posTableKey = (tableId: string) => `pos:${tableId}`;

const STATUS: Record<MirrorTicket['status'], NormalizedSale['status']> = { OPEN: 'OPEN', PAID: 'COMPLETED', CANCELLED: 'CANCELLED' };

/** KDV oranının fişteki adı ("%10"). Eşleme ve KDV raporu bu adı ve oranı görür. */
export const taxLabelOf = (rateBp: number) => `%${(rateBp / 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`;

export function ticketToSale(t: MirrorTicket, lines: MirrorLine[], payments: MirrorPayment[], deviceName: string | null, pricing?: Pricing): NormalizedSale {
  const active = lines.filter((l) => !l.removedAt);
  const plain = totalsOf(active);
  // POS-4: indirim, ikram ve servis ücreti fiyatlamadan; verilmezse (eski çağrı) düz toplam.
  const totals = pricing ? { total: pricing.total, taxTotal: pricing.taxTotal } : plain;
  const cancelled = t.status === 'CANCELLED';
  const ticketPromo = Array.isArray(t.promoNotes) ? t.promoNotes.filter((n) => n?.applied && n.scope === 'TICKET').map((n) => n.name).join(' + ') : '';
  const discountName = t.discountName ?? (ticketPromo || null);
  const discountReason = t.discountReason ?? (ticketPromo ? 'Promosyon' : null);
  return {
    externalId: t.id,
    receiptNo: String(t.number),
    branchId: t.branchId,
    // Kapanan adisyon kapandığı anda satılmış sayılır (iş günü buna göre).
    soldAt: t.closedAt ?? t.openedAt,
    type: 'SALE',
    status: STATUS[t.status],
    total: totals.total,
    discountTotal: (pricing?.discountTotal ?? 0) + (pricing?.promoTotal ?? 0),
    taxTotal: totals.taxTotal,
    ...(discountName || discountReason ? { discountName, discountReason } : {}),
    ...(cancelled ? { cancelNote: [t.cancelReason, t.cancelNote].filter(Boolean).join(' · ') || null, cancelledByName: t.cancelledByName ?? null } : {}),
    // Masanın garsonu satışın personelidir (varsayılan: adisyonu açan).
    staffId: t.waiterMembershipId ?? t.openedByMembershipId,
    staffName: t.waiterName ?? t.openedByName,
    ...(t.tableId ? { tableKey: posTableKey(t.tableId), tableName: t.tableName ?? null, tableSection: t.areaName ?? null } : {}),
    guestCount: t.guestCount ?? null,
    orderType: t.orderType === 'DINE_IN' || t.orderType === 'DELIVERY' ? t.orderType : 'TAKEAWAY',
    channel: 'Satış ekranı',
    deviceName,
    openedAt: t.openedAt,
    closedAt: t.closedAt,
    customerRef: t.customerRef,
    tipTotal: 0,
    serviceCharge: pricing?.serviceCharge ?? 0,
    ...(pricing ? { treatTotal: pricing.treatTotal } : {}),
    items: saleItems(active, pricing),
    removedItems: removedItems(lines),
    payments: payments.map((p) => ({
      method: p.kind,
      label: p.name,
      amount: p.amount,
      paidAt: p.createdAt,
      staffId: p.takenByMembershipId,
      staffName: p.takenByName,
      origin: 'Satış ekranı',
    })),
  };
}

type SaleItemOut = NormalizedSale['items'][number];

/** Adisyon satır ağacını satış satırlarına çevirir (sıra korunur). */
export function saleItems(active: MirrorLine[], pricing?: Pricing): SaleItemOut[] {
  const kids = new Map<string, MirrorLine[]>();
  for (const l of active) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
  const out: SaleItemOut[] = [];
  // POS-4: satırın indirim/ikram sonrası tutarı; üst kalemin ikram/indirim bilgisi alt satırlarına da geçer.
  const byId = new Map(active.map((l) => [l.id, l]));
  const rootOf = (l: MirrorLine): MirrorLine => (l.parentLineId && byId.get(l.parentLineId) ? rootOf(byId.get(l.parentLineId)!) : l);
  const priced = (l: MirrorLine): Partial<SaleItemOut> => {
    const p = l.id ? pricing?.lines.get(l.id) : undefined;
    if (!p) return {};
    const root = rootOf(l);
    const disc = p.lineDiscount + p.ticketDiscount + p.promo;
    if (p.treat) return { treat: true, grossTotal: p.gross, total: 0 };
    if (!disc) return {};
    return { total: p.net, grossTotal: p.gross, discountTotal: disc, discountName: root.discountName ?? root.promoName ?? null, discountReason: root.discountReason ?? (root.promoName ? 'Promosyon' : null) };
  };
  const item = (l: MirrorLine, extra: Partial<SaleItemOut>): SaleItemOut => ({
    name: l.name,
    category: l.categoryName,
    productCode: l.code,
    productKey: l.productKey,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    total: totalsOf([l]).total,
    ...priced(l),
    taxLabel: taxLabelOf(l.taxRateBp),
    taxRateBp: l.taxRateBp,
    staffId: l.addedByMembershipId,
    staffName: l.addedByName,
    ...extra,
  });
  const qtyText = (c: MirrorLine, parent: MirrorLine) => {
    const per = parent.quantity ? Math.round((c.quantity / parent.quantity) * 1000) / 1000 : 1;
    return per !== 1 ? `${per.toLocaleString('tr-TR')} × ${c.name}` : c.name;
  };
  /** Ürün (ya da bileşen) ve seçenekleri. */
  const emit = (l: MirrorLine, inBundle: boolean, bundleName: string | null) => {
    const children = l.id ? (kids.get(l.id) ?? []) : [];
    const silent = children.filter((c) => !c.asSaleLine && c.kind !== 'PORTION').map((c) => qtyText(c, l));
    const note = [bundleName, ...silent, l.note].filter(Boolean).join(' · ') || null;
    const excluded = l.nonRevenue || rootOf(l).nonRevenue;
    out.push(item(l, { ...(inBundle ? { inBundle: true } : {}), ...(note ? { note } : {}), ...(excluded ? { nonRevenue: true } : {}) }));
    for (const c of children) if (c.asSaleLine !== false) out.push(item(c, { category: l.categoryName, ...(inBundle ? { inBundle: true } : {}), note: `${l.name} seçeneği`, ...((c.nonRevenue || excluded) ? { nonRevenue: true } : {}) }));
  };
  for (const l of active) {
    if (l.parentLineId) continue;
    if (l.kind === 'SET') {
      for (const comp of l.id ? (kids.get(l.id) ?? []) : []) emit(comp, true, [l.name, l.note].filter(Boolean).join(' · '));
      continue;
    }
    emit(l, false, null);
  }
  return out;
}

/**
 * POS-4: iptal ve zayi ile çıkarılan kalemler satış kaydında "silinen kalem"
 * olur (38. aşamanın silinen ürün ve zayi raporları). Taslak (gönderilmeden
 * çıkarılan) ve taşınan kalemler yazılmaz. Üst kalem ve alt satırları tek
 * satır: tutar alt ağacın toplamıdır.
 */
export function removedItems(lines: MirrorLine[]): NormalizedRemovedItem[] {
  const out: NormalizedRemovedItem[] = [];
  for (const l of lines) {
    if (!l.removedAt || l.parentLineId || (l.removeKind !== 'VOID' && l.removeKind !== 'WASTE')) continue;
    const kids = lines.filter((c) => c.parentLineId === l.id);
    const total = totalsOf([l, ...kids]).total;
    out.push({
      name: l.name,
      category: l.categoryName,
      productCode: l.code,
      productKey: l.productKey,
      quantity: l.quantity,
      unitPrice: l.quantity ? Math.round(total / l.quantity) : l.unitPrice,
      total,
      waste: l.removeKind === 'WASTE',
      sentToKitchen: !!l.sentAt,
      reason: l.removeReason ?? null,
      note: l.removeNote ?? null,
      removedAt: l.removedAt,
      removedById: l.removedByMembershipId ?? null,
      removedByName: l.removedByName ?? null,
      staffId: l.addedByMembershipId,
      staffName: l.addedByName,
    });
  }
  return out;
}
