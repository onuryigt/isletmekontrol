import { type TipPayment, tipRates } from './tip-rates';

const pay = (amount: number, tip = 0): TipPayment => ({ amount, tip });
const times = (n: number, p: TipPayment) => Array.from({ length: n }, () => p);

describe('bahşiş önerilerinin sonucu', () => {
  it('önerilen oran kuruş kuruş tanınır; gerisi elle yazılmıştır', () => {
    // 99,99'un %10'u 9,99 olur; 10,00 yazan elle yazmıştır.
    expect(tipRates([...times(10, pay(9_999)), ...times(3, pay(9_999, 999)), ...times(2, pay(9_999, 1_000)), pay(20_000, 1_000)], [5, 10, 15])).toEqual({
      offered: 16, tipped: 6, tip: 5_997, base: 69_995, presets: [{ rate: 5, count: 1 }, { rate: 10, count: 3 }, { rate: 15, count: 0 }], typed: 2, add: null, unused: [],
    });
  });

  it('elle sık yazılan oran önerilir; önerilene bir puan yakını, seyreği ve yuvarlak olmayanı yazılmaz', () => {
    const r = (rate: number, n = 12) => tipRates([...times(40, pay(10_000, 1_000)), ...times(n, pay(10_000, rate * 100))], [5, 10, 15])!.add;
    expect(r(20)).toEqual({ rate: 20, count: 12 });
    expect(r(11)).toBeNull();
    expect(r(20, 9)).toBeNull();
    expect(r(20, 4)).toBeNull();
    expect(tipRates([...times(100, pay(10_000, 1_000)), ...times(12, pay(10_000, 2_000))], [10])!.add).toBeNull();
  });

  it('yeterince bahşiş alındıysa hiç seçilmeyen oran yazılır; bahşiş alınabilen ödeme yoksa sonuç yoktur', () => {
    expect(tipRates(times(30, pay(10_000, 1_000)), [5, 10, 15])!.unused).toEqual([5, 15]);
    expect(tipRates(times(29, pay(10_000, 1_000)), [5, 10, 15])!.unused).toEqual([]);
    expect(tipRates([], [5])).toBeNull();
  });
});
