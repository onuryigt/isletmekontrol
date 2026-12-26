import { priceOf } from './pricing';
import { distributeRefund, equalShares, itemShares, lineShare } from './split';
import { paymentSums } from './payments';
import { activeAt, applyPromotions, PromoLine, PromotionDef } from './promotions';

const TZ = 'Europe/Istanbul';
/** İstanbul saatiyle (UTC+3) 14 Aralık 2026 Pazartesi. */
const at = (hhmm: string, day = 14) => new Date(`2026-12-${String(day).padStart(2, '0')}T${hhmm}:00+03:00`);

const promo = (p: Partial<PromotionDef>): PromotionDef => ({
  id: p.name ?? 'p',
  name: 'p',
  active: true,
  priority: 0,
  stackable: false,
  itemIds: [],
  categoryIds: [],
  triggerItemIds: [],
  triggerCategoryIds: [],
  triggerQty: 1,
  minSubtotal: null,
  orderTypes: [],
  branchIds: [],
  requireCustomer: false,
  startsAt: null,
  endsAt: null,
  weekdays: [],
  dailyStart: null,
  dailyEnd: null,
  effectType: 'PERCENT',
  effectValue: 1000,
  buyQty: null,
  payQty: null,
  scope: 'LINE',
  ...p,
});
const line = (id: string, unit: number, quantity = 1, extra: Partial<PromoLine> = {}): PromoLine => ({ id, menuItemId: id, categoryId: 'icecek', quantity, unitGross: unit, gross: unit * quantity, at: at('18:00'), excluded: false, ...extra });
const ctx = { now: at('18:00'), timezone: TZ, orderType: 'DINE_IN', branchId: 'b1', hasCustomer: false };

describe('POS-4 promosyon motoru', () => {
  it('happy hour 17:00–19:00: dışında verilen kalem indirim almaz; sipariş anı esastır', () => {
    const hh = promo({ name: 'Happy hour', dailyStart: '17:00', dailyEnd: '19:00', effectValue: 2000 });
    const r = applyPromotions([hh], [line('bira', 10_000, 1, { at: at('18:55') }), line('kola', 5_000, 1, { at: at('19:05') })], { ...ctx, now: at('19:30') });
    expect(r.lines.get('bira')?.amount).toBe(2_000);
    expect(r.lines.has('kola')).toBe(false);
  });

  it('gece yarısını aşan aralık önceki günün programına aittir', () => {
    const p = { startsAt: null, endsAt: null, weekdays: [5], dailyStart: '22:00', dailyEnd: '02:00' };
    expect(activeAt(p, at('23:00', 18), TZ)).toBe(true); // Cuma 23:00
    expect(activeAt(p, at('01:30', 19), TZ)).toBe(true); // Cumartesi 01:30 → Cuma programı
    expect(activeAt(p, at('01:30', 18), TZ)).toBe(false); // Cuma 01:30 → Perşembe programı yok
    expect(activeAt(p, at('03:00', 19), TZ)).toBe(false);
  });

  it('öncelik: birleştirilemeyen ikinci promosyon uygulanmaz ve nedeni yazılır; birleştirilebilirse eklenir', () => {
    const a = promo({ name: 'A', priority: 10, effectValue: 1000 });
    const b = promo({ name: 'B', priority: 5, effectValue: 500 });
    const r = applyPromotions([b, a], [line('x', 10_000)], ctx);
    expect(r.lines.get('x')).toMatchObject({ amount: 1_000, name: 'A' });
    expect(r.notes.find((n) => n.name === 'B')).toMatchObject({ applied: false });
    expect(r.notes.find((n) => n.name === 'B')!.text).toContain('Birleştirilemez');
    const r2 = applyPromotions([{ ...b, stackable: true }, { ...a, stackable: true }], [line('x', 10_000)], ctx);
    expect(r2.lines.get('x')!.amount).toBe(1_000 + 450);
  });

  it('elle indirimli ya da ikram kalem promosyon almaz', () => {
    const r = applyPromotions([promo({ name: 'P' })], [line('x', 10_000, 1, { excluded: true })], ctx);
    expect(r.lines.size).toBe(0);
    expect(r.notes[0].text).toContain('elle indirim');
  });

  it('3 al 2 öde: en ucuz adet bedava; sabit fiyat', () => {
    const r = applyPromotions([promo({ name: '3al2', effectType: 'BUY_X_PAY_Y', buyQty: 3, payQty: 2 })], [line('a', 3_000, 2), line('b', 2_000, 2)], ctx);
    expect(r.lines.get('b')!.amount).toBe(2_000);
    expect(r.lines.has('a')).toBe(false);
    const f = applyPromotions([promo({ name: 'Sabit', effectType: 'FIXED_PRICE', effectValue: 7_500 })], [line('a', 10_000, 2)], ctx);
    expect(f.lines.get('a')!.amount).toBe(5_000);
  });

  it('tetik (Kardo "birincil ürün"), sepet tutarı, sipariş türü, müşteri koşulu', () => {
    const t = promo({ name: 'Burger alana kola', itemIds: ['kola'], triggerItemIds: ['burger'], triggerQty: 1, effectValue: 5000 });
    expect(applyPromotions([t], [line('kola', 4_000)], ctx).lines.size).toBe(0);
    expect(applyPromotions([t], [line('kola', 4_000), line('burger', 20_000)], ctx).lines.get('kola')!.amount).toBe(2_000);
    expect(applyPromotions([promo({ name: 'M', minSubtotal: 50_000 })], [line('a', 10_000)], ctx).notes[0].applied).toBe(false);
    expect(applyPromotions([promo({ name: 'P', orderTypes: ['TAKEAWAY'] })], [line('a', 10_000)], ctx).lines.size).toBe(0);
    expect(applyPromotions([promo({ name: 'C', requireCustomer: true })], [line('a', 10_000)], { ...ctx, hasCustomer: true }).lines.size).toBe(1);
  });

  it('adisyon kapsamlı yüzde indirim kapsamdaki kalemlerin toplamına', () => {
    const r = applyPromotions([promo({ name: 'T', scope: 'TICKET', effectValue: 1000, categoryIds: ['icecek'] })], [line('a', 10_000), line('b', 5_000, 1, { categoryId: 'yemek' })], ctx);
    expect(r.ticket.amount).toBe(1_000);
  });
});

