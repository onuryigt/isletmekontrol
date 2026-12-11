import {
  businessClock,
  businessDayShift,
  businessMinuteOfHour,
  closedWindow,
  crossesMidnight,
  formatHm,
  hourInOpenHours,
  inWindow,
  localClock,
  openSpan,
  parseHm,
  quietUntil,
  validOpenHours,
  zonedInstant,
} from './clock';

const IST = 'Europe/Istanbul';

describe('saat yardımcıları', () => {
  it('SS:DD çevirir', () => {
    expect(parseHm('22:00')).toBe(1320);
    expect(parseHm('00:05')).toBe(5);
    expect(parseHm('24:00')).toBeNull();
    expect(parseHm('7:00')).toBeNull();
    expect(formatHm(1320)).toBe('22:00');
    expect(formatHm(1530)).toBe('01:30');
  });

  it('gece yarısını geçen aralık', () => {
    expect(inWindow(23 * 60, 1320, 480)).toBe(true);
    expect(inWindow(3 * 60, 1320, 480)).toBe(true);
    expect(inWindow(8 * 60, 1320, 480)).toBe(false);
    expect(inWindow(12 * 60, 1320, 480)).toBe(false);
    expect(inWindow(12 * 60, 600, 600)).toBe(false);
    expect(inWindow(12 * 60, 540, 1020)).toBe(true);
  });

  it('saat dilimindeki an ve gün', () => {
    // 21:30 UTC = İstanbul 00:30 (ertesi gün)
    expect(localClock(new Date('2026-12-11T21:30:00Z'), IST)).toEqual({ day: '2026-12-12', minute: 30 });
    expect(zonedInstant('2026-12-12', 30, IST).toISOString()).toBe('2026-12-11T21:30:00.000Z');
    // 1440'ı geçen dakika ertesi güne düşer
    expect(zonedInstant('2026-12-11', 1470, IST).toISOString()).toBe('2026-12-11T21:30:00.000Z');
  });

  it('yaz saati olan dilimde de doğru an', () => {
    // New York: 8 Mart 2026'da yaz saatine geçildi (UTC-4)
    expect(zonedInstant('2026-03-09', 480, 'America/New_York').toISOString()).toBe('2026-03-09T12:00:00.000Z');
    expect(zonedInstant('2026-03-07', 480, 'America/New_York').toISOString()).toBe('2026-03-07T13:00:00.000Z');
  });

  it('sessiz saatin bittiği an: gece yarısından önce ve sonra', () => {
    // İstanbul 23:00 → ertesi gün 08:00
    expect(quietUntil(new Date('2026-12-11T20:00:00Z'), IST, 1320, 480)?.toISOString()).toBe('2026-12-12T05:00:00.000Z');
    // İstanbul 03:00 → aynı gün 08:00
    expect(quietUntil(new Date('2026-12-12T00:00:00Z'), IST, 1320, 480)?.toISOString()).toBe('2026-12-12T05:00:00.000Z');
    // İstanbul 12:00 → sessiz değil
    expect(quietUntil(new Date('2026-12-12T09:00:00Z'), IST, 1320, 480)).toBeNull();
    // Aynı an Londra'da 03:00 (kişinin kendi dilimi): Londra 08:00'e kadar
    expect(quietUntil(new Date('2026-12-12T03:00:00Z'), 'Europe/London', 1320, 480)?.toISOString()).toBe('2026-12-12T08:00:00.000Z');
  });
});

describe('gece yarısını geçen çalışma saatleri', () => {
  const night = { openHour: 18, closeHour: 2 };
  const day = { openHour: 9, closeHour: 23 };
  const allDay = { openHour: 0, closeHour: 24 };

  it('tanır ve doğrular', () => {
    expect(crossesMidnight(night)).toBe(true);
    expect(crossesMidnight(day)).toBe(false);
    expect(validOpenHours(night)).toBe(true);
    expect(validOpenHours(allDay)).toBe(true);
    expect(validOpenHours({ openHour: 9, closeHour: 9 })).toBe(false);
    expect(validOpenHours({ openHour: 9, closeHour: 25 })).toBe(false);
  });

  it('iş günü içindeki açık aralık', () => {
    expect(openSpan(night)).toEqual({ open: 1080, close: 1560 });
    expect(openSpan(day)).toEqual({ open: 540, close: 1380 });
    expect(businessDayShift(night)).toBe(120);
    expect(businessDayShift(day)).toBe(0);
  });

  it('gece 01:30 bir önceki iş gününe sayılır', () => {
    // İstanbul cumartesi 01:30 = 22:30 UTC cuma
    const c = businessClock(new Date('2026-12-11T22:30:00Z'), IST, night);
    expect(c).toEqual({ day: '2026-12-11', minute: 1530, open: true });
    const closed = businessClock(new Date('2026-12-12T03:00:00Z'), IST, night); // 06:00
    expect(closed.open).toBe(false);
    expect(closed.day).toBe('2026-12-12');
  });

  it('kapalı aralık sessiz saat olarak', () => {
    expect(closedWindow(night)).toEqual({ start: 120, end: 1080 });
    expect(closedWindow(day)).toEqual({ start: 1380, end: 540 });
    expect(closedWindow(allDay)).toBeNull();
  });

  it('kontrol saati açık saatlerde mi', () => {
    expect(hourInOpenHours(20, night)).toBe(true);
    expect(hourInOpenHours(1, night)).toBe(true);
    expect(hourInOpenHours(2, night)).toBe(false);
    expect(hourInOpenHours(12, night)).toBe(false);
    expect(businessMinuteOfHour(1, night)).toBe(1500);
    expect(businessMinuteOfHour(20, night)).toBe(1200);
  });
});
