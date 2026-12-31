import { delaysOf, type Trip } from './delivery-delays';

const T0 = Date.parse('2027-03-01T10:00:00Z');
/** Aşama süreleri dakika: onay, mutfak, kurye bekleme, yol. */
const trip = (steps: [number, number, number, number], hour = 13, zone: string | null = 'Yakın'): Trip => {
  const at = steps.reduce<number[]>((out, m) => [...out, out.at(-1)! + m * 60_000], [T0]).map((n) => new Date(n));
  return { created: at[0], accepted: at[1], ready: at[2], left: at[3], done: at[4], hour, zone };
};
const usual = (n: number) => Array.from({ length: n }, () => trip([1, 12, 2, 15]));

describe('paketler nerede bekliyor', () => {
  it('uzun süren dörtte birde fazladan süreyi aşamasına yazar', () => {
    const r = delaysOf([...usual(24), ...Array.from({ length: 8 }, () => trip([1, 14, 22, 16], 19, 'Uzak'))]);
    expect(r).toMatchObject({ packages: 32, skipped: 0, usual: 30, slow: { count: 8, minutes: 53, from: 53 }, main: 'WAIT' });
    expect(r.stages).toEqual([
      { key: 'ACCEPT', usual: 1, slow: 1 }, { key: 'KITCHEN', usual: 12, slow: 14 }, { key: 'WAIT', usual: 2, slow: 22 }, { key: 'ROAD', usual: 15, slow: 16 }]);
    expect(r.hours).toEqual({ from: 19, to: 20, count: 8 });
    expect(r.zone).toEqual({ name: 'Uzak', count: 8 });
  });

  it('paketler azsa ya da fark küçükse neden söylemez', () => {
    expect(delaysOf(usual(19))).toMatchObject({ packages: 19, slow: null, main: null, hours: null, zone: null });
    expect(delaysOf([...usual(24), ...Array.from({ length: 8 }, () => trip([1, 14, 5, 17]))])).toMatchObject({ slow: { count: 8 }, main: null, hours: null, zone: null });
  });

  it('gecikme her saate ve bölgeye yayılmışsa yer göstermez', () => {
    const r = delaysOf([...usual(24), ...Array.from({ length: 8 }, () => trip([1, 40, 2, 15]))]);
    expect(r).toMatchObject({ main: 'KITCHEN', hours: null, zone: null });
  });

  it('unutulup saatler sonra basılan tek adım gecikme sayılmaz', () => {
    for (const late of [[1, 12, 2, 720], [1, 720, 2, 15], [1, 12, 720, 15]] as [number, number, number, number][])
      expect(delaysOf([...usual(40), trip(late)])).toMatchObject({ packages: 41, slow: { minutes: 30 }, main: null, hours: null, zone: null });
  });

  it('gece yarısını aşan yoğunluğu bulur', () => {
    const r = delaysOf([...usual(24), ...Array.from({ length: 8 }, (_, i) => trip([1, 12, 2, 50], i % 2 ? 23 : 0))]);
    expect(r).toMatchObject({ main: 'ROAD', hours: { from: 23, to: 1, count: 8 } });
  });

  it('adımı eksik ya da sırası bozuk paket hesaba girmez, kaç tane olduğu yazar', () => {
    const broken = { ...trip([1, 1, 1, 1]), ready: null };
    const back = { ...trip([1, 10, 1, 1]), left: new Date(T0) };
    expect(delaysOf([...usual(20), broken, back])).toMatchObject({ packages: 20, skipped: 2 });
  });
});
