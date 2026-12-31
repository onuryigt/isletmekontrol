import { coverageDrops, PlannedShift } from './leave-impact';
import type { StaffingRuleLike } from './planning-rules';

const TZ = 'Europe/Istanbul';
const at = (day: string, h: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + (h - 3) * 3_600_000);
const shift = (id: string, who: string, day: string, from: number, to: number): PlannedShift => ({ id, membershipId: who, startsAt: at(day, from), endsAt: at(day, to) });
const rule = (over: Partial<StaffingRuleLike>): StaffingRuleLike => ({ id: 'r', weekday: null, startMinute: 720, endMinute: 900, minPeople: 2, maxPeople: null, mode: 'WARN', ...over });
const base = { firstDay: '2027-01-05', lastDay: '2027-01-05', timeZone: TZ, now: at('2027-01-01', 0) };

describe('coverageDrops', () => {
  const shifts = [shift('a', 'ali', '2027-01-05', 10, 18), shift('b', 'can', '2027-01-05', 10, 18)];

  it('kişi çıkınca kuralın altına inilen saati öncesi ve sonrasıyla verir', () => {
    expect(coverageDrops({ ...base, rules: [rule({})], shifts, removedIds: ['a'] })).toEqual([{ day: '2027-01-05', start: '12:00', end: '15:00', required: 2, before: 2, after: 1 }]);
  });

  it('yeten kadro, vardiyanın dokunmadığı saat, başka gün ve en çok kuralı yazılmaz', () => {
    const third = [...shifts, shift('c', 'ece', '2027-01-05', 10, 18)];
    expect(coverageDrops({ ...base, rules: [rule({})], shifts: third, removedIds: ['a'] })).toEqual([]);
    expect(coverageDrops({ ...base, rules: [rule({ startMinute: 1140, endMinute: 1200 })], shifts, removedIds: ['a'] })).toEqual([]);
    expect(coverageDrops({ ...base, rules: [rule({ weekday: 3 }), rule({ minPeople: 0, maxPeople: 1 })], shifts, removedIds: ['a'] })).toEqual([]);
    expect(coverageDrops({ ...base, rules: [rule({})], shifts, removedIds: [] })).toEqual([]);
  });

  it('izinden önce de eksik olan yer, izin eksiği büyütmüyorsa izne yazılmaz', () => {
    // 14-15 arasında zaten kimse yok: en az sayı izinle değişmez.
    const short = [shift('a', 'ali', '2027-01-05', 12, 14), shift('b', 'can', '2027-01-05', 12, 14)];
    expect(coverageDrops({ ...base, rules: [rule({})], shifts: short, removedIds: ['a'] })).toEqual([]);
  });

  it('gece yarısını geçen kural bir önceki günden sayılır; geçmiş saat gösterilmez', () => {
    const night = [shift('a', 'ali', '2027-01-04', 22, 27), shift('b', 'can', '2027-01-04', 22, 27)];
    const rules = [rule({ startMinute: 1380, endMinute: 1560 })];
    expect(coverageDrops({ ...base, rules, shifts: night, removedIds: ['a'] })).toEqual([{ day: '2027-01-04', start: '23:00', end: '02:00', required: 2, before: 2, after: 1 }]);
    expect(coverageDrops({ ...base, now: at('2027-01-06', 0), rules: [rule({})], shifts, removedIds: ['a'] })).toEqual([]);
  });
});
