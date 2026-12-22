import type { SaleItem, Ticket } from '../../lib/pos';
import { applyPromotions, conditionsOf, type PromoResult } from '../../lib/posPricing/promotions';
import type { OpsPolicy, TerminalOps } from '../../lib/posTicketOps';

export type PriceRules = Pick<TerminalOps, 'autoPromotions'> & {
  fetchedAt?: number;
  expiresAt?: number;
  policy: Pick<OpsPolicy, 'serviceChargeType' | 'serviceChargeValue' | 'serviceChargeOrderTypes' | 'serviceChargeAuto'>;
};

// Sunucu, ilerideki sipariş saatini eşitleme anına çekebilir.
const CLOCK_SKEW_MS = 5 * 60_000;

type AutoRule = NonNullable<PriceRules['autoPromotions']>['items'][number];
type BasketLine = {
  menuItemId?: string | null; quantity: number; total?: number; displayTotal?: number;
  incomplete?: boolean; orderedAt?: string | null; createdAt?: string;
};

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
  lines: readonly BasketLine[], items: ReadonlyMap<string, SaleItem> | undefined, promotionsAt?: string | null) {
  if (!pricing) return false;
  const now = Date.now();
  if (pricing.fetchedAt !== undefined && (!Number.isFinite(pricing.fetchedAt) || pricing.fetchedAt > now)) return true;
  if (pricing.expiresAt !== undefined && (!Number.isFinite(pricing.expiresAt) || now >= pricing.expiresAt)) return true;
  const rules = pricing.autoPromotions?.items;
  if (!Array.isArray(rules)) return false;
  let basket: ReturnType<typeof basketScope> | undefined;
  // Sunucu eski siparişleri doğru fiyatlamak için biten kampanyayı 12 saat tutar.
  // Tüm ürünler bitişten sonra sipariş edildiyse bu kural artık tahsilatı etkilemez.
  // Bilinmeyen veya ileri tarihli tek satırda bile bu istisnayı kullanma.
  let firstOrder: number | undefined;
  return rules.some(p => {
    if (!p || !Array.isArray(p.orderTypes) || !Array.isArray(p.weekdays)) return true;
    if (p.active === false || (p.orderTypes.length && !p.orderTypes.includes(orderType))) return false;
    if (p.usageLimit != null && p.used != null && Number.isSafeInteger(p.used) && p.used >= p.usageLimit) return false;
    if (p.endsAt && lines.length) {
      const end = Date.parse(p.endsAt);
      // Cihaz beş dakika önde olsa bile aktarım anının bitişi geçtiği kesin olmalı.
      // Saat güvenliyse sunucunun bitişten sonraki bir satırı geri çekebileceği
      // en erken an da bitişten sonradır. Eski ürünler için ilk siparişi ayrıca denetle.
      if (Number.isFinite(end) && end < now - CLOCK_SKEW_MS) {
        firstOrder ??= lines.reduce((min, line) => {
          const at = line.orderedAt ? Date.parse(line.orderedAt) : NaN;
          // Sınır dışı bir siparişin hesap saati şimdiye çekilebilir. Bu saat
          // tek başına satışın kampanya bittikten sonra yapıldığını kanıtlamaz.
          const original = line.createdAt == null ? at : Date.parse(line.createdAt);
          return !line.incomplete && Number.isFinite(at) && at <= now && Number.isFinite(original) && original <= now
            ? Math.min(min, at, original) : -Infinity;
        }, Infinity);
        if (firstOrder > end) {
          if (p.scope === 'LINE') return false;
          const evaluatedAt = promotionsAt ? Date.parse(promotionsAt) : NaN;
          if (p.scope === 'TICKET' && evaluatedAt > end && evaluatedAt <= now) return false;
        }
      }
    }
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

type OperationTime = { cmd?: { type: string } | null; createdAt?: string };

export function promotionOpening(base: Ticket) {
  return (base.offline && base.clientOpenedAt) || base.openedAt;
}

// Sunucunun offlineCommandAt sınırları yalnız bekleyen işlemler içindir.
// Sunucudan gelen siparişi ve tekrar gönderilecek özgün saati değiştirme.
export function promotionClock(base: Ticket, firstPaymentAt?: string) {
  // Tahsil edilmiş fiş 12 saat sonra açılırsa siparişi tekrar yaşlandırma.
  // Ödeme anı yalnız süre sınırını dondurur, kampanya saati değildir.
  const paidAt = firstPaymentAt ? Date.parse(firstPaymentAt) : NaN;
  const now = Number.isFinite(paidAt) ? paidAt : Date.now();
  const earliest = Math.max(now - 12 * 60 * 60_000, (Date.parse(promotionOpening(base)) || 0) - CLOCK_SKEW_MS);
  return (raw?: string) => {
    if (!raw) return raw;
    const at = Date.parse(raw);
    return at < earliest || at > now ? new Date(now).toISOString() : raw;
  };
}

// Başka kasadan geç gelen bir komut, adisyonun kampanya saatini geri alamaz.
// İlk ödeme fiyatları dondurur. Ödeme ve eşitleme anı bu hesaba girmez.
export function promotionTime(base: Ticket, ops: readonly OperationTime[], clock: ReturnType<typeof promotionClock>): string | null {
  let last = base.promotionsAt ?? null;
  if (base.paidTotal || base.pendingTotal) return last;
  let ms = last === null ? -Infinity : Date.parse(last);
  for (const { cmd, createdAt } of ops) {
    if (!cmd) continue;
    if (cmd.type === 'PAY') break;
    const time = clock(createdAt);
    if (!time) return null;
    const at = Date.parse(time);
    if (!Number.isFinite(at)) return null;
    if (at > ms) { ms = at; last = time; }
  }
  return last;
}

function timedRule(p: AutoRule) {
  return !!(p.startsAt || p.endsAt || p.dailyStart || p.dailyEnd ||
    p.weekdays?.length || (Array.isArray(p.schedule) && p.schedule.length));
}

export function hasTimedPromotions(pricing?: PriceRules | null) {
  const rules = pricing?.autoPromotions?.items;
  return Array.isArray(rules) && rules.some(p => p && timedRule(p));
}

type Evaluation = { valid: boolean; result?: PromoResult };

// Hesap değişmemişse son sunucu değerleri korunur. Kurallar boş bir liste olarak
// geldiyse kampanya yoktur. Alanın gelmemesi ise eski sunucu ya da eksik veri.
export function evaluateAutomatic(base: Ticket, rows: Product[], items: ReadonlyMap<string, SaleItem>,
  pricing: PriceRules | null | undefined, promotionsAt: string | null): Evaluation {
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
    const timed = hasTimedPromotions(pricing);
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
    if (timed && !promotionsAt) return { valid: false };
    const now = new Date(promotionsAt ?? 0);
    if (!Number.isFinite(+now)) return { valid: false };
    const lines = rows.map(l => {
      const item = l.menuItemId ? items.get(l.menuItemId) : null;
      const gross = l.displayTotal ?? l.total;
      if (gross == null || !Number.isSafeInteger(gross) || gross < 0 || !Number.isFinite(l.quantity) || l.quantity <= 0 ||
        (categorized && l.menuItemId && (!item || item.categoryId === undefined))) throw Error();
      const orderedAt = l.orderedAt ?? l.createdAt;
      const at = orderedAt ? new Date(orderedAt) : now;
      if (timed && (!orderedAt || !Number.isFinite(+at))) throw Error();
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
