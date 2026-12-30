import { latestBusinessDay } from './business-day';

const branch = (over: object = {}) => ({ archivedAt: null, timezone: null, dayCutoffHour: null, salesTarget: null, business: { timezone: 'Europe/Istanbul', archivedAt: null }, ...over });
const tx = (rows: object[]) => ({ branch: { findMany: async () => rows } }) as never;
/** İstanbul'da 2 Ocak 01.30. */
const night = new Date('2027-01-01T22:30:00Z');

describe('süren iş günü', () => {
  it('gece yarısından sonra kapanan şubede dünü, ötekinde takvim gününü verir', async () => {
    expect(await latestBusinessDay(tx([branch({ dayCutoffHour: 4 })]), ['a'], night)).toBe('2027-01-01');
    expect(await latestBusinessDay(tx([branch({ salesTarget: { openHour: 18, closeHour: 3 } })]), ['a'], night)).toBe('2027-01-01');
    expect(await latestBusinessDay(tx([branch()]), ['a'], night)).toBe('2027-01-02');
    expect(await latestBusinessDay(tx([branch({ dayCutoffHour: 4 })]), ['a'], new Date('2027-01-02T01:00:00Z'))).toBe('2027-01-02');
  });

  it('birden çok şubede en ilerisini alır; arşivdeki şube günü belirlemez', async () => {
    expect(await latestBusinessDay(tx([branch({ dayCutoffHour: 4 }), branch()]), ['a', 'b'], night)).toBe('2027-01-02');
    expect(await latestBusinessDay(tx([branch({ dayCutoffHour: 4 }), branch({ archivedAt: new Date() })]), ['a', 'b'], night)).toBe('2027-01-01');
    expect(await latestBusinessDay(tx([]), [], night)).toBeNull();
  });
});
