import { StockValueInput, stockValueWhy } from './stock-value-why';

const KG = { id: 'kg', name: 'Kilogram', abbreviation: 'kg' } as StockValueInput['unit'];
const p = (over: Partial<StockValueInput>): StockValueInput => ({ productId: 'a', productName: 'Un', unit: KG, displayUnit: null, quantity: 0, cost: 1000, costBefore: 1000, moved: [], ...over });
const sum = (w: ReturnType<typeof stockValueWhy>) => w.effects.reduce((a, e) => a + e.effect, 0);

describe('stok değeri neden değişti', () => {
  it('miktarı bugünkü fiyatla, zammı başta eldeki malla çarpar; toplam farka eşittir', () => {
    // 10 kg × 10 TL → 20 kg alındı, 5 satıldı, 1 zayi → 24 kg × 15 TL.
    const w = stockValueWhy([p({ quantity: 24, cost: 1500, moved: [{ type: 'PURCHASE', quantity: 20 }, { type: 'SALE', quantity: -6 }, { type: 'SALE_REVERSAL', quantity: 1 }, { type: 'WASTE', quantity: -1 }] })]);
    expect(w).toMatchObject({ before: 10_000, after: 36_000, diff: 26_000 });
    expect(Object.fromEntries(w.effects.map((e) => [e.key, e.effect]))).toEqual({ purchase: 30_000, sale: -7_500, waste: -1_500, price: 5_000 });
    expect(w.products.items[0]).toMatchObject({ cause: 'purchase', before: { quantity: 10, value: 10_000 }, after: { quantity: 24, value: 36_000 } });
  });

  it('kapsam içindeki transfer sıfırlanır; elde malı kalmayan ürün de anlatılır', () => {
    const w = stockValueWhy([p({ quantity: 0, moved: [{ type: 'TRANSFER_OUT', quantity: -4 }, { type: 'TRANSFER_IN', quantity: 4 }, { type: 'SALE', quantity: -3 }] })]);
    expect(w.effects).toEqual([{ key: 'sale', effect: -3000, products: 1 }]);
  });

  it('fiyatı bir uçta bilinmeyen ürün zam ya da alış gibi gösterilmez; hiç fiyatı olmayan sayılır', () => {
    const w = stockValueWhy([
      p({ quantity: 5, costBefore: null }),
      p({ productId: 'b', quantity: 7, cost: null, costBefore: null }),
      // Başta elde mal yoktu: eski fiyatın bilinmemesi alışı gizlemez.
      p({ productId: 'c', quantity: 2, costBefore: null, moved: [{ type: 'PURCHASE', quantity: 2 }] }),
    ]);
    expect(w.effects).toEqual([{ key: 'purchase', effect: 2000, products: 1 }, { key: 'costGap', effect: 5000, products: 1 }]);
    expect(w).toMatchObject({ unpriced: 1, diff: 7000 });
  });

  it('kuruş kesirleri dağılımı bozmaz; altıncıdan sonraki ürünler toplanır', () => {
    const w = stockValueWhy(Array.from({ length: 9 }, (_, i) => p({ productId: `${i}`, quantity: 1.3333 + i, cost: 33.3333, costBefore: 22.2222, moved: [{ type: 'PURCHASE', quantity: 0.7777 }, { type: 'SALE', quantity: -0.3331 }] })));
    expect(sum(w)).toBe(w.diff);
    expect(w.products.items).toHaveLength(6);
    expect(w.products.items.reduce((a, r) => a + r.diff, 0) + w.products.rest.diff).toBe(w.diff);
  });
});
