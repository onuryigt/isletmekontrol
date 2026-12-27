import type { OpStatus } from './sync';

// Yanıt kaybında yalnız işlem numarası yetmez. Aynı ödemeyi adisyonda da doğrula.
export function paymentProof(status: OpStatus, ticketId: string, methodId: string, amount?: number, tip: number | null = 0) {
  const p = status.payment;
  if (status.hidden || status.applied !== true || (status.type && status.type !== 'PAY') || status.abandoned ||
      status.cashDiff || status.cashDiffRest || (status.ticketId && status.ticketId !== ticketId) ||
      status.ticket?.id !== ticketId || !p?.id || !methodId || !Number.isSafeInteger(amount) ||
      p.amount !== amount || !['SUCCESS', 'FAILED', 'PENDING', 'PENDING_DEVICE_VOID', 'VOIDED', 'RETURNED'].includes(p.status)) return false;
  const items = status.ticket.payments?.filter(item => item.id === p.id);
  return items?.length === 1 && items[0].paymentMethodId === methodId && items[0].amount === amount &&
    (tip === null || (items[0].tip ?? 0) === tip) && items[0].status === p.status;
}

// Adisyon devredildiğinde satırlar artık görünmez. Yalnız sunucunun o işlem
// için döndürdüğü kesin tahsilat, yöntem ve tutar bilgileriyle sonuçlandır.
export function transferredPaymentProof(status: OpStatus, ticketId: string, methodId?: string, amount?: number, tip = 0) {
  const p = status.payment;
  return status.hidden === true && status.ticket === null && status.ticketId === ticketId &&
    status.type === 'PAY' && status.applied === true && !status.abandoned && !status.cashDiff && !status.cashDiffRest &&
    !!p?.id && p.status === 'SUCCESS' && !!methodId && p.paymentMethodId === methodId &&
    Number.isSafeInteger(amount) && p.amount > 0 && p.amount === amount &&
    Number.isSafeInteger(tip) && tip >= 0 && p.tip === tip;
}
