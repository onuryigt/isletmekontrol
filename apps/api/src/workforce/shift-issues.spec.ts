import { blockingIssues, evaluateShift, hoursText, OtherShift, plannedWeekMinutes, ShiftIssueInput, unconfirmedWarnings, warningIssues, weekOf } from './shift-issues';

const TZ = 'Europe/Istanbul'; // UTC+3
// 2026-12-14 Pazartesi.
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);
let seq = 0;
const other = (day: string, from: string, to: string, branchName = 'Merkez', endDay = day): OtherShift => ({
  id: `s${++seq}`,
  branchId: 'b1',
  branchName,
  startsAt: at(day, from),
  endsAt: at(endDay, to),
});
const input = (over: Partial<ShiftIssueInput>): ShiftIssueInput => ({
  start: at('2026-12-16', '09:00'),
  end: at('2026-12-16', '17:00'),
  timeZone: TZ,
  person: 'Ayşe Yılmaz',
  others: [],
  leaves: [],
  weeklyLimitMinutes: 45 * 60,
  ...over,
});
const kinds = (i: ShiftIssueInput) => evaluateShift(i).map((x) => x.kind);

describe('vardiya çakışma ve uyarı denetimi', () => {
  it('sorun yoksa boş döner', () => {
    expect(evaluateShift(input({}))).toEqual([]);
    // Aynı gün başka saatte, art arda vardiya çakışma değildir.
    expect(evaluateShift(input({ others: [other('2026-12-16', '17:00', '20:00')] }))).toEqual([]);
  });

  it('aynı saatlerdeki vardiya engeldir ve hangi vardiya olduğunu söyler', () => {
    const o = other('2026-12-16', '15:00', '22:00', 'Kadıköy');
    const issues = evaluateShift(input({ others: [o] }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: 'OVERLAP', severity: 'BLOCK', shift: { id: o.id, branchName: 'Kadıköy' } });
    expect(issues[0].message).toContain('Ayşe Yılmaz: aynı saatlerde başka bir vardiyası var');
    expect(issues[0].message).toContain('15:00–22:00 · Kadıköy');
    expect(blockingIssues(issues)).toHaveLength(1);
    expect(warningIssues(issues)).toHaveLength(0);
  });

  it('ad verilmezse "Bu kişinin" der', () => {
    const issues = evaluateShift(input({ person: undefined, others: [other('2026-12-16', '10:00', '12:00')] }));
    expect(issues[0].message).toMatch(/^Bu kişinin aynı saatlerde başka bir vardiyası var/);
  });

  it('onaylı izin engeldir; gece yarısında biten vardiya ertesi günün iznine takılmaz', () => {
    const leave = { id: 'l1', startDate: new Date('2026-12-16T00:00:00Z'), endDate: new Date('2026-12-17T00:00:00Z') };
    const issues = evaluateShift(input({ leaves: [leave] }));
    expect(issues[0]).toMatchObject({ kind: 'LEAVE', severity: 'BLOCK', leave: { id: 'l1', startDate: '2026-12-16', endDate: '2026-12-17' } });
    expect(issues[0].message).toContain('onaylı izinde (16–17 Aralık)');
    // 15 Aralık 16:00–24:00: izin 16'sında başlıyor, vardiya o güne taşmıyor.
    expect(kinds(input({ start: at('2026-12-15', '16:00'), end: at('2026-12-16', '00:00'), leaves: [leave] }))).toEqual([]);
    // 15 Aralık 20:00 – 16 Aralık 02:00: izin gününe taşar.
    expect(kinds(input({ start: at('2026-12-15', '20:00'), end: at('2026-12-16', '02:00'), leaves: [leave] }))).toEqual(['LEAVE']);
  });

  it('saatlik izin (40. aşama) yalnız kendi saatleriyle çakışan vardiyayı engeller', () => {
    const day = new Date('2026-12-16T00:00:00Z');
    const leave = { id: 'l2', startDate: day, endDate: day, startMinute: 10 * 60, endMinute: 12 * 60 };
    expect(kinds(input({ start: at('2026-12-16', '13:00'), end: at('2026-12-16', '18:00'), leaves: [leave] }))).toEqual([]);
    const issues = evaluateShift(input({ leaves: [leave] }));
    expect(issues[0]).toMatchObject({ kind: 'LEAVE', severity: 'BLOCK' });
    expect(issues[0].message).toContain('bu saatlerde saatlik izinde');
  });

  it('kapanıştan sonra açılış: 11 saatten kısa dinlenme uyarıdır', () => {
    // Salı 16:00–24:00 kapanış, Çarşamba 08:00 açılış: 8 saat.
    const closing = other('2026-12-15', '16:00', '00:00', 'Merkez', '2026-12-16');
    const issues = evaluateShift(input({ start: at('2026-12-16', '08:00'), end: at('2026-12-16', '16:00'), others: [closing] }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: 'REST', severity: 'WARN', restMinutes: 480, requiredRestMinutes: 660, shift: { id: closing.id } });
    expect(issues[0].message).toContain('8 saat sonra başlıyor');
    expect(issues[0].message).toContain('en az 11 saat dinlenme');
  });

  it('sonraki vardiyaya kısa dinlenme de uyarıdır; tam 11 saat uyarı vermez', () => {
    const opening = other('2026-12-17', '06:00', '14:00');
    const late = input({ start: at('2026-12-16', '16:00'), end: at('2026-12-16', '23:00'), others: [opening] });
    expect(evaluateShift(late)[0]).toMatchObject({ kind: 'REST', restMinutes: 420 });
    expect(evaluateShift(late)[0].message).toContain('bu vardiyadan 7 saat sonra yeni vardiyaya başlıyor');
    expect(kinds(input({ start: at('2026-12-16', '11:00'), end: at('2026-12-16', '19:00'), others: [opening] }))).toEqual([]);
  });

  it('aynı günün bölünmüş vardiyası dinlenme uyarısı vermez', () => {
    const lunch = other('2026-12-16', '11:00', '15:00');
    expect(kinds(input({ start: at('2026-12-16', '18:00'), end: at('2026-12-16', '23:00'), others: [lunch] }))).toEqual([]);
  });

  it('gece yarısından sonra yerine yazılan vardiya önceki güne sayılır: aynı sabahki vardiyaya dinlenme uyarır', () => {
    // Salı 18:00–02:00 vardiyasının yerine 00:15–02:00; kişi aynı Çarşamba 04:00'te başlıyor.
    const late = input({ start: at('2026-12-16', '00:15'), end: at('2026-12-16', '02:00'), others: [other('2026-12-16', '04:00', '12:00')] });
    expect(kinds(late)).toEqual([]);
    expect(evaluateShift({ ...late, workDay: '2026-12-15' })[0]).toMatchObject({ kind: 'REST', restMinutes: 120 });
  });

  it('haftalık sınır aşılırsa uyarır; sınır kapalıysa bakmaz', () => {
    // Pazartesi–Cuma 5 × 9 saat = 45 saat; Cumartesi 8 saat daha.
    const week = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'].map((d) => other(d, '09:00', '18:00'));
    const sat = input({ start: at('2026-12-19', '10:00'), end: at('2026-12-19', '18:00'), others: week });
    const issues = evaluateShift(sat);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: 'WEEKLY_HOURS', severity: 'WARN', plannedMinutes: 53 * 60, limitMinutes: 45 * 60 });
    expect(issues[0].message).toContain('53 saat planlanmış');
    expect(evaluateShift({ ...sat, weeklyLimitMinutes: null })).toEqual([]);
    // Tam sınırda uyarı yok.
    expect(kinds(input({ start: at('2026-12-18', '09:00'), end: at('2026-12-18', '18:00'), others: week.slice(0, 4) }))).toEqual([]);
  });

  it('haftalık toplam vardiyanın başladığı güne göre haftaya yazılır', () => {
    expect(weekOf(at('2026-12-16', '09:00'), TZ)).toEqual({ monday: '2026-12-14', sunday: '2026-12-20' });
    // Pazar gecesi 23:00'te başlayan vardiya o haftaya, pazartesi 00:30'da başlayan sonraki haftaya girer.
    expect(weekOf(at('2026-12-20', '23:00'), TZ).monday).toBe('2026-12-14');
    expect(weekOf(at('2026-12-21', '00:30'), TZ).monday).toBe('2026-12-21');
    const shifts = [other('2026-12-13', '09:00', '17:00'), other('2026-12-14', '09:00', '17:00'), other('2026-12-20', '22:00', '04:00', 'Merkez', '2026-12-21')];
    expect(plannedWeekMinutes(shifts, weekOf(at('2026-12-16', '09:00'), TZ), TZ)).toBe(8 * 60 + 6 * 60);
  });

  it('müsaitlik uyarısı eklenir; engeller her zaman önce gelir', () => {
    const availability = { status: 'UNAVAILABLE' as const, message: 'Ayşe Yılmaz 16 Aralık Çarşamba tüm gün uygun olmadığını bildirdi.' };
    const closing = other('2026-12-15', '16:00', '00:00', 'Merkez', '2026-12-16');
    const overlap = other('2026-12-16', '12:00', '14:00');
    const issues = evaluateShift(input({ start: at('2026-12-16', '08:00'), end: at('2026-12-16', '16:00'), others: [closing, overlap], availability }));
    expect(issues.map((x) => x.kind)).toEqual(['OVERLAP', 'REST', 'AVAILABILITY']);
    expect(issues[2].message).toBe(availability.message);
    expect(kinds(input({ availability: { status: 'OK', message: null } }))).toEqual([]);
    expect(kinds(input({ availability: { status: 'NONE', message: null } }))).toEqual([]);
  });

  it('onay: allowWarnings hepsini, allowUnavailable yalnız müsaitliği kapatır', () => {
    const availability = { status: 'OUTSIDE' as const, message: 'x' };
    const closing = other('2026-12-15', '16:00', '00:00', 'Merkez', '2026-12-16');
    const issues = evaluateShift(input({ start: at('2026-12-16', '08:00'), end: at('2026-12-16', '16:00'), others: [closing], availability }));
    expect(unconfirmedWarnings(issues, {}).map((x) => x.kind)).toEqual(['REST', 'AVAILABILITY']);
    expect(unconfirmedWarnings(issues, { allowUnavailable: true }).map((x) => x.kind)).toEqual(['REST']);
    expect(unconfirmedWarnings(issues, { allowWarnings: true })).toEqual([]);
  });

  it('süre yazısı', () => {
    expect(hoursText(480)).toBe('8 saat');
    expect(hoursText(510)).toBe('8 saat 30 dk');
    expect(hoursText(45)).toBe('45 dk');
  });
});
