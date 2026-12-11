import { bucketKey, buckets, defaultRange, weekStart } from './buckets';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

describe('rapor dönemleri', () => {
  it('hafta pazartesi başlar', () => {
    expect(iso(weekStart(day('2026-12-13')))).toBe('2026-12-07'); // pazar
    expect(iso(weekStart(day('2026-12-07')))).toBe('2026-12-07'); // pazartesi
    expect(bucketKey('2026-12-10', 'week')).toBe('2026-12-07');
    expect(bucketKey('2026-12-10', 'month')).toBe('2026-12');
  });

  it('haftalar aralığın kenarında kırpılır', () => {
    const b = buckets(day('2026-12-02'), day('2026-12-16'), 'week');
    expect(b.map((x) => [x.key, x.from, x.to])).toEqual([
      ['2026-11-30', '2026-12-02', '2026-12-06'],
      ['2026-12-07', '2026-12-07', '2026-12-13'],
      ['2026-12-14', '2026-12-14', '2026-12-16'],
    ]);
  });

  it('aylar Türkçe adla, yıl geçişi dahil', () => {
    const b = buckets(day('2026-11-15'), day('2027-01-10'), 'month');
    expect(b.map((x) => [x.key, x.from, x.to])).toEqual([
      ['2026-11', '2026-11-15', '2026-11-30'],
      ['2026-12', '2026-12-01', '2026-12-31'],
      ['2027-01', '2027-01-01', '2027-01-10'],
    ]);
    expect(b[1].label).toBe('Aralık 2026');
  });

  it('varsayılan aralık: son 8 hafta ya da son 3 ay', () => {
    const today = day('2026-12-11');
    expect(defaultRange(today, 'week')).toEqual({ from: '2026-10-19', to: '2026-12-11' });
    expect(buckets(day('2026-10-19'), today, 'week')).toHaveLength(8);
    expect(defaultRange(today, 'month')).toEqual({ from: '2026-10-01', to: '2026-12-11' });
    expect(defaultRange(day('2027-02-01'), 'month')).toEqual({ from: '2026-12-01', to: '2027-02-01' });
  });
});
