/**
 * Sabit 'tr-TR' yerine etkin dil (dil açığı kapatma, e-web): tutar girişi,
 * mutfak ekranı tarihi ve sayılar seçilen dilin yazımıyla; Türkçede çıktı aynı.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { amountInput, kurusFromInput } from '../lib/bonusShare';
import { date } from '../pages/panel/pos/KitchenPanel';
import { setLanguage } from './index';

afterEach(() => setLanguage('tr', { remember: false }));

describe('etkin dile bağlı biçim', () => {
  it('Türkçede tutar alanı ve ayrıştırma eskisi gibi', () => {
    expect(amountInput(1_250_000)).toBe('12.500,00');
    expect(kurusFromInput('12.500,50')).toBe(1_250_050);
    expect(kurusFromInput('12500')).toBe(1_250_000);
    expect(kurusFromInput('₺ 1.234,5')).toBe(123_450);
    expect(kurusFromInput('abc')).toBeNull();
    expect(kurusFromInput('1,234')).toBeNull();
  });

  it('İngilizce, Almanca, Fransızca, Rusça ve Arapçada alan kendi yazımıyla dolar ve geri okunur', async () => {
    for (const lang of ['en', 'de', 'fr', 'es', 'ru', 'ar'] as const) {
      await setLanguage(lang, { remember: false });
      const shown = amountInput(1_250_050);
      expect(kurusFromInput(shown), `${lang}: ${shown}`).toBe(1_250_050);
    }
    await setLanguage('en', { remember: false });
    expect(amountInput(1_250_000)).toBe('12,500.00');
    expect(kurusFromInput('12,500.50')).toBe(1_250_050);
    await setLanguage('ar', { remember: false });
    expect(kurusFromInput('١٢٣٫٤٥')).toBe(12_345); // i18n-ignore
  });

  it('mutfak ekranı tarihi: Türkçede toLocaleString(tr-TR) ile aynı, İngilizcede İngiliz yazımı', async () => {
    const iso = '2026-12-21T09:05:07Z';
    expect(date(iso)).toBe(new Date(iso).toLocaleString('tr-TR'));
    await setLanguage('en', { remember: false });
    expect(date(iso)).toBe(new Date(iso).toLocaleString('en-GB'));
    expect(date(null)).toBe('—');
  });
});
