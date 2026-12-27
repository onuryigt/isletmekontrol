import type { PayFields, Ticket } from '../../../lib/pos';
import type { PrintReview } from './printReview';

// Yalnız ödeme kapsamı tutulur. Not, kart bilgisi, kimlik doğrulama ve cihaz
// yanıtları diske taşınmaz. Sunucuda her deneme güncel sürüme karşı yürür.
export function externalScope(t: Ticket) {
  return JSON.stringify([t.id, t.tableId, t.total, t.paidTotal, t.guestCount,
    t.lines.map(l => [l.id, l.menuItemId, l.unitPrice, l.quantity, l.total]),
    t.payments.map(p => [p.id, p.amount, p.status, p.paymentMethodId])]);
}

export function recoveryFields(cmd: PayFields) {
  if (cmd.mode !== 'AMOUNT' && cmd.mode !== 'FULL') return;
  if (cmd.lines?.length || cmd.splitLabel || cmd.matchLater || cmd.partyId || cmd.staffMembershipId) return;
  return { mode: cmd.mode, tip: cmd.tip ?? 0 };
}

export function externalRecord(row: PrintReview, current: Ticket) {
  if (!row.external || !row.recovery || !row.methodId || !row.expectedRemaining || row.abandonBy ||
      !row.card || !row.confirmation || current.id !== row.ticketId || current.status !== 'OPEN' ||
      current.pendingTotal || current.split || current.localPriceIssue || current.needsGuestCount ||
      row.scope !== externalScope(current) || row.amount <= 0 || row.amount > row.expectedRemaining ||
      (current.remaining ?? current.total - current.paidTotal) !== row.expectedRemaining ||
      !['AMOUNT', 'FULL'].includes(row.recovery.mode) ||
      (row.recovery.mode === 'FULL' && row.amount !== row.expectedRemaining) ||
      !Number.isSafeInteger(row.recovery.tip) || row.recovery.tip < 0) return;
  return { type: 'PAY' as const, clientOpId: row.opId, version: current.version, paymentMethodId: row.methodId,
    mode: row.recovery.mode, amount: row.amount, externalCardConfirmed: true as const,
    ...(row.recovery.tip ? { tip: row.recovery.tip } : {}) };
}
