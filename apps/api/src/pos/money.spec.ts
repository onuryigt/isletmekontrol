import { cashSuggestions, changeFor, isValidQuantity, lineTotal, totalsOf, vatOf } from './money';

describe('POS para hesapları', () => {
  it('kalem tutarı adet × fiyat, yarım kuruş yukarı', () => {
    expect(lineTotal(4500, 2)).toBe(9000);
    expect(lineTotal(4500, 1)).toBe(4500);
    expect(lineTotal(1999, 0.5)).toBe(1000); // 999,5 → 1000
    expect(lineTotal(333, 0.333)).toBe(111); // 110,889 → 111
    expect(lineTotal(12_345, 0.25)).toBe(3086); // 3086,25 → 3086
  });

  it('KDV dahil tutardan KDV ayrıştırır', () => {
    expect(vatOf(11_000, 1000)).toBe(1000); // %10: 110 TL'nin 10 TL'si
    expect(vatOf(12_000, 2000)).toBe(2000); // %20
    expect(vatOf(10_100, 100)).toBe(100); // %1
    expect(vatOf(4500, 1000)).toBe(409); // 45 TL → net 40,909 → 40,91 → KDV 4,09
    expect(vatOf(0, 1000)).toBe(0);
    expect(vatOf(5000, 0)).toBe(0);
    expect(vatOf(-11_000, 1000)).toBe(-1000);
  });

  it('KDV her tutar ve oran için 0 ile brüt arasında ve net + KDV = brüt', () => {
    for (const rate of [0, 100, 800, 1000, 1800, 2000]) {
      for (let g = 1; g < 5000; g += 37) {
        const t = vatOf(g, rate);
        expect(t).toBeGreaterThanOrEqual(0);
        expect(t).toBeLessThanOrEqual(g);
        const net = g - t;
        // Net, kesin değerden en çok yarım kuruş sapar.
        expect(Math.abs(net - (g * 10_000) / (10_000 + rate))).toBeLessThanOrEqual(0.5 + 1e-9);
      }
    }
  });

  it('adisyon toplamı ve oran bazında KDV dökümü', () => {
    const t = totalsOf([
      { unitPrice: 4500, quantity: 2, taxRateBp: 1000 },
      { unitPrice: 3000, quantity: 1, taxRateBp: 2000 },
      { unitPrice: 1500, quantity: 1, taxRateBp: 1000 },
    ]);
    expect(t.total).toBe(13_500);
    expect(t.byRate).toEqual([
      { rateBp: 1000, gross: 10_500, tax: vatOf(9000, 1000) + vatOf(1500, 1000) },
      { rateBp: 2000, gross: 3000, tax: 500 },
    ]);
    expect(t.taxTotal).toBe(vatOf(9000, 1000) + vatOf(1500, 1000) + 500);
    expect(totalsOf([])).toEqual({ total: 0, taxTotal: 0, byRate: [] });
  });

  it('para üstü', () => {
    expect(changeFor(13_500, 20_000)).toBe(6500);
    expect(changeFor(13_500, 13_500)).toBe(0);
    expect(changeFor(13_500, 10_000)).toBeNull();
  });

  it('hızlı nakit önerileri tutarı karşılar ve artan sıradadır', () => {
    expect(cashSuggestions(13_500)).toEqual([13_500, 14_000, 15_000, 20_000]);
    expect(cashSuggestions(10_000)).toEqual([10_000, 20_000]);
    for (const due of [1, 499, 4_590, 99_999]) {
      const s = cashSuggestions(due);
      expect(s[0]).toBe(due);
      expect([...s].sort((a, b) => a - b)).toEqual(s);
      expect(s.every((v) => v >= due)).toBe(true);
    }
    expect(cashSuggestions(0)).toEqual([]);
  });

  it('adet doğrulaması', () => {
    expect(isValidQuantity(1)).toBe(true);
    expect(isValidQuantity(0.25)).toBe(true);
    expect(isValidQuantity(1.2345)).toBe(false);
    expect(isValidQuantity(0)).toBe(false);
    expect(isValidQuantity(-1)).toBe(false);
    expect(isValidQuantity(10_000)).toBe(false);
    expect(isValidQuantity('2')).toBe(false);
  });

  // POS-1b: kilogramla satış (tartılı ürün).
  it('kg miktarında satır tutarı en yakın kuruşa yuvarlanır', () => {
    expect(lineTotal(33_333, 0.35)).toBe(11_667); // 116,6655 → 116,67
    expect(lineTotal(33_333, 0.125)).toBe(4_167); // 41,66625 → 41,67
    expect(lineTotal(12_000, 0.001)).toBe(12); // 1 gram
    expect(lineTotal(9_999, 0.005)).toBe(50); // 49,995 → 50 (yarım kuruş yukarı)
    expect(lineTotal(100, 1.234)).toBe(123);
    // Özellik: her kg miktarı için |tutar − fiyat × miktar| ≤ yarım kuruş.
    for (let price = 1; price < 200_000; price += 7_919) {
      for (let g = 1; g <= 9_999; g += 997) {
        const exact = (price * g) / 1000;
        expect(Math.abs(lineTotal(price, g / 1000) - exact)).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it('kuruş olmayan fiyat reddedilir', () => {
    expect(() => lineTotal(10.5, 1)).toThrow();
    expect(() => vatOf(100, 10_001)).toThrow();
  });
});
