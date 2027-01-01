import { foreignPrice, localPrice, rateAt, withRate } from './foreign-list';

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

describe('listenin son kurları', () => {
  const at = (h: number) => new Date(Date.UTC(2027, 0, 1) + h * 3_600_000);
  const from = (h: number) => at(h).toISOString();
  it('aynı kur yeniden yazılmaz; bir günden önce biten düşer, o gün geçerli olan kalır', () => {
    const one = withRate([], 50, at(0))!;
    expect(withRate(one, 50, at(5))).toBeNull();
    const two = withRate(one, 51, at(30))!;
    expect(two).toEqual([{ rate: 50, from: from(0) }, { rate: 51, from: from(30) }]);
    expect(withRate(two, 52, at(53))).toHaveLength(3);
    expect(withRate(two, 52, at(55))).toEqual([{ rate: 51, from: from(30) }, { rate: 52, from: from(55) }]);
  });
  it('geçmişi boş listede çıkan kur da saklanır: ilk değişiklikten önce gösterilen fiyat bulunur', () => {
    const past = withRate([], 51, at(30), 50)!;
    expect(rateAt(past, at(29), at(31))).toBe(50);
    expect(rateAt(past, at(30), at(31))).toBe(51);
    expect(rateAt(past, at(29), at(55))).toBeNull();
    expect(withRate([], 50, at(0), 50)).toHaveLength(1);
  });
  it('verilen andaki kuru bulur; bilinmeyen ya da bir günden önce biten kur yoktur', () => {
    const past = [{ rate: 50, from: from(0) }, { rate: 51, from: from(30) }];
    expect(rateAt(past, at(10), at(31))).toBe(50);
    expect(rateAt(past, at(30), at(31))).toBe(51);
    expect(rateAt(past, at(10), at(55))).toBeNull();
    expect(rateAt(past, at(-1), at(31))).toBeNull();
    expect(rateAt([], at(1), at(2))).toBeNull();
  });
});
