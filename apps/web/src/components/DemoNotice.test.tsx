import { CacheProvider } from '@emotion/react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COMPLETE_LANGUAGES, setLanguage, t } from '../i18n';
import { flushEmotionCaches, freshEmotionCache } from '../test/emotion';
import { renderApp } from '../test/render';
import { openPrint } from './table/ExportMenu';
import { printHtml } from './table/exportTable';
import { DemoNotice } from './DemoNotice';

/**
 * Deneme ortamı uyarısı: yalnız sunucu "demo" derse görünür. Sunucu ayarı
 * gelmediyse (çevrimdışı açılış) bu adreste son görülen işaret geçerlidir.
 */
const MARK = 'ik.demo.last';
const TEXT = 'Deneme ortamı · Yalnızca örnek veri kullanın';
type EnvWindow = Window & { __APP_ENV__?: string };

/** `undefined`: runtime-config.js yüklenemedi. */
function open(env: string | undefined) {
  cleanup();
  if (env === undefined) delete (window as EnvWindow).__APP_ENV__;
  else (window as EnvWindow).__APP_ENV__ = env;
  // Her açılış kendi stil önbelleğiyle: önceki testin kuralları sayılmasın.
  flushEmotionCaches();
  return render(<CacheProvider value={freshEmotionCache()}><DemoNotice /></CacheProvider>);
}
const banner = () => screen.queryByText(TEXT);
const heightVar = () => document.documentElement.style.getPropertyValue('--rp-demo-height');
/** Sayfadaki bütün stil kuralları (jsdom ortam sorgularını hesaba katmaz). */
const rules = () => [...document.styleSheets].flatMap((s) => [...s.cssRules]);

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as EnvWindow).__APP_ENV__;
});

describe('sunucu ayarı geldiyse son işareti her zaman ezer', () => {
  // Sunucunun isDemoEnvironment kontrolü baştaki ve sondaki boşlukları ve harf büyüklüğünü yok sayar.
  it.each(['demo', 'DEMO', 'Demo', '  dEmO  '])('"%s" ise uyarı görünür ve çevrimdışı açılışta korunur', env => {
    open('production');
    expect(banner()).toBeNull();
    open(env);
    expect(banner()).toBeVisible();
    expect(localStorage.getItem(MARK)).toBe('1');
    open(undefined);
    expect(banner()).toBeVisible();
    expect(localStorage.getItem(MARK)).toBe('1');
  });

  it.each(['production', 'test', 'development', '', 'DEMO-TEST', 'demo2', 'de mo'])('demo iken "%s" olursa uyarı ve işaret kalkar', (env) => {
    open('demo');
    expect(localStorage.getItem(MARK)).toBe('1');
    open(env);
    expect(banner()).toBeNull();
    expect(localStorage.getItem(MARK)).toBeNull();
    // Sonraki çevrimdışı açılış da eski işarete dönmez.
    open(undefined);
    expect(banner()).toBeNull();
  });

  it('gerçek kurulum denemeye dönerse uyarı ve işaret gelir', () => {
    open('production');
    expect(banner()).toBeNull();
    expect(localStorage.getItem(MARK)).toBeNull();
    open('demo');
    expect(banner()).toBeVisible();
    expect(localStorage.getItem(MARK)).toBe('1');
  });
});

describe('ayar dosyası yüklenmediyse son işaret geçerlidir', () => {
  it('son işaret demo ise uyarı sürer, işaret silinmez', () => {
    open('demo');
    open(undefined);
    expect(banner()).toBeVisible();
    expect(localStorage.getItem(MARK)).toBe('1');
    open(undefined);
    expect(banner()).toBeVisible();
  });

  it('işaret yoksa ya da tanınmıyorsa uyarı çıkmaz', () => {
    open(undefined);
    expect(banner()).toBeNull();
    localStorage.setItem(MARK, '0');
    open(undefined);
    expect(banner()).toBeNull();
  });
});

describe('tarayıcı deposu kapalıysa', () => {
  function block() {
    const deny = () => { throw new DOMException('kapalı', 'SecurityError'); };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(deny);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(deny);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(deny);
  }

  it('sayfa açılır ve güncel deneme uyarısı görünür', () => {
    block();
    (window as EnvWindow).__APP_ENV__ = 'demo';
    render(<><DemoNotice /><p>uygulama</p></>);
    expect(screen.getByText('uygulama')).toBeInTheDocument();
    expect(banner()).toBeVisible();
    expect(heightVar()).toBe('0px');
  });

  it.each(['production', undefined])('ayar %s iken de sayfa açılır, uyarı çıkmaz', (env) => {
    block();
    if (env) (window as EnvWindow).__APP_ENV__ = env;
    render(<><DemoNotice /><p>uygulama</p></>);
    expect(screen.getByText('uygulama')).toBeInTheDocument();
    expect(banner()).toBeNull();
  });

  it('window.localStorage erişimi hata verse de sayfa açılır', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new DOMException('kapalı', 'SecurityError'); });
    render(<><DemoNotice /><p>uygulama</p></>);
    expect(screen.getByText('uygulama')).toBeInTheDocument();
  });
});

