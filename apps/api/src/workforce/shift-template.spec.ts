import { localParts } from './availability';
import { expandTemplate, isMonday, mondayOf, normalizeSlots, SlotError, slotMinutes, slotsFromShifts } from './shift-template';

const TZ = 'Europe/Istanbul';

describe('vardiya şablonu (saf mantık)', () => {
  it('satırları dakikaya çevirir ve gün/saat sırasına dizer', () => {
    const slots = normalizeSlots([
      { weekday: 2, start: '10:00', end: '18:00', headcount: 2, label: ' Garson ' },
      { weekday: 1, start: '22:00', end: '06:00', membershipId: 'a' },
      { weekday: 1, start: '09:00', end: '24:00' },
    ]);
    expect(slots).toEqual([
      { weekday: 1, startMinute: 540, endMinute: 1440, headcount: 1, label: null, membershipId: null },
      { weekday: 1, startMinute: 1320, endMinute: 360, headcount: 1, label: null, membershipId: 'a' },
      { weekday: 2, startMinute: 600, endMinute: 1080, headcount: 2, label: 'Garson', membershipId: null },
    ]);
    expect(slotMinutes(slots[1])).toBe(480);
    expect(slotMinutes(slots[0])).toBe(900);
  });

  it('hatalı satırları anlaşılır mesajla reddeder', () => {
    expect(() => normalizeSlots([{ weekday: 8, start: '09:00', end: '17:00' }])).toThrow(SlotError);
    expect(() => normalizeSlots([{ weekday: 1, start: '9:00', end: '17:00' }])).toThrow('SS:DD');
    expect(() => normalizeSlots([{ weekday: 1, start: '09:00', end: '09:00' }])).toThrow('aynı olamaz');
    expect(() => normalizeSlots([{ weekday: 1, start: '00:00', end: '24:00' }])).toThrow('aynı olamaz');
    expect(() => normalizeSlots([{ weekday: 1, start: '09:00', end: '17:00', headcount: 21 }])).toThrow('kişi sayısı');
    expect(() => normalizeSlots([{ weekday: 1, start: '09:00', end: '17:00', headcount: 2, membershipId: 'a' }])).toThrow('tek kişilik');
    expect(() => normalizeSlots([{ weekday: 1, start: '09:00', end: '17:00', label: 'x'.repeat(41) }])).toThrow('40');
  });

  it('haftanın Pazartesisini bulur', () => {
    expect(isMonday('2026-12-14')).toBe(true);
    expect(isMonday('2026-12-15')).toBe(false);
    expect(mondayOf('2026-12-20')).toBe('2026-12-14');
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
  });

  it('şablonu haftaya yayar: yerel saat, gece yarısını aşan vardiya, kişi sayısı', () => {
    const slots = normalizeSlots([
      { weekday: 1, start: '09:00', end: '17:00', membershipId: 'a' },
      { weekday: 7, start: '22:00', end: '06:00', headcount: 2, label: 'Gece' },
    ]);
    const items = expandTemplate(slots, '2026-12-14', TZ);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ day: '2026-12-14', membershipId: 'a', copy: 0 });
    expect(items[0].startsAt.toISOString()).toBe('2026-12-14T06:00:00.000Z');
    expect(items[0].endsAt.toISOString()).toBe('2026-12-14T14:00:00.000Z');
    expect(items[1]).toMatchObject({ day: '2026-12-20', label: 'Gece', copy: 0, membershipId: null });
    expect(items[2].copy).toBe(1);
    expect(items[1].startsAt.toISOString()).toBe('2026-12-20T19:00:00.000Z');
    expect(items[1].endsAt.toISOString()).toBe('2026-12-21T03:00:00.000Z');
  });

  it('planlanmış haftadan şablon satırları çıkarır', () => {
    const shifts = [
      { membershipId: 'a', startsAt: new Date('2026-12-14T06:00:00Z'), endsAt: new Date('2026-12-14T14:00:00Z'), note: 'Kasa' },
      { membershipId: 'a', startsAt: new Date('2026-12-14T06:00:00Z'), endsAt: new Date('2026-12-14T14:00:00Z'), note: null },
      { membershipId: 'b', startsAt: new Date('2026-12-15T19:00:00Z'), endsAt: new Date('2026-12-16T03:00:00Z'), note: null },
      { membershipId: 'b', startsAt: new Date('2026-12-16T13:00:00Z'), endsAt: new Date('2026-12-16T21:00:00Z'), note: null },
      // Başka hafta: alınmaz.
      { membershipId: 'b', startsAt: new Date('2026-12-21T06:00:00Z'), endsAt: new Date('2026-12-21T14:00:00Z'), note: null },
    ];
    expect(slotsFromShifts(shifts, '2026-12-14', TZ, localParts)).toEqual([
      { weekday: 1, startMinute: 540, endMinute: 1020, headcount: 1, label: 'Kasa', membershipId: 'a' },
      { weekday: 2, startMinute: 1320, endMinute: 360, headcount: 1, label: null, membershipId: 'b' },
      { weekday: 3, startMinute: 960, endMinute: 1440, headcount: 1, label: null, membershipId: 'b' },
    ]);
  });
});
