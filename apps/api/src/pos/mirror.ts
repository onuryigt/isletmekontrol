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

import type { NormalizedSale } from '../sales/normalized';
import { totalsOf } from './money';

export interface MirrorTicket {
  id: string;
  number: number;
  branchId: string;
  status: 'OPEN' | 'PAID' | 'CANCELLED';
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

export function ticketToSale(t: MirrorTicket, lines: MirrorLine[], payments: MirrorPayment[], deviceName: string | null): NormalizedSale {
  const active = lines.filter((l) => !l.removedAt);
  const totals = totalsOf(active);
  return {
    externalId: t.id,
    receiptNo: String(t.number),
    branchId: t.branchId,
    // Kapanan adisyon kapandığı anda satılmış sayılır (iş günü buna göre).
    soldAt: t.closedAt ?? t.openedAt,
    type: 'SALE',
    status: STATUS[t.status],
    total: totals.total,
    discountTotal: 0,
    taxTotal: totals.taxTotal,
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
    serviceCharge: 0,
    items: saleItems(active),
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
export function saleItems(active: MirrorLine[]): SaleItemOut[] {
  const kids = new Map<string, MirrorLine[]>();
  for (const l of active) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
  const out: SaleItemOut[] = [];
  const item = (l: MirrorLine, extra: Partial<SaleItemOut>): SaleItemOut => ({
    name: l.name,
    category: l.categoryName,
    productCode: l.code,
    productKey: l.productKey,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    total: totalsOf([l]).total,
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
    out.push(item(l, { ...(inBundle ? { inBundle: true } : {}), ...(note ? { note } : {}), ...(l.nonRevenue ? { nonRevenue: true } : {}) }));
    for (const c of children) if (c.asSaleLine !== false) out.push(item(c, { category: l.categoryName, ...(inBundle ? { inBundle: true } : {}), note: `${l.name} seçeneği`, ...((c.nonRevenue ?? l.nonRevenue) ? { nonRevenue: true } : {}) }));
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
