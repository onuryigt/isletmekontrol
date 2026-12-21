/** s-finans: dinî bayram tablosu, son gün kaydırma nedeni ve döviz çevirisi. */
import { fxText, holidayOf, isNonWorkingDay, RELIGIOUS_HOLIDAY_YEARS, shiftReason, shiftToWorkingDay, toTry } from './treasury';

describe('dinî bayramlar ve son gün kaydırma', () => {
  it('2026–2030 yıllarının tamamı tabloda', () => {
    expect(RELIGIOUS_HOLIDAY_YEARS).toEqual([2026, 2027, 2028, 2029, 2030]);
  });

  it('bayram günleri tatil, arife tatil sayılmaz', () => {
    expect(holidayOf('2026-05-27')).toMatch(/Kurban Bayramı/);
    expect(holidayOf('2026-05-30')).toMatch(/Kurban Bayramı/);
    expect(holidayOf('2026-05-26')).toBeNull(); // arife
    expect(holidayOf('2027-03-09')).toMatch(/Ramazan Bayramı/);
    expect(isNonWorkingDay('2027-03-10')).toBe(true);
    expect(isNonWorkingDay('2027-03-12')).toBe(false); // Cuma, bayram bitti
  });

  it('bayrama düşen son gün ilk iş gününe kayar, neden yazılır', () => {
    // 28 Mayıs 2026 Perşembe → Kurban Bayramı (27–30) → 31 Mayıs Pazar → 1 Haziran Pazartesi.
    expect(shiftToWorkingDay('2026-05-28')).toBe('2026-06-01');
    expect(shiftReason('2026-05-28', '2026-06-01')).toBe('Kurban Bayramı, Hafta sonu');
    // Yalnız hafta sonu.
    expect(shiftToWorkingDay('2026-03-28')).toBe('2026-03-30');
    expect(shiftReason('2026-03-28', '2026-03-30')).toBe('Hafta sonu');
    expect(shiftReason('2026-04-01', '2026-04-01')).toBeNull();
  });
});

describe('döviz çevirisi', () => {
  it('TL olduğu gibi kalır; dövizde kur yoksa null, varsa kuruşa yuvarlanır', () => {
    expect(toTry(12_345, 'TRY', null)).toBe(12_345);
    expect(toTry(10_000, 'USD', null)).toBeNull();
    expect(toTry(10_000, 'USD', 0)).toBeNull();
    expect(toTry(-20_000, 'USD', 32.5)).toBe(-650_000);
    expect(toTry(333, 'EUR', 35.123456)).toBe(11_696);
    expect(fxText(123_456, 'USD')).toBe('1.234,56 USD');
    expect(fxText(500, 'TRY')).toBe('5,00 TL');
  });
});
