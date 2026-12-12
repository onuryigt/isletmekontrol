import { addDays, checkAvailability, formatClock, hasOverlap, isoWeekday, localParts, parseClock, shiftSegments, slotsForDay, SlotLike } from './availability';

const TZ = 'Europe/Istanbul'; // UTC+3
// 2026-12-14 Pazartesi.
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);
const weekly = (weekday: number, from: string, to: string, kind: SlotLike['kind'] = 'AVAILABLE', note: string | null = null): SlotLike => ({
  weekday,
  date: null,
  startMinute: parseClock(from)!,
  endMinute: parseClock(to, { allowEndOfDay: true })!,
  kind,
  note,
});
const once = (date: string, from: string, to: string, kind: SlotLike['kind']): SlotLike => ({
  weekday: null,
  date,
  startMinute: parseClock(from)!,
  endMinute: parseClock(to, { allowEndOfDay: true })!,
  kind,
});

describe('müsaitlik', () => {
  it('saat metinlerini çevirir', () => {
    expect(parseClock('09:30')).toBe(570);
    expect(parseClock('24:00')).toBeNull();
    expect(parseClock('24:00', { allowEndOfDay: true })).toBe(1440);
    expect(parseClock('9:30')).toBeNull();
    expect(parseClock('25:00')).toBeNull();
    expect(formatClock(570)).toBe('09:30');
    expect(formatClock(1440)).toBe('24:00');
  });

  it('haftanın gününü ve yerel saati bulur', () => {
    expect(isoWeekday('2026-12-14')).toBe(1);
    expect(isoWeekday('2026-12-20')).toBe(7);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(localParts(new Date('2026-12-14T21:30:00Z'), TZ)).toEqual({ day: '2026-12-15', minute: 30 });
  });

  it('gece yarısını geçen vardiyayı günlere böler', () => {
    expect(shiftSegments(at('2026-12-14', '20:00'), at('2026-12-15', '02:00'), TZ)).toEqual([
      { day: '2026-12-14', from: 1200, to: 1440 },
      { day: '2026-12-15', from: 0, to: 120 },
    ]);
    // Tam gece yarısında biten vardiya ertesi güne taşmaz.
    expect(shiftSegments(at('2026-12-14', '16:00'), at('2026-12-15', '00:00'), TZ)).toEqual([{ day: '2026-12-14', from: 960, to: 1440 }]);
  });

  it('tek seferlik kayıt o günün haftalık kayıtlarının yerine geçer', () => {
    const slots = [weekly(1, '09:00', '17:00'), once('2026-12-14', '00:00', '24:00', 'UNAVAILABLE')];
    expect(slotsForDay(slots, '2026-12-14')).toMatchObject({ source: 'DATE', slots: [{ kind: 'UNAVAILABLE' }] });
    expect(slotsForDay(slots, '2026-12-21')).toMatchObject({ source: 'WEEKLY', slots: [{ kind: 'AVAILABLE' }] });
    expect(slotsForDay(slots, '2026-12-15')).toEqual({ source: null, slots: [] });
  });

  it('kayıt yoksa bilinmiyor, uygun aralıktaysa uygun der', () => {
    expect(checkAvailability([], at('2026-12-14', '09:00'), at('2026-12-14', '17:00'), TZ).status).toBe('NONE');
    const slots = [weekly(1, '08:00', '12:00'), weekly(1, '12:00', '18:00')];
    expect(checkAvailability(slots, at('2026-12-14', '09:00'), at('2026-12-14', '17:00'), TZ)).toEqual({ status: 'OK', message: null });
    // Salı için kayıt yok.
    expect(checkAvailability(slots, at('2026-12-15', '09:00'), at('2026-12-15', '17:00'), TZ).status).toBe('NONE');
  });

  it('uygun saatlerin dışına taşan vardiyayı bildirir', () => {
    const slots = [weekly(1, '09:00', '13:00')];
    const r = checkAvailability(slots, at('2026-12-14', '09:00'), at('2026-12-14', '17:00'), TZ, 'Ayşe');
    expect(r.status).toBe('OUTSIDE');
    expect(r.message).toBe('Ayşe Pzt 14.12 yalnız 09:00–13:00 uygun olduğunu bildirdi.');
  });

  it('uygun değil aralığıyla çakışmayı bildirir; tüm gün ve not yazılır', () => {
    const slots = [weekly(1, '14:00', '18:00', 'UNAVAILABLE', 'okul')];
    const r = checkAvailability(slots, at('2026-12-14', '09:00'), at('2026-12-14', '15:00'), TZ, 'Ayşe');
    expect(r).toEqual({ status: 'UNAVAILABLE', message: 'Ayşe Pzt 14.12 14:00–18:00 uygun olmadığını bildirdi. Not: okul' });
    // Bitişik aralık çakışma sayılmaz.
    expect(checkAvailability(slots, at('2026-12-14', '09:00'), at('2026-12-14', '14:00'), TZ).status).toBe('OK');
    const day = [once('2026-12-15', '00:00', '24:00', 'UNAVAILABLE')];
    expect(checkAvailability(day, at('2026-12-14', '22:00'), at('2026-12-15', '02:00'), TZ, 'Ali').message).toBe(
      'Ali Sal 15.12 tüm gün uygun olmadığını bildirdi.',
    );
  });

  it('aynı gündeki çakışan aralıkları bulur', () => {
    expect(hasOverlap([{ startMinute: 0, endMinute: 60 }, { startMinute: 60, endMinute: 120 }])).toBe(false);
    expect(hasOverlap([{ startMinute: 0, endMinute: 90 }, { startMinute: 60, endMinute: 120 }])).toBe(true);
  });
});
