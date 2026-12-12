import { describeRule, dueAtFor, isoWeekday, normalizeRule, occursOn, RecurrenceRule } from './task-recurrence';
import { detectImage, TaskPhotoStorage } from './task-photo-storage';

const rule = (r: Partial<RecurrenceRule>): RecurrenceRule => ({
  frequency: 'DAILY',
  weekdays: [],
  startsOn: '2027-01-01',
  endsOn: null,
  paused: false,
  ...r,
});

describe('tekrarlı görev kuralı', () => {
  it('ISO hafta günü: 2027-01-04 Pazartesi, 2027-01-10 Pazar', () => {
    expect(isoWeekday('2027-01-04')).toBe(1);
    expect(isoWeekday('2027-01-10')).toBe(7);
  });

  it('her gün: başlangıçtan önce ve bitişten sonra üretmez', () => {
    const r = rule({ startsOn: '2027-01-05', endsOn: '2027-01-07' });
    expect(occursOn(r, '2027-01-04')).toBe(false);
    expect(occursOn(r, '2027-01-05')).toBe(true);
    expect(occursOn(r, '2027-01-07')).toBe(true);
    expect(occursOn(r, '2027-01-08')).toBe(false);
  });

  it('seçilen günler ve haftalık', () => {
    const r = rule({ frequency: 'WEEKDAYS', weekdays: [1, 3, 5] });
    expect(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-08'].map((d) => occursOn(r, d))).toEqual([true, false, true, true]);
    const w = rule({ frequency: 'WEEKLY', weekdays: [7] });
    expect(occursOn(w, '2027-01-10')).toBe(true);
    expect(occursOn(w, '2027-01-09')).toBe(false);
  });

  it('durdurulan kural üretmez', () => {
    expect(occursOn(rule({ paused: true }), '2027-01-04')).toBe(false);
  });

  it('son saat şubenin saat dilimine göre', () => {
    // İstanbul UTC+3: 09:30 yerel = 06:30 UTC.
    expect(dueAtFor('2027-01-04', '09:30', 'Europe/Istanbul')!.toISOString()).toBe('2027-01-04T06:30:00.000Z');
    expect(dueAtFor('2027-01-04', '00:15', 'Europe/Istanbul')!.toISOString()).toBe('2027-01-03T21:15:00.000Z');
    expect(dueAtFor('2027-01-04', null, 'Europe/Istanbul')).toBeNull();
  });

  it('kural denetimi', () => {
    expect(normalizeRule({ frequency: 'DAILY', weekdays: [1, 2], startsOn: '2027-01-01' }).weekdays).toEqual([]);
    expect(normalizeRule({ frequency: 'WEEKDAYS', weekdays: [5, 1, 1], startsOn: '2027-01-01' }).weekdays).toEqual([1, 5]);
    expect(() => normalizeRule({ frequency: 'WEEKDAYS', weekdays: [], startsOn: '2027-01-01' })).toThrow('En az bir gün');
    expect(() => normalizeRule({ frequency: 'WEEKLY', weekdays: [1, 2], startsOn: '2027-01-01' })).toThrow('tek bir gün');
    expect(() => normalizeRule({ frequency: 'DAILY', startsOn: '2027-01-05', endsOn: '2027-01-01' })).toThrow('Bitiş');
    expect(() => normalizeRule({ frequency: 'DAILY', startsOn: '2027-01-01', dueTime: '25:00' })).toThrow('Saat');
    expect(() => normalizeRule({ frequency: 'WEEKDAYS', weekdays: [8], startsOn: '2027-01-01' })).toThrow('Hafta günü');
  });

  it('açıklama metni', () => {
    expect(describeRule({ frequency: 'DAILY', weekdays: [], dueTime: '09:00' })).toBe('Her gün · 09:00');
    expect(describeRule({ frequency: 'WEEKDAYS', weekdays: [1, 2, 3, 4, 5], dueTime: null })).toBe('Hafta içi her gün');
    expect(describeRule({ frequency: 'WEEKDAYS', weekdays: [1, 3], dueTime: null })).toBe('Pzt, Çar');
    expect(describeRule({ frequency: 'WEEKLY', weekdays: [1], dueTime: '22:00' })).toBe('Her Pazartesi · 22:00');
  });
});

describe('görev fotoğrafı', () => {
  it('türü ilk baytlardan tanır, uzantıya ya da beyana bakmaz', () => {
    expect(detectImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))?.mime).toBe('image/jpeg');
    expect(detectImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))?.ext).toBe('png');
    expect(detectImage(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))?.ext).toBe('webp');
    expect(detectImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(detectImage(Buffer.from('%PDF-1.4'))).toBeNull();
  });

  it('dosya yolu yalnızca kimliklerden kurulur', () => {
    const a = '11111111-1111-4111-8111-111111111111';
    expect(TaskPhotoStorage.keyFor(a, a, a, 'jpg')).toBe(`${a}/tasks/${a}/${a}.jpg`);
    expect(() => TaskPhotoStorage.keyFor('../etc', a, a, 'jpg')).toThrow();
  });
});
