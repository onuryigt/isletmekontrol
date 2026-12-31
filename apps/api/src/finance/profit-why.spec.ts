import { profitOf } from './finance';
import { profitEffects, profitWhyRange } from './profit-why';

const side = (over = {}) => ({ revenue: 0, expenses: 0, fixedCosts: 0, staffCost: 0 as number | null, otherPayments: 0, otherCollections: 0, ...over });

describe('kâr neden değişti', () => {
  it('etkilerin toplamı kâr farkıdır; büyük etki önce', () => {
    const before = side({ revenue: 100_000, expenses: 40_000, fixedCosts: 10_000, staffCost: 20_000, otherPayments: 500 });
    const after = side({ revenue: 90_000, expenses: 55_000, fixedCosts: 10_000, staffCost: 18_000, otherCollections: 700 });
    const e = profitEffects(before, after);
    expect(e.reduce((a, x) => a + x.effect, 0)).toBe(profitOf(after).profit - profitOf(before).profit);
    expect(e.map((x) => [x.key, x.effect])).toEqual([['expenses', -15_000], ['revenue', -10_000], ['staffCost', 2_000], ['otherCollections', 700], ['otherPayments', 500], ['fixedCosts', 0]]);
  });

  it('personel maliyeti bir yanda bilinmiyorsa kıyasa girmez', () => {
    expect(profitEffects(side({ revenue: 5, staffCost: null }), side({ revenue: 9, staffCost: 3 })).map((x) => x.key)).toEqual(['revenue']);
  });

  it('ay başından başlayan dönem önceki ayın aynı günleriyle kıyaslanır', () => {
    for (const [from, to, a, b] of [
      ['2026-12-01', '2026-12-21', '2026-11-01', '2026-11-21'], ['2026-12-01', '2026-12-31', '2026-11-01', '2026-11-30'], ['2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31'],
      ['2026-03-01', '2026-03-30', '2026-02-01', '2026-02-28'], ['2026-01-01', '2026-03-31', '2025-10-01', '2025-12-31'], ['2026-01-01', '2026-01-05', '2025-12-01', '2025-12-05'],
    ]) expect([from, to, profitWhyRange(from, to, 'previous')]).toEqual([from, to, { from: a, to: b }]);
  });

  it('öteki dönemler haftanın aynı günlerine, geçen yıl aynı tarihe gider', () => {
    expect(profitWhyRange('2026-12-15', '2026-12-21', 'previous')).toEqual({ from: '2026-12-08', to: '2026-12-14' });
    expect(profitWhyRange('2026-12-12', '2026-12-21', 'previous')).toEqual({ from: '2026-11-28', to: '2026-12-07' });
    expect(profitWhyRange('2028-02-10', '2028-02-29', 'lastYear')).toEqual({ from: '2027-02-10', to: '2027-02-28' });
  });
});
