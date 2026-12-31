import { priceChangeId } from '../pos/price-change-id';
import { priceAtStart, priceForOldMargin, priceForOldProfit } from './stock-price-rises';

describe('priceForOldProfit', () => {
  it('KDV düşünce istenen neti bırakan en düşük fiyattır', () => {
    expect(priceForOldProfit(12_000, 1000, 100)).toBe(13_200); // tam katsa fazladan yuvarlanmaz
    expect(priceForOldProfit(12_001, 1000, 100)).toBe(13_300);
    expect(priceForOldProfit(3189, 1000, 1)).toBe(3508);
    expect(priceForOldProfit(5000, 0, 1)).toBe(5000);
  });
});

describe('priceForOldMargin', () => {
  it('marjı çok yüksek üründe de bugünkü fiyatın altına inmez', () => {
    expect(priceForOldMargin(3500, 114, 121, 100)).toBe(3800); // 37,15
    expect(priceForOldMargin(3500, 114, 121, 1)).toBe(3715);
    expect(priceForOldMargin(10_000, 2000, 3000, 100)).toBe(15_000); // tam katsa fazladan yuvarlanmaz
    expect(priceForOldMargin(3500, 0, 121, 100)).toBeNull();
  });
});

describe('priceAtStart', () => {
  const c = (branchId: string, oldPrice: number, newPrice: number) => ({ branchId, externalId: `pos:u:${branchId}:1`, oldPrice, newPrice });
  it('dönem başındaki fiyatı ilk değişiklikten okur, şubenin ayrı fiyatını karıştırmaz', () => {
    expect(priceAtStart([], 100)).toBe(100);
    expect(priceAtStart([c('a', 80, 90), c('a', 90, 100)], 100)).toBe(80);
    expect(priceAtStart([c('b', 50, 70), c('a', 90, 100)], 100)).toBe(90);
    // Yalnız ayrı fiyatlı şube değişmiş: merkez fiyatı aynıdır.
    expect(priceAtStart([c('b', 50, 70)], 100)).toBe(100);
    // Şubenin 150 liralık kendi fiyatı kaldırıldı ya da adisyonda fiyat elle değişti: merkez hep 100'dü.
    expect(priceAtStart([{ ...c('b', 150, 100), externalId: priceChangeId('u', 'b', 1, true) }, { ...c('a', 220, 100), externalId: 'pos-line:x:1' }], 100)).toBe(100);
  });
});
