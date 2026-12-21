import { describe, expect, it } from 'vitest';

import { chartable, chartSeries, parseTrNumber } from './ai';

type Cell = string | number;
/** Çizilen ölçüler: başlık → değerler. */
const drawn = (columns: string[], rows: Cell[][]) =>
  Object.fromEntries(chartSeries({ columns, rows }).map((s) => [s.data.column, s.data.points.map((p) => p.value)]));
const shown = (columns: string[], rows: Cell[][]) =>
  Object.fromEntries(chartSeries({ columns, rows }).map((s) => [s.data.column, s.display]));

describe('Yanıt grafiğinde ölçü seçimi', () => {
  it('tutar, miktar ve marjı ayrı ölçü yapar, yazımı ve birimi olduğu gibi korur', () => {
    const columns = ['Ürün', 'Net miktar', 'Satır tutarı', 'Marj'];
    const rows = [['Simit', 12, '1.200,50 TL', '%12,5'], ['Çay', 3.5, '-80,00 TL', '-%3'], ['Su', 0, '0,00 TL', '%0']];
    expect(drawn(columns, rows)).toEqual({ 'Net miktar': [12, 3.5, 0], 'Satır tutarı': [1200.5, -80, 0], Marj: [12.5, -3, 0] });
    expect(shown(columns, rows)).toEqual({
      'Net miktar': ['12', '3.5', '0'], 'Satır tutarı': ['1.200,50 TL', '-80,00 TL', '0,00 TL'], Marj: ['%12,5', '-%3', '%0'],
    });
    // Tek ölçü isteyen eski çağıran ilk ölçüyü alır.
    expect(chartable({ columns, rows })?.column).toBe('Net miktar');
  });

  it('ortak birimi yalnız miktara ekler, ciroya kilogram yazmaz', () => {
    expect(shown(['Ürün', 'Miktar', 'Birim', 'Ciro'], [['Et', '1,5', 'kg', '900 ₺'], ['Peynir', '2', 'kg', '-80 ₺']])).toEqual({
      Miktar: ['1,5 kg', '2 kg'], Ciro: ['900 ₺', '-80 ₺'],
    });
  });

  it('kilogram ile adedi aynı eksene koymaz, cirosu çizilebilir kalır', () => {
    expect(drawn(['Ürün', 'Miktar', 'Birim', 'Ciro'], [['Et', '1,5', 'kg', '900 ₺'], ['Su', '2', 'adet', '80 ₺']])).toEqual({ Ciro: [900, 80] });
    expect(drawn(['Ürün', 'Kalan', 'Ciro'], [['Et', '1,5 kg', '900 ₺'], ['Su', '2 adet', '80 ₺']])).toEqual({ Ciro: [900, 80] });
  });

  it('para, kilogram ve yüzdeyi karıştıran tek sütunu tablo olarak bırakır', () => {
    expect(drawn(['Kalem', 'Değer'], [['Ciro', '1.200 ₺'], ['Miktar', '3 kg'], ['Marj', '%12']])).toEqual({});
    expect(drawn(['Şube', 'Net ciro'], [['Merkez', '1.200,00 TL'], ['Havalimanı', '300,00 EUR']])).toEqual({});
  });

  it('ayrı sütundaki farklı para birimlerini aynı eksene koymaz, ortak olanı tutara ekler', () => {
    const columns = ['Şube', 'Ciro', 'Para birimi'];
    expect(drawn(columns, [['Merkez', '1200', 'TRY'], ['Havalimanı', '300', 'EUR']])).toEqual({});
    expect(shown(columns, [['Merkez', '1200', 'TRY'], ['Havalimanı', '-300', 'TRY']])).toEqual({ Ciro: ['1200 TRY', '-300 TRY'] });
  });

  it('başlıktaki birimle çelişen hücreyi çizmez', () => {
    expect(drawn(['Ürün', 'Miktar (kg)', 'Ciro (₺)'], [['Et', '2 adet', '900'], ['Su', '3 adet', '0']])).toEqual({ 'Ciro (₺)': [900, 0] });
  });

  it('eksik değerli ölçüyü sıfır saymaz', () => {
    expect(drawn(['Şube', 'Net ciro', 'Fiş'], [['Merkez', '1.200,00 TL', 4], ['Kadıköy', '—', 0]])).toEqual({ Fiş: [4, 0] });
  });

  it('sıra ve sipariş numarasını ölçü yapmaz, etikete ürün adını yazar', () => {
    const [only, ...rest] = chartSeries({ columns: ['Sıra', 'Ürün', 'Sipariş no', 'Adet'], rows: [[1, 'Simit', 869001, 7], [2, 'Çay', 869002, 9]] });
    expect(rest).toEqual([]);
    expect(only!.data).toEqual({ column: 'Adet', points: [{ label: 'Simit', value: 7 }, { label: 'Çay', value: 9 }] });
  });

  it('ilk on iki satırı çizer ama birimi bütün satırlarda arar', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ['Ürün ' + (i + 1), i + ' kg']);
    expect(drawn(['Ürün', 'Kalan'], [...rows, ['Ürün 13', '99 kg']]).Kalan).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(drawn(['Ürün', 'Kalan'], [...rows, ['Ürün 13', '99 adet']])).toEqual({});
  });
});

describe('Yanıt grafiğinde sayı okuma', () => {
  it.each<[string, number]>([
    ['-1.234,50 TL', -1234.5], ['-₺1.234,50', -1234.5], ['₺-5', -5], ['−5 ₺', -5], ['-%3,2', -3.2], ['%-3,2', -3.2], ['+20%', 20],
    ['0,00 TL', 0], ['%0', 0], ['0,500 kg', 0.5], ['1.234 ₺', 1234], ['1,234.50 USD', 1234.5],
  ])('%s değerini işaretiyle okur', (text, value) => expect(parseTrNumber(text)).toBe(value));

  it.each(['1.234', '1.234 kg', '1,234', '12 porsiyon', '5 ₺ TL', '-₺-5', '12.03.2026', '—'])('%s belirsiz ya da sayı değildir', (text) => {
    expect(parseTrNumber(text)).toBeNull();
  });
});
