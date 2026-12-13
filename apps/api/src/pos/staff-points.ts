/** POS-5: geçici iskelet — uygulaması bu aşamada yazılacak (bkz. payment-kinds.ts). */
import type { KindInput, KindResult, PaymentRef } from './payment-kinds';
import type { Tx } from '../db/prisma.service';
import type { StaffCtx } from './pos-auth.service';

export async function prepareStaffPointsPayment(_i: KindInput): Promise<KindResult> {
  throw new Error('POS-5: henüz uygulanmadı');
}

/** Ödeme silinince ya da iade edilince (amount: geri alınan tutar; tam geri alma için ödeme tutarı). */
export async function reverseStaffPointsPayment(_tx: Tx, _ctx: Pick<StaffCtx, 'accountId' | 'businessId' | 'staffName' | 'membershipId'>, _p: PaymentRef, _amount: number, _why: string): Promise<void> {
  throw new Error('POS-5: henüz uygulanmadı');
}
