/**
 * Kesinti neti testlerinin ortak örnekleri: güncel sunucunun `GET /pos/terminal/ops`
 * yanıtı (otomatik kampanyalar ve servis politikası dahil). Yalnız testlerde kullanılır.
 */
import type { OpsPolicy, TerminalOps } from '../../../../lib/posTicketOps';

export type AutoPromo = NonNullable<TerminalOps['autoPromotions']>['items'][number];

/** Servis bedeli ve kampanya tanımlamamış işletme. */
export const NO_SERVICE: OpsPolicy = {
  serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'],
  allowedDiscountRates: [], onlyDefinedDiscounts: false,
};

/** Otomatik servis bedeli; aksi verilmezse yalnız masada. */
export const autoService = (type: OpsPolicy['serviceChargeType'], value: number, orderTypes = ['DINE_IN']): OpsPolicy =>
  ({ ...NO_SERVICE, serviceChargeType: type, serviceChargeValue: value, serviceChargeAuto: true, serviceChargeOrderTypes: orderTypes });

/** Sunucunun `autoPromotions` satırı (`promo-ops.ts`); verilmeyen alanlar koşulsuz %10 kampanyadır. */
export function autoPromo(over: Partial<AutoPromo> = {}): AutoPromo {
  return {
    id: 'k1', name: 'Kampanya', active: true, priority: 0, stackable: false,
    itemIds: [], categoryIds: [], triggerItemIds: [], triggerCategoryIds: [], triggerQty: 1,
    minSubtotal: null, orderTypes: [], branchIds: [], requireCustomer: false,
    startsAt: null, endsAt: null, weekdays: [], dailyStart: null, dailyEnd: null,
    effectType: 'PERCENT', effectValue: 1000, buyQty: null, payQty: null, scope: 'LINE',
    applyMode: 'AUTO', usageLimit: null, conditions: null, schedule: null, used: null,
    ...over,
  };
}

export const autoPromotions = (...items: AutoPromo[]): NonNullable<TerminalOps['autoPromotions']> => ({ timezone: 'Europe/Istanbul', items });

/** Güncel sunucunun yanıtı. Eski sunucu için `autoPromotions: undefined` verin (alan JSON'da hiç olmaz). */
export function terminalOps(over: Partial<TerminalOps> = {}): TerminalOps {
  return {
    reasons: {}, discounts: [], policy: NO_SERVICE, autoPromotions: autoPromotions(), local: {}, rules: [], limit: null,
    can: { treat: true, void: true, cancelTicket: true, reprint: true, waste: true, discount: true, priceOverride: true, priceIncrease: true, moveTable: true, mergeTable: true, moveLines: true, approve: true },
    mergeUndoMinutes: 10, undo: { removeSeconds: 10, removeButtonSeconds: 5, moveMinutes: 10 }, serviceChargeNeedsGuestCount: false,
    ...over,
  };
}
