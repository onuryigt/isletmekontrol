import type { LineDiscount, SaleItem, Ticket, TicketChildLine, TicketLine } from '../../lib/pos';
import { priceTicket, type PriceLine, type Pricing } from '../../lib/posPricing/pricing';
import { evaluateAutomatic, type PriceRules } from './automaticPricing';

const rule = (d: LineDiscount | null | undefined) => ({ discountType: d?.type, discountValue: d?.value, discountMaxAmount: d?.maxAmount });

/** Adisyon kapsamlı kampanya: toplam kampanyadan kalemlerinki düşülünce kalan. */
const ticketPromo = (t: Pick<Ticket, 'promoTotal' | 'lines'>) => Math.max(0, (t.promoTotal ?? 0) - t.lines.reduce((sum, l) => sum + (l.promo?.amount ?? 0), 0));

/** Seçeneklerin (alt satırların) toplamı. */
export const childrenTotal = (children: readonly TicketChildLine[] | undefined): number => (children ?? []).reduce((sum, c) => sum + c.total + childrenTotal(c.children), 0);

/** Kalemlerin sunucudaki fiyat hesabı (`pricing.ts`). Satır tutarları kuruşa yuvarlanmış geldiği için adetle yeniden çarpılmaz. */
function priceRows(rows: TicketLine[], t: Ticket, promoAmount: number): Pricing {
  const parts: PriceLine[] = [];
  for (const l of rows) {
    const gross = l.displayTotal ?? l.total;
    // Alt satırlar toplamı tutuyorsa KDV her satırın kendi oranıyla ayrılır.
    const split = !!l.children?.length && l.total + childrenTotal(l.children) === gross;
    parts.push({ id: l.id, parentLineId: null, unitPrice: split ? l.total : gross, quantity: 1, taxRateBp: l.taxRateBp, treat: !!l.treat, promoAmount: l.promo?.amount, ...rule(l.discount) });
    const add = (children: TicketChildLine[]) => {
      for (const c of children) {
        parts.push({ id: c.id, parentLineId: l.id, unitPrice: c.total, quantity: 1, taxRateBp: c.taxRateBp ?? l.taxRateBp });
        add(c.children ?? []);
      }
    };
    if (split) add(l.children);
  }
  return priceTicket(parts, { ...rule(t.discount), promoAmount, guestCount: t.guestCount, serviceChargeType: t.serviceCharge?.type, serviceChargeValue: t.serviceCharge?.value });
}

/** İndirim, servis ya da ikramın tutarı var ama kuralı yok: yeni tutar hesaplanamaz. */
function missingRules(t: Ticket): boolean {
  const noLimit = (d: LineDiscount | null | undefined) => d?.type === 'PERCENT' && d.maxAmount === undefined;
  const lineDiscount = t.lines.reduce((sum, l) => sum + (l.discount?.amount ?? 0), 0);
  return !!t.localPriceIssue || noLimit(t.discount) || t.lines.some((l) => noLimit(l.discount))
    || (!t.discount && (t.discountTotal ?? 0) > lineDiscount)
    || (!t.serviceCharge && (t.serviceChargeTotal ?? 0) > 0);
}

/** Bekleyen komutlardan sonra adisyonun tutarları: sunucunun bulacağıyla kuruşu kuruşuna aynı. */
export function reprice<T extends TicketLine>(rows: T[], base: Ticket, items: ReadonlyMap<string, SaleItem>, rules?: PriceRules | null, at?: string) {
  const { valid, result } = evaluateAutomatic(base, rows, items, rules, at);
  const lines = result ? rows.map((l) => {
    const p = result.lines.get(l.id);
    return { ...l, promo: p ? { name: p.name, amount: p.amount } : null };
  }) : rows;
  const p = priceRows(lines, base, result?.ticket.amount ?? ticketPromo(base));
  return {
    lines: lines.map((l) => {
      const row = p.tops.get(l.id)!;
      return {
        ...l,
        netTotal: row.treat ? 0 : Math.max(0, row.gross - row.lineDiscount - (l.promo?.amount ?? 0)),
        ...(l.discount ? { discount: { ...l.discount, amount: row.lineDiscount } } : {}),
      };
    }),
    total: p.total,
    taxTotal: p.taxTotal,
    itemCount: lines.reduce((sum, l) => sum + l.quantity, 0),
    subtotal: p.subtotal,
    treatTotal: p.treatTotal,
    discountTotal: p.discountTotal,
    promoTotal: p.promoTotal,
    serviceChargeTotal: p.serviceCharge,
    needsGuestCount: p.guestCountMissing,
    ...(base.discount ? { discount: { ...base.discount, amount: p.ticketDiscount } } : {}),
    ...(base.serviceCharge ? { serviceCharge: { ...base.serviceCharge, amount: p.serviceCharge, guestCountMissing: p.guestCountMissing } } : {}),
    ...(result ? { promotions: result.notes } : {}),
    ...(!valid || missingRules(base) ? { localPriceIssue: 'INCOMPLETE' as const } : {}),
  };
}
