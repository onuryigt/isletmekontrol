/**
 * ⌘K araması bütün panel dillerinde çalışır (dil açığı kapatma, e-web).
 * Önceden `fold()` Latin dışı harfleri siliyordu: Rusça ve Arapçada sorgu
 * boşalıyor, her sorgu ilk altı sayfayı getiriyordu.
 */
import { afterAll, describe, expect, it } from 'vitest';

import type { MyAccess } from '../api/types';
import { COMPLETE_LANGUAGES, setLanguage, t } from '../i18n';
import { navFor } from '../pages/panel/PanelLayout';
import { ownerAccess } from '../test/fakeApi';
import { fold, matchScore, pageIndex, searchPages } from './shellIndex';

function fullOwner(): MyAccess {
  const base = ownerAccess();
  return { ...base, permissions: new Proxy({}, { get: () => 'ACCOUNT' }) as MyAccess['permissions'] };
}

/** Panelin yaptığı gibi: menü adları çizilirken etkin dile çevrilir. */
function translatedIndex() {
  const access = fullOwner();
  const groups = navFor(access).groups.map((g) => ({
    ...g, label: t(g.label), items: g.items.map((n) => ({ ...n, section: n.section && t(n.section), label: t(n.label) })),
  }));
  return pageIndex(groups, access);
}

const TR_LABELS: Record<string, string> = { '/panel/puantaj': 'Puantaj', '/panel/izinler': 'İzinler', '/panel/finans/faturalar': 'Faturalar' };
const TARGETS = Object.keys(TR_LABELS);
const NONSENSE: Record<string, string[]> = {
  tr: ['qxzvqj'], en: ['qxzvqj'], de: ['qxzvqj'], fr: ['qxzvqj'], es: ['qxzvqj'],
  ru: ['щъщъщъ', 'qxzvqj'], ar: ['ظظضضظظ', 'qxzvqj'], // i18n-ignore
};

describe('⌘K: metin sadeleştirme', () => {
  it('Türkçe katlama aynen kalır', () => {
    expect(fold('Giriş-Çıkış İZİN')).toBe('giris cikis izin');
    expect(fold('Şube Ürünleri')).toBe('sube urunleri');
  });

  it('Kiril ve Arap harfleri korunur; ё→е, hareke ve tatweel atılır', () => {
    expect(fold('Склад')).toBe('склад'); // i18n-ignore
    expect(fold('Учёт смен')).toBe('учет смен'); // i18n-ignore
    expect(fold('المخزون')).toBe('المخزون'); // i18n-ignore
    expect(fold('المَخْزُونُ')).toBe('المخزون'); // i18n-ignore
    expect(fold('المخـــزون')).toBe('المخزون'); // i18n-ignore
    expect(fold('Réglages')).toBe('reglages');
    expect(fold('Straße 12')).toBe('straße 12');
  });

  it('harfsiz sorgu hiçbir şeyle eşleşmez; boş sorgu her şeyle', () => {
    const e = { label: 'Puantaj', group: 'Personel', keywords: '' };
    expect(matchScore(e, '!!! ---')).toBe(0);
    expect(matchScore(e, '   ')).toBe(1);
  });
});

describe('⌘K: altı dilde sayfa araması', () => {
  afterAll(() => setLanguage('tr', { remember: false }));

  for (const lang of COMPLETE_LANGUAGES) {
    it(`${lang}: sayfa adı yazınca doğru sayfa ilk sırada; anlamsız sorguda sonuç yok`, async () => {
      await setLanguage(lang, { remember: false });
      const idx = translatedIndex();
      for (const to of TARGETS) {
        const label = idx.find((e) => e.to === to)!.label;
        if (lang !== 'tr') expect(label, `${lang} ${to} çevrili`).not.toBe(TR_LABELS[to]);
        const hits = searchPages(idx.filter((p) => !p.setting), label, 6);
        expect(hits[0]?.to, `${lang}: "${label}"`).toBe(to);
        // Küçük harfle, ilk sözcükle de bulunur.
        const first = label.toLocaleLowerCase().split(/\s+/)[0]!;
        expect(searchPages(idx, first, 50).map((h) => h.to), `${lang}: "${first}"`).toContain(to);
      }
      for (const q of NONSENSE[lang]!) expect(searchPages(idx, q, 6), `${lang}: "${q}"`).toEqual([]);
    });
  }
});
