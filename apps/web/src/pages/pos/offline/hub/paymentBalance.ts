import type { SaleItem, SaleOptionGroup, Ticket, TicketCommand } from '../../../../lib/pos';
import type { PriceRules } from '../../automaticPricing';
import { applyOptimistic, applyQueuedPayments, type PendingOp, type TicketView } from '../../ticketModel';
import type { HubMirror } from './client';
import type { HubTicket } from './protocol';

export interface BalanceCheck {
  ticket: HubTicket;
  boot: string;
  stateVersion: number;
  localTotal: number;
}

export function hubRemaining(h: HubTicket): number | null {
  if (h.priceIncomplete || h.lines.some(l => l.incomplete) ||
      typeof h.net !== 'number' || !Number.isSafeInteger(h.net) || h.net < 0 ||
      typeof h.paid !== 'number' || !Number.isSafeInteger(h.paid) || h.paid < 0) return null;
  return Math.max(0, h.net - h.paid);
}

/**
 * PAY_STALE yanıtı, bu cihazın açtığı veya buluttan tanıdığı adisyonu da düzeltir.
 * Ana kasanın kalemlerini yerel kuyruğun üzerine kopyalamayız. Yalnız bakiye
 * bilgisi kullanılır ve bu cihazın nakit kayıtları en son, birer kez eklenir.
 */
export function checkedView(
  base: Ticket | null, ops: PendingOp[], items: ReadonlyMap<string, SaleItem>,
  groups: ReadonlyMap<string, SaleOptionGroup> | undefined, check: BalanceCheck | null, mirror: HubMirror,
  pricing?: PriceRules | null,
): TicketView | null {
  // İlk kuyruk tahsilatı fiyatı o ana sabitler: ödemeleri ayırmadan önce hesapla.
  const full = applyOptimistic(base, ops, items, groups, pricing);
  if (!check || !base || !full || base.id !== check.ticket.id || base.status !== 'OPEN') return full;
  const next = mirror.boot === check.boot && mirror.version > check.stateVersion ? mirror.get(base.id) : undefined;
  const h = next ?? check.ticket;
  const local: TicketView = { ...applyOptimistic(base, ops.filter(p => p.cmd.type !== 'PAY'), items, groups, pricing)!, total: full.total };
  if (full.localPriceIssue) local.localPriceIssue = full.localPriceIssue;
  const pays = ops.filter((p): p is PendingOp & { cmd: Extract<TicketCommand, { type: 'PAY' }> } =>
    p.cmd.type === 'PAY' && !!p.outbox);
  const own = pays.reduce((sum, p) => sum + (h.paidOps?.[p.opId] ?? 0), 0);
  const pending = local.pendingTotal ?? 0;
  const paid = (h.paid ?? 0) - own - pending;
  // Önceki netle yeni yerel fiyatın nasıl birleşeceğini tahmin etme.
  const changed = local.total !== check.localTotal && local.total !== h.net;
  const unknown = hubRemaining(h) === null || !Number.isSafeInteger(paid) || paid < (local.paidTotal ?? 0) ||
    pays.some(p => h.paidOps?.[p.opId] != null && h.paidOps[p.opId] !== p.cmd.amount);
  if (unknown || (changed && check.ticket.net !== check.localTotal)) {
    return { ...applyQueuedPayments(local, pays), localPriceIssue: 'INCOMPLETE' };
  }
  const total = changed ? local.total : h.net!;
  const adjusted = { ...local, total, paidTotal: paid, remaining: Math.max(0, total - paid - pending) };
  return pays.length ? applyQueuedPayments(adjusted, pays) : adjusted;
}
