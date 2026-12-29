import { ApiError } from '../../../api/client';
import type { PayFields, Ticket } from '../../../lib/pos';
import type { PosApi } from '../posApi';
import type { PrintReview } from './printReview';

// Yalnız ödeme kapsamı tutulur. Not, kart bilgisi, kimlik doğrulama ve cihaz
// yanıtları diske taşınmaz. Sunucuda her deneme güncel sürüme karşı yürür.
export function externalScope(t: Ticket) {
  return JSON.stringify([t.id, t.tableId, t.total, t.paidTotal, t.guestCount,
    t.lines.map(l => [l.id, l.menuItemId, l.unitPrice, l.quantity, l.total]),
    t.payments.map(p => [p.id, p.amount, p.status, p.paymentMethodId])]);
}

export function recoveryFields(cmd: PayFields): PrintReview['recovery'] {
  if (cmd.matchLater || cmd.partyId || cmd.staffMembershipId || cmd.employeeCode || cmd.loyaltyCode || cmd.staffPin) return;
  if (cmd.mode === 'ITEMS' || cmd.mode === 'SPLIT') return { mode: 'AMOUNT', tip: cmd.tip ?? 0, allocated: true };
  if (cmd.lines?.length || cmd.splitLabel || (cmd.mode !== 'AMOUNT' && cmd.mode !== 'FULL')) return;
  return { mode: cmd.mode, tip: cmd.tip ?? 0 };
}

export type ChargeChange = { manualCash?: boolean; cashConflict?: boolean; key: string; remaining: number; split?: 'EQUAL' | 'ITEMS'; allocated: boolean };
export type RecordOptions = {
  approval?: { membershipId: string; pin: string };
  accepted?: string;
  onChange?: (change: ChargeChange) => void;
};

export function externalRecord(row: PrintReview, current: Ticket, options: RecordOptions = {}, other = false) {
  const left = current.remaining ?? current.total - current.paidTotal;
  if (!row.external || !row.recovery || !row.methodId || !row.expectedRemaining || row.abandonBy ||
      !row.confirmation || current.id !== row.ticketId || current.status !== 'OPEN' ||
      current.pendingTotal || current.localPriceIssue || current.needsGuestCount ||
      !Number.isSafeInteger(row.amount) || !Number.isSafeInteger(row.expectedRemaining) ||
      !Number.isSafeInteger(left) || left < row.amount || row.amount <= 0 || row.amount > row.expectedRemaining ||
      !['AMOUNT', 'FULL'].includes(row.recovery.mode) ||
      (row.recovery.mode === 'FULL' && row.amount !== row.expectedRemaining) ||
      !Number.isSafeInteger(row.recovery.tip) || row.recovery.tip < 0) return;
  const scope = externalScope(current);
  const changed = row.scope !== scope || row.expectedRemaining !== left || !!current.split || !!row.recovery.allocated;
  if (changed || options.accepted) {
    // Yeni bir sürümde önceki ekrandaki onayı kullanma.
    const key = JSON.stringify([row.opId, row.amount, row.methodId, row.recovery, current.version, scope, left, current.split]);
    if (options.accepted !== key) {
      options.onChange?.({ key, remaining: left, split: current.split?.mode, allocated: !!row.recovery.allocated });
      return;
    }
  }
  return { type: 'PAY' as const, clientOpId: row.opId, version: current.version, paymentMethodId: row.methodId,
    mode: changed || other ? 'AMOUNT' as const : row.recovery.mode, amount: row.amount, externalCardConfirmed: true as const,
    ...(other && { startedByMembershipId: row.membershipId, ...(options.approval && { approval: options.approval }) }),
    ...(row.recovery.tip ? { tip: row.recovery.tip } : {}) };
}

/**
 * Parası alınmış ödemenin sonradan kaydı. Kasiyerin yazdığı not diske
 * taşınmadığı için, not isteyen yöntemde sunucu ilk isteği kesin olarak
 * reddeder; aynı işlem bunu söyleyen notla bir kez daha gönderilir.
 */
export async function recordTaken(api: PosApi, ticketId: string, cmd: Parameters<PosApi['command']>[1]) {
  try {
    return await api.command(ticketId, cmd);
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 400 || err.code !== 'POS_PAY_NOTE_REQUIRED') throw err;
    return api.command(ticketId, { ...cmd, note: 'Sonradan kaydedildi' } as typeof cmd);
  }
}
