import { PastDay, suggestStaffing, tooFewDays, workPerPerson } from './staffing-suggest';

const hours = (f: (h: number) => number) => Array.from({ length: 24 }, (_, h) => f(h));
/** Dört hafta aynı gün: 10–22 açık, planda iki kişi. */
const month = (weekdays: number[], net: (h: number) => number, people: (h: number) => number = (h) => (h >= 10 && h < 22 ? 2 : 0), weeks = 4): PastDay[] =>
  weekdays.flatMap((weekday) => Array.from({ length: weeks }, () => ({ weekday, net: hours(net), people: hours(people) })));
const open = (h: number) => h >= 10 && h < 22;
/** 12–14 yoğun (300), 18–21 orta (200), kalan 75. */
const day = (h: number) => (!open(h) ? 0 : h >= 12 && h < 14 ? 300 : h >= 18 && h < 21 ? 200 : 75);
const rule = (over: object) => ({ id: 'r', weekday: null, startMinute: 0, endMinute: 1440, minPeople: 9, maxPeople: null, mode: 'WARN' as const, ...over });

describe('kadro ihtiyacı önerisi', () => {
  it('ölçü şubenin kendi kişi başı işidir; saat başı ortalama ciro kişi sayısına çevrilir', () => {
    const days = month([5], day);
    // (2×300 + 3×200 + 7×75) / 24 kişi saati
    expect(workPerPerson(days)).toBeCloseTo(71.875);
    expect(suggestStaffing(days, [])).toEqual([
      { weekdays: [5], startMinute: 720, endMinute: 840, minPeople: 4, hourlyNet: 300, plannedPeople: 2 },
      { weekdays: [5], startMinute: 1080, endMinute: 1260, minPeople: 3, hourlyNet: 200, plannedPeople: 2 },
    ]);
  });

  it('üst üste binen ihtiyaç iç içe iki öneri olur, aynı saatler günleri birleştirir', () => {
    const net = (h: number) => (!open(h) ? 0 : h >= 12 && h < 15 ? 300 : h >= 11 && h < 20 ? 150 : 50);
    const list = suggestStaffing(month([1, 2, 6], net), []);
    expect(list.map((s) => [s.weekdays, s.startMinute / 60, s.endMinute / 60, s.minPeople])).toEqual([
      [[1, 2, 6], 11, 20, 2],
      [[1, 2, 6], 12, 15, 4],
    ]);
  });

  it('günler arasında bir saat kayan aralık tek öneridir ve ortak saatleri alır; iki saat kayan ayrıdır', () => {
    const peak = (from: number, to: number) => (h: number) => (!open(h) ? 0 : h >= from && h < to ? 300 : 75);
    const list = suggestStaffing([...month([1], peak(12, 16)), ...month([2], peak(13, 16)), ...month([3], peak(12, 17)), ...month([4], peak(15, 19))], []);
    expect(list.map((s) => [s.weekdays, s.startMinute / 60, s.endMinute / 60])).toEqual([
      [[1, 2, 3], 13, 16],
      [[4], 15, 19],
    ]);
  });

  it('tek saatlik artış, az örnek ve plansız dönem öneri üretmez', () => {
    const spike = (h: number) => (!open(h) ? 0 : h === 13 ? 500 : 60);
    expect(suggestStaffing(month([3], spike), [])).toEqual([]);
    expect(suggestStaffing(month([3], day, undefined, 2), [])).toEqual([]);
    expect(suggestStaffing(month([3], day, () => 0), [])).toEqual([]);
    expect(suggestStaffing([], [])).toEqual([]);
  });

  it('eklenen öneri aynı günlere yeniden önerilmez', () => {
    const peak = (from: number, to: number) => (h: number) => (!open(h) ? 0 : h >= from && h < to ? 300 : 75);
    const days = [...month([1], peak(12, 16)), ...month([2], peak(13, 16)), ...month([3], peak(12, 17))];
    const [added] = suggestStaffing(days, []);
    expect(suggestStaffing(days, added.weekdays.map((weekday) => rule({ weekday, startMinute: added.startMinute, endMinute: added.endMinute, minPeople: added.minPeople })))).toEqual([]);
  });

  it('planı yazılmamış hafta plandaki ortalamayı düşürmez; az günlü şube ayrılır', () => {
    const half = [...month([5], day), ...month([5], day, () => 0)];
    expect(suggestStaffing(half, []).map((s) => s.plannedPeople)).toEqual([2, 2]);
    // Aynı öneride planı hiç yazılmamış gün, planlı günün ortalamasını düşürmez.
    expect(suggestStaffing([...month([5], day), ...month([6], day, () => 0)], []).map((s) => [s.weekdays, s.plannedPeople])).toEqual([[[5, 6], 2], [[5, 6], 2]]);
    expect([tooFewDays(month([1, 2, 3], day, undefined, 2)), tooFewDays([...month([1], day, undefined, 2), ...month([2], day, undefined, 3)]), tooFewDays([])]).toEqual([true, false, true]);
  });

  it('yürürlükteki kuralın karşıladığı gün ve saat yeniden önerilmez', () => {
    const days = month([5, 6], day);
    const list = suggestStaffing(days, [rule({ weekday: 5, startMinute: 660, endMinute: 900, minPeople: 4 }), rule({ startMinute: 1080, endMinute: 1260, minPeople: 2 })]);
    expect(list.map((s) => [s.weekdays, s.startMinute / 60, s.minPeople])).toEqual([
      [[5, 6], 18, 3],
      [[6], 12, 4],
    ]);
  });
});
