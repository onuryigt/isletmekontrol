import type { Ticket } from '../../../lib/pos';

// Yazıcı gibi mali etkisi olmayan bir işlem sürümü artırabilir. Kasiyerin
// gördüğü ödeme, kalem ve iade bilgilerini yeni sürüme taşımadan karşılaştır.
function closedSnapshot(t: Ticket) {
  return JSON.stringify([
    t.id, t.currency, t.number, t.status, t.closedAt, t.businessDate, t.orderType, t.reopenCount ?? 0,
    t.total, t.paidTotal, t.pendingTotal ?? 0, t.refundedTotal ?? 0, t.refundableTotal,
    t.refundableService, t.serviceChargeTotal ?? 0,
    t.payments.map(p => [
      p.id, p.paymentMethodId, p.kind, p.name, p.amount, p.status, p.tip, p.refundedAmount ?? 0,
      p.source, p.createdAt, p.cardLast4, p.partyId, p.partyName, p.loyaltyMemberId,
    ]),
    t.lines.map(l => [
      l.id, l.name, l.quantity, l.refundedQuantity ?? 0, l.total, l.displayTotal,
      l.netTotal, l.netAfterDiscounts, l.treat,
      l.refundable?.quantity, l.refundable?.amount, l.refundable?.service,
    ]),
    (t.refunds ?? []).map(r => [r.id, r.amount, r.lines.map(l => [l.lineId, l.quantity, l.amount])]),
    (t.refundAttempts ?? []).map(a => [a.id, a.amount, a.status]),
  ]);
}

export function matchesClosedTicket(shown: Ticket, current: Ticket) {
  return current.status === 'PAID' && Number.isSafeInteger(current.version)
    && current.version >= shown.version && !current.refundAttempts?.some(a => a.status === 'PENDING')
    && closedSnapshot(shown) === closedSnapshot(current);
}
