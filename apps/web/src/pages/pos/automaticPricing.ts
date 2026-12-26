import type { SaleItem, Ticket } from '../../lib/pos';
import { applyPromotions, isLimited, conditionsOf, type PromoResult } from '../../lib/posPricing/promotions';
import type { OpsPolicy, TerminalOps } from '../../lib/posTicketOps';

export type PriceRules = Pick<TerminalOps, 'autoPromotions'> & {
  offline?: boolean;
  fetchedAt?: number;
  expiresAt?: number;
  policy: Pick<OpsPolicy, 'serviceChargeType' | 'serviceChargeValue' | 'serviceChargeOrderTypes' | 'serviceChargeAuto'>;
};

export const dropsLimited = (t: Ticket, rules?: PriceRules | null): boolean =>
  !!rules?.offline && t.status === 'OPEN' && !t.paidTotal && !t.pendingTotal
  && !!t.promotions?.some(n => n.applied && rules.autoPromotions?.items.some(p => p.id === n.promotionId && isLimited(p)));

// Yalnız bu sayfada sunucudan alınan kurallara ait süre. Saklanan
// eski kurallar cihaz saati geri alındığında kendiliğinden geçerli olmaz.
const freshUntil = new WeakMap<PriceRules, number>();
export function trackPriceLifetime(rules: PriceRules) {
  const now = Date.now();
  if (rules.fetchedAt != null && rules.fetchedAt <= now && rules.expiresAt != null && rules.expiresAt > now) {
    freshUntil.set(rules, performance.now() + rules.expiresAt - now);
  }
}

type AutoRule = NonNullable<PriceRules['autoPromotions']>['items'][number];
type BasketLine = { menuItemId?: string | null; quantity: number; total?: number; displayTotal?: number; incomplete?: boolean };

// Yalnız kapsam dışı olduğu kesin bir kuralı ele. Eksik menü veya yarım
// aktarılan satır, kampanyanın geçersiz olduğuna kanıt sayılmaz.
function basketScope(lines: readonly BasketLine[], items: ReadonlyMap<string, SaleItem> | undefined) {
  if (!lines.length || !items) return null;
  let subtotal = 0;
  const rows: { id: string; category: string | null; quantity: number }[] = [];
  for (const line of lines) {
    const item = line.menuItemId && items.get(line.menuItemId);
    const gross = line.displayTotal ?? line.total;
    if (line.incomplete || !item || item.id !== line.menuItemId || item.categoryId === undefined ||
      gross == null || !Number.isSafeInteger(gross) || gross < 0 || !Number.isFinite(line.quantity) || line.quantity <= 0) return null;
    subtotal += gross;
    rows.push({ id: item.id, category: item.categoryId, quantity: line.quantity });
  }
  if (!Number.isSafeInteger(subtotal)) return null;
  const matches = (ids: string[], categories: string[], needed = 0) => {
    if (!Array.isArray(ids) || !Array.isArray(categories) || !Number.isFinite(needed)) return true;
    if (!ids.length && !categories.length) return true;
    let quantity = 0;
    for (const row of rows) {
      if (ids.includes(row.id) || (row.category && categories.includes(row.category))) quantity += row.quantity;
    }
    return needed ? quantity >= needed : quantity > 0;
  };
  return { subtotal, matches };
}

function mayApply(rule: AutoRule, basket: ReturnType<typeof basketScope>) {
  if (!basket) return true;
  const { subtotal, matches } = basket;
  if (rule.minSubtotal != null && subtotal < rule.minSubtotal) return false;
  if (rule.effectType === 'CONDITIONS') {
    const conditions = conditionsOf(rule);
    if (!conditions.length) return true;
    // Birimlere ayırma ve eşleştirmeyi kampanya motoruna bırak.
    return conditions.some(({ primary, secondary }) =>
      matches(primary.itemIds, primary.categoryIds) &&
      matches(secondary.itemIds, secondary.categoryIds));
  }
  return matches(rule.itemIds, rule.categoryIds) &&
    matches(rule.triggerItemIds, rule.triggerCategoryIds, Math.max(1, rule.triggerQty));
}

// Tutar hesaplanabilir olsa da ortak kullanım hakkı başka bir kasada
// tüketilmiş olabilir. Saatli kuralı da aktarım saati farklıyken onaylama.
export function requiresOnlinePrice(pricing: PriceRules | undefined | null, orderType: string,
  lines: readonly BasketLine[], items: ReadonlyMap<string, SaleItem> | undefined) {
  if (!pricing) return false;
  const now = Date.now();
  const deadline = freshUntil.get(pricing);
  if (deadline !== undefined && performance.now() >= deadline) return true;
  if (pricing.fetchedAt !== undefined && (!Number.isFinite(pricing.fetchedAt) ||
      (pricing.fetchedAt > now && deadline === undefined))) return true;
  if (pricing.expiresAt !== undefined && (!Number.isFinite(pricing.expiresAt) || now >= pricing.expiresAt)) return true;
  const rules = pricing.autoPromotions?.items;
  if (!Array.isArray(rules)) return false;
  let basket: ReturnType<typeof basketScope> | undefined;
  return rules.some(p => {
    if (!p || !Array.isArray(p.orderTypes) || !Array.isArray(p.weekdays)) return true;
    if (p.active === false || (p.orderTypes.length && !p.orderTypes.includes(orderType))) return false;
    if (p.usageLimit != null && p.used != null && Number.isSafeInteger(p.used) && p.used >= p.usageLimit) return false;
    const affected = p.usageLimit != null || p.startsAt || p.endsAt || p.dailyStart || p.dailyEnd || p.weekdays.length ||
      (Array.isArray(p.schedule) && p.schedule.length);
    if (!affected) return false;
    if (basket === undefined) basket = basketScope(lines, items);
    return mayApply(p, basket);
  });
}

