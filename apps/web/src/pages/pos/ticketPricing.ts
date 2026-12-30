import { evaluateAutomatic, type PriceRules } from './automaticPricing';
import type { LineDiscount, SaleItem, Ticket, TicketLine } from '../../lib/pos';
import { isMoneyCommand } from './offline/moneyOps';
import { priceTicket, type PriceLine, type Pricing } from '../../lib/posPricing/pricing';

type Row = Pick<TicketLine, 'id' | 'quantity' | 'taxRateBp' | 'total' | 'discount' | 'treat' | 'promo'>
  & Partial<Pick<TicketLine, 'displayTotal' | 'children' | 'localTaxParts'>>;
type Basis = Pick<Ticket, 'discounts' | 'discount' | 'guestCount' | 'serviceCharge' | 'serviceChargeTotal'>;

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
  const parts: PriceLine[] = [];
  for (const line of rows) {
    const gross = line.displayTotal ?? line.total;
    const children: PriceLine[] = [];
    function collect(items: TicketLine['children']) {
      for (const child of items) {
        children.push({ id: child.id, parentLineId: line.id, unitPrice: child.total,
          quantity: 1, taxRateBp: child.taxRateBp ?? line.taxRateBp });
        collect(child.children ?? []);
      }
    }
    collect(line.children ?? []);
    const taxParts = line.localTaxParts;
    if (taxParts?.length && !children.length) {
      const amounts = taxParts.map(part => Math.round(part.unit * line.quantity));
      if (amounts.every(n => Number.isSafeInteger(n) && n >= 0) && amounts.reduce((a,b) => a+b, 0) === gross) {
        parts.push({ id: line.id, parentLineId: null, unitPrice: amounts[0], quantity: 1, taxRateBp: taxParts[0].rate,
          treat: !!line.treat, promoAmount: line.promo?.amount, ...rule(line.discount) });
        for (let i = 1; i < amounts.length; i++) parts.push({ id: line.id + ':part:' + i, parentLineId: line.id,
          unitPrice: amounts[i], quantity: 1, taxRateBp: taxParts[i].rate });
        continue;
      }
    }
    // KDV, indirim payları dağıtıldıktan sonra her bileşende ayrı yuvarlanır.
    // Eski ve eksik bir menü kopyası ürünün brüt tutarını değiştirmemeli.
    const split = children.length > 0 && line.total + children.reduce((n, child) => n + child.unitPrice, 0) === gross;
    parts.push({ id: line.id, parentLineId: null, unitPrice: split ? line.total : gross, quantity: 1,
      taxRateBp: line.taxRateBp, treat: !!line.treat, promoAmount: line.promo?.amount, ...rule(line.discount) });
    if (split) parts.push(...children);
  }
  return priceTicket(parts, {
    ...rule(t.discount), extraDiscounts: t.discounts?.slice(1), promoAmount: promo, guestCount: t.guestCount,
    serviceChargeType: service?.type ?? (t.serviceChargeTotal ? 'FIXED' : null),
    serviceChargeValue: service?.value ?? t.serviceChargeTotal,
  });
}

export function rowNet(p: Pricing, id: string, promo = 0) {
  const row = p.tops.get(id)!;
  // tops.promo adisyon kampanyasının dağıtılan payını da içerir.
  return row.treat ? 0 : Math.max(0, row.gross - row.lineDiscount - promo);
}

// Ana kasa protokolü yalnız ilk kuralı taşır. Yerel önizleme tek başına tahsilata yetmez.
export const stackedDiscount = (t: Ticket) => (t.discounts?.length ?? 0) > 1;

