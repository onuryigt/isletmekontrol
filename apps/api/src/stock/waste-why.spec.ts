import { type WasteWhyRow, wasteWhy } from './waste-why';

const row = (over: Partial<WasteWhyRow>): WasteWhyRow => ({ productId: 'sut', reasonId: 'skt', branchId: 'x', day: '2026-12-01', quantity: 1, cost: 100, count: 1, ...over });

describe('zayi neden değişti', () => {
  it('fark miktar ile fiyata ayrılır; kırılımların toplamı farktır', () => {
    // 10 birim × 100 → 12 birim × 150: 200 miktardan, 600 fiyattan. Yeni ürün bütünüyle miktardır.
    const w = wasteWhy([row({ quantity: 10, cost: 1000 })], [row({ quantity: 12, cost: 1800 }), row({ productId: 'et', reasonId: 'dok', branchId: 'y', day: '2026-12-02', cost: 300 })]);
    expect(w).toMatchObject({ before: { cost: 1000, count: 1 }, after: { cost: 2100, count: 2 }, diff: 1100, priceEffect: 600, quantityEffect: 500 });
    for (const g of [w.products, w.reasons, w.branches]) expect(g.items.reduce((s, i) => s + i.diff, g.rest.diff)).toBe(1100);
    expect(w.products.items[0]).toEqual({ key: 'sut', before: { quantity: 10, cost: 1000, count: 1 }, after: { quantity: 12, cost: 1800, count: 1 }, diff: 800 });
    expect(w.bigDay).toEqual({ day: '2026-12-01', cost: 1800 });
  });
  it('tutarı aynı kalan üründe de miktar ve fiyat etkisi ayrılır; satır listede yer tutmaz', () => {
    // 10 × 100 → 5 × 200: miktar 500 azalttı, fiyat 500 artırdı.
    expect(wasteWhy([row({ quantity: 10, cost: 1000 })], [row({ quantity: 5, cost: 1000 })])).toMatchObject({ diff: 0, priceEffect: 500, quantityEffect: -500, products: { items: [], rest: { count: 0, diff: 0 } } });
  });
  it('fiyatsız kayıt tutara girmez ama sayılır; biten zayi eksi yazılır; uzun liste kısalır', () => {
    const many = Array.from({ length: 8 }, (_, i) => row({ productId: `p${i}`, cost: (i + 1) * 10, day: `2026-12-0${i + 1}` }));
    const w = wasteWhy(many, [row({ cost: null })]);
    expect(w).toMatchObject({ diff: -360, priceEffect: 0, unpriced: { before: 0, after: 1 }, after: { cost: 0, count: 1 }, bigDay: null });
    expect(w.products.items).toHaveLength(6);
    expect(w.products.rest).toEqual({ count: 2, diff: -30 });
  });
});
