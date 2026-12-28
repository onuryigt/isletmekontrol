import type { SaleItem, Ticket } from '../../lib/pos';
import { applyPromotions, isLimited, type PromoResult } from '../../lib/posPricing/promotions';
import type { OpsPolicy, TerminalOps } from '../../lib/posTicketOps';

export type PriceRules = Pick<TerminalOps, 'autoPromotions'> & {
  offline?: boolean;
  fetchedAt?: number;
  expiresAt?: number;
  policy: Pick<OpsPolicy, 'serviceChargeType' | 'serviceChargeValue' | 'serviceChargeOrderTypes' | 'serviceChargeAuto'>;
};

export const appliedIds = (t: Ticket) => t.promotions?.filter(n => n.applied).map(n => n.promotionId) ?? t.hubPromotionIds ?? [];

export const dropsLimited = (t: Ticket, rules?: PriceRules | null): boolean =>
  !!rules?.offline && t.status === 'OPEN' && !t.paidTotal && !t.pendingTotal
  && appliedIds(t).some(id => rules.autoPromotions?.items?.some(p => p?.id === id && isLimited(p)));

// Yalnız bu sayfada sunucudan alınan kurallara ait süre. Saklanan
// eski kurallar cihaz saati geri alındığında kendiliğinden geçerli olmaz.
const lifetime = new WeakMap<PriceRules, { deadline: number; received: number }>();
export function trackPriceLifetime(rules: PriceRules) {
  const now = Date.now();
  if (rules.fetchedAt != null && rules.fetchedAt <= now && rules.expiresAt != null && rules.expiresAt > now) {
    const tick = performance.now();
    lifetime.set(rules, { deadline: tick + (rules.expiresAt - now), received: tick - (now - rules.fetchedAt) });
  }
}

// Saatli kampanya işlem anına göre hesaplanır. Ortak kullanım hakkı ise
// kesinti komutlarında hem kasada hem sunucuda uygulanmaz (§25).
export function requiresOnlinePrice(pricing: PriceRules | undefined | null) {
  if (!pricing) return false;
  const now = Date.now();
  const deadline = lifetime.get(pricing)?.deadline;
  if (deadline !== undefined && performance.now() >= deadline) return true;
  if (pricing.fetchedAt !== undefined && (!Number.isFinite(pricing.fetchedAt) ||
      (pricing.fetchedAt > now && deadline === undefined))) return true;
  if (pricing.expiresAt !== undefined && (!Number.isFinite(pricing.expiresAt) || now >= pricing.expiresAt)) return true;
  const rules = pricing.autoPromotions?.items;
  if (!Array.isArray(rules)) return false;
  return rules.some(p => !p || !Array.isArray(p.orderTypes) || !Array.isArray(p.weekdays));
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

type Evaluation = { valid: boolean; promotionsAt?: string; frozen?: boolean; result?: PromoResult };

// Hesap değişmemişse son sunucu değerleri korunur. Kurallar boş bir liste olarak
// geldiyse kampanya yoktur. Alanın gelmemesi ise eski sunucu ya da eksik veri.
export function evaluateAutomatic(base: Ticket, rows: Product[], items: ReadonlyMap<string, SaleItem>,
  pricing: PriceRules | null | undefined, commandAt?: string | null): Evaluation {
  if (pricing === undefined) return { valid: true }; // Yalnız satır düzenleme önizlemesi.
  const auto = pricing?.autoPromotions;
  if (requiresOnlinePrice(pricing)) return { valid: false };
  if (!auto || !Array.isArray(auto.items) || !auto.timezone || base.hubManualPromotion || base.selectedPromotionIds?.length ||
    base.promotions?.some(p => p.applied && p.mode && p.mode !== 'AUTO')) return { valid: false };
  const known = new Set(auto.items.map(p => p?.id));
  const applied = appliedIds(base);
  if (applied.some(id => !known.has(id))) return { valid: false };
  if ((base.promoTotal || base.lines.some(l => l.promo)) && !applied.length) return { valid: false };
  // İlk ödeme kampanyayı dondurur. Yeni satıra eski indirim dağıtılmaz.
  if (base.paidTotal || base.pendingTotal) return { valid: true, frozen: true };
  if (!auto.items.length) return { valid: !base.promoTotal && !base.lines.some(l => l.promo) };
  try {
    const used = new Map<string, number>();
    const fromHub = 'fromHub' in base && base.fromHub;
    const timed = auto.items.some(p => p.createdAt != null || p.startsAt || p.endsAt || p.dailyStart || p.dailyEnd ||
      p.weekdays.length || (Array.isArray(p.schedule) && p.schedule.length));
    // null: kuyrukta doğrulanamayan saat. undefined: fiyatı değiştiren işlem yok.
    if (timed && commandAt === null) return { valid: false };
    // Sunucu ölçümünü, aynı yanıtın alındığı cihaz anı ile karşılaştır.
    // Önbellekte geçen süre cihaz saatinin kayması değildir.
    if (timed && pricing?.offline) {
      const reference = auto.serverNow === undefined ? pricing.fetchedAt : Date.parse(auto.serverNow);
      if (auto.serverNow !== undefined && (reference == null || !Number.isFinite(reference) || pricing.fetchedAt == null ||
          Math.abs(pricing.fetchedAt - reference) > 5 * 60_000)) return { valid: false };
      // Fiyat indirildikten sonra kasa saati de değişebilir. Sayfa açıkken
      // geçen süreyi cihaz saatinden bağımsız ölç, sunucu örneğini ilerlet.
      const clock = lifetime.get(pricing);
      if (clock && reference != null && Math.abs(Date.now() - reference - (performance.now() - clock.received)) > 5 * 60_000) {
        return { valid: false };
      }
    }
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
    const now = new Date(Math.max(new Date(commandAt ?? base.promotionsAt ?? Date.now()).getTime(),
      base.promotionsAt ? Date.parse(base.promotionsAt) : 0));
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
    // Terminale üye listesi gelmez. Kesintide müşteri şartlı kuralın kime ait
    // olduğunu bilemeyiz. Ad sıralamayı etkilediğinden yalnız sonuçta gizle.
    if (pricing?.offline) {
      const privateIds = new Set(defs.filter(p => p.requireCustomer).map(p => p.id));
      for (const note of result.notes) {
        if (note.offline && privateIds.has(note.promotionId)) note.name = '';
      }
    }
    const uncertain = pricing?.offline === false && result.notes.some(n => n.applied && defs.some(p => p.id === n.promotionId && isLimited(p)));
    return { valid: !uncertain, promotionsAt: now.toISOString(), result };
  } catch {
    // Bozuk veya yarım bir tanımı kampanya yokmuş gibi yorumlayamayız.
    return { valid: false };
  }
}
