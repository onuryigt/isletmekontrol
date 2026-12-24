import type { SaleItem, Ticket, TicketLine } from '../../lib/pos';
import { applyPromotions, isLimited, type PromoResult } from '../../lib/posPricing/promotions';
import type { OpsPolicy, TerminalOps } from '../../lib/posTicketOps';

/** Sunucunun terminale yolladığı servis ve otomatik kampanya kuralları (`GET /pos/terminal/ops`). */
export type PriceRules = Pick<TerminalOps, 'autoPromotions'> & {
  policy: Pick<OpsPolicy, 'serviceChargeType' | 'serviceChargeValue' | 'serviceChargeOrderTypes' | 'serviceChargeAuto'>;
  /** Bağlantı yok: kullanım hakkı doğrulanamayan kampanya uygulanmaz, nedeni notta yazar. */
  offline?: boolean;
};

/** Kesintide adisyonda duran sınırlı kampanya düşer: yeni komut olmasa da tutar yeniden hesaplanır. */
export const dropsLimited = (t: Ticket | null, rules: PriceRules | null | undefined): boolean =>
  !!rules?.offline && !!t && t.status === 'OPEN' && !t.paidTotal && !t.pendingTotal
  && !!t.promotions?.some((n) => n.applied && rules.autoPromotions?.items.some((p) => p.id === n.promotionId && isLimited(p)));

/** Kesintide açılan adisyonun servis ücreti (sunucuda `autoServiceCharge`). */
export function openingService(policy: PriceRules['policy'] | undefined, orderType: string, guestCount?: number | null): Ticket['serviceCharge'] {
  if (!policy?.serviceChargeAuto || policy.serviceChargeType === 'NONE' || !(policy.serviceChargeValue > 0)
    || !policy.serviceChargeOrderTypes?.includes(orderType)) return null;
  return { type: policy.serviceChargeType, value: policy.serviceChargeValue, amount: 0,
    guestCountMissing: policy.serviceChargeType === 'PER_GUEST' && !guestCount };
}

/**
 * Kampanyalar son komutun anına göre yeniden hesaplanır (sunucuda `evaluatePromotions`).
 * `valid: false`: kural cihazda yok ya da eksik, tutar doğrulanamaz.
 * `result` yoksa adisyonun kampanya tutarları olduğu gibi kalır.
 */
export function evaluateAutomatic(base: Ticket, rows: TicketLine[], items: ReadonlyMap<string, SaleItem>,
  rules: PriceRules | null | undefined, at?: string): { valid: boolean; result?: PromoResult } {
  if (rules === undefined) return { valid: true };
  // Ödeme alınan adisyonda sunucu kampanyayı değiştirmez.
  if (base.paidTotal || base.pendingTotal) return { valid: !!rules };
  const auto = rules?.autoPromotions;
  if (!auto || base.selectedPromotionIds?.length) return { valid: false };
  const known = new Map(auto.items.map((p) => [p.id, p]));
  if (base.promotions?.some((p) => p.applied && !known.has(p.promotionId))) return { valid: false };
  if (!auto.items.length) return { valid: !base.promoTotal && !base.lines.some((l) => l.promo) };
  try {
    const date = (v: string | null) => (v ? new Date(v) : null);
    const defs = auto.items.map((p) => ({ ...p, startsAt: date(p.startsAt), endsAt: date(p.endsAt), branchIds: [] }));
    const usage = new Map(auto.items.map((p) => [p.id, p.used ?? 0]));
    const now = new Date(Math.max(+new Date(at ?? Date.now()), base.promotionsAt ? +new Date(base.promotionsAt) : 0));
    const lines = rows.map((l) => {
      const item = l.menuItemId ? items.get(l.menuItemId) : undefined;
      const orderedAt = l.orderedAt ?? l.createdAt;
      if ((l.menuItemId && !item) || !orderedAt) throw new Error('eksik kalem');
      const gross = l.displayTotal ?? l.total;
      return { id: l.id, menuItemId: l.menuItemId, categoryId: item?.categoryId ?? null, quantity: l.quantity, gross,
        unitGross: Math.round(gross / l.quantity), at: new Date(orderedAt), excluded: !!(l.treat || l.discount) };
    });
    const result = applyPromotions(defs, lines, { now, timezone: auto.timezone, orderType: base.orderType, branchId: '', hasCustomer: !!base.customerLabel, usage, offline: rules?.offline });
    // Sınırlı kampanyanın kalan hakkı bu arada başka kasada bitmiş olabilir.
    return { valid: !result.notes.some((n) => n.applied && isLimited(known.get(n.promotionId)!)), result };
  } catch {
    return { valid: false };
  }
}
