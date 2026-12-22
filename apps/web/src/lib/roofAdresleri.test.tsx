import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { reply } from '../test/fakeApi';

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
    'https://pos.roofpos.com.example.com/', 'https://pos.roofpos.com:8443/', 'http://pos.roofpos.com/',
  ])('%s kendi içinde kalır', async (url) => {
    const m = await at(url);
    expect(m.roofStorefront).toBe(false);
    expect(m.registerLink('terminals')).toBe('/panel/satis-ekrani/terminaller');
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

it.each(['tek hesap', 'hesap seçimi', 'yetkisiz'])('kasadan terminal ayarlarına giriş · %s', async mode => {
  await at('https://app.roofpos.com/panel/satis-ekrani/terminaller');
  const { moduleTarget } = await import('./staffSite');
  expect(moduleTarget('/panel/satis-ekrani/terminaller')).toBe('/panel/satis-ekrani/terminaller');
  const path = '/panel/satis-ekrani/terminaller';
  for (const bad of [path + '?next=https://example.com', path + '/..', '//app.roofpos.com' + path, '/yonetim', '/panel/ekip']) {
    expect(moduleTarget(bad)).toBeNull();
  }
  const { accountSummary, ownerAccess, signedInRoutes, user, BRANCH_ID, BUSINESS_ID } = await import('../test/fakeApi');
  const { renderApp } = await import('../test/render');
  const { default: userEvent } = await import('@testing-library/user-event');
  const owner = ownerAccess();
  const access = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: mode === 'yetkisiz' ? undefined : 'ACCOUNT' as const }, modules: { POS: true } };
  const accounts = [accountSummary(access)];
  if (mode === 'hesap seçimi') accounts.push({ ...accounts[0], id: 'other', name: 'İkinci Hesap' });
  const { api } = renderApp(path, { routes: {
    ...signedInRoutes(access),
    'GET /me': { user, accounts },
    'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Deneme' }],
    'GET /pos/terminals': [], 'GET /pos/staff': [],
    'POST /auth/login': { accessToken: 'tok', user, accounts },
  } });
  await userEvent.type(await screen.findByLabelText(/E-posta/), user.email);
  await userEvent.type(screen.getByLabelText(/Parola/), 'deneme');
  await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
  if (mode === 'hesap seçimi') {
    await screen.findByText('İkinci Hesap');
    expect(api.find('GET', '/pos/terminals')).toHaveLength(0);
    await userEvent.click(screen.getByText(accounts[0].name));
  }
  if (mode === 'yetkisiz') {
    await screen.findByRole('heading', { name: 'Merhaba Ayşe' });
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/);
    expect(api.find('GET', '/pos/terminals')).toHaveLength(0);
    return;
  }
  expect(await screen.findByRole('button', { name: 'Terminal ekle' })).toBeVisible();
  expect(screen.getByTestId('location')).toHaveTextContent(path);
  expect(api.find('POST', '/pos/terminal/pair')).toHaveLength(0);
});

it('panel yalnız Asistan sekmesiyle tek işletmenin logo seçimini korur', async () => {
  await at('https://app.roofpos.com/giris');
  const { moduleTarget } = await import('./staffSite');
  const assistant = '/panel/yapay-zeka?sekme=asistan';
  const logo = '/panel/isletmeler?logo=22222222-2222-4222-8222-222222222222';
  for (const path of [assistant, logo]) {
    expect(moduleTarget(path)).toBe(path);
    for (const suffix of ['&next=https://example.com', '&logo=ikinci', '#ek', '%2f..']) {
      expect(moduleTarget(path + suffix)).toBeNull();
    }
  }
  expect(moduleTarget('/panel/yapay-zeka?sekme=ayarlar')).toBeNull();
  expect(moduleTarget('/panel/isletmeler?logo=//example.com')).toBeNull();
});

it('kasadaki Asistan giriş ve hesap seçiminden sonra yetkili panelde açılır', async () => {
  const path = '/panel/yapay-zeka?sekme=asistan';
  await at('https://app.roofpos.com' + path);
  const { accountSummary, ownerAccess, signedInRoutes, user } = await import('../test/fakeApi');
  const { renderApp } = await import('../test/render');
  const { default: userEvent } = await import('@testing-library/user-event');
  const owner = ownerAccess();
  const access = { ...owner, permissions: { ...owner.permissions, AI_USE: 'ACCOUNT' as const } };
  const account = accountSummary(access);
  const accounts = [account, { ...account, id: 'other', name: 'İkinci Hesap' }];
  const { api } = renderApp(path, { routes: {
    ...signedInRoutes(access), 'GET /me': { user, accounts },
    'POST /auth/login': { accessToken: 'tok', user, accounts },
    'GET /ai': reply(403, { message: 'Deneme' }),
  } });
  await userEvent.type(await screen.findByLabelText(/E-posta/), user.email);
  await userEvent.type(screen.getByLabelText(/Parola/), 'deneme');
  await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
  await screen.findByText('İkinci Hesap');
  expect(api.find('GET', '/ai')).toHaveLength(0);
  await userEvent.click(screen.getByText(account.name));
  expect(await screen.findByRole('tab', { name: 'Asistan' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?sekme=asistan');
}, 20000);

it.each(['menü', 'diğer sekme'])('çıkıştan sonra sıradaki kişi önceki terminal ayarlarına dönmez · %s', async mode => {
  const path = '/panel/satis-ekrani/terminaller';
  await at('https://app.roofpos.com' + path);
  const { accountSummary, ownerAccess, signedInRoutes, user, ACCOUNT_ID, BRANCH_ID, BUSINESS_ID } = await import('../test/fakeApi');
  const { renderApp } = await import('../test/render');
  const { default: userEvent } = await import('@testing-library/user-event');
  const { act } = await import('@testing-library/react');
  const owner = ownerAccess();
  const access = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT' as const }, modules: { POS: true } };
  const accounts = [accountSummary(access)];
  const nextUser = { ...user, id: 'ikinci', email: 'ikinci@example.com' };
  let current = user;
  const { api } = renderApp(path, { token: 'ilk', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(access),
    'GET /me': () => ({ user: current, accounts }),
    'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Deneme' }],
    'GET /pos/terminals': [], 'GET /pos/staff': [],
    'POST /auth/logout': {},
    'POST /auth/login': () => {
      current = nextUser;
      return { accessToken: 'ikinci', user: nextUser, accounts };
    },
  } });
  expect(await screen.findByRole('button', { name: 'Terminal ekle' })).toBeVisible();
  if (mode === 'menü') {
    await userEvent.click(screen.getByRole('button', { name: 'Kullanıcı menüsü' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Çıkış yap' }));
  } else {
    act(() => {
      localStorage.removeItem('ik.token');
      window.dispatchEvent(new StorageEvent('storage', { key: 'ik.token', oldValue: 'ilk' }));
    });
  }
  await userEvent.type(await screen.findByLabelText(/E-posta/), nextUser.email);
  const previous = api.find('GET', '/pos/terminals').length;
  await userEvent.type(screen.getByLabelText(/Parola/), 'deneme');
  await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
  await screen.findByRole('heading', { name: /Merhaba/ });
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/);
  expect(api.find('GET', '/pos/terminals')).toHaveLength(previous);
}, 20000);
