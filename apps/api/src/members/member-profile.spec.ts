import { addMonths, dayStatus, daysOfMonth, punctualityPct } from './member-profile.service';

describe('personel kartı yardımcıları', () => {
  it('ay ekleme yıl sınırını geçer', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-03', -5)).toBe('2025-10');
  });

  it('ayın günleri: şubat ve artık yıl', () => {
    expect(daysOfMonth('2026-02')).toHaveLength(28);
    expect(daysOfMonth('2028-02')).toHaveLength(29);
    expect(daysOfMonth('2026-12')[30]).toBe('2026-12-31');
  });

  it('günün durumu: en kötü sonuç öne çıkar', () => {
    expect(dayStatus(['ON_TIME', 'ABSENT'], 400, false)).toBe('ABSENT');
    expect(dayStatus(['ON_TIME', 'LATE'], 400, false)).toBe('LATE');
    expect(dayStatus(['ON_LEAVE'], 0, true)).toBe('LEAVE');
    expect(dayStatus([], 0, true)).toBe('LEAVE');
    expect(dayStatus(['PENDING'], 0, false)).toBe('PLANNED');
    expect(dayStatus([], 120, false)).toBe('EXTRA');
    expect(dayStatus([], 0, false)).toBe('NONE');
  });

  it('dakiklik: vardiya yoksa boş', () => {
    expect(punctualityPct(0, 0, 0)).toBeNull();
    expect(punctualityPct(9, 1, 0)).toBe(90);
    expect(punctualityPct(1, 1, 1)).toBe(33.3);
  });
});
