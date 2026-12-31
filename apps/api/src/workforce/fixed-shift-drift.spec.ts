import { driftOf, punchesOf, stillOpen, weekFact, type WeekFact } from './fixed-shift-drift';

const d = (hm: string, day = '2027-03-02') => new Date(`${day}T${hm}:00Z`);
const span = (a: string, b: string) => ({ startsAt: d(a), endsAt: d(b) });
const nine = { startMinute: 540, endMinute: 1020 };
const w = (start: number | null, end: number | null = 0, kind: WeekFact['kind'] = 'WORKED'): WeekFact => ({ day: '2027-03-02', start, end, kind });
const gone = w(null, null, 'ABSENT');

describe('sabit program ile gerçeğin farkı', () => {
  it('tekrar eden kaymayı çeyrek saate yuvarlayıp önerir', () => {
    expect(driftOf(nine, [w(38, 25), w(44, 31), w(50, 28)])).toEqual({ kind: 'HOURS', weeks: 3, offWeeks: 3, suggest: { startMinute: 585, endMinute: 1050, dayShift: 0 } });
    expect(driftOf(nine, [w(-60), w(-55), w(0), w(-65), w(-62)])).toEqual({ kind: 'HOURS', weeks: 5, offWeeks: 4, suggest: { startMinute: 480, endMinute: 1020, dayShift: 0 } });
  });

  it('az hafta, küçük fark, karışık yön ve düzelmiş son hafta söylenmez', () => {
    expect(driftOf(nine, [w(60), w(60)])).toBeNull();
    expect(driftOf(nine, [w(12), w(14), w(10)])).toBeNull();
    expect(driftOf(nine, [w(60), w(-60), w(60), w(-60)])).toBeNull();
    expect(driftOf(nine, [w(60), w(60), w(60), w(60), w(2)])).toBeNull();
  });

  it('unutulan çıkış yalnız başlangıcı kanıtlar', () => {
    expect(driftOf(nine, [w(45, null), w(45, null), w(45, 60)])?.suggest).toEqual({ startMinute: 585, endMinute: 1020, dayShift: 0 });
  });

  it('gelinmeyen gün saatten ayrı söylenir; bir kez gelmek alışkanlığı bozar', () => {
    expect(driftOf(nine, [w(0), gone, gone, gone])).toEqual({ kind: 'ABSENT', weeks: 4, offWeeks: 3, suggest: null });
    expect(driftOf(nine, [gone, gone, gone, w(0)])).toBeNull();
    expect(driftOf(nine, [])).toBeNull();
  });

  it('gece yarısını aşan programda saatler doğru sarar; anlamsız uzunluk önerilmez', () => {
    expect(driftOf({ startMinute: 1080, endMinute: 0 }, [w(0, 60), w(0, 65), w(0, 55)])?.suggest).toEqual({ startMinute: 1080, endMinute: 60, dayShift: 0 });
    expect(driftOf(nine, [w(450), w(450), w(450)])).toBeNull();
  });

  it('kayıt en çok düştüğü vardiyaya sayılır; parçalı kayıtta ilk giriş son çıkış alınır', () => {
    const day = span('09:00', '17:00');
    const evening = span('17:30', '22:00');
    const p = (a: string, b: string | null) => ({ in: d(a), out: b ? d(b) : null });
    expect(punchesOf(day, [evening], [p('09:40', '13:00'), p('13:30', '17:35'), p('17:40', '22:00')])).toMatchObject({ in: d('09:40'), out: d('17:35') });
    expect(punchesOf(day, [evening], [p('17:40', '22:00')])).toBeNull();
    expect(punchesOf(span('09:00', '12:00'), [], [p('13:00', '18:00')])).toMatchObject(p('13:00', '18:00'));
    expect(punchesOf(day, [], [p('09:10', null)])).toMatchObject(p('09:10', null));
  });

  it('giriş çıkış yapmayan kişide değişmemiş vardiya kanıt değildir; elle değişen kanıttır', () => {
    const plan = span('09:00', '17:00');
    expect(weekFact('x', plan, plan, null, false)).toEqual({ day: 'x', kind: 'KEPT', start: 0, end: 0 });
    expect(weekFact('x', plan, plan, null, true).kind).toBe('ABSENT');
    expect(weekFact('x', plan, null, null, false).kind).toBe('ABSENT');
    expect(weekFact('x', plan, span('10:00', '18:00'), null, false)).toEqual({ day: 'x', kind: 'MOVED', start: 60, end: 60 });
    expect(weekFact('x', plan, span('10:00', '18:00'), { in: d('09:05'), out: d('17:00') }, true)).toEqual({ day: 'x', kind: 'WORKED', start: 5, end: 0 });
  });

  it('bölünmüş günde arada çıkmayan kişinin tek kaydı iki vardiyaya da uyar; gerçek kayma yine görünür', () => {
    const [am, pm] = [span('09:00', '13:00'), span('14:00', '20:00')];
    const whole = { in: d('09:05'), out: d('20:10') };
    expect(punchesOf(am, [pm], [whole])).toEqual({ in: d('09:05'), out: d('13:00'), raw: whole });
    expect(punchesOf(pm, [am], [whole])).toEqual({ in: d('14:00'), out: d('20:10'), raw: whole });
    // Yalnız sabah çalışan, akşam vardiyasına gelmemiştir.
    expect(punchesOf(pm, [am], [{ in: d('09:00'), out: d('14:20') }])).toBeNull();
    expect(stillOpen(pm, [{ in: d('09:00'), out: null }])).toBe(true);
    expect(stillOpen(pm, [{ in: d('09:00'), out: d('13:00') }])).toBe(false);
  });

  it('kayıtsız ve değişmemiş hafta sıklığa girer: eski üç silme alışkanlık değildir', () => {
    const kept = w(0, 0, 'KEPT');
    expect(driftOf(nine, [gone, kept, kept, gone, kept, gone])).toBeNull();
    // Giriş çıkışa sonradan başlayanın eski haftaları saatini gizlemez.
    expect(driftOf(nine, [kept, kept, kept, w(60, 60), w(60, 60), w(60, 60)])).toMatchObject({ kind: 'HOURS', weeks: 3 });
  });

  it('başlangıç gece yarısını aşarsa hafta günü de kayar', () => {
    const eight = 8 * 60;
    expect(driftOf({ startMinute: 0, endMinute: eight }, [w(-30, 0), w(-30, 0), w(-30, 0)])?.suggest).toEqual({ startMinute: 1410, endMinute: eight, dayShift: -1 });
    expect(driftOf({ startMinute: 1410, endMinute: eight }, [w(30, 0), w(30, 0), w(30, 0)])?.suggest).toEqual({ startMinute: 0, endMinute: eight, dayShift: 1 });
  });
});
