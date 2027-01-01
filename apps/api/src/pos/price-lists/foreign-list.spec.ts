import { foreignPrice, localPrice } from './foreign-list';

describe('dövizli liste fiyatı', () => {
  it('kurla çarpar, kata yuvarlar', () => {
    expect(localPrice(150, 51.37, 1)).toBe(7_706);
    expect(localPrice(150, 51.37, 500)).toBe(7_500);
    // Kuruşa yuvarlanıp bir daha yuvarlanmaz: 828,4967 TL, 829 değil 828 olur.
    expect(localPrice(1_700, 48.7351, 100)).toBe(82_800);
    expect(localPrice(1_000_000_000, 51.37, 1)).toBe(51_370_000_000);
  });
  it('sıfır sıfır kalır, ucuz ürün bedava olmaz, eksi boy farkı eksi kalır', () => {
    expect(localPrice(0, 50, 500)).toBe(0);
    expect(localPrice(1, 50, 1_000)).toBe(1_000);
    expect(localPrice(-150, 51.37, 500)).toBe(-7_500);
    expect(foreignPrice(10, 50)).toBe(1);
    expect(foreignPrice(-3_000, 50)).toBe(-60);
    expect(foreignPrice(0, 50)).toBe(0);
  });
});
