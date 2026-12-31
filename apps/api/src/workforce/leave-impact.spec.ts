import { coverageDrops, outsideLeave, PlannedShift, warningKey } from './leave-impact';
import type { ShiftIssue } from './shift-issues';
import type { StaffingRuleLike } from './planning-rules';

const TZ = 'Europe/Istanbul';
const at = (day: string, h: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + (h - 3) * 3_600_000);
const shift = (id: string, who: string, day: string, from: number, to: number): PlannedShift => ({ id, membershipId: who, startsAt: at(day, from), endsAt: at(day, to) });
const rule = (over: Partial<StaffingRuleLike>): StaffingRuleLike => ({ id: 'r', weekday: null, startMinute: 720, endMinute: 900, minPeople: 2, maxPeople: null, mode: 'WARN', ...over });
const base = { timeZone: TZ, now: at('2027-01-01', 0) };

const drops = ({ shifts, removedIds, ...over }: { rules: StaffingRuleLike[]; shifts: PlannedShift[]; removedIds: string[]; now?: Date }) =>
  coverageDrops({ ...base, ...over, before: shifts, after: shifts.filter((s) => !removedIds.includes(s.id)) });

describe('coverageDrops', () => {
  const shifts = [shift('a', 'ali', '2027-01-05', 10, 18), shift('b', 'can', '2027-01-05', 10, 18)];

  it('kişi çıkınca kuralın altına inilen saati öncesi ve sonrasıyla verir', () => {
    expect(drops({ rules: [rule({})], shifts, removedIds: ['a'] })).toEqual([{ day: '2027-01-05', start: '12:00', end: '15:00', required: 2, before: 2, after: 1 }]);
  });

  it('yeten kadro, vardiyanın dokunmadığı saat, başka gün ve en çok kuralı yazılmaz', () => {
    const third = [...shifts, shift('c', 'ece', '2027-01-05', 10, 18)];
    expect(drops({ rules: [rule({})], shifts: third, removedIds: ['a'] })).toEqual([]);
    expect(drops({ rules: [rule({ startMinute: 1140, endMinute: 1200 })], shifts, removedIds: ['a'] })).toEqual([]);
    expect(drops({ rules: [rule({ weekday: 3 }), rule({ minPeople: 0, maxPeople: 1 })], shifts, removedIds: ['a'] })).toEqual([]);
    expect(drops({ rules: [rule({})], shifts, removedIds: [] })).toEqual([]);
  });

  it('izinden önce de aynı sayıda eksik olan saat izne yazılmaz', () => {
    const other = [shift('a', 'ali', '2027-01-05', 8, 12), shift('b', 'can', '2027-01-05', 12, 15)];
    expect(drops({ rules: [rule({})], shifts: other, removedIds: ['a'] })).toEqual([]);
  });

  it('gece yarısını geçen kural bir önceki günden sayılır; geçmiş saat gösterilmez', () => {
    const night = [shift('a', 'ali', '2027-01-04', 22, 27), shift('b', 'can', '2027-01-04', 22, 27)];
    const rules = [rule({ startMinute: 1380, endMinute: 1560 })];
    expect(drops({ rules, shifts: night, removedIds: ['a'] })).toEqual([{ day: '2027-01-04', start: '23:00', end: '02:00', required: 2, before: 2, after: 1 }]);
    expect(drops({ now: at('2027-01-06', 0), rules: [rule({})], shifts, removedIds: ['a'] })).toEqual([]);
  });

  it('gece vardiyasında ertesi günün eksiği de yazılır', () => {
    const night = [shift('a', 'ali', '2027-01-05', 22, 30)];
    expect(drops({ rules: [rule({ startMinute: 120, endMinute: 360, minPeople: 1 })], shifts: night, removedIds: ['a'] })).toEqual([{ day: '2027-01-06', start: '02:00', end: '06:00', required: 1, before: 1, after: 0 }]);
  });

  it('kuralın bir saati önceden eksikse izinle yeni eksilen saat yine yazılır', () => {
    // 14-15 zaten boş; izin 12-14 arasını eksiltir.
    const short = [shift('a', 'ali', '2027-01-05', 10, 14), shift('b', 'can', '2027-01-05', 10, 14)];
    expect(drops({ rules: [rule({})], shifts: short, removedIds: ['a'] })).toEqual([{ day: '2027-01-05', start: '12:00', end: '14:00', required: 2, before: 2, after: 1 }]);
  });

  it('saatlik izinde yalnız izin saatleri eksilir; yerine yazılan kişi saati kapatır', () => {
    const cut = outsideLeave(shifts[0], { from: at('2027-01-05', 13), to: at('2027-01-05', 14) });
    expect(coverageDrops({ ...base, rules: [rule({})], before: shifts, after: [...cut, shifts[1]] })).toEqual([{ day: '2027-01-05', start: '13:00', end: '14:00', required: 2, before: 2, after: 1 }]);
    expect(coverageDrops({ ...base, rules: [rule({})], before: shifts, after: [{ ...shifts[0], membershipId: 'ece' }, shifts[1]] })).toEqual([]);
    expect(outsideLeave(shifts[0], { from: at('2027-01-05', 9), to: at('2027-01-05', 19) })).toEqual([]);
  });
});

describe('warningKey', () => {
  const week = (plannedMinutes: number): ShiftIssue => ({ kind: 'WEEKLY_HOURS', severity: 'WARN', message: 'x', plannedMinutes });
  it('uyarı yoksa boş; toplam değişince değişir, sıradan etkilenmez', () => {
    const a = { shiftId: 's1', membershipId: 'can', issues: [week(3900)] };
    const b = { shiftId: 's2', membershipId: 'can', issues: [week(3900)] };
    expect(warningKey([{ ...a, issues: [] }])).toBeNull();
    expect(warningKey([a, b])).toBe(warningKey([b, a]));
    expect(warningKey([{ ...a, issues: [week(2820)] }, b])).not.toBe(warningKey([a, b]));
  });
});
