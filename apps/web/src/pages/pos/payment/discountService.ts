import type { Ticket } from '../../../lib/pos';
import { serviceChargeAmount } from '../../../lib/posPricing/pricing';

function skippedGuestCharge(ticket: Ticket) {
  const charge = ticket.serviceCharge;
  return charge?.type === 'PER_GUEST' && charge.guestCountMissing === true &&
    ticket.needsGuestCount === true && (ticket.guestCount == null || ticket.guestCount === 0) &&
    !ticket.serviceChargeRemoved && charge.amount === 0 && ticket.serviceChargeTotal === 0;
}

/** İndirim, servisin matrahını değiştirebilir. Tarife ve kişi sayısı aynı kalır. */
export function discountServiceMatches(ticket: Ticket, goodsNet: number, before?: Ticket) {
  if (!Number.isSafeInteger(goodsNet) || goodsNet < 0) return false;
  const charge = ticket.serviceCharge;
  if (before && (charge?.type !== before.serviceCharge?.type || charge?.value !== before.serviceCharge?.value ||
      ticket.paidTotal !== before.paidTotal || (charge?.type === 'PER_GUEST' && ticket.guestCount !== before.guestCount))) return false;
  if (!charge) return (ticket.serviceChargeTotal ?? 0) === 0 && !ticket.needsGuestCount;
  if (ticket.serviceChargeRemoved ||
      !Number.isSafeInteger(charge.value) || charge.value <= 0) return false;
  // Sayı sorusunu atlamak indirime engel olmaz. Servis eklemede önceki kayıt verilmez.
  if (ticket.needsGuestCount || charge.guestCountMissing) {
    return !!before && skippedGuestCharge(before) && skippedGuestCharge(ticket);
  }
  if (charge.type === 'PER_GUEST' && (!Number.isSafeInteger(ticket.guestCount) || (ticket.guestCount ?? 0) < 1)) return false;
  const amount = serviceChargeAmount(goodsNet, charge.type, charge.value, ticket.guestCount);
  return Number.isSafeInteger(amount) && charge.amount === amount && ticket.serviceChargeTotal === amount;
}

// Adisyon indirimi satırlara vergi payı dağıtır, ürün ve indirim öncesi net aynı kalır.
export function sameBasket(before: Ticket, after: Ticket) {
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

/** Yalnız servisi değiştirirken ürünlerin neti, teslimat ve önceki ödeme sabit kalır. */
export function serviceChangeMatches(before: Ticket, after: Ticket, remove: boolean) {
  const net = before.total - (before.serviceChargeTotal ?? before.serviceCharge?.amount ?? 0);
  const fees = before.lines.reduce((sum, line) => line.kind === 'FEE'
    ? sum + (line.netTotal ?? line.displayTotal ?? line.total) : sum, 0);
  if (!Number.isSafeInteger(net) || net < 0 || before.paidTotal !== after.paidTotal || !sameBasket(before, after)) return false;
  if (remove) return after.serviceCharge === null && after.serviceChargeTotal === 0 && after.total === net;
  return !!after.serviceCharge && (after.serviceCharge.type !== 'PER_GUEST' || before.guestCount === after.guestCount) &&
    discountServiceMatches(after, net - fees) && after.total === net + after.serviceCharge.amount;
}

export function checkedLineAmounts(line: Ticket['lines'][number]) {
  const amount = line.displayTotal ?? line.total;
  const reduction = line.discount?.amount ?? 0;
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(reduction) || reduction < 0 || reduction > amount) return null;
  // Kalemin neti, adisyon geneline ait kampanya ve servis öncesidir.
  const promoAmount = line.promo?.amount ?? 0;
  if (!Number.isSafeInteger(promoAmount) || promoAmount < 0 || (line.treat && reduction)) return null;
  const promo = line.treat ? 0 : Math.min(amount - reduction, promoAmount);
  const net = line.treat ? 0 : amount - reduction - promo;
  if (line.netTotal != null && line.netTotal !== net) return null;
  return { amount, reduction, promo, net };
}

// Kalemlerin üzerinde görünen indirim ve kampanyalar, adisyonun
// tamamında belirtilen tutarlardan fazla olamaz.
function inconsistentLines(ticket: Ticket) {
  let discounts = 0, promotions = 0;
  for (const line of ticket.lines ?? []) {
    if (!line.discount && !line.promo) continue;
    const amounts = checkedLineAmounts(line);
    if (!amounts) return true;
    discounts += amounts.reduction;
    promotions += amounts.promo;
  }
  return discounts > (ticket.discountTotal ?? 0) || promotions > (ticket.promoTotal ?? 0);
}

/** Kısayoldan çıkınca da aynı adisyon elle veya klavyeyle ödenebilir.
 * Tarife verilmeyen eski terminalde yalnız özet tutar bulunur. */
export function inconsistentService(ticket: Ticket): boolean {
  const charge = ticket.serviceCharge;
  const service = ticket.serviceChargeTotal ?? charge?.amount ?? 0;
  if (!Number.isSafeInteger(service) || service < 0) return true;
  // Servissiz satışlarda da tam fiyat dökümünü doğrula. Eski kasanın
  // göndermediği indirim veya kampanya tutarını sıfır varsayma.
  const fullSummary = ticket.subtotal != null && ticket.treatTotal != null &&
    ticket.discountTotal != null && ticket.promoTotal != null;
  if (fullSummary && inconsistentLines(ticket)) return true;
  if (!charge && !ticket.serviceChargeRemoved) {
    if (charge === null && service !== 0) return true;
    if (!fullSummary) return false;
  }
  const net = ticket.total - service;
  if (ticket.subtotal != null && net !== ticket.subtotal - (ticket.treatTotal ?? 0) -
      (ticket.discountTotal ?? 0) - (ticket.promoTotal ?? 0)) return true;
  if (!charge) return !!ticket.serviceChargeRemoved && service !== 0;
  if (charge.amount !== service) return true;
  // Eski, eksik dökümlü kasada tarife kaldırmaya izin ver. Tam dökümde
  // sıfır da doğrulanır: kişi sayısı atlanmış, matrah sıfır ya da küsurat olabilir.
  if (!service && (!fullSummary || skippedGuestCharge(ticket))) return false;
  const fees = ticket.lines.reduce((sum, line) => line.kind === 'FEE'
    ? sum + (line.netTotal ?? line.displayTotal ?? line.total) : sum, 0);
  return !discountServiceMatches(ticket, net - fees);
}
