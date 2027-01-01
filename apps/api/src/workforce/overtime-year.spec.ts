import { dayDate, DAY_MS, isoDay, isoWeekday, mondayOf } from '../timesheet/timesheet';
import { YEAR_LIMIT_MINUTES, yearOvertime, yearReadFrom } from './overtime-year';

const H = 60;
const next = (d: string, n = 1) => isoDay(new Date(dayDate(d).getTime() + n * DAY_MS));
/** Verilen aralıkta pazar dışında her gün `hours` saat. */
function work(from: string, to: string, hours: number) {
  const m = new Map<string, number>();
  for (let d = from; d <= to; d = next(d)) if (isoWeekday(d) !== 7) m.set(d, hours * H);
  return m;
}
const run = (p: Partial<Parameters<typeof yearOvertime>[0]>) =>
  yearOvertime({ year: 2026, today: '2026-07-15', clocked: new Map(), extra: new Map(), restDay: 7, holidays: new Map(), ...p });

describe('yıllık fazla mesai sınırı', () => {
  it('haftada 45 saati aşan süre sayılır; 45 saat ve altı sayılmaz', () => {
    expect(run({ clocked: work('2026-03-02', '2026-03-07', 7.5) }).minutes).toBe(0);
    expect(run({ clocked: work('2026-03-02', '2026-03-07', 8.5) }).minutes).toBe(6 * H);
  });

  it('günde 11 saati aşan süre hafta 45 saate ulaşmasa da sayılır', () => {
    expect(run({ clocked: new Map([['2026-03-02', 13 * H]]) }).minutes).toBe(2 * H);
  });

  it('hafta tatili ve resmi tatil çalışması bu sınıra girmez', () => {
    const clocked = work('2026-04-20', '2026-04-25', 8);
    expect(run({ clocked }).minutes).toBe(3 * H);
    clocked.set('2026-04-26', 10 * H);
    expect(run({ clocked }).minutes).toBe(3 * H);
    expect(run({ clocked, holidays: new Map([['2026-04-23', 'Ulusal Egemenlik']]) }).minutes).toBe(0);
  });

  it('pazar çalışıp hafta içi dinlenenin tatili dinlendiği gündür', () => {
    const clocked = work('2026-03-02', '2026-03-07', 10);
    clocked.delete('2026-03-04');
    clocked.set('2026-03-08', 10 * H); // çarşamba boş, pazar çalıştı: 60 saat
    expect(run({ clocked }).minutes).toBe(15 * H);
    // Boş gün izinli ya da resmi tatilse ya da çıkışı unutulmuşsa dinlenmiş sayılmaz.
    expect(run({ clocked, leave: new Set(['2026-03-04']) }).minutes).toBe(5 * H);
    expect(run({ clocked, holidays: new Map([['2026-03-04', 'Bayram']]) }).minutes).toBe(5 * H);
    expect(run({ clocked: new Map([...clocked, ['2026-03-04', 0]]) }).minutes).toBe(5 * H);
    expect(run({ clocked, weeklyOffMarks: new Set(['2026-03-08']) }).minutes).toBe(15 * H);
    // Planda çarşamba tatil yazılıysa ve çarşamba dinlendiyse işaret olduğu gibi kalır.
    expect(run({ clocked, weeklyOffMarks: new Set(['2026-03-04']) }).minutes).toBe(15 * H);
  });

  it('elle eklenen onaylı süre aynı haftanın giriş çıkışıyla toplanmaz, büyük olan sayılır', () => {
    const clocked = work('2026-03-02', '2026-03-07', 8.5); // 6 saat
    expect(run({ clocked, extra: new Map([['2026-03-07', 4 * H]]) }).minutes).toBe(6 * H);
    expect(run({ clocked, extra: new Map([['2026-03-07', 9 * H]]) }).minutes).toBe(9 * H);
    expect(run({ extra: new Map([['2026-03-07', 9 * H], ['2026-03-09', 1 * H]]) }).minutes).toBe(10 * H);
  });

  it('geçen yılın son haftası bu yılın toplamına girmez', () => {
    // 1 Ocak 2026 perşembe: aynı haftanın ilk üç günü geçen yıldan.
    const clocked = work('2025-12-29', '2026-01-03', 10);
    const y = run({ clocked, today: '2026-01-10' });
    // 60 saatin 15 saati fazla; aşma cuma ve cumartesiye düşer.
    expect(y.minutes).toBe(15 * H);
    expect(run({ clocked: work('2025-12-22', '2025-12-31', 10), today: '2026-01-10' }).minutes).toBe(0);
  });

  it('sınırı aşan: dolduğu hafta söylenir, kalan sıfırdır', () => {
    const y = run({ clocked: work('2026-01-05', '2026-07-11', 9.5) }); // haftada 12 saat
    expect(y.level).toBe('OVER');
    expect(y.remainingMinutes).toBe(0);
    // 22 hafta 264, 23. hafta 276 saat.
    expect(y.crossedWeek).toBe(next('2026-01-05', 22 * 7));
    expect(y.reachesOn).toBeNull();
    expect(y.weeklyAllowance).toBeNull();
  });

  it('tam 270 saat aşma değildir, yaklaşmadır', () => {
    const y = run({ extra: new Map(Array.from({ length: 27 }, (_, i) => [next('2026-01-05', i * 7), 10 * H])) });
    expect(y.minutes).toBe(YEAR_LIMIT_MINUTES);
    expect(y.level).toBe('NEAR');
    expect(y.weeklyAllowance).toBe(0);
  });

  it('hızına göre yıl bitmeden dolacaksa tarihiyle söylenir', () => {
    // 20 hafta, haftada 6 saat: 120 saat. Kalan 150 saat 25 hafta sürer.
    const clocked = work('2026-02-23', '2026-07-11', 8.5);
    const y = run({ clocked });
    expect(y.minutes).toBe(120 * H);
    expect(y.weeklyMinutes).toBe(6 * H);
    expect(y.level).toBe('OK');
    expect(y.reachesOn).toBeNull();
    const hizli = run({ clocked: work('2026-02-23', '2026-07-11', 9) }); // haftada 9: 180 saat
    expect(hizli.level).toBe('PACE');
    expect(hizli.reachesOn).toBe(next('2026-07-15', 70));
    expect(hizli.weeklyAllowance).toBe(Math.floor((90 * H) / 25));
  });

  it('yılın başındaki birkaç yoğun hafta ve dört haftadan kısa geçmiş uyarı olmaz', () => {
    const erken = run({ clocked: work('2026-01-05', '2026-01-31', 10), today: '2026-02-04' });
    expect(erken.minutes).toBe(60 * H);
    expect(erken.reachesOn).not.toBeNull();
    expect(erken.level).toBe('OK');
    expect(run({ clocked: work('2026-06-22', '2026-07-11', 11) }).weeklyMinutes).toBeNull();
  });

  it('yavaşlayan kişi eski hızıyla yargılanmaz', () => {
    const y = run({ clocked: work('2026-01-05', '2026-04-25', 9) }); // 16 hafta 9 saat = 144
    expect(y.minutes).toBe(144 * H);
    expect(y.weeklyMinutes).toBe(0);
    expect(y.level).toBe('OK');
  });

  it('yılın ilk günlerinde hız geçen yılın son haftalarından okunur', () => {
    expect(yearReadFrom(2027, '2027-01-04')).toBe('2026-11-09');
    expect(yearReadFrom(2026, '2026-07-15')).toBe('2025-12-29');
    const y = run({ year: 2027, today: '2027-01-04', clocked: work('2026-11-09', '2027-01-02', 9) });
    expect(y.weeklyMinutes).toBe(9 * H);
  });

  it('geçen yıl için yalnız aşan söylenir; hız ve tarih yoktur', () => {
    const near = run({ year: 2025, extra: new Map(Array.from({ length: 26 }, (_, i) => [next('2025-01-06', i * 7), 10 * H])) });
    expect(near).toMatchObject({ minutes: 260 * H, level: 'OK', weeklyMinutes: null, reachesOn: null, weeklyAllowance: null });
    const over = run({ year: 2025, clocked: work('2025-01-06', '2025-12-31', 9) });
    expect(over.level).toBe('OVER');
    expect(mondayOf(over.crossedWeek!)).toBe(over.crossedWeek);
  });
});
