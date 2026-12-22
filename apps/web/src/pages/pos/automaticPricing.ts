import type { SaleItem, Ticket } from '../../lib/pos';
import { applyPromotions, type PromoResult } from '../../lib/posPricing/promotions';
import type { OpsPolicy, TerminalOps } from '../../lib/posTicketOps';

export type PriceRules = Pick<TerminalOps, 'autoPromotions'> & {
  policy: Pick<OpsPolicy, 'serviceChargeType' | 'serviceChargeValue' | 'serviceChargeOrderTypes' | 'serviceChargeAuto'>;
};

export function openingService(policy: PriceRules['policy'] | undefined, orderType: string, count?: number | null): Ticket['serviceCharge'] {
  if (!policy?.serviceChargeAuto || policy.serviceChargeType === 'NONE' || !(policy.serviceChargeValue > 0)
    || !policy.serviceChargeOrderTypes?.includes(orderType)) return null;
  return { type: policy.serviceChargeType, value: policy.serviceChargeValue, amount: 0,
    guestCountMissing: policy.serviceChargeType === 'PER_GUEST' && !count };
}

interface Product {
  id: string; menuItemId?: string | null; quantity: number; total?: number; displayTotal?: number;
  createdAt?: string; treat?: unknown; discount?: unknown;
}

type Evaluation = { valid: boolean; result?: PromoResult };

// Hesap değişmemişse son sunucu değerleri korunur. Kurallar boş bir liste olarak
// geldiyse kampanya yoktur. Alanın gelmemesi ise eski sunucu ya da eksik veri.
export function evaluateAutomatic(base: Ticket, rows: Product[], items: ReadonlyMap<string, SaleItem>,
  pricing: PriceRules | null | undefined): Evaluation {
  if (pricing === undefined) return { valid: true }; // Yalnız satır düzenleme önizlemesi.
  const auto = pricing?.autoPromotions;
  if (!auto || !Array.isArray(auto.items) || !auto.timezone || base.selectedPromotionIds?.length ||
    base.promotions?.some(p => p.applied && p.mode && p.mode !== 'AUTO')) return { valid: false };
  // Ödeme sonrası sunucu kampanyayı dondurur. Kısmi ödemede eski indirimi
  // başka ürünlere dağıtmak yerine önce eşitleme iste.
  if (base.paidTotal || base.pendingTotal) return { valid: !base.promoTotal && !base.lines.some(l => l.promo) };
  if (!auto.items.length) return { valid: !base.promoTotal && !base.lines.some(l => l.promo) };
  try {
    const used = new Map<string, number>();
    const fromHub = 'fromHub' in base && base.fromHub;
    const timed = auto.items.some(p => p.startsAt || p.endsAt || p.dailyStart || p.dailyEnd ||
      p.weekdays.length || (Array.isArray(p.schedule) && p.schedule.length));
    const categorized = auto.items.some(p => p.categoryIds.length || p.triggerCategoryIds.length || p.effectType === 'CONDITIONS');
    const defs = auto.items.map(p => {
      if ((p.applyMode && p.applyMode !== 'AUTO') || (fromHub && p.requireCustomer)) throw Error();
      if (p.usageLimit != null) {
        if (p.used == null || !Number.isSafeInteger(p.used) || p.used < 0) throw Error();
        used.set(p.id, p.used);
      }
      const startsAt = p.startsAt === null ? null : new Date(p.startsAt);
      const endsAt = p.endsAt === null ? null : new Date(p.endsAt);
      if ((startsAt && !Number.isFinite(+startsAt)) || (endsAt && !Number.isFinite(+endsAt))) throw Error();
      // Sunucu yalnız bu terminalin şubesine uyan tanımları gönderir.
      return { ...p, startsAt, endsAt, branchIds: [] };
    });
    const now = new Date();
    const lines = rows.map(l => {
      const item = l.menuItemId ? items.get(l.menuItemId) : null;
      const gross = l.displayTotal ?? l.total;
      if (gross == null || !Number.isSafeInteger(gross) || gross < 0 || !Number.isFinite(l.quantity) || l.quantity <= 0 ||
        (categorized && l.menuItemId && (!item || item.categoryId === undefined))) throw Error();
      const at = l.createdAt ? new Date(l.createdAt) : now;
      if (timed && (!l.createdAt || !Number.isFinite(+at))) throw Error();
      return { id: l.id, menuItemId: l.menuItemId ?? null, categoryId: item?.categoryId ?? null, quantity: l.quantity,
        gross, unitGross: Math.round(gross / l.quantity), at, excluded: !!(l.treat || l.discount) };
    });
    const result = applyPromotions(defs, lines, { now, timezone: auto.timezone, orderType: base.orderType,
      branchId: '', hasCustomer: !!base.customerLabel, usage: used });
    return { valid: true, result };
  } catch {
    // Bozuk veya yarım bir tanımı kampanya yokmuş gibi yorumlayamayız.
    return { valid: false };
  }
}
