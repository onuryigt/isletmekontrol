import type { PayButton, PayStep } from '../../../lib/posFloor';
import type { Ticket } from '../../../lib/pos';

function settledBalance(ticket: Ticket) {
  return Number.isSafeInteger(ticket.total) && Number.isSafeInteger(ticket.paidTotal) &&
    ticket.paidTotal >= 0 && ticket.total >= ticket.paidTotal && (ticket.pendingTotal ?? 0) === 0 &&
    (ticket.remaining === undefined || ticket.remaining === ticket.total - ticket.paidTotal) &&
    !ticket.payments.some(p => p.status === 'PENDING' || p.status === 'PENDING_DEVICE_VOID');
}

type Before = Extract<PayStep, { type: 'DISCOUNT' | 'SERVICE_CHARGE' | 'CONFIRM' }>;
type Pay = Extract<PayStep, { type: 'PAY' }>;
type After = Exclude<PayStep, Before | Pay>;

interface Actions {
  current(): boolean;
  before(step: Before, ticket: Ticket): Promise<Ticket | null>;
  // Mevcut ödeme yolu tek işlem kimliğiyle yeniden dener. Burada ikinci bir PAY üretilmez.
  pay(step: Pay, ticket: Ticket): Promise<{ ticket: Ticket; paymentId?: string | null; queued?: boolean } | null>;
  after(step: After, ticketId: string, paymentId: string): Promise<boolean>;
}

export function validSequence(steps: PayStep[]) {
  const seen = new Set<string>();
  for (const step of steps) {
    if (seen.has(step.type) || seen.has('GO')) return false;
    switch (step.type) {
      case 'DISCOUNT': case 'SERVICE_CHARGE': case 'CONFIRM':
        if (seen.has('PAY')) return false;
        break;
      case 'PAY': break;
      case 'PRINT': case 'DRAWER': case 'GO':
        if (!seen.has('PAY')) return false;
        break;
      default: return false;
    }
    seen.add(step.type);
  }
  return seen.has('PAY');
}

/** Bir kasiyer onayı için tek çalıştırma. Yanıt belirsizken ve kısmi ödemede adisyon açık kalır. */
export function payButtonRun(button: PayButton, initial: Ticket, actions: Actions) {
  const steps = button.steps.map(step => ({ ...step }));
  let started = false;
  return async () => {
    if (started) return 'already-started';
    started = true;
    if (!validSequence(steps) || steps.some(s => s.type === 'PAY' && !s.paymentMethodId) ||
        initial.status !== 'OPEN' || !settledBalance(initial) || initial.total === initial.paidTotal) return 'invalid';
    let ticket = initial;
    let paidId: string | undefined;
    for (const step of steps) {
      if (!actions.current()) return 'changed';
      switch (step.type) {
        case 'DISCOUNT': case 'SERVICE_CHARGE': case 'CONFIRM': {
          const next = await actions.before(step, ticket);
          if (!next) return 'stopped';
          if (!settledBalance(next) || next.id !== initial.id || next.status !== 'OPEN' || next.version < ticket.version ||
              next.paidTotal !== ticket.paidTotal) return 'changed';
          ticket = next;
          break;
        }
        case 'PAY': {
          const amount = ticket.total - ticket.paidTotal;
          if (!Number.isSafeInteger(amount) || amount <= 0) return 'invalid';
          const result = await actions.pay(step, ticket);
          if (!result || result.queued || !result.paymentId) return 'unverified';
          const { ticket: updated, paymentId } = result;
          const payment = updated.payments.find(p => p.id === paymentId);
          if (!settledBalance(updated) || updated.id !== initial.id || updated.version <= ticket.version || updated.status !== 'PAID' ||
              updated.total !== ticket.total || updated.paidTotal !== updated.total ||
              ticket.payments.some(p => p.id === paymentId) || payment?.status !== 'SUCCESS' ||
              payment.paymentMethodId !== step.paymentMethodId || payment.amount !== amount) return 'unverified';
          paidId = paymentId;
          break;
        }
        default:
          if (!paidId || !await actions.after(step, initial.id, paidId)) return 'stopped';
      }
    }
    return 'done';
  };
}
