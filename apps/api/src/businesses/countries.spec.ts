import { COUNTRIES, countryRules, countryTimezone } from './countries';

describe('ülke kuralları', () => {
  it('örnek vergi numarası kendi biçimine uyar; oranlar sıralı, genel oran listede, saat dilimi geçerli', () => {
    expect(new Set(COUNTRIES.map((c) => c.code)).size).toBe(COUNTRIES.length);
    for (const c of COUNTRIES) {
      expect(c.taxExample).toMatch(new RegExp(`^${c.taxPattern}$`));
      expect(c.rates).toEqual([...new Set(c.rates)].sort((a, b) => a - b));
      expect(c.rates).toEqual(expect.arrayContaining([0, c.standard, c.defaultRate]));
      expect(() => new Intl.DateTimeFormat('en', { timeZone: c.timezone })).not.toThrow();
    }
  });
  it('Türkiye bugünkü gibi kalır; bilinmeyen kod Türkiye sayılır', () => {
    expect(countryRules('XX')).toMatchObject({ code: 'TR', rates: [0, 100, 1000, 2000], defaultRate: 1000, local: true });
  });
  it('ülke değişince saat dilimi gelir, elle seçilen dilim korunur', () => {
    const tr = { country: 'TR', timezone: 'Europe/Istanbul' };
    expect(countryTimezone(tr, { country: 'DE' })).toEqual({ timezone: 'Europe/Berlin' });
    expect(countryTimezone(tr, { country: 'TR' })).toEqual({});
    expect(countryTimezone(tr, {})).toEqual({});
    expect(countryTimezone(tr, { country: 'DE', timezone: 'Europe/Paris' })).toEqual({});
    expect(countryTimezone({ country: 'TR', timezone: 'Asia/Dubai' }, { country: 'DE' })).toEqual({});
  });
});
