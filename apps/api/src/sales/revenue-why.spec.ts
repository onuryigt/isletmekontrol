import { reportPeriod } from '../reports/period';
import { splitChange, topChanges, whyRange } from './revenue-why.service';

describe('ciro neden değişti', () => {
  const s = (gross: number, receipts: number, returns = 0) => ({ gross, receipts, returns });

  it('fark fiş sayısı, ortalama ve iadeye kuruşu kuruşuna bölünür', () => {
    // 100 fiş × 200 → 80 fiş × 210: 20 fiş az (ortalama 205), 90 fişte 10 fazla.
    expect(splitChange(s(20_000, 100), s(16_800, 80))).toEqual({ receipts: -4_100, basket: 900, returns: 0 });
    for (const [a, b] of [[s(10_001, 3, 7), s(9_998, 7, 500)], [s(1, 1), s(3, 2)]] as const) {
      const x = splitChange(a, b);
      expect(x.receipts + x.basket + x.returns).toBe(b.gross - b.returns - (a.gross - a.returns));
    }
    expect(splitChange(s(0, 0), s(5_000, 4))).toEqual({ receipts: 5_000, basket: 0, returns: 0 });
  });

  it('en çok değiştiren önce gelir, kalanın toplamı kaybolmaz', () => {
    const row = (key: string, before: number, after: number) => ({ key, name: key, before, after });
    const d = topChanges([row('a', 10, 5), row('b', 0, 50), row('c', 90, 20), row('d', 7, 7), row('e', 3, 1)], 2);
    expect(d.items.map((i) => [i.key, i.diff])).toEqual([['c', -70], ['b', 50]]);
    expect(d.rest).toEqual({ count: 2, diff: -7 });
  });

  it('haftanın aynı günleri 7 günün katı kadar geridedir', () => {
    const now = new Date('2026-12-31T12:00:00Z');
    const p = (from: string, to: string) => reportPeriod(from, to, 'Europe/Istanbul', now);
    expect(whyRange(p('2026-12-30', '2026-12-30'), 'week')).toEqual({ fromDay: '2026-12-23', toDay: '2026-12-23', shift: 7 });
    expect(whyRange(p('2026-12-01', '2026-12-30'), 'week')).toEqual({ fromDay: '2026-10-27', toDay: '2026-11-25', shift: 35 });
    expect(whyRange(p('2026-12-24', '2026-12-30'), 'previous')).toEqual({ fromDay: '2026-12-17', toDay: '2026-12-23', shift: 7 });
    expect(whyRange(p('2026-12-30', '2026-12-30'), 'lastYear')).toEqual({ fromDay: '2025-12-30', toDay: '2025-12-30', shift: 365 });
  });
});
