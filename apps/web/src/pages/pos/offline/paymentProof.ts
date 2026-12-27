import type { OpStatus } from './sync';

// Yanıt kaybında yalnız işlem numarası yetmez. Aynı ödemeyi adisyonda da doğrula.
export function paymentProof(status: OpStatus, ticketId: string, methodId: string, amount?: number, tip: number | null = 0) {
  const p = status.payment;
  if (status.hidden || status.applied !== true || (status.type && status.type !== 'PAY') || status.abandoned ||
      status.cashDiff || status.cashDiffRest || (status.ticketId && status.ticketId !== ticketId) ||
      status.ticket?.id !== ticketId || !p?.id || !methodId || !Number.isSafeInteger(amount) ||
      p.amount !== amount || !['SUCCESS', 'FAILED', 'PENDING', 'PENDING_DEVICE_VOID', 'VOIDED', 'RETURNED'].includes(p.status)) return false;
  const items = status.ticket.payments?.filter(item => item.id === p.id);
  // Yöntem düzeltmesi ödeme kimliğini değiştirmez. Yalnız tam olarak
  // eşleşen, sonuçlanmış ve bu adisyona bağlı işlemi kabul et.
  if (items?.length !== 1) return false;
  const actual = items[0].paymentMethodId;
  const edited = status.ticketId === ticketId && !!status.clientOpId && !!actual && ['SUCCESS', 'VOIDED', 'RETURNED'].includes(p.status) &&
    (!p.paymentMethodId || p.paymentMethodId === actual || p.paymentMethodId === methodId);
  return (actual === methodId || edited) && items[0].amount === amount &&
    (tip === null || (items[0].tip ?? 0) === tip) && items[0].status === p.status;
}

// Adisyon devredildiğinde satırlar artık görünmez. Yalnız sunucunun o işlem
// için döndürdüğü kesin tahsilat, yöntem ve tutar bilgileriyle sonuçlandır.
export function transferredPaymentProof(status: OpStatus, ticketId: string, methodId?: string, amount?: number, tip = 0) {
  const p = status.payment;
  return status.hidden === true && status.ticket === null && status.ticketId === ticketId &&
    status.type === 'PAY' && status.applied === true && !status.abandoned && !status.cashDiff && !status.cashDiffRest &&
    !!p?.id && ['SUCCESS', 'VOIDED', 'RETURNED'].includes(p.status) && !!methodId && !!p.paymentMethodId &&
    (p.paymentMethodId === methodId || p.originalPaymentMethodId === methodId) &&
    Number.isSafeInteger(amount) && p.amount > 0 && p.amount === amount &&
    Number.isSafeInteger(tip) && tip >= 0 && p.tip === tip;
}
