import { businessDayOf, dayRange, minutesBetween, startOf } from './time';

describe('rezervasyon saati', () => {
  it('şubenin duvar saati ana çevrilir', () => {
    expect(startOf('2027-03-10', '19:30', 'Europe/Istanbul')!.toISOString()).toBe('2027-03-10T16:30:00.000Z');
    expect(startOf('2027-03-10', '19:30', 'Europe/Berlin')!.toISOString()).toBe('2027-03-10T18:30:00.000Z');
  });

  it('saat ileri alınınca olmayan saat ve bozuk gün kabul edilmez', () => {
    expect(startOf('2027-03-28', '02:30', 'Europe/Berlin')).toBeNull();
    expect(startOf('2027-03-28', '03:30', 'Europe/Berlin')!.toISOString()).toBe('2027-03-28T01:30:00.000Z');
    expect(startOf('2027-10-31', '02:30', 'Europe/Berlin')).not.toBeNull();
    for (const [day, time] of [['2027-02-30', '12:00'], ['2027-13-01', '12:00'], ['2027-02-01', '24:00'], ['x', '12:00']]) expect(startOf(day, time, 'Europe/Berlin')).toBeNull();
  });

  it('gece yarısını geçen şubede 00:30 önceki iş gününe girer', () => {
    const at = startOf('2027-03-11', '00:30', 'Europe/Istanbul')!;
    expect(businessDayOf(at, 'Europe/Istanbul', 240)).toBe('2027-03-10');
    expect(businessDayOf(at, 'Europe/Istanbul')).toBe('2027-03-11');
    const { from, to } = dayRange('2027-03-10', 'Europe/Istanbul', 240);
    expect(at >= from && at < to).toBe(true);
  });

  it('saat değişen iş günü 23 ve 25 saattir', () => {
    const hours = (day: string) => { const r = dayRange(day, 'Europe/Berlin'); return minutesBetween(r.from, r.to) / 60; };
    expect([hours('2027-03-28'), hours('2027-10-31'), hours('2027-06-01')]).toEqual([23, 25, 24]);
  });
});
