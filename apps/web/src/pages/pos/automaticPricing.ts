import type { SaleItem, Ticket } from '../../lib/pos';
import { applyPromotions, isLimited, type PromoResult } from '../../lib/posPricing/promotions';
import type { OpsPolicy, TerminalOps } from '../../lib/posTicketOps';

export type PriceRules = Pick<TerminalOps, 'autoPromotions'> & {
  currency?: string;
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
export function trackPriceLifetime(rules: PriceRules, previous?: PriceRules | null) {
  // Menü birimi yenilendiğinde aynı sunucu yanıtının ilk saatini koru.
  const clock = previous && lifetime.get(previous);
  if (clock && previous.fetchedAt === rules.fetchedAt) {
    lifetime.set(rules, clock);
    return;
  }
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

type Evaluation = { valid: boolean; clockIssue?: true; promotionsAt?: string; frozen?: boolean; result?: PromoResult };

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
    const opened = Date.parse(base.openedAt);
    const timed = auto.items.some(p => p.startsAt || p.endsAt || p.dailyStart || p.dailyEnd ||
      p.weekdays.length || (Array.isArray(p.schedule) && p.schedule.length) ||
      (p.createdAt != null && (!Number.isFinite(opened) || +new Date(p.createdAt) > opened - 5 * 60_000)));
    // Saat aralığı bulunamıyorsa yalnız zamandan bağımsız fiyat güvenlidir.
    if (timed && commandAt === null) return { valid: false, clockIssue: true };
    const corrections = new Set<number>();
    if (pricing?.offline && commandAt !== null && (timed || auto.items.some(p => p.createdAt != null))) {
      const reference = auto.serverNow === undefined ? pricing.fetchedAt : Date.parse(auto.serverNow);
      if (auto.serverNow !== undefined && (!Number.isFinite(reference) || pricing.fetchedAt == null)) return { valid: false };
      if (reference != null && pricing.fetchedAt != null) {
        const initial = reference - pricing.fetchedAt;
        if (Math.abs(initial) > 5 * 60_000) corrections.add(initial);
        // Uyku ya da saat değişimi sonrasında iki olasılık da sınanır.
        const clock = lifetime.get(pricing);
        if (clock) {
          const current = Math.round(reference + (performance.now() - clock.received) - Date.now());
          if (Math.abs(current) > 5 * 60_000) corrections.add(current);
        }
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
    const context = { currency: pricing?.currency, now, timezone: auto.timezone, orderType: base.orderType,
      branchId: '', hasCustomer: !!base.customerLabel, usage: used, offline: pricing?.offline };
    const result = applyPromotions(defs, lines, context);
    if (corrections.size) {
      // Sunucunun kaydettiği satırların saatini kaydırma. Toplam kadar
      // satır dağılımı da aynı kalmalı (KDV, kısmi ödeme ve iade).
      const knownLines = new Set(base.lines.map(l => l.id));
      for (const delta of corrections) {
        const adjusted = lines.map(l => knownLines.has(l.id) ? l : { ...l, at: new Date(+l.at + delta) });
        const time = commandAt ? new Date(Math.max(Date.parse(commandAt) + delta, base.promotionsAt ? Date.parse(base.promotionsAt) : 0)) : now;
        const alternate = applyPromotions(defs, adjusted, { ...context, now: time });
        if (result.ticket.amount !== alternate.ticket.amount || result.lines.size !== alternate.lines.size ||
            result.ticket.promotionIds.join(',') !== alternate.ticket.promotionIds.join(',')) return { valid: false, clockIssue: true };
        for (const [id, line] of result.lines) {
          const other = alternate.lines.get(id);
          if (!other || line.promotionId !== other.promotionId || line.amount !== other.amount) return { valid: false, clockIssue: true };
        }
      }
    }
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
