import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, expect } from 'vitest';

import { __resetLanguageSync } from '../components/shell/LanguageMenu';
import { setLanguage } from '../i18n';
import { flushEmotionCaches } from './emotion';

// Vardiya planı gibi birkaç sorguyu art arda bekleyen sayfalar tek başına ~1 sn'de açılıyor;
// tüm dosyalar paralel koşarken findBy*/waitFor'un 1 sn'lik varsayılanı yetmiyor.
configure({ asyncUtilTimeout: process.env.CI === 'true' ? 10_000 : 5_000 });

// Deneme tarayıcısı Türkçe bir cihaz: misafir menüsü ve üye uygulaması cihazın dilinde açılır.
if (typeof navigator !== 'undefined') Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['tr-TR'] });

afterEach(async () => {
  cleanup();
  flushEmotionCaches();
  localStorage.clear();
  // Panel dili modül düzeyinde tutulur; her test Türkçe başlasın.
  __resetLanguageSync();
  await setLanguage('tr', { remember: false });
});

// Kasa parçaları tek başına denenirken de sözlük yüklüdür: gerçekte kasa sayfasıyla gelir.
if (/[\\/]pages[\\/]pos[\\/]/.test(expect.getState().testPath ?? '')) await import('../pages/pos/terminalWords');

// jsdom'da olmayan tarayıcı parçaları
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// jsdom'da kaydırma yok (tanıtım sayfası çapalara kaydırır)
window.scrollTo = (() => undefined) as typeof window.scrollTo;
