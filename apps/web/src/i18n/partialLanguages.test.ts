import { afterEach, describe, expect, it } from 'vitest';

import { placeholders, readLanguage } from '../../scripts/i18n-lib.mjs';
import { NAV_GROUPS } from '../pages/panel/PanelLayout';
import { COMPLETE_LANGUAGES, currentLocale, guessLanguage, isPartialLanguage, loadDictionary, PANEL_LANGUAGES, setLanguage, t, usableLocale } from './index';

const src = `${process.cwd()}/src`;
const PARTIAL = PANEL_LANGUAGES.filter(isPartialLanguage);

describe('çevirisi süren diller', () => {
  afterEach(async () => { await setLanguage('tr'); localStorage.clear(); });

  it('on iki dil var; eksiksiz olanlar yedi', () => {
    expect(PARTIAL).toEqual(['nl', 'uz', 'pl', 'ro', 'sr']);
    expect([...COMPLETE_LANGUAGES, ...PARTIAL]).toEqual([...PANEL_LANGUAGES]);
  });

  it.each(PARTIAL)('%s: anahtarlar İngilizce sözlükte var, boş değil, yer tutucular aynı; menü çevrili', (lang) => {
    const own = readLanguage(src, lang).merged as Map<string, string>;
    const en = readLanguage(src, 'en').merged as Map<string, string>;
    const bad = [...own].filter(([k, v]) => !en.has(k) || !v.trim() || placeholders(v) !== placeholders(k)).map(([k]) => k);
    expect(bad).toEqual([]);
    const nav = NAV_GROUPS.flatMap((g) => [g.label, ...g.items.map((i) => i.label)]);
    expect(nav.filter((k) => !own.has(k))).toEqual([]);
  });

  it('çevrilen metin kendi dilinde, çevrilmeyen İngilizce görünür; Türkçe kalmaz', async () => {
    const own = readLanguage(src, 'nl').merged as Map<string, string>;
    const en = await loadDictionary('en');
    const left = Object.keys(en).find((k) => !own.has(k) && !k.includes('|') && !k.includes('{') && en[k] !== k)!;
    await setLanguage('nl');
    expect(t('Ayarlar')).toBe('Instellingen');
    expect(t(left)).toBe(en[left]);
    expect(currentLocale()).toBe('nl-NL');
  });

  it('tarayıcı Özbekçe ay adını bilmiyorsa tarih İngilizce biçimle yazılır', () => {
    expect(usableLocale('uz-Latn-UZ', () => 'M01')).toBe('en-GB');
    expect(usableLocale('uz-Latn-UZ', () => 'yanvar')).toBe('uz-Latn-UZ');
  });

  it('müşteri uygulaması yalnız eksiksiz dillerden birini tahmin eder', () => {
    localStorage.setItem('ik.panel.dil', 'pl');
    expect(guessLanguage()).toBe('pl');
    expect(COMPLETE_LANGUAGES).toContain(guessLanguage(COMPLETE_LANGUAGES));
  });
});
