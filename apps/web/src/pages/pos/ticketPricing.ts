import { evaluateAutomatic, type PriceRules } from './automaticPricing';
import type { LineDiscount, SaleItem, Ticket, TicketLine } from '../../lib/pos';
import { priceTicket, type Pricing } from '../../lib/posPricing/pricing';

type Row = Pick<TicketLine, 'id' | 'quantity' | 'taxRateBp' | 'total' | 'discount' | 'treat' | 'promo'>
  & Partial<Pick<TicketLine, 'displayTotal'>>;
type Basis = Pick<Ticket, 'discount' | 'guestCount' | 'serviceCharge' | 'serviceChargeTotal'>;

function rule(d: LineDiscount | null | undefined) {
  return { discountType: d?.type, discountValue: d?.value, discountMaxAmount: d?.maxAmount };
}

export function ticketPromo(t: Pick<Ticket, 'promoTotal' | 'lines'>) {
  return Math.max(0, (t.promoTotal ?? 0) - t.lines.reduce((sum, l) => sum + (l.promo?.amount ?? 0), 0));
}

// Porsiyon, ek malzeme ve set alt satırları displayTotal içinde bir kez bulunur.
// Kalem toplamı zaten kuruşa yuvarlandı. Tekrar adetle çarpmayın.
export function priceRows(rows: Row[], t: Basis, promo: number): Pricing {
  const service = t.serviceCharge;
  return priceTicket(rows.map(l => ({
    id: l.id, parentLineId: null, unitPrice: l.displayTotal ?? l.total, quantity: 1,
    taxRateBp: l.taxRateBp, treat: !!l.treat, promoAmount: l.promo?.amount,
    ...rule(l.discount),
  })), {
    ...rule(t.discount), promoAmount: promo, guestCount: t.guestCount,
    serviceChargeType: service?.type ?? (t.serviceChargeTotal ? 'FIXED' : null),
    serviceChargeValue: service?.value ?? t.serviceChargeTotal,
  });
}

export function rowNet(p: Pricing, id: string, promo = 0) {
  const row = p.tops.get(id)!;
  // tops.promo adisyon kampanyasının dağıtılan payını da içerir.
  return row.treat ? 0 : Math.max(0, row.gross - row.lineDiscount - promo);
}

// Eski bir kopyada yalnız sonuç varsa dağıtımı tahmin etmeyelim.
export function missingRules(t: Ticket, refreshed = false) {
  const lineDiscount = t.lines.reduce((sum, l) => sum + (l.discount?.amount ?? 0), 0);
  const unknownLimit = (d: LineDiscount | null | undefined) => d?.type === 'PERCENT' && d.maxAmount === undefined;
  // Yüzde tavanını ve dinamik kupon koşullarını eski adisyondan tahmin edemeyiz.
  return !!t.localPriceIssue || unknownLimit(t.discount) || t.lines.some(l => unknownLimit(l.discount)) ||
    (!refreshed && ((t.promoTotal ?? 0) > 0 || t.lines.some(l => !!l.promo))) || !!t.selectedPromotionIds?.length ||
    ((t.discountTotal ?? 0) > lineDiscount && !t.discount) ||
    ((t.serviceChargeTotal ?? 0) > 0 && !t.serviceCharge) ||
    t.lines.some(l => !l.treat && !l.discount && !l.promo && l.netTotal != null && l.netTotal !== (l.displayTotal ?? l.total)) ||
    ((t.treatTotal ?? 0) > 0 && !t.lines.some(l => l.treat));
}

export function changesPrice(cmd: { type: string; quantity?: unknown; options?: unknown; components?: unknown; guestCount?: unknown }) {
  return (cmd.type === 'SET_INFO' && cmd.guestCount !== undefined) || cmd.type === 'ADD_ITEM' || cmd.type === 'SET_QUANTITY' || cmd.type === 'REMOVE_LINE'
    || (cmd.type === 'UPDATE_LINE' && (cmd.quantity != null || !!cmd.options || !!cmd.components));
}

export function reprice<T extends TicketLine>(lines: T[], base: Ticket, items: ReadonlyMap<string, SaleItem>, rules?: PriceRules | null) {
  const { valid, result } = evaluateAutomatic(base, lines, items, rules);
  if (result) lines = lines.map(l => {
    const promo = result.lines.get(l.id);
    return { ...l, promo: promo ? { amount: promo.amount, name: promo.name } : null };
  });
  const p = priceRows(lines, base, result?.ticket.amount ?? ticketPromo(base));
  return {
    ...(result ? { promotions: result.notes } : {}),
    ...(!valid || missingRules(base, !!result) ? { localPriceIssue: base.localPriceIssue ?? 'INCOMPLETE' as const } : {}),
    lines: lines.map(l => {
      const row = p.tops.get(l.id)!;
      return {
        ...l,
        netTotal: rowNet(p, l.id, l.promo?.amount),
        ...(l.discount ? { discount: { ...l.discount, amount: row.lineDiscount } } : {}),
        ...(l.promo ? { promo: { ...l.promo, amount: row.treat ? 0 : Math.min(l.promo.amount, row.gross - row.lineDiscount) } } : {}),
      };
    }),
    total: p.total, subtotal: p.subtotal, taxTotal: p.taxTotal,
    itemCount: lines.reduce((sum, l) => sum + l.quantity, 0),
    treatTotal: p.treatTotal, discountTotal: p.discountTotal, promoTotal: p.promoTotal,
    serviceChargeTotal: p.serviceCharge, needsGuestCount: p.guestCountMissing,
    ...(base.discount ? { discount: { ...base.discount, amount: p.ticketDiscount } } : {}),
    ...(base.serviceCharge ? { serviceCharge: { ...base.serviceCharge, amount: p.serviceCharge, guestCountMissing: p.guestCountMissing } } : {}),
  };
}
