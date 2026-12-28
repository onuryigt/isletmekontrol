import { newOpId, type PosApi } from '../posApi';
import { printRequest } from '../printRequest';

type PaymentRef = { ticketId: string; paymentId: string; paymentMethodId: string };

export async function paymentDevice(api: PosApi, type: 'PRINT' | 'DRAWER', ref: PaymentRef,
  tr: (tr: string, en: string) => string, drawerOpenedLocally: boolean) {
  const { ticketId, paymentId, paymentMethodId } = ref;
  if (!ticketId.trim() || !paymentId.trim() || !paymentMethodId.trim()) return false;
  if (type === 'PRINT') {
    await printRequest(api, { kind: 'PAYMENT_RECEIPT', clientRequestId: newOpId(), ticketId, paymentId },
      tr, tr('Fiş sıraya alındı.', 'Receipt queued.'));
    return true;
  }
  if (drawerOpenedLocally) return true;
  const result = await api.drawer.post<{ type: string; status: string; ok: boolean }>('/drawer/payment',
    { ticketId, paymentId, paymentMethodId });
  return result?.type === 'DRAWER_OPEN' && result.status === 'OK' && result.ok === true;
}
