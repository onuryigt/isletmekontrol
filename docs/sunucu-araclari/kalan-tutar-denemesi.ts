import { applyPromotions, type PromoLine, type PromotionDef } from '../promotions';
import { nextOffer } from './next-offer';
let seed = 7; const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const now = new Date('2026-12-14T12:00:00+03:00');
const items: [string, string, number][] = [['cay', 'icecek', 2000], ['kahve', 'icecek', 8000], ['su', 'icecek', 1000], ['tost', 'yemek', 9000], ['burger', 'yemek', 25000], ['kek', 'tatli', 7000]];
const line = (n: number): PromoLine => { const [id, c, p] = pick(items); const q = 1 + Math.floor(rnd() * 2); return { id: id + n, menuItemId: id, categoryId: c, quantity: q, unitGross: p, gross: p * q, at: now, excluded: false }; };
const promo = (i: number, types: string[]): PromotionDef => { const scoped = rnd() < 0.4, e = pick(types); return { id: 'p' + i, name: 'p' + i, active: true, priority: Math.floor(rnd() * 3), stackable: rnd() < 0.4, itemIds: scoped && rnd() < 0.5 ? [pick(items)[0]] : [], categoryIds: scoped ? [pick(items)[1]] : [], triggerItemIds: rnd() < 0.1 ? [pick(items)[0]] : [], triggerCategoryIds: [], triggerQty: 1, minSubtotal: rnd() < 0.6 ? 5000 * (1 + Math.floor(rnd() * 12)) : null, orderTypes: [], branchIds: [], requireCustomer: false, startsAt: null, endsAt: null, weekdays: [], dailyStart: null, dailyEnd: null, effectType: e, effectValue: e === 'PERCENT' ? pick([500, 1000, 2000]) : pick([1000, 2500, 5000]), buyQty: 2, payQty: 1, scope: e === 'FIXED_PRICE' || e.startsWith('BUY') || e === 'FREE_ITEM' ? 'LINE' : pick(['TICKET', 'TICKET', 'LINE']) } as PromotionDef; };
const disc = (p: PromotionDef[], l: PromoLine[]) => { const r = applyPromotions(p, l, ctx); return [...r.lines.values()].reduce((n, x) => n + x.amount, r.ticket.amount); };
const ctx = { now, timezone: 'Europe/Istanbul', orderType: 'TAKEAWAY', branchId: 'b', hasCustomer: false };
it('ZZ', () => {
  for (const [ad, count, types] of [['tek kampanya', 1, ['PERCENT', 'AMOUNT']], ['iki', 2, ['PERCENT', 'AMOUNT']], ['iki+sabit', 2, ['PERCENT', 'AMOUNT', 'FIXED_PRICE']], ['basamak', 3, ['PERCENT']], ['ürün+sepet', 2, ['PERCENT', 'AMOUNT']], ['üç', 3, ['PERCENT', 'AMOUNT']], ['hepsi', 3, ['PERCENT', 'AMOUNT', 'BUY_X_PAY_Y', 'FREE_ITEM']]] as [string, number, string[]][]) {
    let hint = 0, withGain = 0, less = 0, none = 0, exact = 0; const ex: string[] = [];
    for (let k = 0; k < 40000; k++) {
      const ps = Array.from({ length: count }, (_, i) => promo(i, types)); if (ad.startsWith('basamak')) ps.forEach((p, i) => { Object.assign(p, { itemIds: [], categoryIds: [], triggerItemIds: [], scope: 'TICKET', stackable: false, priority: i, minSubtotal: [15000, 25000, 40000][i], effectType: 'PERCENT', effectValue: [500, 1000, 1500][i] }); }); if (ad.startsWith('ürün')) { Object.assign(ps[0], { itemIds: [], categoryIds: [], triggerItemIds: [], scope: 'TICKET', minSubtotal: 20000 }); Object.assign(ps[1], { scope: 'LINE', minSubtotal: null, itemIds: [pick(items)[0]], categoryIds: [] }); } const cart = Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, i) => line(i));
      const o = nextOffer(ps, cart, ctx); if (!o) continue; hint++; if (o.gain) withGain++;
      const more: PromoLine[] = []; let add = 0; while (add < o.missing) { const l = line(10 + more.length); more.push(l); add += l.gross; }
      const got = disc(ps, [...cart, ...more]) - disc(ps, cart);
      if (got <= 0) none++; if (o.gain && got < o.gain) { less++; if (add - o.missing < 1) exact++; if (ex.length < 3) ex.push(JSON.stringify({ o, got, cart: cart.map((l) => l.menuItemId + 'x' + l.quantity), more: more.map((l) => l.menuItemId + 'x' + l.quantity), ps: ps.map((p) => [p.priority, p.stackable ? 'birleşir' : 'tek', p.effectType, p.effectValue, p.scope, 'min', p.minSubtotal, ...p.itemIds, ...p.categoryIds, 'tetik', ...p.triggerItemIds].join(' ')) })); }
    }
    console.log('ZZ', ad, { hint, withGain, less, none }, '\nZZ ' + ex.join('\nZZ '));
  }
});
