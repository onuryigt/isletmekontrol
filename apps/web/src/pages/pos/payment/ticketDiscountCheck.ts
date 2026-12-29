import { discountServiceMatches, sameBasket } from './discountService';
import type { LineDiscount, Ticket } from '../../../lib/pos';
import { discountAmount, ticketDiscountBase, type OpsDiscount } from '../../../lib/posTicketOps';

/** Tek adisyon indirimi bekleyen kısayol. Kategori oranları kalemlere uygulanır. */
export function ticketDiscountMatches(ticket: Ticket, definition: OpsDiscount, before?: Ticket): boolean {
  if (definition.categoryRates?.length || (ticket.discounts?.length ?? 0) > 1) return false;
  if (before && !sameBasket(before, ticket)) return false;
  const applied = ticket.discounts?.[0] ?? ticket.discount;
  if (!applied || !Number.isSafeInteger(applied.amount) || applied.amount <= 0) return false;
  const matches = (d: LineDiscount) =>
    (d.discountId === undefined ? d.name === definition.name : d.discountId === definition.id) && d.type === definition.type &&
    d.value === definition.value && (d.maxAmount ?? null) === (definition.maxAmount ?? null) &&
    d.amount === applied.amount;
  if (!matches(applied) || (ticket.discount && !matches(ticket.discount))) return false;
  // Kurye ücreti ödenir fakat indirim tabanına girmez. Servis de indirimden sonra eklenir.
  const fees = ticket.lines.reduce((sum, line) => line.kind === 'FEE'
    ? sum + (line.netTotal ?? line.displayTotal ?? line.total) : sum, 0);
  const base = ticketDiscountBase(ticket) - fees;
  const amount = discountAmount(base, definition.type, definition.value);
  const capped = definition.type === 'PERCENT' && definition.maxAmount != null
    ? Math.min(amount, definition.maxAmount) : amount;
  const service = ticket.serviceChargeTotal ?? ticket.serviceCharge?.amount ?? 0;
  return Number.isSafeInteger(base) && base >= 0 && applied.amount === capped &&
    discountServiceMatches(ticket, base - capped, before ?? ticket) && ticket.total === base - capped + fees + service;
}
