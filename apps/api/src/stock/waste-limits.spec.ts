import { wasteLimitOf } from './waste-limits';

const day = (i: number) => `2026-12-${String(i).padStart(2, '0')}`;
const revenue = (n: number, net = 100_000) => new Map(Array.from({ length: n }, (_, i) => [day(i + 1), net]));
const w = (d: number, productId: string, cost: number | null) => ({ day: day(d), productId, cost });

describe('zayi sınırı', () => {
  it('cironun sınırını aşan tutarı ve en çok atılan üç ürünü bulur', () => {
    const r = wasteLimitOf([w(1, 'a', 20_000), w(2, 'b', 30_000), w(3, 'a', 15_000), w(4, 'c', 1000), w(5, 'd', 500), w(6, 'e', null)], revenue(20), 20);
    expect(r).toMatchObject({ days: 20, cost: 66_500, unpriced: 1, revenue: 2_000_000, ratio: 3.33, allowed: 40_000, over: true });
    expect(r.products).toEqual([{ productId: 'a', cost: 35_000 }, { productId: 'b', cost: 30_000 }, { productId: 'c', cost: 1000 }]);
  });
  it('tam sınırda aşmış sayılmaz; sınır yoksa yalnız oran', () => {
    expect(wasteLimitOf([w(1, 'a', 40_000)], revenue(20), 20)).toMatchObject({ over: false, products: [] });
    expect(wasteLimitOf([w(1, 'a', 90_000)], revenue(20), null)).toMatchObject({ ratio: 4.5, allowed: null, over: false });
  });
  it('cirosu olmayan günün zayisi sayılmaz; az günde oran yok', () => {
    expect(wasteLimitOf([w(1, 'a', 10_000), w(25, 'a', 90_000)], revenue(20), 20)).toMatchObject({ cost: 10_000, over: false });
    expect(wasteLimitOf([w(1, 'a', 90_000)], revenue(13), 20)).toMatchObject({ days: 13, ratio: null, allowed: null, over: false });
    expect(wasteLimitOf([], new Map(), 20)).toMatchObject({ ratio: null, over: false });
  });
});
