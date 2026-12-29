import type { Ticket } from '../../../lib/pos';
import { serviceChargeAmount } from '../../../lib/posPricing/pricing';

/** İndirim, servisin matrahını değiştirebilir. Tarife ve kişi sayısı aynı kalır. */
export function discountServiceMatches(ticket: Ticket, goodsNet: number, before?: Ticket) {
  if (!Number.isSafeInteger(goodsNet) || goodsNet < 0) return false;
  const charge = ticket.serviceCharge;
  if (before && (charge?.type !== before.serviceCharge?.type || charge?.value !== before.serviceCharge?.value ||
      ticket.paidTotal !== before.paidTotal || (charge?.type === 'PER_GUEST' && ticket.guestCount !== before.guestCount))) return false;
  if (!charge) return (ticket.serviceChargeTotal ?? 0) === 0 && !ticket.needsGuestCount;
  if (ticket.serviceChargeRemoved || ticket.needsGuestCount || charge.guestCountMissing ||
      !Number.isSafeInteger(charge.value) || charge.value <= 0) return false;
  if (charge.type === 'PER_GUEST' && (!Number.isSafeInteger(ticket.guestCount) || (ticket.guestCount ?? 0) < 1)) return false;
  const amount = serviceChargeAmount(goodsNet, charge.type, charge.value, ticket.guestCount);
  return Number.isSafeInteger(amount) && charge.amount === amount && ticket.serviceChargeTotal === amount;
}
