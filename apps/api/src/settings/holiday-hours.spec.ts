import { kitchenOpen } from '../pos/qr/menu';
import { hoursForToday } from '../mobile-app/mobile-extras.service';
import { effectiveWeek, HolidayCalendar, resolveDay, upcomingDays, weekdayIndex } from './holiday-hours';
import type { WorkingDay } from './working-hours';

const week: WorkingDay[] = Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: weekday === 6, openMinute: 600, closeMinute: 1320 }));
const cal = (over: Partial<HolidayCalendar> = {}): HolidayCalendar => ({
  week,
  holidays: new Map([['2027-01-01', 'Yılbaşı'], ['2027-04-23', 'Ulusal Egemenlik ve Çocuk Bayramı']]),
  specials: new Map(),
  closedOnHolidays: true,
  ...over,
});

describe('resmi tatil ve şube istisnası (F4)', () => {
  it('haftanın günü Pazartesi = 0', () => {
    expect(weekdayIndex('2027-01-04')).toBe(0); // Pazartesi
    expect(weekdayIndex('2027-01-03')).toBe(6); // Pazar
  });

  it('tatil kuralı açıksa tatil günü kendiliğinden kapalı; kapalıysa haftalık saat', () => {
    expect(resolveDay('2027-01-01', cal())).toMatchObject({ closed: true, source: 'HOLIDAY_CLOSED', holidayName: 'Yılbaşı' });
    expect(resolveDay('2027-01-01', cal({ closedOnHolidays: false }))).toMatchObject({ closed: false, source: 'WEEK', holidayName: 'Yılbaşı', openMinute: 600 });
    expect(resolveDay('2027-01-05', cal())).toMatchObject({ closed: false, source: 'WEEK', holidayName: null });
  });

  it('"bu tatilde açığız" istisnası tatil kuralını yener; saat verilirse o saat geçerli', () => {
    const specials = new Map([['2027-01-01', { date: '2027-01-01', open: true, openMinute: 720, closeMinute: 1080 }]]);
    expect(resolveDay('2027-01-01', cal({ specials }))).toMatchObject({ closed: false, source: 'SPECIAL_OPEN', openMinute: 720, closeMinute: 1080 });
    const plain = new Map([['2027-01-01', { date: '2027-01-01', open: true, openMinute: null, closeMinute: null }]]);
    expect(resolveDay('2027-01-01', cal({ specials: plain }))).toMatchObject({ closed: false, openMinute: 600, closeMinute: 1320 });
  });

  it('tatil olmayan güne "kapalıyız" istisnası yazılabilir', () => {
    const specials = new Map([['2027-01-05', { date: '2027-01-05', open: false, openMinute: null, closeMinute: null, note: 'Tadilat' }]]);
    expect(resolveDay('2027-01-05', cal({ specials }))).toMatchObject({ closed: true, source: 'SPECIAL_CLOSED', note: 'Tadilat' });
  });

  it('şu an açık hesabı tatil gününde kapalı, istisnada açık', () => {
    const now = new Date('2027-01-01T09:00:00.000Z'); // İstanbul 12:00, Cuma
    expect(kitchenOpen(now, 'Europe/Istanbul', '00:00', '00:00', week)).toBe(true);
    expect(kitchenOpen(now, 'Europe/Istanbul', '00:00', '00:00', effectiveWeek('2027-01-01', cal()))).toBe(false);
    const specials = new Map([['2027-01-01', { date: '2027-01-01', open: true, openMinute: 660, closeMinute: 900 }]]);
    expect(kitchenOpen(now, 'Europe/Istanbul', '00:00', '00:00', effectiveWeek('2027-01-01', cal({ specials })))).toBe(true);
  });

  it('saat tanımsız şube: tatil yoksa her an açık, tatilde kapalı', () => {
    const now = new Date('2027-01-01T09:00:00.000Z');
    expect(effectiveWeek('2027-01-05', cal({ week: [] }))).toEqual([]);
    expect(kitchenOpen(now, 'Europe/Istanbul', '00:00', '00:00', effectiveWeek('2027-01-01', cal({ week: [] })))).toBe(false);
  });

  it('dünün gece yarısını geçen saati tatil kapanışıyla bugüne taşmaz', () => {
    const late: WorkingDay[] = week.map((d) => ({ ...d, closed: false, openMinute: 1080, closeMinute: 120 }));
    // 1 Ocak (tatil) gecesi 01:00 = 2 Ocak 01:00 yerel; dün tatilde kapalıydı, gece yarısı taşması yok.
    const now = new Date('2027-01-01T22:00:00.000Z');
    expect(kitchenOpen(now, 'Europe/Istanbul', '00:00', '00:00', late)).toBe(true);
    expect(kitchenOpen(now, 'Europe/Istanbul', '00:00', '00:00', effectiveWeek('2027-01-02', cal({ week: late })))).toBe(false);
  });

  it('önümüzdeki günler tatil ve istisnaları sıralı verir', () => {
    const specials = new Map([['2027-02-10', { date: '2027-02-10', open: false, openMinute: null, closeMinute: null }]]);
    expect(upcomingDays('2027-01-02', '2027-12-31', cal({ specials })).map((d) => d.date)).toEqual(['2027-02-10', '2027-04-23']);
  });

  it('mobil uygulama saat listesi bugünün sonucuna göre değişir', () => {
    const hours = [{ day: 5, open: '10:00', close: '22:00' }, { day: 6, open: '10:00', close: '22:00' }];
    const closed = resolveDay('2027-01-01', cal());
    expect(hoursForToday(hours, closed, 5)).toEqual([{ day: 6, open: '10:00', close: '22:00' }]);
    const specials = new Map([['2027-01-01', { date: '2027-01-01', open: true, openMinute: 720, closeMinute: 960 }]]);
    expect(hoursForToday(hours, resolveDay('2027-01-01', cal({ specials })), 5)).toContainEqual({ day: 5, open: '12:00', close: '16:00' });
    expect(hoursForToday(hours, resolveDay('2027-01-05', cal()), 2)).toBe(hours);
  });
});
