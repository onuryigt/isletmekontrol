/**
 * İşletmesiz platform yöneticisi: hiçbir hesaba üye değil. Girişte doğrudan
 * yönetim paneline gider; müşteri paneli yollarında bilgi ekranı görür.
 * Hesabı olmayan sıradan kişinin akışı değişmez.
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { reply, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const adminMe = { isPlatformAdmin: true, role: 'ADMIN', twoFactorEnabled: true, sessionMinutes: 120 };

function routes(platformMe: unknown = adminMe) {
  return {
    'GET /me': { user, accounts: [] },
    'POST /auth/login': { accessToken: 'tok', user, accounts: [] },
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

describe('işletmesiz platform yöneticisi', () => {
  it('giriş yapınca doğrudan yönetim paneline gider (iki adımlı doğrulama yine istenir)', async () => {
    renderApp('/giris', { routes: routes() });
    await login();
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/yonetim');
    expect(screen.queryByText(/Henüz bir hesaba üye değilsiniz/)).not.toBeInTheDocument();
  });

  it('2FA kurulmamışsa kurulum ekranı açılır', async () => {
    renderApp('/giris', { routes: routes({ ...adminMe, twoFactorEnabled: false }) });
    await login();
    expect(await screen.findByText('İki adımlı doğrulamayı kurun')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/yonetim');
  });

  it('müşteri paneli yolunda bilgi ekranı görür, yönlendirme döngüsü yok', async () => {
    const { api } = renderApp('/panel/kisiler', { token: 'tok', routes: routes() });
    expect(await screen.findByText('Bu hesap yalnız yönetim paneli içindir')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler');
    // Hesap verisi istenmez.
    expect(api.calls.some((c) => c.headers['X-Account-Id'])).toBe(false);
    await userEvent.click(screen.getByRole('link', { name: 'Yönetim paneline git' }));
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/yonetim');
  });

  it('hesap seçme sayfasında yeni hesap açma yerine bilgi ekranı', async () => {
    renderApp('/hesaplar', { token: 'tok', routes: routes() });
    expect(await screen.findByText('Bu hesap yalnız yönetim paneli içindir')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yeni hesap aç' })).not.toBeInTheDocument();
  });

  it('personel ekranı yolunda da bilgi ekranı', async () => {
    renderApp('/m', { token: 'tok', routes: routes() });
    expect(await screen.findByText('Bu hesap yalnız yönetim paneli içindir')).toBeInTheDocument();
  });
});

describe('hesabı olmayan sıradan kişi (değişmedi)', () => {
  it('girişten sonra hesap seçme sayfasına gider', async () => {
    renderApp('/giris', { routes: routes({ isPlatformAdmin: false }) });
    await login();
    expect(await screen.findByText('Henüz bir hesaba üye değilsiniz')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/hesaplar'));
  });

  it('platform sorgusu hata verirse de hesap seçmeye gider', async () => {
    renderApp('/panel', { token: 'tok', routes: routes(reply(500, { message: 'hata' })) });
    expect(await screen.findByText('Henüz bir hesaba üye değilsiniz')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/hesaplar');
  });
});
