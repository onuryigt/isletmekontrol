import { costOnDay } from './cost-on-day';
import { averageHistory, type PricedDay } from './daily-costs';
import { dec } from './stock';

const day = (d: number, opening: number, quantity: number, value: number): PricedDay => ({ day: `2026-01-0${d}`, opening: dec(opening), quantity: dec(quantity), value: dec(value) });
const costs = (...days: PricedDay[]) => averageHistory('p', days).map((h) => h.unitCost);

describe('ağırlıklı ortalama', () => {
  it('10 kg 100 TL stok + 10 kg 200 TL alış = 150 TL/kg', () => {
    expect(costs(day(1, 0, 10, 100_000), day(2, 10, 10, 200_000))).toEqual([10_000, 15_000]);
  });

  it('kullanılan mal ortalamayı değiştirmez, kalan miktarla tartılır', () => {
    // 10 kg 100 TL, 5 kg kullanıldı, 5 kg 160 TL alındı.
    expect(costs(day(1, 0, 10, 100_000), day(3, 5, 5, 80_000))).toEqual([10_000, 13_000]);
  });

  it('gün başı stok eksi ya da sıfırsa yalnız yeni alışın fiyatı geçerlidir', () => {
    expect(costs(day(1, 0, 2, 20_000), day(2, -3, 10, 200_000))).toEqual([10_000, 20_000]);
    expect(costs(day(1, 0, 2, 20_000), day(2, 0, 10, 200_000))).toEqual([10_000, 20_000]);
  });

  it('aynı günkü iki alış birlikte tartılır; bütünü iptal edilen gün ortalamayı değiştirmez', () => {
    expect(costs(day(1, 0, 20, 300_000))).toEqual([15_000]);
    expect(costs(day(1, 0, 10, 100_000), day(2, 10, 0, 0), day(3, 10, -1, -10_000))).toEqual([10_000]);
  });

  it('ilk ortalamadan önceki satışta ilk ortalama, sonrakinde o günün ortalaması kullanılır', () => {
    const h = averageHistory('p', [day(2, 0, 10, 100_000), day(4, 10, 10, 200_000)]);
    expect(['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-09'].map((d) => costOnDay(h, d))).toEqual([10_000, 10_000, 10_000, 15_000, 15_000]);
    expect(averageHistory('p', [])).toEqual([]);
  });
});
