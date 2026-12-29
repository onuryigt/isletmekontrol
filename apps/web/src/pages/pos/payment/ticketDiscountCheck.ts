import { discountServiceMatches } from './discountService';
import type { LineDiscount, Ticket } from '../../../lib/pos';
import { discountAmount, ticketDiscountBase, type OpsDiscount } from '../../../lib/posTicketOps';

// Adisyon indirimi satırlara vergi payı dağıtır, ürün ve indirim öncesi net aynı kalır.
function sameBasket(before: Ticket, after: Ticket) {
  if (before.lines.length !== after.lines.length || (before.promoTotal ?? 0) !== (after.promoTotal ?? 0)) return false;
  const rows = new Map(before.lines.map(line => [line.id, line]));
  for (const line of after.lines) {
    const old = rows.get(line.id);
    if (!old || old.menuItemId !== line.menuItemId || old.kind !== line.kind ||
        old.quantity !== line.quantity || old.measuredKg !== line.measuredKg || old.paidQuantity !== line.paidQuantity ||
        !!old.treat !== !!line.treat || old.discount?.amount !== line.discount?.amount ||
        (old.displayTotal ?? old.total) !== (line.displayTotal ?? line.total) ||
        (old.netTotal ?? old.displayTotal ?? old.total) !== (line.netTotal ?? line.displayTotal ?? line.total)) return false;
    rows.delete(line.id);
  }
  return rows.size === 0;
}

/** Tek adisyon indirimi bekleyen kısayol. Kategori oranları kalemlere uygulanır. */
export function ticketDiscountMatches(ticket: Ticket, definition: OpsDiscount, before?: Ticket): boolean {
  if (definition.categoryRates?.length || (ticket.discounts?.length ?? 0) > 1) return false;
  if (before && !sameBasket(before, ticket)) return false;
  const applied = ticket.discounts?.[0] ?? ticket.discount;
  if (!applied || !Number.isSafeInteger(applied.amount) || applied.amount <= 0) return false;
  const matches = (d: LineDiscount) => d.name === definition.name && d.type === definition.type &&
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
