import { progressFields, shouldSuggest, validGuideKey } from './guides';

describe('rehber ilerlemesi', () => {
  const now = new Date('2026-12-10T10:00:00Z');

  it('anahtar biçimi', () => {
    expect(validGuideKey('vardiya-plani')).toBe(true);
    expect(validGuideKey('*')).toBe(true);
    expect(validGuideKey('Vardiya')).toBe(false);
    expect(validGuideKey('a'.repeat(61))).toBe(false);
  });

  it('durum alanları: sonra hatırlat gün sayısı, tamamlanma anı, adım sınırı', () => {
    expect(progressFields('SNOOZED', { remindDays: 3 }, now).remindAt?.toISOString()).toBe('2026-12-13T10:00:00.000Z');
    expect(progressFields('SNOOZED', {}, now).remindAt?.toISOString()).toBe('2026-12-11T10:00:00.000Z');
    expect(progressFields('DONE', {}, now)).toMatchObject({ completedAt: now, remindAt: null });
    expect(progressFields('STARTED', { step: 999 }, now).step).toBe(50);
  });

  it('öneri: kayıt yoksa önerilir, ertelenmişse süresi dolunca, kapatılmışsa hiç', () => {
    expect(shouldSuggest(undefined, false, now)).toBe(true);
    expect(shouldSuggest(undefined, true, now)).toBe(false);
    expect(shouldSuggest({ status: 'SNOOZED', remindAt: new Date('2026-12-09T00:00:00Z') }, false, now)).toBe(true);
    expect(shouldSuggest({ status: 'SNOOZED', remindAt: new Date('2026-12-11T00:00:00Z') }, false, now)).toBe(false);
    expect(shouldSuggest({ status: 'DISMISSED', remindAt: null }, false, now)).toBe(false);
  });
});
