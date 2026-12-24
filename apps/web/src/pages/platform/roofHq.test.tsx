// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://hq.roofpos.com/"}
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderApp } from '../../test/render';
import { user } from '../../test/fakeApi';
import { PLATFORM_SESSION_KEY } from './platformApi';
import { adminPath, customerSiteUrl, moduleTarget, PARTNER_REQUEST, roofPortal } from '../../lib/staffSite';

afterEach(() => { sessionStorage.clear(); localStorage.clear(); });

it('HQ açılışı ve yalnız izin verilen dönüş yolları', async () => {
  expect(roofPortal()).toBe('HQ');
  expect(roofPortal('HQ.roofpos.com.evil.test')).toBeNull();
  expect(adminPath()).toBe('/panel');
  expect(customerSiteUrl()).toBe('https://app.roofpos.com/');
  expect(moduleTarget('//another.test')).toBeNull();
  expect(moduleTarget(PARTNER_REQUEST)).toBe(PARTNER_REQUEST);
  renderApp('/', { routes: {} });
  await screen.findByRole('heading', { name: 'Roof POS HQ' });
  expect(screen.queryByText('Ücretsiz deneyin')).toBeNull();
});

it('sahip ekip rollerini yönetir, başka alan adına görev veremez', async () => {
  sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: new Date(Date.now() + 60000).toISOString() }));
  const { api } = renderApp('/panel/ekip', { token: 'owner', routes: {
    'GET /me': { user, accounts: [] },
    'GET /platform/me': { isPlatformAdmin: true, role: 'ADMIN', twoFactorEnabled: true, sessionMinutes: 120 },
    'GET /platform/staff': { items: [] },
  } });
  expect(await screen.findByRole('link', { name: 'team.roofpos.com' })).toHaveAttribute('href', 'https://team.roofpos.com');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'SUPPORT' } });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'destek@roofpos.com.example.org' } });
  expect(screen.getByText('Yetkiyi incele')).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'destek@roofpos.com' } });
  expect(screen.getByText('Yetkiyi incele')).toBeEnabled();
  expect(api.find('POST', '/platform/staff')).toHaveLength(0);
});

it('deneme kurulumunda sunucudan verilen bağlantıyla parola belirlenir; bağlantısız sayfa kapalı kalır', async () => {
  const env = window as Window & { __APP_ENV__?: string };
  const initial = env.__APP_ENV__;
  env.__APP_ENV__ = 'demo';
  try {
    const closed = renderApp('/sifre-yenile', { routes: {} });
    expect(await screen.findByText(/parola yenileme e-postası gönderilmez/)).toBeVisible();
    closed.unmount();
    const { api } = renderApp('/sifre-yenile#kayit.gizli', { routes: { 'POST /auth/password/reset': { ok: true } } });
    fireEvent.change(await screen.findByLabelText(/^Yeni parola \*/), { target: { value: 'uzun-parola-1' } });
    fireEvent.change(screen.getByLabelText(/tekrar/), { target: { value: 'uzun-parola-1' } });
    fireEvent.submit(document.querySelector('form')!);
    expect(await screen.findByRole('link', { name: 'Giriş yap' })).toHaveAttribute('href', '/giris');
    expect(api.find('POST', '/auth/password/reset')[0].body).toEqual({ token: 'kayit.gizli', password: 'uzun-parola-1' });
  } finally {
    if (initial === undefined) delete env.__APP_ENV__;
    else env.__APP_ENV__ = initial;
  }
});
