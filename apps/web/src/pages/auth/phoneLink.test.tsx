/** Telefonu QR ile bağlama sayfası: docs/sozlesme/yonetici-oturum-yonetimi.md 3. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const token = `${ACCOUNT_ID}.kimlik.gizli`;
const preview = (mode: string) => ({ mode, accountName: 'Yılmaz Gıda', fullName: 'Mehmet Kaya', emailHint: mode === 'LOGIN' ? 'm***@ornek.com' : null, expiresAt: '2030-01-01T00:00:00Z' });

describe('telefonu bağlama sayfası', () => {
  it('parolası olan kendi parolasıyla girer; yanlış parola yazılır', async () => {
    let wrong = true;
    const { api } = renderApp(`/m/baglan#${token}`, { token: 'baskasi', accountId: ACCOUNT_ID, routes: {
      ...signedInRoutes(staffAccess()), 'POST /auth/phone-link/preview': preview('LOGIN'),
      'POST /auth/phone-link/login': () => (wrong ? reply(401, { code: 'PHONE_LINK_WRONG_PASSWORD', message: 'Parola hatalı.', attemptsLeft: 4 }) : { accessToken: 'yeni', user: {} }),
    } });
    await userEvent.type(await screen.findByLabelText('Parola'), 'parola-123');
    await userEvent.click(screen.getByRole('button', { name: 'Telefonumu bağla' }));
    expect(await screen.findByText('Parola hatalı.')).toBeInTheDocument();
    expect(screen.getByText('Kalan deneme: 4')).toBeInTheDocument();
    // Telefonda açık olan başkasının oturumu yanlış parolayla kapanmaz.
    expect(localStorage.getItem('ik.token')).toBe('baskasi');
    expect(api.find('POST', '/auth/phone-link/login')[0].headers).not.toHaveProperty('Authorization');
    wrong = false;
    await userEvent.click(screen.getByRole('button', { name: 'Telefonumu bağla' }));
    await waitFor(() => expect(localStorage.getItem('ik.token')).toBe('yeni'));
    expect(api.find('POST', '/auth/phone-link/login')[1].body).toEqual({ token, password: 'parola-123' });
    expect(localStorage.getItem('ik.account')).toBe(ACCOUNT_ID);
  });

  it('kasa personeli e-posta ve parolasını onaylarla kurar', async () => {
    const { api } = renderApp(`/m/baglan#${token}`, { routes: {
      ...signedInRoutes(staffAccess()), 'POST /auth/phone-link/preview': preview('SETUP'), 'POST /auth/phone-link/setup': { accessToken: 'kurulan', user: {} },
    } });
    // Anahtar açılır açılmaz adresten silinir: tarayıcı geçmişinde ve paylaşılan adreste kalmaz.
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-hash', ''));
    expect(screen.getByTestId('location')).toHaveTextContent('/m/baglan');
    expect(api.find('POST', '/auth/phone-link/preview')[0].body).toEqual({ token });
    await userEvent.type(await screen.findByLabelText('E-posta'), 'mehmet@ornek.com');
    await userEvent.type(screen.getByLabelText('Parola belirleyin'), 'parola-123');
    expect(screen.getByRole('button', { name: 'Telefonumu bağla' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Telefonumu bağla' }));
    await waitFor(() => expect(localStorage.getItem('ik.token')).toBe('kurulan'));
    expect(api.find('POST', '/auth/phone-link/setup')[0].body).toEqual({ token, email: 'mehmet@ornek.com', password: 'parola-123', acceptTerms: true, acceptPrivacyNotice: true });
  });

  it('iki adımlı doğrulamada kod istenir; geçersiz bağlantı açıkça yazılır', async () => {
    const { api, unmount } = renderApp(`/m/baglan#${token}`, { routes: {
      ...signedInRoutes(staffAccess()), 'POST /auth/phone-link/preview': preview('LOGIN'),
      'POST /auth/phone-link/login': { twoFactorRequired: true, challenge: 'soru', expiresInSeconds: 300 }, 'POST /auth/login/2fa': { accessToken: 'iki', user: {} },
    } });
    await userEvent.type(await screen.findByLabelText('Parola'), 'parola-123');
    await userEvent.click(screen.getByRole('button', { name: 'Telefonumu bağla' }));
    await userEvent.type(await screen.findByLabelText('Doğrulama kodu'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Doğrula' }));
    await waitFor(() => expect(api.find('POST', '/auth/login/2fa')[0]?.body).toMatchObject({ challenge: 'soru', code: '123456' }));
    await waitFor(() => expect(localStorage.getItem('ik.account')).toBe(ACCOUNT_ID));
    unmount();
    localStorage.clear();
    renderApp(`/m/baglan#${token}`, { routes: { 'POST /auth/phone-link/preview': () => reply(404, { code: 'PHONE_LINK_INVALID', message: 'Bağlantı geçersiz ya da kullanılmış.' }) } });
    expect(await screen.findByText('Bağlantı geçersiz ya da kullanılmış.')).toBeInTheDocument();
  });
});