// Eski bir kopyada yalnız sonuç varsa dağıtımı tahmin etmeyelim.
export function missingRules(t: Ticket, refreshed = false) {
  const lineDiscount = t.lines.reduce((sum, l) => sum + (l.discount?.amount ?? 0), 0);
  const unknownLimit = (d: LineDiscount | null | undefined) => d?.type === 'PERCENT' && d.maxAmount === undefined;
  // Yüzde tavanını ve dinamik kupon koşullarını eski adisyondan tahmin edemeyiz.
  return stackedDiscount(t) || !!t.localPriceIssue || !!t.hubManualPromotion || unknownLimit(t.discount) || t.lines.some(l => unknownLimit(l.discount)) ||
    (!refreshed && ((t.promoTotal ?? 0) > 0 || t.lines.some(l => !!l.promo))) || !!t.selectedPromotionIds?.length ||
    ((t.discountTotal ?? 0) > lineDiscount && !t.discount) ||
    ((t.serviceChargeTotal ?? 0) > 0 && !t.serviceCharge) ||
    t.lines.some(l => !l.treat && !l.discount && !l.promo && l.netTotal != null && l.netTotal !== (l.displayTotal ?? l.total)) ||
    ((t.treatTotal ?? 0) > 0 && !t.lines.some(l => l.treat));
}

export function changesPrice(cmd: { type: string; quantity?: unknown; options?: unknown; components?: unknown; guestCount?: unknown }) {
  return isMoneyCommand(cmd) || cmd.type === 'SET_CUSTOMER' || (cmd.type === 'SET_INFO' && cmd.guestCount !== undefined) || cmd.type === 'ADD_ITEM' || cmd.type === 'SET_QUANTITY' || cmd.type === 'REMOVE_LINE'
    || (cmd.type === 'UPDATE_LINE' && (cmd.quantity != null || !!cmd.options || !!cmd.components));
}

// Geç gelen eski işlem hesap saatini geri alamaz. Ödeme anı dahil edilmez.
export function lastPriceTime(edits: readonly { createdAt?: string }[], base: Ticket, rules?: PriceRules | null) {
  // Sunucu bu aralığın dışındaki beyanı eşitleme saatiyle değiştirir (§25).
  // Son geçerli komut, daha önceki belirsiz bir kalemin saatini gizlememeli.
  const now = Date.now();
  const tolerance = 5 * 60_000;
  const opened = Date.parse(base.openedAt);
  const earliest = Math.max(now - 12 * 60 * 60_000, Number.isFinite(opened) ? opened - tolerance : 0);
  let latest: string | undefined;
  for (const { createdAt } of edits) {
    if (rules?.offline) {
      const at = Date.parse(createdAt ?? '');
      if (!Number.isFinite(at) || at < earliest || at > now + tolerance) return null;
    }
    if (!createdAt) continue;
    if (!Number.isFinite(Date.parse(createdAt))) return createdAt;
    if (!latest || Date.parse(createdAt) > Date.parse(latest)) latest = createdAt;
  }
  return latest;
}

export function reprice<T extends TicketLine>(lines: T[], base: Ticket, items: ReadonlyMap<string, SaleItem>, rules?: PriceRules | null, commandAt?: string | null) {
  const { valid, result, frozen, promotionsAt, clockIssue } = evaluateAutomatic(base, lines, items, rules, commandAt);
  if (result) lines = lines.map(l => {
    const promo = result.lines.get(l.id);
    return { ...l, promo: promo ? { amount: promo.amount, name: promo.name } : null };
  });
  const p = priceRows(lines, base, result?.ticket.amount ?? ticketPromo(base));
  return {
    ...(clockIssue && { localClockIssue: true as const }),
    ...(result ? { promotions: result.notes, promotionsAt } : {}),
    ...(!valid || missingRules(base, !!result || frozen) ? { localPriceIssue: base.localPriceIssue ?? 'INCOMPLETE' as const } : {}),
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
    ...(base.discounts && base.discount ? { discounts: base.discounts.map((d, i) => ({ ...d, amount: p.ticketDiscounts[i] })) } : {}),
    ...(base.serviceCharge ? { serviceCharge: { ...base.serviceCharge, amount: p.serviceCharge, guestCountMissing: p.guestCountMissing } } : {}),
  };
}
