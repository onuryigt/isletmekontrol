import { applyPromotions, type PromoContext, type PromoLine, type PromotionDef } from '../promotions';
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
  it('daha yüksek sınırdaki kampanya onun yerine geçip az veriyorsa tutar söylenmez, hiç vermiyorsa teklif edilmez', () => {
    const near = promo({ name: 'yakın', minSubtotal: 25000, effectValue: 2000, priority: 1 });
    const cart = [line(23000)];
    expect(offer([near, promo({ name: 'uzak', minSubtotal: 30000, effectType: 'AMOUNT', effectValue: 2500, priority: 2 })], cart)).toEqual({ missing: 2000 });
    expect(offer([near, promo({ name: 'uzak', minSubtotal: 30000, effectValue: 3000, priority: 2 })], cart)).toEqual({ missing: 2000, gain: 4600 });
    const now = promo({ name: 'şimdi', effectValue: 1500 });
    expect(offer([now, { ...near, priority: 5 }, promo({ name: 'uzak', minSubtotal: 30000, effectType: 'AMOUNT', effectValue: 2500, priority: 9 })], cart)).toBeNull();
    // Yeni ürünle devreye girecek, adisyona uygulanan kampanya.
    expect(offer([near, promo({ name: 'tatlı', itemIds: ['tatlı'], effectType: 'AMOUNT', effectValue: 500, priority: 9 })], cart)).toEqual({ missing: 2000 });
    // Başka şubenin kampanyası tutarı gizletmez.
    expect(offer([near, promo({ name: 'öteki', branchIds: ['c'], itemIds: ['tatlı'], effectType: 'FREE_ITEM', priority: 9 })], cart)).toEqual({ missing: 2000, gain: 4600 });
  });
  it('rastgele kampanya karışımında söylenen tutar her zaman tutar', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const pick = <T,>(xs: T[]) => xs[rnd(xs.length)];
    const total = (list: PromotionDef[], cart: PromoLine[]) => { const r = applyPromotions(list, cart, ctx); return [...r.lines.values()].reduce((n, l) => n + l.amount, r.ticket.amount); };
    let told = 0;
    const broken: unknown[] = [];
    for (let i = 0; i < 6000; i++) {
      const list = Array.from({ length: 1 + rnd(4) }, (_, n) => promo({
        id: 'p' + n, name: 'p' + n, priority: rnd(4), stackable: rnd(2) === 1, scope: pick(['TICKET', 'LINE']), effectType: pick(['PERCENT', 'PERCENT', 'AMOUNT', 'FIXED_PRICE']), effectValue: pick([500, 1000, 2000, 2500]),
        minSubtotal: pick([null, 20000, 25000, 30000, 40000]), itemIds: pick([[], [], ['a'], ['b'], ['c']]), triggerItemIds: pick([[], [], [], ['c']]),
      }));
      const cart = [line(5000 + rnd(15) * 1000, 'a'), line(4000 + rnd(8) * 1000, 'b')].slice(0, 1 + rnd(2));
      const tip = offer(list, cart);
      if (!tip) continue;
      const before = total(list, cart);
      for (const extra of [0, 1000, 5000, 12000, 30000]) {
        const added = [...cart, { ...line(tip.missing + extra, pick(['c', 'd', 'b'])), id: 'yeni' }];
        if (tip.gain) { told++; if (total(list, added) - before < tip.gain) broken.push({ list, cart, tip, added, got: total(list, added) - before }); }
      }
    }
    expect(told).toBeGreaterThan(1000);
    expect(broken.slice(0, 1)).toEqual([]);
  });
});