describe('yerleşim', () => {
  it('uyarının yüksekliği sayfaya bildirilir, değişince güncellenir, kapanınca silinir', () => {
    let height = 23;
    const watched: Element[] = [];
    let resized: () => void = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { resized = cb; }
      observe(el: Element) { watched.push(el); }
      disconnect = disconnect;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height);
    const view = open('demo');
    expect(heightVar()).toBe('23px');
    expect(watched).toEqual([screen.getByRole('note')]);
    height = 46; // yazı büyütüldü ya da ekran döndü
    act(() => resized());
    expect(heightVar()).toBe('46px');
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
    expect(heightVar()).toBe('');
  });

  it('StrictMode çift çalıştırmada değişken yerinde kalır', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(23);
    (window as EnvWindow).__APP_ENV__ = 'demo';
    const view = render(<StrictMode><DemoNotice /></StrictMode>);
    expect(heightVar()).toBe('23px');
    view.unmount();
    expect(heightVar()).toBe('');
  });

  it('gerçek kurulumda sayfaya hiçbir öğe, değişken ya da kural eklenmez', () => {
    const { container } = open('production');
    expect(container).toBeEmptyDOMElement();
    expect(heightVar()).toBe('');
    expect(rules().map((r) => r.cssText).join('\n')).not.toContain('--rp-screen-height');
  });

  it('kâğıtta uyarı gizlidir ve ekran yüksekliği kuralı yalnız ekrana uygulanır', () => {
    open('demo');
    const cls = [...banner()!.classList].find((c) => c.startsWith('ik-'))!;
    const media = rules().filter((r): r is CSSMediaRule => 'media' in r);
    const print = media.filter((r) => r.media.mediaText === 'print' && r.cssText.includes(cls));
    expect(print.map((r) => r.cssText).join()).toMatch(/display:\s*none/);
    expect(media.filter((r) => r.media.mediaText.includes('screen')).map((r) => r.cssText).join()).toContain('--rp-screen-height');
    expect(rules().filter((r) => !('media' in r)).map((r) => r.cssText).join('\n')).not.toContain('--rp-screen-height');
  });
});

it('uygulamanın kendisi uyarıyı sayfanın en üstünde, oturum açılmadan da gösterir', async () => {
  (window as EnvWindow).__APP_ENV__ = 'demo';
  renderApp('/giris', { routes: {} });
  const note = await screen.findByRole('note', {}, { timeout: 20_000 });
  expect(note).toHaveTextContent(TEXT);
  const main = await screen.findByRole('main', {}, { timeout: 20_000 });
  expect(note.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // Odak sırasına girmez.
  expect(note).not.toHaveAttribute('tabindex');
  expect(note.querySelector('a,button,input')).toBeNull();
});

it('yazdırma çerçevesine uyarı ve ekran değişkeni girmez', () => {
  open('demo');
  openPrint(printHtml({ title: 'Mutfak fişi', headers: ['Ürün'], rows: [['Çay']] }));
  const frame = document.querySelector('iframe')!;
  const doc = frame.contentDocument!;
  expect(doc.body.textContent).toContain('Çay');
  expect(doc.documentElement.outerHTML).not.toContain(TEXT);
  expect(doc.documentElement.outerHTML).not.toContain('--rp-');
  frame.remove();
});

describe('diller', () => {
  it('Türkçe dışındaki altı dilin hepsinde ayrı bir çeviri vardır ve uyarı o dile geçer', async () => {
    const others = COMPLETE_LANGUAGES.filter((l) => l !== 'tr');
    expect([...others].sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'ru']);
    open('demo');
    const seen = new Set([TEXT]);
    for (const lang of others) {
      await act(() => setLanguage(lang, { remember: false }));
      const text = t(TEXT);
      expect(text, lang).not.toBe(TEXT);
      expect(screen.getByRole('note')).toHaveTextContent(text);
      seen.add(text);
    }
    expect(seen.size).toBe(7);
  });
});
