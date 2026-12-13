/**
 * Adisyon → satış kaydı (POS-1). Satış ekranı satışı kendi yazmaz: adisyonu
 * kasadan gelen her fiş gibi `NormalizedSale` biçimine çevirir ve var olan
 * yazma yolundan (`sales-writer.upsert`) geçirir. Böylece raporlar, şüpheli
 * işlem, stok düşümü, sadakat ve prim hiç değişmeden POS satışını görür.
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
}

export interface MirrorLine {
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
}

export interface MirrorPayment {
  kind: SalePaymentMethod;
  name: string;
  amount: number;
  takenByMembershipId: string | null;
  takenByName: string;
  createdAt: Date;
}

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
    staffId: t.openedByMembershipId,
    staffName: t.openedByName,
    orderType: t.orderType === 'DINE_IN' || t.orderType === 'DELIVERY' ? t.orderType : 'TAKEAWAY',
    channel: 'Satış ekranı',
    deviceName,
    openedAt: t.openedAt,
    closedAt: t.closedAt,
    customerRef: t.customerRef,
    tipTotal: 0,
    serviceCharge: 0,
    items: active.map((l) => {
      const gross = totalsOf([l]).total;
      return {
        name: l.name,
        category: l.categoryName,
        productCode: l.code,
        productKey: l.productKey,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        total: gross,
        taxLabel: taxLabelOf(l.taxRateBp),
        taxRateBp: l.taxRateBp,
        staffId: l.addedByMembershipId,
        staffName: l.addedByName,
      };
    }),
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