describe('POS-4b ve POS-5 birlikte', () => {
  it('elle kampanya, kupon, tavanlı indirim ve servis sonrası paylar ile iade kuruşu kuruşuna kapanır', () => {
    const manual = promo({ name: 'Elle', applyMode: 'MANUAL', priority: 2, stackable: true });
    const coupon = promo({ name: 'Kupon', applyMode: 'COUPON', scope: 'TICKET', stackable: true });
    const result = applyPromotions([manual, coupon], [line('a', 10_001, 3)], { ...ctx, selectedIds: [manual.id, coupon.id] });
    expect(result.lines.get('a')?.amount).toBe(3000);
    expect(result.ticket.amount).toBe(2700);
    const pricing = priceOf({
      lines: [{ id: 'a', parentLineId: null, quantity: 3, unitPrice: 10_001, taxRateBp: 1000, removedAt: null, promoDiscount: result.lines.get('a')!.amount }],
      promoDiscount: result.ticket.amount, discountType: 'PERCENT', discountValue: 5000, discountMaxAmount: 1001, extraDiscounts: [],
      serviceChargeType: 'PERCENT', serviceChargeValue: 1000,
    });
    expect(pricing).toMatchObject({ subtotal: 30003, promoTotal: 5700, discountTotal: 1001, serviceCharge: 2330, total: 25632 });
    const net = pricing.tops.get('a')!.net;
    const [first] = itemShares([{ id: 'a', quantity: 3, net, paidQuantity: 0, paidAmount: 0 }], [{ lineId: 'a', quantity: 1 }]);
    expect(first.amount).toBe(7767);
    const [second, last] = equalShares(pricing.total - first.amount, 2);
    expect([second, last]).toEqual([8932, 8933]);
    const rows = [first.amount, second, last].map((amount, i) => ({ status: 'SUCCESS', amount, tip: i === 1 ? 211 : 0, change: i === 2 ? 67 : 0 }));
    expect(paymentSums([...rows, { status: 'FAILED', amount: 1000, tip: 100, change: 0 }])).toEqual({ paid: 25632, pending: 0, tip: 211, change: 67 });
    const partial = lineShare(net, 3, 2);
    expect(partial).toBe(15535);
    expect(distributeRefund(partial, rows.map((r, i) => ({ id: String(i), available: r.amount })))).toEqual({
      parts: [{ id: '2', amount: 8933 }, { id: '1', amount: 6602 }], rest: 0,
    });
    expect(pricing.total - partial).toBe(lineShare(net - partial, 1, 1) + pricing.serviceCharge);
  });

  it('kalem ve adisyon tavanı ayrı, kaldırılmış kalem ve alt satırın kuponu hesaba girmez', () => {
    const root = { id: 'a', parentLineId: null, unitPrice: 5000, quantity: 1, removedAt: null, taxRateBp: 1000, promoDiscount: 0, discountType: 'PERCENT', discountValue: 5000, discountMaxAmount: 501 };
    const p = priceOf({
      lines: [root, { ...root, id: 'b', parentLineId: 'a', unitPrice: 101, promoDiscount: 80 }, { ...root, id: 'c', removedAt: at('18:00') }],
      promoDiscount: 0, discountType: 'PERCENT', discountValue: 5000, discountMaxAmount: 701, extraDiscounts: [],
    });
    expect(p).toMatchObject({ lineDiscountTotal: 501, ticketDiscount: 701, promoTotal: 0, total: 3899 });
  });
});
