import { countForeign, foreignValue, sumForeign } from './foreign-cash';

const eur = (foreignAmount: number, tendered: number) => ({ kind: 'CASH', foreignCode: 'EUR', foreignAmount, tendered });

describe('dövizle nakit', () => {
  it('karşılık kuruşa yuvarlanır', () => {
    expect(foreignValue(2_500, 44.25)).toBe(110_625);
    expect(foreignValue(333, 44.255)).toBe(14_737);
  });
  it('gün içinde kur değişse de tam sayım fark vermez, eksik sayım ortalama kurla düşer', () => {
    const rows = [eur(1_000, 44_000), eur(1_000, 46_000), { kind: 'CASH', tendered: 5_000 }, { kind: 'CARD', tendered: null }];
    expect(countForeign(rows, [{ code: 'EUR', amount: 2_000 }])).toEqual({ value: 90_000, lines: [{ code: 'EUR', expected: 2_000, value: 90_000, counted: 2_000, diff: 0 }] });
    expect(countForeign(rows, [{ code: 'EUR', amount: 1_000 }])).toMatchObject({ value: 45_000, lines: [{ diff: -1_000 }] });
    expect(countForeign(rows)).toMatchObject({ value: 0, lines: [{ counted: null, diff: null }] });
  });
  it('alınmayan döviz sayıma katılmaz; sıfır sayım sorun değildir', () => {
    expect(() => countForeign([], [{ code: 'USD', amount: 100 }])).toThrow();
    // Sıfır yazılmış döviz, ardındaki alınmamış dövizi gizlemez.
    expect(() => countForeign([], [{ code: 'EUR', amount: 0 }, { code: 'USD', amount: 100 }])).toThrow();
    expect(countForeign([], [{ code: 'EUR', amount: 0 }])).toEqual({ lines: [], value: 0 });
    expect(countForeign([], [{ code: 'USD', amount: 0 }])).toEqual({ lines: [], value: 0 });
  });
  it('gün toplamında sayılmamış kasa toplamı eksik bırakır', () => {
    const a = countForeign([eur(100, 4_400)], [{ code: 'EUR', amount: 100 }]).lines;
    expect(sumForeign([a, a, undefined])).toMatchObject([{ expected: 200, value: 8_800, counted: 200, diff: 0 }]);
    expect(sumForeign([a, countForeign([eur(100, 4_400)]).lines])).toMatchObject([{ expected: 200, counted: null, diff: null }]);
  });
});