export function openingService(policy: PriceRules['policy'] | undefined, orderType: string, count?: number | null): Ticket['serviceCharge'] {
  if (!policy?.serviceChargeAuto || policy.serviceChargeType === 'NONE' || !(policy.serviceChargeValue > 0)
    || !policy.serviceChargeOrderTypes?.includes(orderType)) return null;
  return { type: policy.serviceChargeType, value: policy.serviceChargeValue, amount: 0,
    guestCountMissing: policy.serviceChargeType === 'PER_GUEST' && !count };
}

interface Product {
  id: string; menuItemId?: string | null; quantity: number; total?: number; displayTotal?: number;
  orderedAt?: string | null; createdAt?: string; treat?: unknown; discount?: unknown;
}

type Evaluation = { valid: boolean; result?: PromoResult };

// Hesap değişmemişse son sunucu değerleri korunur. Kurallar boş bir liste olarak
// geldiyse kampanya yoktur. Alanın gelmemesi ise eski sunucu ya da eksik veri.
export function evaluateAutomatic(base: Ticket, rows: Product[], items: ReadonlyMap<string, SaleItem>,
  pricing: PriceRules | null | undefined, paidAt?: string): Evaluation {
  if (pricing === undefined) return { valid: true }; // Yalnız satır düzenleme önizlemesi.
  const auto = pricing?.autoPromotions;
  if (!auto || !Array.isArray(auto.items) || !auto.timezone || base.hubManualPromotion || base.selectedPromotionIds?.length ||
    base.promotions?.some(p => p.applied && p.mode && p.mode !== 'AUTO')) return { valid: false };
  // Ödeme sonrası sunucu kampanyayı dondurur. Kısmi ödemede eski indirimi
  // başka ürünlere dağıtmak yerine önce eşitleme iste.
  if (base.paidTotal || base.pendingTotal) return { valid: !base.promoTotal && !base.lines.some(l => l.promo) };
  if (!auto.items.length) return { valid: !base.promoTotal && !base.lines.some(l => l.promo) };
  try {
    const used = new Map<string, number>();
    const fromHub = 'fromHub' in base && base.fromHub;
    const timed = auto.items.some(p => p.createdAt != null || p.startsAt || p.endsAt || p.dailyStart || p.dailyEnd ||
      p.weekdays.length || (Array.isArray(p.schedule) && p.schedule.length));
    const categorized = auto.items.some(p => p.categoryIds.length || p.triggerCategoryIds.length || p.effectType === 'CONDITIONS');
    const defs = auto.items.map(p => {
      if ((p.applyMode && p.applyMode !== 'AUTO') || (fromHub && p.requireCustomer)) throw Error();
      if (p.usageLimit != null) {
        if (p.used == null || !Number.isSafeInteger(p.used) || p.used < 0) throw Error();
        used.set(p.id, p.used);
      }
      if (p.createdAt != null && !Number.isFinite(+new Date(p.createdAt))) throw Error();
      const startsAt = p.startsAt === null ? null : new Date(p.startsAt);
      const endsAt = p.endsAt === null ? null : new Date(p.endsAt);
      if ((startsAt && !Number.isFinite(+startsAt)) || (endsAt && !Number.isFinite(+endsAt))) throw Error();
      // Sunucu yalnız bu terminalin şubesine uyan tanımları gönderir.
      return { ...p, startsAt, endsAt, branchIds: [] };
    });
    const now = paidAt ? new Date(paidAt) : new Date();
    if (!Number.isFinite(+now)) return { valid: false };
    const lines = rows.map(l => {
      const item = l.menuItemId ? items.get(l.menuItemId) : null;
      const gross = l.displayTotal ?? l.total;
      if (gross == null || !Number.isSafeInteger(gross) || gross < 0 || !Number.isFinite(l.quantity) || l.quantity <= 0 ||
        (categorized && l.menuItemId && (!item || item.categoryId === undefined))) throw Error();
      // Eşitleme anı, müşterinin sipariş verdiği andan daha geç olabilir.
      const orderedAt = l.orderedAt ?? l.createdAt;
      const at = orderedAt ? new Date(orderedAt) : now;
      if (timed && (!orderedAt || !Number.isFinite(+at))) throw Error();
      return { id: l.id, menuItemId: l.menuItemId ?? null, categoryId: item?.categoryId ?? null, quantity: l.quantity,
        gross, unitGross: Math.round(gross / l.quantity), at, excluded: !!(l.treat || l.discount) };
    });
    const result = applyPromotions(defs, lines, { now, timezone: auto.timezone, orderType: base.orderType,
      branchId: '', hasCustomer: !!base.customerLabel, usage: used, offline: pricing?.offline });
    const uncertain = pricing?.offline === false && result.notes.some(n => n.applied && defs.some(p => p.id === n.promotionId && isLimited(p)));
    return { valid: !uncertain, result };
  } catch {
    // Bozuk veya yarım bir tanımı kampanya yokmuş gibi yorumlayamayız.
    return { valid: false };
  }
}
