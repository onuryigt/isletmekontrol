import { clockOf, consecutiveRun, headcountIn, ruleWindow, staffingLabel } from './planning-rules';
import { evaluateShift, weekNotLonger } from './shift-issues';

const at = (day: string, h: number, m = 0) => new Date(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`);
const span = (membershipId: string, day: string, from: number, to: number) => ({ membershipId, startsAt: at(day, from), endsAt: at(day, to) });
const other = (id: string, day: string, from: number, to: number) => ({ id, branchId: 'b', branchName: 'Merkez', startsAt: at(day, from), endsAt: at(day, to) });

describe('planlama kuralları (saf mantık)', () => {
  it('ardışık çalışma günü dizisini iki yöne sayar', () => {
    expect(consecutiveRun([], '2027-01-10')).toBe(1);
    expect(consecutiveRun(['2027-01-08', '2027-01-09', '2027-01-11', '2027-01-13'], '2027-01-10')).toBe(4);
    expect(consecutiveRun(['2027-01-31', '2027-02-02'], '2027-02-01')).toBe(3);
    expect(consecutiveRun(['2027-01-07'], '2027-01-10')).toBe(1);
  });

  it('aynı anda çalışan kişi sayısının en azını ve en çoğunu bulur', () => {
    const shifts = [span('a', '2027-01-10', 9, 13), span('b', '2027-01-10', 11, 17), span('c', '2027-01-10', 12, 14)];
    expect(headcountIn(shifts, at('2027-01-10', 9), at('2027-01-10', 17))).toEqual({ min: 1, max: 3 });
    expect(headcountIn(shifts, at('2027-01-10', 12), at('2027-01-10', 13))).toEqual({ min: 3, max: 3 });
    expect(headcountIn(shifts, at('2027-01-10', 7), at('2027-01-10', 10))).toEqual({ min: 0, max: 1 });
    expect(headcountIn([], at('2027-01-10', 7), at('2027-01-10', 10))).toEqual({ min: 0, max: 0 });
    // Aynı kişinin bölünmüş vardiyası tek kişi sayılır.
    expect(headcountIn([span('a', '2027-01-10', 9, 12), span('a', '2027-01-10', 12, 15)], at('2027-01-10', 9), at('2027-01-10', 15))).toEqual({ min: 1, max: 1 });
  });

  it('kuralın özetini ve gün penceresini yazar', () => {
    const rule = { id: 'r', weekday: 6, startMinute: 720, endMinute: 900, minPeople: 3, maxPeople: 6, mode: 'WARN' as const };
    expect(staffingLabel(rule)).toBe('Cumartesi 12:00–15:00: en az 3, en çok 6 kişi');
    expect(staffingLabel({ ...rule, weekday: null, minPeople: 0 })).toBe('Her gün 12:00–15:00: en çok 6 kişi');
    expect(clockOf(1440)).toBe('00:00');
    expect(ruleWindow(rule, '2027-01-09', 6, at('2027-01-09', 0))).toEqual({ from: at('2027-01-09', 12), to: at('2027-01-09', 15) });
    expect(ruleWindow(rule, '2027-01-10', 7, at('2027-01-10', 0))).toBeNull();
  });
});

describe('vardiya denetimi: planlama kurallarıyla', () => {
  const base = { timeZone: 'UTC', person: 'Ali', leaves: [], weeklyLimitMinutes: null };

  it('dinlenme süresi ve kipi işletme kuralından gelir', () => {
    const others = [other('s1', '2027-01-10', 14, 22)];
    const input = { ...base, start: at('2027-01-11', 7), end: at('2027-01-11', 15), others };
    // Kural yoksa 11 saat ve uyarı (36. aşama davranışı).
    expect(evaluateShift(input).map((i) => [i.kind, i.severity, i.requiredRestMinutes])).toEqual([['REST', 'WARN', 660]]);
    // 8 saate indirilirse 9 saatlik ara uyarı vermez.
    expect(evaluateShift({ ...input, rules: { minRestHours: 8, restMode: 'WARN', maxConsecutiveDays: null, consecutiveMode: 'WARN', weeklyMode: 'WARN', dailyMode: 'WARN' } })).toEqual([]);
    const blocked = evaluateShift({ ...input, rules: { minRestHours: 11, restMode: 'BLOCK', maxConsecutiveDays: null, consecutiveMode: 'WARN', weeklyMode: 'WARN', dailyMode: 'WARN' } });
    expect(blocked.map((i) => [i.kind, i.severity])).toEqual([['REST', 'BLOCK']]);
    expect(blocked[0].message).toContain('en az 11 saat dinlenme gerekir');
    expect(evaluateShift({ ...input, rules: { minRestHours: 0, restMode: 'BLOCK', maxConsecutiveDays: null, consecutiveMode: 'WARN', weeklyMode: 'WARN', dailyMode: 'WARN' } })).toEqual([]);
  });

  it('ardışık gün sınırı aşılınca kurala göre uyarır ya da engeller', () => {
    const others = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09'].map((d, i) => other(`s${i}`, d, 9, 17));
    const input = { ...base, start: at('2027-01-10', 9), end: at('2027-01-10', 17), others };
    expect(evaluateShift(input)).toEqual([]);
    const warned = evaluateShift({ ...input, rules: { minRestHours: 11, restMode: 'WARN', maxConsecutiveDays: 6, consecutiveMode: 'WARN', weeklyMode: 'WARN', dailyMode: 'WARN' } });
    expect(warned).toEqual([
      expect.objectContaining({ kind: 'CONSECUTIVE_DAYS', severity: 'WARN', consecutiveDays: 7, maxConsecutiveDays: 6, message: 'Ali bu vardiyayla üst üste 7 gün çalışmış oluyor; en fazla 6 gün önerilir.' }),
    ]);
    const blocked = evaluateShift({ ...input, rules: { minRestHours: 11, restMode: 'WARN', maxConsecutiveDays: 6, consecutiveMode: 'BLOCK', weeklyMode: 'WARN', dailyMode: 'WARN' } });
    expect(blocked[0]).toMatchObject({ kind: 'CONSECUTIVE_DAYS', severity: 'BLOCK', message: 'Ali bu vardiyayla üst üste 7 gün çalışmış oluyor; en fazla 6 gün çalışılabilir.' });
    expect(evaluateShift({ ...input, rules: { minRestHours: 11, restMode: 'WARN', maxConsecutiveDays: 7, consecutiveMode: 'BLOCK', weeklyMode: 'WARN', dailyMode: 'WARN' } })).toEqual([]);
  });

  it('haftalık sınır varsayılan olarak uyarır, engel kipinde kaynağı ne olursa olsun engeller', () => {
    const input = { ...base, start: at('2027-01-06', 9), end: at('2027-01-06', 17), others: [other('s1', '2027-01-04', 9, 17)], weeklyLimitMinutes: 600 };
    expect(evaluateShift(input).map((i) => [i.kind, i.severity])).toEqual([['WEEKLY_HOURS', 'WARN']]);
    const rules = { minRestHours: 11, restMode: 'WARN' as const, maxConsecutiveDays: null, consecutiveMode: 'WARN' as const, weeklyMode: 'BLOCK' as const, dailyMode: 'WARN' as const };
    const limits = { dailyMaxMinutes: null, workDays: [], weeklySource: 'PERSON' as const };
    expect(evaluateShift({ ...input, rules, limits })).toEqual([
      expect.objectContaining({ kind: 'WEEKLY_HOURS', severity: 'BLOCK', limitSource: 'PERSON', message: 'Ali bu vardiyayla o hafta 16 saat planlanmış oluyor; haftada en fazla 10 saat yazılabilir.' }),
    ]);
    expect(evaluateShift({ ...input, rules, weeklyLimitMinutes: 960 })).toEqual([]);
  });

  it('kişinin istasyonları dışındaki vardiya yalnız uyarır', () => {
    const input = { ...base, start: at('2027-01-06', 9), end: at('2027-01-06', 17), others: [] };
    expect(evaluateShift({ ...input, otherStations: ['Bar', 'Kasa'] })).toEqual([{ kind: 'STATION', severity: 'WARN', message: 'Ali şu istasyonlarda çalışıyor: Bar, Kasa.' }]);
    expect(evaluateShift({ ...input, otherStations: [] })).toEqual([]);
  });

  it('haftası değişmeyen ve uzamayan vardiya haftalık toplamı artırmaz', () => {
    const t = (d: string, a: number, b: number) => ({ startsAt: at(d, a), endsAt: at(d, b) });
    expect(weekNotLonger(t('2027-01-04', 9, 17), t('2027-01-10', 10, 18), base.timeZone)).toBe(true);
    expect(weekNotLonger(t('2027-01-04', 9, 17), t('2027-01-05', 9, 18), base.timeZone)).toBe(false);
    expect(weekNotLonger(t('2027-01-10', 9, 17), t('2027-01-11', 9, 17), base.timeZone)).toBe(false);
  });

  it('kadro kuralı aşımı engel ya da uyarı olarak eklenir', () => {
    const input = { ...base, start: at('2027-01-10', 9), end: at('2027-01-10', 17), others: [] };
    const issues = evaluateShift({
      ...input,
      staffing: [
        { ruleId: 'r1', mode: 'WARN', people: 4, maxPeople: 3, message: 'uyarı' },
        { ruleId: 'r2', mode: 'BLOCK', people: 4, maxPeople: 3, message: 'engel' },
      ],
    });
    expect(issues.map((i) => [i.kind, i.severity, i.message])).toEqual([
      ['STAFFING', 'BLOCK', 'engel'],
      ['STAFFING', 'WARN', 'uyarı'],
    ]);
  });
});
