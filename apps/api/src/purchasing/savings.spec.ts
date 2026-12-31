import { BoughtLine, savings } from './savings';

const line = (over: Partial<BoughtLine> = {}): BoughtLine => ({ productId: 'un', supplier: 'halk', supplierName: 'Halk', day: '2026-12-20', brand: null, quantity: 10, cost: 1200, ...over });
const none = () => [];

describe('daha ucuza alabilirdiniz', () => {
  it('o gün geçerli teklif ile kıyaslar; tedarikçinin kendi teklifi seçenek değildir', () => {
    const offers = () => [{ supplier: 'halk', supplierName: 'Halk', cost: 500 }, { supplier: 'metro', supplierName: 'Metro', cost: 1000 }];
    expect(savings([line()], [], offers)).toEqual({
      compared: 12_000, saving: 2_000, rest: { count: 0, saving: 0 }, unknownSupplier: 0,
      items: [{ productId: 'un', lines: 1, quantity: 10, paid: 12_000, saving: 2_000, example: { supplierName: 'Halk', day: '2026-12-20', cost: 1200, alternative: { supplier: 'metro', supplierName: 'Metro', cost: 1000, source: 'OFFER', day: '2026-12-20' } } }],
    });
  });

  it('başka tedarikçiye ödenen fiyat yalnız önceki 30 günden, en sonuncusuyla alınır', () => {
    const metro = (day: string, cost: number, brand: string | null = null) => line({ supplier: 'metro', supplierName: 'Metro', day, cost, brand });
    const gap = (h: BoughtLine[], l = line()) => savings([l], h, none).saving;
    expect(gap([metro('2026-12-01', 1000)])).toBe(2_000);
    expect(gap([metro('2026-12-21', 1000)])).toBe(0);
    expect(gap([metro('2026-11-01', 1000)])).toBe(0);
    // Ucuz fiyat eskidi: Metro artık pahalı.
    expect(gap([metro('2026-12-01', 1000), metro('2026-12-10', 1300)])).toBe(0);
    expect(gap([metro('2026-12-01', 1000, 'söke')], line({ brand: 'sinangil' }))).toBe(0);
  });

  it('yüzde birden küçük fark, fiyatsız ve tedarikçisi yazılmamış satır tasarruf sayılmaz', () => {
    const offers = () => [{ supplier: 'metro', supplierName: 'Metro', cost: 1195 }];
    expect(savings([line(), line({ cost: 0 }), line({ supplier: null })], [], offers)).toMatchObject({ compared: 12_000, saving: 0, items: [], unknownSupplier: 1 });
  });

  it('ürünün alışları toplanır, örnek en çok fark eden alıştır', () => {
    const offers = () => [{ supplier: 'metro', supplierName: 'Metro', cost: 1000 }];
    const w = savings([line({ day: '2026-12-02' }), line({ day: '2026-12-09', cost: 1500 }), line({ productId: 'tuz', cost: 1100 })], [], offers);
    expect(w.items.map((r) => [r.productId, r.lines, r.paid, r.saving, r.example.day])).toEqual([['un', 2, 27_000, 7_000, '2026-12-09'], ['tuz', 1, 11_000, 1_000, '2026-12-20']]);
    expect(w).toMatchObject({ compared: 38_000, saving: 8_000 });
  });
});
