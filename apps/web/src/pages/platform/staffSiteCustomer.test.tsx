/**
 * Müşteri adresi (bugünkü site): personel adresi ayarlıysa `/yonetim`
 * oraya (`/panel`) gönderilir; ayarlı değilse hiçbir şey değişmez.
 */
import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { accountSummary, ownerAccess, signedInRoutes, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { siteNavigation } from '../../routes';

const adminMe = { isPlatformAdmin: true, role: 'ADMIN', twoFactorEnabled: true, sessionMinutes: 120 };

function routes() {
  return {
    'GET /me': { user, accounts: [] },
    'GET /platform/me': adminMe,
  };
}

let go: ReturnType<typeof vi.fn>;
const original = siteNavigation.go;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  go = vi.fn();
  siteNavigation.go = go as unknown as typeof siteNavigation.go;
});
afterEach(() => {
  siteNavigation.go = original;
  delete window.__APP_STAFF_HOST__;
  delete window.__APP_SITE_HOST__;
  localStorage.clear();
  sessionStorage.clear();
});

describe('müşteri adresi, personel adresi ayarlı değil (bugünkü davranış)', () => {
  it('/yonetim burada açılır; başka adrese gidilmez', async () => {
    renderApp('/yonetim/hesaplar', { token: 'tok', routes: routes() });
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/yonetim/hesaplar');
    expect(go).not.toHaveBeenCalled();
  });

  it('personel adresi müşteri adresiyle aynı yazılmışsa ayar yok sayılır (döngü yok)', async () => {
    window.__APP_STAFF_HOST__ = 'localhost';
    window.__APP_SITE_HOST__ = 'localhost';
    renderApp('/yonetim', { token: 'tok', routes: routes() });
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(go).not.toHaveBeenCalled();
  });

  it('müşteri paneli /panel değişmez', async () => {
    window.__APP_SITE_HOST__ = 'localhost';
    const access = ownerAccess();
    renderApp('/panel', { token: 'tok', accountId: access.account.id, routes: signedInRoutes(access) });
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Doğrulama kodu/)).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/panel');
  });
});

describe('müşteri adresi, personel adresi ayarlı', () => {
  beforeEach(() => {
    window.__APP_STAFF_HOST__ = 'crm.ornek.test';
    window.__APP_SITE_HOST__ = 'localhost';
  });

  it('/yonetim alt yolu sorgusuyla personel adresine (/panel) gider; panel burada açılmaz', async () => {
    const { api } = renderApp('/yonetim/destek?durum=open', { token: 'tok', routes: routes() });
    await waitFor(() => expect(go).toHaveBeenCalledWith('http://crm.ornek.test/panel/destek?durum=open'));
    expect(screen.queryByLabelText(/Doğrulama kodu/)).not.toBeInTheDocument();
    // Yönetim uçları bu adreste sorulmaz.
    expect(api.calls.some((c) => c.path.startsWith('/platform'))).toBe(false);
  });

  it('işletmesiz platform yöneticisi girişten sonra da personel adresine gider', async () => {
    renderApp('/', { token: 'tok', routes: routes() });
    await waitFor(() => expect(go).toHaveBeenCalledWith('http://crm.ornek.test/panel'));
  });

  it('müşteri paneli ve hesap seçimi değişmez', async () => {
    const access = ownerAccess();
    renderApp('/panel', { token: 'tok', accountId: access.account.id, routes: { ...signedInRoutes(access), 'GET /me': { user, accounts: [accountSummary(access)] } } });
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(go).not.toHaveBeenCalled();
    expect(screen.getByTestId('location')).toHaveTextContent('/panel');
  });
});
