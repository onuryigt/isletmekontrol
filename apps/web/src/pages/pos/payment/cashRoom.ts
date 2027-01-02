import type { Ticket } from '../../../lib/pos';
import type { TerminalOps } from '../../../lib/posTicketOps';
import { paymentStatus } from './paymentModel';

export interface CashRoom {
  limit: number;
  remaining: number;
  mode: 'WARN' | 'BLOCK' | 'INFO';
}

/** Adisyonun bütün nakit payları birlikte sayılır. Bahşiş ve para üstü dahil değildir. */
export function cashRoom(ticket: { payments: Pick<Ticket['payments'][number], 'kind' | 'status' | 'amount'>[] } | null, limit: TerminalOps['cashLimit'], online: boolean): CashRoom | undefined {
  if (!ticket || !limit) return;
  const used = ticket.payments.reduce((sum, p) => p.kind === 'CASH' &&
    ['SUCCESS', 'PENDING', 'PENDING_DEVICE_VOID'].includes(paymentStatus(p)) ? sum + p.amount : sum, 0);
  return { limit: limit.limit, remaining: Math.max(0, limit.limit - used), mode: online ? limit.mode : 'INFO' };
}
