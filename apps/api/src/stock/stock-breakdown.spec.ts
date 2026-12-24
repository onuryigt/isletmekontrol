import { splitWhole } from './stock-breakdown';

describe('tüketimin ürünlere bölünmesi', () => {
  it('parçaların toplamı her zaman bütündür', () => {
    expect(splitWhole(10_000, [1, 1, 1])).toEqual([3334, 3333, 3333]);
    expect(splitWhole(-10_000, [1, 1, 1])).toEqual([-3334, -3333, -3333]);
    expect(splitWhole(5, [0, 2])).toEqual([0, 5]);
    expect(splitWhole(5, [])).toEqual([]);
    for (let n = 1; n < 400; n++) {
      const w = [n % 7, (n * 13) % 11, 0.3, n / 3];
      expect(splitWhole(n * 37, w).reduce((a, b) => a + b, 0)).toBe(n * 37);
    }
  });
});
