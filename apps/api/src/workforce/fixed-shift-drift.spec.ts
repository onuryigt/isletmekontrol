import { driftOf, punchesOf, weekFact, type WeekFact } from './fixed-shift-drift';

const d = (hm: string, day = '2027-03-02') => new Date(`${day}T${hm}:00Z`);
const span = (a: string, b: string) => ({ startsAt: d(a), endsAt: d(b) });
const nine = { startMinute: 540, endMinute: 1020 };
const w = (start: number | null, end: number | null = 0, kind: WeekFact['kind'] = 'WORKED'): WeekFact => ({ day: '2027-03-02', start, end, kind });
const gone = w(null, null, 'ABSENT');

describe('sabit program ile gerçeğin farkı', () => {
  it('tekrar eden kaymayı çeyrek saate yuvarlayıp önerir', () => {
    expect(driftOf(nine, [w(38, 25), w(44, 31), w(50, 28)])).toEqual({ kind: 'HOURS', weeks: 3, offWeeks: 3, suggest: { startMinute: 585, endMinute: 1050 } });
    expect(driftOf(nine, [w(-60), w(-55), w(0), w(-65), w(-62)])).toEqual({ kind: 'HOURS', weeks: 5, offWeeks: 4, suggest: { startMinute: 480, endMinute: 1020 } });
  });

  it('az hafta, küçük fark, karışık yön ve düzelmiş son hafta söylenmez', () => {
    expect(driftOf(nine, [w(60), w(60)])).toBeNull();
    expect(driftOf(nine, [w(12), w(14), w(10)])).toBeNull();
    expect(driftOf(nine, [w(60), w(-60), w(60), w(-60)])).toBeNull();
    expect(driftOf(nine, [w(60), w(60), w(60), w(60), w(2)])).toBeNull();
  });

  it('unutulan çıkış yalnız başlangıcı kanıtlar', () => {
    expect(driftOf(nine, [w(45, null), w(45, null), w(45, 60)])?.suggest).toEqual({ startMinute: 585, endMinute: 1020 });
  });

  it('gelinmeyen gün saatten ayrı söylenir; bir kez gelmek alışkanlığı bozar', () => {
    expect(driftOf(nine, [w(0), gone, gone, gone])).toEqual({ kind: 'ABSENT', weeks: 4, offWeeks: 3, suggest: null });
    expect(driftOf(nine, [gone, gone, gone, w(0)])).toBeNull();
    expect(driftOf(nine, [])).toBeNull();
  });

  it('gece yarısını aşan programda saatler doğru sarar; anlamsız uzunluk önerilmez', () => {
    expect(driftOf({ startMinute: 1080, endMinute: 0 }, [w(0, 60), w(0, 65), w(0, 55)])?.suggest).toEqual({ startMinute: 1080, endMinute: 60 });
    expect(driftOf(nine, [w(450), w(450), w(450)])).toBeNull();
  });

  it('kayıt en çok düştüğü vardiyaya sayılır; parçalı kayıtta ilk giriş son çıkış alınır', () => {
    const day = span('09:00', '17:00');
    const evening = span('17:30', '22:00');
    const p = (a: string, b: string | null) => ({ in: d(a), out: b ? d(b) : null });
    expect(punchesOf(day, [evening], [p('09:40', '13:00'), p('13:30', '17:35'), p('17:40', '22:00')])).toEqual({ in: d('09:40'), out: d('17:35') });
    expect(punchesOf(day, [evening], [p('17:40', '22:00')])).toBeNull();
    expect(punchesOf(span('09:00', '12:00'), [], [p('13:00', '18:00')])).toEqual(p('13:00', '18:00'));
    expect(punchesOf(day, [], [p('09:10', null)])).toEqual(p('09:10', null));
  });

  it('giriş çıkış yapmayan kişide değişmemiş vardiya kanıt değildir; elle değişen kanıttır', () => {
    const plan = span('09:00', '17:00');
    expect(weekFact('x', plan, plan, null, false)).toBeNull();
    expect(weekFact('x', plan, plan, null, true)?.kind).toBe('ABSENT');
    expect(weekFact('x', plan, null, null, false)?.kind).toBe('ABSENT');
    expect(weekFact('x', plan, span('10:00', '18:00'), null, false)).toEqual({ day: 'x', kind: 'MOVED', start: 60, end: 60 });
    expect(weekFact('x', plan, span('10:00', '18:00'), { in: d('09:05'), out: d('17:00') }, true)).toEqual({ day: 'x', kind: 'WORKED', start: 5, end: 0 });
  });
});
