import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { reply } from '../test/fakeApi';
import { roofShortcut } from './roofShortcuts';

type Dom = { reconfigure(options: { url: string }): void };
const dom = (globalThis as unknown as { jsdom: Dom }).jsdom;
const first = window.location.href;

/** Adres modül yüklenirken okunur: önce adres değişir, sonra modüller baştan yüklenir. */
async function at(url: string) {
  dom.reconfigure({ url });
  vi.resetModules();
  return import('./roofLinks');
}

afterEach(() => {
  cleanup();
  dom.reconfigure({ url: first });
  vi.resetModules();
});

describe('Roof POS giriş adresleri', () => {
  it.each(['https://roofpos.com/', 'https://www.roofpos.com/fiyatlar?ref=ilan'])('tanıtım sitesi %s: panel, kayıt ve kasa kendi adreslerine gider', async (url) => {
    const m = await at(url);
    expect(m.roofStorefront).toBe(true);
    // www ayrı bir site sayılmaz.
    expect(m.siteOrigin).toBe('https://roofpos.com');
    expect(m.siteLinks).toEqual({
      login: 'https://app.roofpos.com/giris', signup: 'https://app.roofpos.com/kayit', panel: 'https://app.roofpos.com/panel', cashRegister: 'https://pos.roofpos.com/satis',
    });
  });

  it.each([
    'https://kasa.example.com/', 'https://test.example.com/', 'http://localhost:5173/', 'https://app.roofpos.com/',
    'http://roofpos.com/', 'https://roofpos.com.example.com/', 'https://benimroofpos.com/', 'https://roofpos.com:8443/',
  ])('%s kendi içinde kalır', async (url) => {
    const m = await at(url);
    expect(m.roofStorefront).toBe(false);
    expect(m.siteOrigin).toBe(new URL(url).origin);
    expect([m.siteLinks.login, m.siteLinks.signup, m.siteLinks.panel]).toEqual(['/giris', '/kayit', '/panel']);
  });

  it('başka cihazın eşleme adresi: yeni panelde kasa adresi, eski kurulumda kendi adresi', async () => {
    const { pairingAddress } = await at('https://app.roofpos.com/panel');
    expect(pairingAddress('https://app.roofpos.com', '/satis')).toBe('https://pos.roofpos.com/satis');
    expect(pairingAddress('https://www.roofpos.com', '/satis')).toBe('https://pos.roofpos.com/satis');
    for (const old of ['https://kasa.example.com', 'http://localhost:5173', 'https://pos.roofpos.com', 'https://app.roofpos.com.example.com']) {
      expect(pairingAddress(old, '/satis')).toBe(old + '/satis');
    }
  });

  async function open(url: string) {
    await at(url);
    const { renderApp } = await import('../test/render');
    renderApp(new URL(url).pathname, { routes: { 'GET /billing/plans': () => reply(503, {}) } });
    return screen.findByRole('contentinfo');
  }
  const hrefs = (root: HTMLElement, name: string) => within(root).getAllByRole('link', { name }).map((a) => a.getAttribute('href'));

  it('tanıtım sayfasında gerçek kasa, örnek kasa ve panel ayrı bağlantılardır', async () => {
    const footer = await open('https://roofpos.com/');
    expect(hrefs(footer, 'Kasayı aç')).toEqual(['https://pos.roofpos.com/satis']);
    expect(hrefs(footer, 'Örnek kasa')).toEqual(['/ornek-kasa']);
    expect(hrefs(footer, 'Panel girişi')).toEqual(['https://app.roofpos.com/giris']);
    for (const href of hrefs(document.body, 'Ücretsiz deneyin')) expect(href).toBe('https://app.roofpos.com/kayit');
    expect(document.head.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe('https://roofpos.com/');
  });

  it('eski kurulumun tanıtım sayfası değişmez', async () => {
    const footer = await open('https://kasa.example.com/');
    expect(within(footer).queryByRole('link', { name: 'Kasayı aç' })).toBeNull();
    expect(hrefs(footer, 'Giriş yap')).toEqual(['/giris']);
    for (const href of hrefs(document.body, 'Ücretsiz deneyin')) expect(href).toBe('/kayit');
    expect(document.body.innerHTML).not.toContain('roofpos.com/');
  });
});

describe('ana ekran kısayolları', () => {
  it.each([
    ['hq.roofpos.com', '/panel', 'HQ'], ['HQ.roofpos.com', '/satis', 'HQ'], ['team.roofpos.com', '/giris', 'Team'],
    ['roofpos.com', '/', 'site'], ['www.roofpos.com', '/fiyatlar', 'site'], ['app.roofpos.com', '/panel', 'app'],
    ['pos.roofpos.com', '/', 'pos'], ['pos.roofpos.com', '/satis/', 'pos'], ['app.roofpos.com', '/satis', 'pos'],
    ['pos.roofpos.com', '/satis/paket', 'delivery'], ['pos.roofpos.com', '/satis/musteri-ekrani', 'display'],
    ['app.roofpos.com', '/m/kurye', 'courier'], ['app.roofpos.com', '/m', 'staff'], ['app.roofpos.com', '/m/vardiya', 'staff'],
    ['app.roofpos.com', '/mutfak', 'kitchen'], ['app.roofpos.com', '/uye', 'member'], ['menu.roofpos.com', '/menu/kafe', 'menu'],
  ])('%s%s → %s', (host, path, key) => expect(roofShortcut(host, path)).toBe(key));

  it.each(['kasa.example.com', 'test.example.com', 'localhost', 'hq.roofpos.com.example.com', 'xhq.roofpos.com', 'api.roofpos.com'])('%s eski kısayolunu korur', (host) => {
    for (const path of ['/', '/panel', '/satis', '/m/kurye']) expect(roofShortcut(host, path)).toBeNull();
  });
});
