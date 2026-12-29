import type { Ticket, TicketPayment } from '../../../lib/pos';

export function sameCashDetails(a: TicketPayment, b: TicketPayment) {
  return a.foreign?.code === b.foreign?.code && a.foreign?.rate === b.foreign?.rate &&
    a.foreign?.amount === b.foreign?.amount && (a.tendered ?? null) === (b.tendered ?? null) &&
    (a.change ?? 0) === (b.change ?? 0);
}

export function restored(before: Ticket, payment: TicketPayment, result: Ticket) {
  if (payment.status !== 'VOIDED' || !result || result.tableId !== before.tableId ||
      !Number.isSafeInteger(result.version) || !Array.isArray(result.payments) || result.pendingTotal) return false;
  const rows = result.payments.filter(row => row.id === payment.id);
  const row = rows[0];
  const left = before.total - before.paidTotal - payment.amount;
  return result.id === before.id && result.version > before.version && result.total === before.total &&
    result.paidTotal === before.paidTotal + payment.amount && (result.remaining ?? result.total - result.paidTotal) === left &&
    (result.status === 'OPEN' || (result.status === 'PAID' && left === 0)) &&
    rows.length === 1 && row.status === 'SUCCESS' && row.amount === payment.amount && row.kind === payment.kind &&
    sameCashDetails(row, payment) && row.paymentMethodId === payment.paymentMethodId && (row.tip ?? 0) === (payment.tip ?? 0);
}
