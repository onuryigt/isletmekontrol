import { cashLines, countForeign, foreignValue, sumForeign } from './foreign-cash';

const eur = (foreignAmount: number, tendered: number) => ({ kind: 'CASH', foreignCode: 'EUR', foreignAmount, tendered });

describe('dövizle nakit', () => {
  it('karşılık kuruşa yuvarlanır', () => {
    expect(foreignValue(2_500, 44.25)).toBe(110_625);
    expect(foreignValue(333, 44.255)).toBe(14_737);
    // Yarım kuruş yukarı yuvarlanır; büyük tutarda ondalık çarpım bunu kaçırıyordu.
    expect(foreignValue(546_300, 40.285)).toBe(22_007_696);
    expect(foreignValue(1, 0.499_999)).toBe(0);
    expect(foreignValue(100_000_000, 44.123_456)).toBe(4_412_345_600);
  });
  it('gün içinde kur değişse de tam sayım fark vermez, eksik sayım ortalama kurla düşer', () => {
    const rows = [eur(1_000, 44_000), eur(1_000, 46_000), { kind: 'CASH', tendered: 5_000 }, { kind: 'CARD', tendered: null }];
    expect(countForeign(rows, [{ code: 'EUR', amount: 2_000 }])).toEqual({ value: 90_000, lines: [{ code: 'EUR', expected: 2_000, value: 90_000, counted: 2_000, countedValue: 90_000, diff: 0 }] });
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
  it('gün sonu fişinde döviz kendi satırındadır, nakit yalnız yerel paradır', () => {
    const tl = (v: number) => `${(v / 100).toFixed(2)} TL`;
    const rows = [eur(3_300, 163_000)];
    const full = countForeign(rows, [{ code: 'EUR', amount: 3_300 }]);
    expect(cashLines(50_000 + full.value, full.lines, tl)).toEqual([{ label: 'Nakit', value: '500.00 TL' }, { label: 'Nakit EUR', value: '33.00 = 1630.00 TL' }]);
    const none = countForeign(rows);
    expect(cashLines(50_000 + none.value, none.lines, tl)).toEqual([{ label: 'Nakit', value: '500.00 TL' }, { label: 'Nakit EUR', value: 'sayılmadı' }]);
    expect(cashLines(50_000, undefined, tl)).toEqual([{ label: 'Nakit', value: '500.00 TL' }]);
  });
  it('gün toplamında her kasanın kendi karşılığı toplanır, kurlar farklı olsa da Nakit satırı kaymaz', () => {
    const tl = (v: number) => `${(v / 100).toFixed(2)} TL`;
    // İki kasada da 100,00 TL yerel para; ikincisi başka kurla aldı ve eksik saydı.
    const a = countForeign([eur(1_000, 40_000)], [{ code: 'EUR', amount: 1_000 }]);
    const b = countForeign([eur(3_000, 150_000)], [{ code: 'EUR', amount: 2_000 }]);
    const day = sumForeign([a.lines, b.lines, undefined]);
    expect(day).toEqual([{ code: 'EUR', expected: 4_000, value: 190_000, counted: 3_000, countedValue: 140_000, diff: -1_000 }]);
    expect(cashLines(20_000 + a.value + b.value, day, tl)[0]).toEqual({ label: 'Nakit', value: '200.00 TL' });
    // Karşılığı saklamayan eski sayım satırı da aynı sonucu verir.
    const old = [a.lines, b.lines].map((rows) => rows.map(({ countedValue: _, ...l }) => l));
    expect(sumForeign(old)).toEqual(day);
  });
  it('bir kasa saymadıysa sayılan kısım notla yazılır, fark hesaplanmaz', () => {
    const tl = (v: number) => `${(v / 100).toFixed(2)} TL`;
    const a = countForeign([eur(100, 4_400)], [{ code: 'EUR', amount: 100 }]);
    const none = countForeign([eur(100, 4_500)]);
    const day = sumForeign([a.lines, none.lines]);
    expect(day).toEqual([{ code: 'EUR', expected: 200, value: 8_900, counted: 100, countedValue: 4_400, diff: null, partial: true }]);
    expect(cashLines(10_000 + a.value, day, tl)).toEqual([{ label: 'Nakit', value: '100.00 TL' }, { label: 'Nakit EUR', value: '1.00 = 44.00 TL (bir kasada sayılmadı)' }]);
    expect(sumForeign([none.lines, none.lines])).toEqual([{ code: 'EUR', expected: 200, value: 9_000, counted: null, diff: null }]);
  });
});
