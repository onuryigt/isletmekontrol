/**
 * Personel adresi (ör. crm.alanadi.com): tarayıcı bu adresteyken yönetim
 * paneli `/panel` altında açılır; müşteri yolları açılmaz. Yetki değişmez:
 * yönetim paneli yine platform rolü ve iki adımlı doğrulama ister.
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { accountSummary, ownerAccess, user } from '../../test/fakeApi';

const account = (over: Record<string, unknown> = {}) => ({ ...accountSummary(ownerAccess()), ...over });
import { renderApp } from '../../test/render';

// jsdom'un adresi `localhost`: personel adresi olarak ayarlanır. Modül
// yüklenmeden önce (menü yolları açılışta hesaplanır).
vi.hoisted(() => {
  window.__APP_STAFF_HOST__ = 'localhost';
  window.__APP_SITE_HOST__ = 'app.ornek.test';
});

const adminMe = { isPlatformAdmin: true, role: 'ADMIN', twoFactorEnabled: true, sessionMinutes: 120 };

function routes(platformMe: unknown = adminMe, accounts: unknown[] = []) {
  return {
    'GET /me': { user, accounts },
    'POST /auth/login': { accessToken: 'tok', user, accounts },
    'GET /platform/me': platformMe,
  };
}

async function login() {
  await userEvent.type(await screen.findByLabelText(/E-posta/), 'ayse@ornek.com');
  await userEvent.type(screen.getByLabelText(/Parola/), 'gizli-parola');
  await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('personel adresi', () => {
  it('/panel yönetim panelini açar (iki adımlı doğrulama istenir), müşteri paneli değil', async () => {
    const { api } = renderApp('/panel', { token: 'tok', routes: routes() });
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/panel');
    // Müşteri hesabı verisi istenmez.
    expect(api.calls.some((c) => c.headers['X-Account-Id'])).toBe(false);
  });

  it('/ giriş yapmamış kişiyi girişe, girişten sonra /panel yönetim paneline götürür', async () => {
    renderApp('/', { routes: routes() });
    expect(await screen.findByRole('button', { name: 'Giriş yap' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/giris');
    // Personel adresinde müşteri kaydı önerilmez.
    expect(screen.queryByRole('link', { name: 'Ücretsiz deneyin' })).not.toBeInTheDocument();
    await login();
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/);
  });

  it('hesabı olan kişi de girişten sonra /panel (müşteri hesap seçimi değil)', async () => {
    renderApp('/giris', { routes: routes(adminMe, [account(), account({ id: 'acc-2', name: 'İkinci' })]) });
    await login();
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/);
  });

  it('/panel alt yolu doğrudan açılır', async () => {
    renderApp('/panel/hesaplar', { token: 'tok', routes: routes() });
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/hesaplar');
  });

  it('eski /yonetim bağlantıları /panel altına yönlenir', async () => {
    renderApp('/yonetim/destek?durum=open', { token: 'tok', routes: routes() });
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/destek');
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?durum=open');
  });

  it.each(['/kayit', '/hesaplar', '/m', '/satis', '/fiyatlar'])('müşteri yolu %s açılmaz: bilgi ekranı, döngü yok', async (path) => {
    const { api } = renderApp(path, { token: 'tok', routes: routes(adminMe, [account()]) });
    expect(await screen.findByText(/Bu adres yalnız platform ekibi içindir/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(path);
    expect(screen.getByRole('link', { name: 'Müşteri adresine git' })).toHaveAttribute('href', `http://app.ornek.test${path}`);
    expect(api.calls.some((c) => c.headers['X-Account-Id'])).toBe(false);
    await userEvent.click(screen.getByRole('link', { name: 'Yönetim paneline git' }));
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/);
  });

  it('müşteri hesabıyla giren kişi yönetim paneline giremez (ret ekranı, müşteri paneline düşmez)', async () => {
    renderApp('/panel', { token: 'tok', routes: routes({ isPlatformAdmin: false }, [account()]) });
    expect(await screen.findByText('Bu alan yalnızca platform yöneticileri içindir.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Doğrulama kodu/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Çıkış yap' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ana sayfaya dön' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
  });
});
