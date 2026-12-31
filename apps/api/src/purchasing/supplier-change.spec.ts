import type { ScoreOrder } from './purchasing';
import { changesOf, productProblems, type ProductLine } from './supplier-change';

const order = (late: boolean, over: Partial<ScoreOrder> = {}): ScoreOrder => ({ orderDate: '2026-12-01', expectedDate: '2026-12-03', firstReceipt: late ? '2026-12-06' : '2026-12-03', done: true, lines: [{ ordered: 10, received: 10 }], priceDeviations: [0], ...over });
let n = 0;
const line = (over: Partial<ProductLine> = {}): ProductLine => {
  const id = `o${++n}`;
  return { orderId: id, no: id, orderDate: '2026-12-01', expectedDate: '2026-12-03', done: true, supplierId: 'a', productId: 'sut', ordered: 10, received: 10, rejected: 0, firstReceipt: '2026-12-03', orderPrice: 100, receipts: [{ day: '2026-12-03', quantity: 10, price: 100 }], ...over };
};
const T = '2026-12-31';

describe('önceki döneme göre değişim', () => {
  it('belirgin kötüleşen ölçütleri önce sayar, küçük oynamayı yazmaz', () => {
    const before = [order(false), order(false), order(false), order(true)];
    const now = [order(true, { lines: [{ ordered: 10, received: 10, rejected: 0 }] }), order(true), order(false)];
    const r = changesOf(now, before, 0);
    expect(r.compared).toBe(5);
    expect(r.items.map((i) => [i.measure, i.worse])).toEqual([['ON_TIME', true], ['LEAD', true]]);
  });

  it('dönemlerden birinde üçten az sipariş varsa kıyas yapılmaz', () => {
    expect(changesOf([order(true), order(true), order(true)], [order(false), order(false)], 0)).toEqual({ compared: 0, items: [] });
  });

  it('gelmeyen geciken sipariş varken zamanında teslim iyileşti denmez', () => {
    const [late, good] = [[order(true), order(true), order(true)], [order(false), order(false), order(false)]];
    expect(changesOf(good, late, 0).items.map((i) => i.measure)).toEqual(['ON_TIME', 'LEAD']);
    expect(changesOf(good, late, 1).items).toEqual([]);
  });
});

describe('sorun çıkaran ürünler', () => {
  it('tek seferlik sorunu yazmaz; aynı siparişi iki nedenle bir kez sayar', () => {
    expect(productProblems([line({ firstReceipt: '2026-12-05' }), line()], [], T)).toEqual([]);
    const [p] = productProblems([line({ firstReceipt: '2026-12-05', received: 8 }), line({ rejected: 2 }), line()], [], T);
    expect(p).toMatchObject({ orders: 3, bad: 2, counts: { LATE: 1, SHORT: 1, REJECTED: 1, WAITING: 0, DEARER: 0 }, alternative: null });
    expect(p.cases.find((c) => c.problems.includes('LATE'))).toMatchObject({ daysLate: 2, problems: ['LATE', 'SHORT'] });
  });

  it('günü geçip gelmeyen ürün beklenen sayılır; günü gelmemiş ya da açık siparişin eksiği sorun değildir', () => {
    const open = { done: false, received: 0, firstReceipt: null, receipts: [] };
    const [p] = productProblems([line(open), line(open), line({ ...open, expectedDate: T })], [], T);
    expect(p).toMatchObject({ orders: 3, bad: 2, counts: { WAITING: 2, SHORT: 0 } });
  });

  it('bir kısmı gelen siparişin kalanı da beklenir; geç gelen kısım ayrıca geç sayılmaz', () => {
    const part = { done: false, received: 4, receipts: [] };
    const [p] = productProblems([line(part), line({ ...part, firstReceipt: '2026-12-05' }), line({ ...part, received: 10 })], [], T);
    expect(p).toMatchObject({ orders: 3, bad: 2, counts: { WAITING: 2, LATE: 0, SHORT: 0 } });
    expect(p.cases.every((c) => c.daysLate > 2)).toBe(true);
  });

  it('siparişten pahalı yazılan malın farkını toplar, kuruş yuvarlamasını saymaz', () => {
    const dear = (price: number) => line({ receipts: [{ day: '2026-12-03', quantity: 10, price }] });
    const [p] = productProblems([dear(120), dear(110), dear(100.5)], [], T);
    expect(p).toMatchObject({ bad: 2, counts: { DEARER: 2 }, extraPaid: 300 });
  });

  it('yalnız sorunsuz ve en az iki kez getirmiş tedarikçiyi önerir, fiyat farkını yazar', () => {
    const bad = [line({ received: 5 }), line({ received: 5 })];
    const from = (supplierId: string, price: number, over: Partial<ProductLine> = {}) => line({ supplierId, orderPrice: price, receipts: [{ day: '2026-12-10', quantity: 10, price }], ...over });
    expect(productProblems(bad, [from('b', 105), from('b', 105), from('c', 90), from('d', 80), from('d', 80), from('d', 80, { received: 1 })], T)[0].alternative).toEqual({ supplierId: 'b', orders: 2, pricePct: 5 });
    expect(productProblems(bad, [from('c', 90)], T)[0].alternative).toBeNull();
  });
});
