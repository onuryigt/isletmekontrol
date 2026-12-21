import { describeRule, dueAtFor, isoWeekday, lastDayOfMonth, normalizeRule, occurrenceKey, occursOn, RecurrenceRule, slotsOf } from './task-recurrence';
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

describe('43. aşama: ayın günleri ve günlük çoklu', () => {
  it('ayın günleri: seçilen günlerde üretir; kısa ayda ayın son gününe düşer', () => {
    const r = rule({ frequency: 'MONTHLY', monthDays: [1, 15, 31] });
    expect(['2027-01-01', '2027-01-02', '2027-01-15', '2027-01-31'].map((d) => occursOn(r, d))).toEqual([true, false, true, true]);
    // Şubat 2027 28 çeker: 31 seçili olduğu için 28'inde üretir, 27'sinde üretmez.
    expect(lastDayOfMonth('2027-02-10')).toBe(28);
    expect(occursOn(r, '2027-02-28')).toBe(true);
    expect(occursOn(r, '2027-02-27')).toBe(false);
    // Nisan 30 çeker.
    expect(occursOn(r, '2027-04-30')).toBe(true);
    // 31 seçili değilse ayın son günü kendiliğinden üretmez.
    expect(occursOn(rule({ frequency: 'MONTHLY', monthDays: [10] }), '2027-02-28')).toBe(false);
  });

  it('ayın günleri denetimi', () => {
    expect(() => normalizeRule({ frequency: 'MONTHLY', monthDays: [], startsOn: '2027-01-01' })).toThrow('Ayın en az bir gününü seçin.');
    expect(() => normalizeRule({ frequency: 'MONTHLY', monthDays: [0, 32], startsOn: '2027-01-01' })).toThrow('1 ile 31');
    expect(normalizeRule({ frequency: 'MONTHLY', monthDays: [15, 1, 15], weekdays: [3], dueTime: '09:00', startsOn: '2027-01-01' })).toMatchObject({
      monthDays: [1, 15],
      weekdays: [],
      times: [],
      dueTime: '09:00',
    });
  });

  it('günlük çoklu: saatler sıralanır, gün seçilmezse her gün, en fazla 24 saat', () => {
    const n = normalizeRule({ frequency: 'MULTI_DAILY', times: ['17:00', '09:00', '13:30'], dueTime: '08:00', startsOn: '2027-01-01' });
    expect(n).toMatchObject({ times: ['09:00', '13:30', '17:00'], weekdays: [], dueTime: null });
    expect(occursOn(rule({ frequency: 'MULTI_DAILY', weekdays: [] }), '2027-01-09')).toBe(true);
    expect(occursOn(rule({ frequency: 'MULTI_DAILY', weekdays: [1, 2, 3, 4, 5] }), '2027-01-09')).toBe(false);
    expect(normalizeRule({ frequency: 'MULTI_DAILY', times: ['09:00'], weekdays: [1, 2, 3, 4, 5, 6, 7], startsOn: '2027-01-01' }).weekdays).toEqual([]);
    expect(() => normalizeRule({ frequency: 'MULTI_DAILY', times: [], startsOn: '2027-01-01' })).toThrow('en az bir saat');
    expect(() => normalizeRule({ frequency: 'MULTI_DAILY', times: ['9:00'], startsOn: '2027-01-01' })).toThrow('SS:DD');
    expect(() => normalizeRule({ frequency: 'MULTI_DAILY', times: ['09:00', '09:00'], startsOn: '2027-01-01' })).toThrow('iki kez');
    const many = Array.from({ length: 25 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
    expect(() => normalizeRule({ frequency: 'MULTI_DAILY', times: many, startsOn: '2027-01-01' })).toThrow('en fazla 24');
    expect(normalizeRule({ frequency: 'MULTI_DAILY', times: many.slice(0, 24), startsOn: '2027-01-01' }).times).toHaveLength(24);
  });

  it('bir günün görevleri: tek görev sıra 0, günlük çokluda her saat ayrı sıra', () => {
    expect(slotsOf({ frequency: 'DAILY', dueTime: '09:00' })).toEqual([{ slot: 0, time: '09:00' }]);
    expect(slotsOf({ frequency: 'MONTHLY', dueTime: null })).toEqual([{ slot: 0, time: null }]);
    expect(slotsOf({ frequency: 'MULTI_DAILY', dueTime: null, times: ['09:00', '13:00'] })).toEqual([
      { slot: 1, time: '09:00' },
      { slot: 2, time: '13:00' },
    ]);
    expect(occurrenceKey('2027-01-05', 2, null)).toBe('2027-01-05|2|-');
    expect(occurrenceKey('2027-01-05', 0, 'abc')).toBe('2027-01-05|0|abc');
  });

  it('açıklamalar', () => {
    expect(describeRule({ frequency: 'MONTHLY', weekdays: [], monthDays: [1, 15], dueTime: '09:00' })).toBe('Her ayın 1, 15. günü · 09:00');
    expect(describeRule({ frequency: 'MULTI_DAILY', weekdays: [], dueTime: null, times: ['09:00', '13:00', '17:00'] })).toBe('Her gün · günde 3 kez (09:00, 13:00, 17:00)');
    expect(describeRule({ frequency: 'MULTI_DAILY', weekdays: [6, 7], dueTime: null, times: ['10:00', '11:00', '12:00', '13:00', '14:00'] })).toBe(
      'Hafta sonu · günde 5 kez (10:00, 11:00, 12:00, 13:00 …)',
    );
  });
});

describe('güne göre saat (seçilen günler)', () => {
  // 2027-01-04 Pazartesi, 2027-01-09 Cumartesi, 2027-01-06 Çarşamba
  it('kural yalnız seçilen günlerin geçerli saatlerini tutar, ortak saatle aynı olanı atar', () => {
    const n = normalizeRule({
      frequency: 'WEEKDAYS',
      weekdays: [1, 3, 6],
      dueTime: '09:00',
      dayTimes: { '1': '08:00', '3': '09:00', '6': '10:30', '7': '12:00', '2': null },
      startsOn: '2027-01-01',
    });
    expect(n.dayTimes).toEqual({ '1': '08:00', '6': '10:30' });
  });

  it('başka tekrar türünde güne özel saat tutulmaz', () => {
    expect(normalizeRule({ frequency: 'DAILY', dueTime: '09:00', dayTimes: { '1': '08:00' }, startsOn: '2027-01-01' }).dayTimes).toEqual({});
    expect(normalizeRule({ frequency: 'WEEKLY', weekdays: [1], dayTimes: { '1': '08:00' }, startsOn: '2027-01-01' }).dayTimes).toEqual({});
  });

  it('bozuk saat ve gün reddedilir', () => {
    expect(() => normalizeRule({ frequency: 'WEEKDAYS', weekdays: [1], dayTimes: { '1': '8:00' }, startsOn: '2027-01-01' })).toThrow('Saat');
    expect(() => normalizeRule({ frequency: 'WEEKDAYS', weekdays: [1], dayTimes: { '9': '08:00' }, startsOn: '2027-01-01' })).toThrow('Hafta günü');
    expect(() => normalizeRule({ frequency: 'WEEKDAYS', weekdays: [1], dayTimes: ['08:00'], startsOn: '2027-01-01' })).toThrow('Güne özel');
  });

  it('görevin saati o güne özel saatten, yoksa ortak saatten gelir', () => {
    const r = { frequency: 'WEEKDAYS' as const, dueTime: '09:00', dayTimes: { '1': '08:00', '6': '10:30' } };
    expect(slotsOf(r, '2027-01-04')).toEqual([{ slot: 0, time: '08:00' }]);
    expect(slotsOf(r, '2027-01-09')).toEqual([{ slot: 0, time: '10:30' }]);
    expect(slotsOf(r, '2027-01-06')).toEqual([{ slot: 0, time: '09:00' }]);
    // Gün verilmezse (sayım için) ortak saat.
    expect(slotsOf(r)).toEqual([{ slot: 0, time: '09:00' }]);
    // Haftalık türde güne özel saat yok sayılır.
    expect(slotsOf({ ...r, frequency: 'DAILY' }, '2027-01-04')).toEqual([{ slot: 0, time: '09:00' }]);
  });

  it('açıklama günleri kendi saatleriyle yazar', () => {
    expect(describeRule({ frequency: 'WEEKDAYS', weekdays: [1, 3, 6], dueTime: '09:00', dayTimes: { '1': '08:00', '6': '10:30' } })).toBe(
      'Pzt 08:00, Çar 09:00, Cmt 10:30',
    );
    expect(describeRule({ frequency: 'WEEKDAYS', weekdays: [1, 7], dueTime: null, dayTimes: { '1': '08:00' } })).toBe('Pzt 08:00, Paz');
    // Güne özel saat yoksa eski açıklama.
    expect(describeRule({ frequency: 'WEEKDAYS', weekdays: [1, 3], dueTime: null, dayTimes: {} })).toBe('Pzt, Çar');
  });
});
