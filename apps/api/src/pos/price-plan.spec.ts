import { planPriceChange } from './price-plan';

const line = (id: string, name: string, unitPrice: number, quantity = 1, extra: object = {}) => ({ id, name, kind: 'ITEM', unitPrice, quantity, treat: false, ...extra });

describe('POS-4b: çoklu kalemde fiyat değişikliği planı', () => {
  it('menü, aynı fiyatlı ve ikram kalemleri atlanır; değişenler ve toplam düşüş tek kapı için', () => {
    const p = planPriceChange(
      [
        line('a', 'Kebap', 30_000, 2),
        line('b', 'Menü', 50_000, 1, { kind: 'SET' }),
        line('c', 'Çay', 25_000, 1),
        line('d', 'Ayran', 30_000, 1, { treat: true }),
        line('e', 'Lahmacun', 20_000, 1),
      ],
      25_000,
    );
    expect(p.changes.map((c) => [c.line.id, c.from, c.to, c.drop])).toEqual([
      ['a', 30_000, 25_000, 10_000],
      ['e', 20_000, 25_000, 0],
    ]);
    expect(p.skipped).toEqual([
      { lineId: 'b', name: 'Menü', reason: 'SET', message: 'Menü ürününün fiyatı değiştirilemez.' },
      { lineId: 'c', name: 'Çay', reason: 'SAME_PRICE', message: 'Fiyat zaten aynı.' },
      { lineId: 'd', name: 'Ayran', reason: 'TREAT', message: 'İkram kalemin fiyatı değiştirilemez.' },
    ]);
    expect(p.totalDrop).toBe(10_000);
    // En yüksek düşüş yüzdesi (30.000 → 25.000: %17, yukarı yuvarlanır).
    expect(p.maxPercent).toBe(17);
    expect(p.increase).toBe(true);
  });

  it('yalnız düşüş varsa artış kapısı gerekmez', () => {
    const p = planPriceChange([line('a', 'Kebap', 30_000), line('b', 'Pide', 40_000)], 20_000);
    expect(p.increase).toBe(false);
    expect(p.totalDrop).toBe(30_000);
    expect(p.maxPercent).toBe(50);
  });
});
