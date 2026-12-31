import type { PromoContext, PromoLine, PromotionDef } from '../promotions';
import { nextOffer } from './next-offer';

const now = new Date('2026-12-14T12:00:00+03:00');
const promo = (p: Partial<PromotionDef>): PromotionDef => ({
  id: p.name ?? 'p', name: 'p', active: true, priority: 0, stackable: false, itemIds: [], categoryIds: [], triggerItemIds: [], triggerCategoryIds: [], triggerQty: 1,
  minSubtotal: null, orderTypes: [], branchIds: [], requireCustomer: false, startsAt: null, endsAt: null, weekdays: [], dailyStart: null, dailyEnd: null,
  effectType: 'PERCENT', effectValue: 1000, buyQty: null, payQty: null, scope: 'TICKET', ...p,
});
const line = (gross: number, menuItemId = 'kahve', quantity = 1): PromoLine => ({ id: menuItemId, menuItemId, categoryId: null, quantity, unitGross: gross / quantity, gross, at: now, excluded: false });
const ctx: PromoContext = { now, timezone: 'Europe/Istanbul', orderType: 'TAKEAWAY', branchId: 'b', hasCustomer: false };
const offer = (promos: PromotionDef[], lines = [line(16000)], extra: Partial<PromoContext> = {}) => nextOffer(promos, lines, { ...ctx, ...extra });

describe('Sepete ne kadar eklenirse indirim başlar', () => {
  it('eksik tutarı ve en az indirimi söyler: eklenecek ürün kampanyaya girmeyebilir, indirim şimdiki sepetten hesaplanır', () => {
    expect(offer([promo({ minSubtotal: 20000 })])).toEqual({ missing: 4000, gain: 1600 });
    expect(offer([promo({ minSubtotal: 20000, effectType: 'AMOUNT', effectValue: 2500 })])).toEqual({ missing: 4000, gain: 2500 });
  });
  it('sınır tutmuşsa, sınırsızsa ya da sepetin iki katını aşıyorsa söylemez', () => {
    expect(offer([promo({ minSubtotal: 16000 })])).toBeNull();
    expect(offer([promo({})])).toBeNull();
    expect(offer([promo({ minSubtotal: 32001 })])).toBeNull();
    expect(offer([promo({ minSubtotal: 32000 })])).toMatchObject({ missing: 16000 });
    expect(offer([promo({ minSubtotal: 20000 })], [])).toBeNull();
  });
  it('en yakın sınır söylenir', () => {
    expect(offer([promo({ name: 'uzak', minSubtotal: 30000, effectValue: 2000, priority: 5 }), promo({ name: 'yakın', minSubtotal: 18000 })])).toEqual({ missing: 2000, gain: 1600 });
  });
  it('başka koşulu tutmayan kampanya söylenmez: şube, sipariş türü, saat, müşteri, kullanım hakkı, elle ya da kuponla seçilen', () => {
    const near = { minSubtotal: 20000 };
    for (const p of [{ branchIds: ['c'] }, { orderTypes: ['DINE_IN'] }, { dailyStart: '18:00', dailyEnd: '20:00' }, { requireCustomer: true }, { memberIds: ['m'] }, { applyMode: 'COUPON' }, { applyMode: 'MANUAL' }, { active: false }, { itemIds: ['pasta'] }]) {
      expect(offer([promo({ ...near, ...p })])).toBeNull();
    }
    expect(offer([promo({ ...near, id: 'dolu', usageLimit: 3 })], undefined, { usage: new Map([['dolu', 3]]) })).toBeNull();
    expect(offer([promo({ ...near, memberIds: ['m'] })], undefined, { hasCustomer: true, memberId: 'm' })).toMatchObject({ missing: 4000 });
  });
  it('şimdiki indirimden iyi olmayan kampanya söylenmez, iyiyse yalnız fazlası yazılır', () => {
    const now10 = promo({ name: 'şimdi', effectValue: 1000 });
    expect(offer([{ ...now10, priority: 9 }, promo({ name: 'sonra', minSubtotal: 20000, effectValue: 500 })])).toBeNull();
    expect(offer([now10, promo({ name: 'sonra', minSubtotal: 20000, effectValue: 2500, priority: 9 })])).toEqual({ missing: 4000, gain: 2400 });
  });
  it('eklenen ürün indirimi küçültebiliyorsa tutar söylenmez, yalnız eksik söylenir', () => {
    const cart = [line(16000, 'kahve', 2)];
    expect(offer([promo({ minSubtotal: 20000, effectType: 'FREE_ITEM', scope: 'LINE' })], cart)).toEqual({ missing: 4000 });
    expect(offer([promo({ minSubtotal: 20000 }), promo({ name: '2 al 1 öde', effectType: 'BUY_X_PAY_Y', buyQty: 2, payQty: 1, scope: 'LINE', itemIds: ['çay'] })], cart)).toEqual({ missing: 4000 });
  });
  it('gizli kampanyanın sınırı duyurulmaz; şu an uyguladığı indirim hesaba girer', () => {
    const hidden = promo({ name: 'gizli', minSubtotal: 20000 });
    expect(nextOffer([hidden], [line(16000)], ctx, new Set(['gizli']))).toBeNull();
    const on = promo({ name: 'gizli', minSubtotal: 10000, effectValue: 1000 });
    expect(nextOffer([on, promo({ name: 'açık', minSubtotal: 20000, effectValue: 2500, priority: 9 })], [line(16000)], ctx, new Set(['gizli']))).toEqual({ missing: 4000, gain: 2400 });
  });
});
