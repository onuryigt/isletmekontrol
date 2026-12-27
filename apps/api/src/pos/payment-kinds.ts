/**
 * POS-5: ödeme türlerine özgü kurallar (cari, sadakat, personel puanı,
 * ödenmez). Ödeme motoru (`payments.ts`) ödeme kaydını yazmadan hemen önce
 * `prepare*`, ödeme silinince / iade edilince `reverse*` çağırır; hepsi aynı
 * veritabanı işleminde çalışır. Hata fırlatırlarsa ödeme yazılmaz.
 *
 * Bu dosya sözleşmedir: uygulamalar `accounts.ts`, `loyalty-pay.ts`,
 * `staff-points.ts` içindedir ve buradan yeniden dışa aktarılır.
 */
import type { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import type { MemberAccess } from './members';
import type { PaymentProof } from './payment-proof';
import type { StaffCtx } from './pos-auth.service';

/** Ödenmez / sadakat / personel puanının kalemlere paylaştırılmış payı (satış kaydında indirim ya da ikram olarak yansır). */
export interface AllocationRow {
  lineId: string;
  name: string;
  menuItemId: string | null;
  categoryName: string | null;
  /** Kuruş. */
  amount: number;
  /** Personel puanında: kalem için harcanan puan ve adet. */
  points?: number;
  quantity?: number;
  /** Sadakat: ödül yalnız seçilen ürünlere verildi; iade bu kalemi önce ödüle döndürür. */
  reward?: boolean;
}

/** Ödeme motorunun tür kurallarına verdiği bağlam. */
export interface KindInput {
  tx: Tx;
  ctx: StaffCtx;
  ticket: {
    id: string;
    number: number;
    businessId: string;
    branchId: string;
    customerRef: string | null;
    partyId: string | null;
    businessDate: Date | null;
    /** Adisyonun açıldığı an: sadakat ürün seçiminin o günkü hali geçerlidir. */
    openedAt: Date;
    clientOpenedAt: Date | null;
    offline: boolean;
    /** Adisyonda elle indirim var mı (kalem ya da adisyon; promosyon hariç). */
    hasManualDiscount: boolean;
  };
  /** Bu ödemenin adisyona sayılacak tutarı (kuruş). */
  amount: number;
  /** Ödemenin kalemlere paylaştırması (kalem bazlıda kalem payları, değilse kalan net tutara oranla). */
  allocation: AllocationRow[];
  /** Kalemler tek tek seçildi (kalem bazlı ödeme); değilse pay açık kalemlere kendiliğinden dağıtıldı. */
  picked?: boolean;
  /** Ödeme kaydının kimliği (önceden üretilir; hareketler buna bağlanır). */
  paymentId: string;
  dto: { clientOpId?: string; partyId?: string; staffMembershipId?: string; staffPin?: string; loyaltyCode?: string; reason?: string; reasonNote?: string | null; employeeCode?: string; giftCardNumber?: string };
  /** Yöntemin sağlayıcısı (hediye kartı yöntemi bununla ayrılır). */
  provider: string | null;
  /** Yerinde onay veren yönetici (cari limit aşımı). */
  approver: MemberAccess | null;
  /** Ödeme işleminden önce doğrulanan personel PIN'i ya da sadakat kodu. */
  proof?: PaymentProof;
}

/** Tür kuralının ödeme kaydına yazdırdığı alanlar ve olay günlüğü ekleri. */
export interface KindResult {
  data: Partial<Prisma.PosTicketPaymentUncheckedCreateInput>;
  payload?: Record<string, unknown>;
  /** Onay kaydı (olay günlüğüne bağlanır). */
  approvalId?: string | null;
}

export interface PaymentRef {
  refundedAmount?: number;
  id: string;
  kind: string;
  amount: number;
  partyId: string | null;
  loyaltyMemberId: string | null;
  loyaltyTxId: string | null;
  staffMembershipId: string | null;
}

export { prepareAccountPayment, reverseAccountPayment } from './accounts';
export { prepareLoyaltyPayment, reverseLoyaltyPayment } from './loyalty-pay';
export { prepareStaffPointsPayment, reverseStaffPointsPayment } from './staff-points';
