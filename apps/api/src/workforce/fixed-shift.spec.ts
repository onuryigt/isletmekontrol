import { dueOccurrences, fixedShiftsOverlap, generatedWeeks, occurrenceIn } from './fixed-shift';

const TZ = 'Europe/Istanbul';
const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const rule = (weekday: number, startMinute: number, endMinute: number, startsOn = '2027-01-01', endsOn: string | null = null) => ({
  id: `${weekday}-${startMinute}`,
  weekday,
  startMinute,
  endMinute,
  startsOn: d(startsOn),
  endsOn: endsOn ? d(endsOn) : null,
});
// 2027-03-01 Pazartesi.
const MON = '2027-03-01';

describe('sabit mesai haftaları', () => {
  it('bu hafta ve sonraki hafta; pazar gecesi İstanbul saatine göre yeni haftadır', () => {
    expect(generatedWeeks(new Date('2027-03-03T10:00:00Z'), TZ)).toEqual([MON, '2027-03-08']);
    expect(generatedWeeks(new Date('2027-03-07T21:30:00Z'), TZ)).toEqual(['2027-03-08', '2027-03-15']);
  });

  it('gece yarısını geçen satır ertesi gün biter; geçerlilik dışındaki gün oluşmaz', () => {
    expect(occurrenceIn(rule(2, 22 * 60, 6 * 60), MON, TZ)).toEqual({ day: '2027-03-02', startsAt: new Date('2027-03-02T19:00:00Z'), endsAt: new Date('2027-03-03T03:00:00Z') });
    expect(occurrenceIn(rule(2, 540, 1020, '2027-03-03'), MON, TZ)).toBeNull();
    expect(occurrenceIn(rule(2, 540, 1020, '2027-01-01', '2027-03-01'), MON, TZ)).toBeNull();
    expect(occurrenceIn(rule(2, 540, 1020, '2027-03-02', '2027-03-02'), MON, TZ)).not.toBeNull();
  });

  it('yaz saatine geçişte duvar saati korunur', () => {
    // Berlin 2027-03-28 Pazar yaz saatine geçer.
    expect(occurrenceIn(rule(6, 540, 1020), '2027-03-22', 'Europe/Berlin')!.startsAt).toEqual(new Date('2027-03-27T08:00:00Z'));
    expect(occurrenceIn(rule(7, 540, 1020), '2027-03-22', 'Europe/Berlin')!.startsAt).toEqual(new Date('2027-03-28T07:00:00Z'));
  });

  it('saati geçen gün ve sonucu yazılmış hafta gelmez; izin nedeniyle atlanan yeniden denenir', () => {
    const r = rule(3, 540, 1020);
    const now = new Date('2027-03-03T06:00:00Z'); // Çarşamba 09:00, tam başlangıç
    const result = (weekStart: string, outcome: string, reasons: string[] = []) => ({ id: 'x', fixedShiftId: r.id, weekStart: d(weekStart), outcome, reasons });
    const weeks = (results: ReturnType<typeof result>[]) => dueOccurrences([r], results, now, () => TZ).map((o) => o.weekStart);
    expect(weeks([])).toEqual(['2027-03-08']);
    expect(weeks([result('2027-03-08', 'CREATED')])).toEqual([]);
    expect(weeks([result('2027-03-08', 'SKIPPED', ['OVERLAP'])])).toEqual([]);
    expect(weeks([result('2027-03-08', 'SKIPPED', ['LEAVE'])])).toEqual(['2027-03-08']);
  });
});

describe('satırların çakışması', () => {
  it('aynı saat, gece taşması ve pazardan pazartesiye taşma çakışır; bitişik satır çakışmaz', () => {
    expect(fixedShiftsOverlap(rule(1, 540, 1020), rule(1, 960, 1200))).toBe(true);
    expect(fixedShiftsOverlap(rule(1, 540, 1020), rule(1, 1020, 1200))).toBe(false);
    expect(fixedShiftsOverlap(rule(1, 540, 1020), rule(2, 540, 1020))).toBe(false);
    expect(fixedShiftsOverlap(rule(1, 1320, 360), rule(2, 300, 600))).toBe(true);
    expect(fixedShiftsOverlap(rule(7, 1320, 360), rule(1, 300, 600))).toBe(true);
    expect(fixedShiftsOverlap(rule(1, 300, 600), rule(7, 1320, 360))).toBe(true);
  });

  it('geçerlilikleri kesişmeyen satırlar çakışmaz', () => {
    expect(fixedShiftsOverlap(rule(1, 540, 1020, '2027-01-01', '2027-02-28'), rule(1, 540, 1020, '2027-03-01'))).toBe(false);
    expect(fixedShiftsOverlap(rule(1, 540, 1020, '2027-01-01', '2027-03-01'), rule(1, 540, 1020, '2027-03-01'))).toBe(true);
  });
});
