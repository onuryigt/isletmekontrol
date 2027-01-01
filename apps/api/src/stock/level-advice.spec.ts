import { adviceOf, busiest, longestWait, roundLevel } from './level-advice';

/** Hafta içi 2, cuma ve cumartesi 8, pazar 4. */
const week = [2, 2, 2, 2, 8, 8, 4];
const at = (over: Partial<Parameters<typeof adviceOf>[0]> = {}) => adviceOf({ byWeekday: week, waitDays: 2, critical: 5, max: null, whole: false, ...over });

describe('kullanıma göre kritik seviye', () => {
  it('geliş süresi en yoğun günlere denk gelebilir', () => {
    expect([1, 2, 3, 7, 9].map((n) => busiest(week, n))).toEqual([8, 16, 20, 28, 44]);
  });

  it('az, hiç yok, çok ve yerinde', () => {
    expect(at()).toEqual({ kind: 'LOW', perDay: 4, need: 16, suggested: 20, suggestedMax: null });
    expect(at({ critical: 15.5 })).toBeNull(); // küçük fark
    expect(at({ critical: 60 })).toBeNull(); // üç katını geçmedi
    expect(at({ critical: 85 })?.kind).toBe('HIGH');
    expect(at({ critical: null })?.kind).toBe('MISSING');
    expect(at({ byWeekday: [0, 0, 0, 0, 0, 0, 0] })).toBeNull();
  });

  it('öneri azamiyi geçerse azami de büyür', () => {
    expect(at({ max: 12 })).toMatchObject({ suggested: 20, suggestedMax: 48 });
    expect(at({ max: 20 })?.suggestedMax).toBeNull();
  });

  it('miktar yukarı, okunur sayıya yuvarlanır', () => {
    expect([14.3, 12_340, 0.123, 20, 1].map((n) => roundLevel(n, false))).toEqual([15, 13_000, 0.13, 20, 1]);
    expect([0.2, 3.1, 143].map((n) => roundLevel(n, true))).toEqual([1, 4, 150]);
  });

  it('en uzun geliş süresi: yalnız pazartesi getiren bir hafta bekletir', () => {
    expect(longestWait('2026-12-30', { weekdays: [1], leadDays: 1 }, null)).toBe(7);
    expect(longestWait('2026-12-30', { weekdays: [1], leadDays: 1 }, { timed: 3, late: 3, delayDays: 2, leadDays: 4 })).toBe(9);
    expect(longestWait('2026-12-30', null, { timed: 0, late: 0, delayDays: 0, leadDays: 0 })).toBe(1);
    expect(longestWait('2026-12-30', null, null)).toBeNull();
  });
});
