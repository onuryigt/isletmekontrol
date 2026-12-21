import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { accountSummary, ownerAccess, reply, signedInRoutes, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

async function login() {
  await userEvent.type(screen.getByLabelText(/E-posta/), 'ayse@ornek.com');
  await userEvent.type(screen.getByLabelText(/Parola/), 'gizli-parola');
  await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
}

describe('giriş: iki adımlı doğrulama (G10)', () => {
  it('parolanın ardından kod sorar; "bu cihazı hatırla" jetonu saklanır ve sonraki girişte gönderilir', async () => {
    const access = ownerAccess();
    const { api } = renderApp('/giris', {
      routes: {
        ...signedInRoutes(access),
        'POST /auth/login': { twoFactorRequired: true, challenge: 'adim-jetonu', expiresInSeconds: 300 },
        'POST /auth/login/2fa': (r: { body: { code: string } }) =>
          r.body.code === '123456' ? { accessToken: 'tok', user, accounts: [accountSummary(access)], deviceToken: 'tdv_cihaz', backupCodeUsed: false } : reply(400, { message: 'Kod doğru değil.' }),
      },
    });
    await login();
    const code = await screen.findByLabelText(/Doğrulama kodu/);
    expect(localStorage.getItem('ik.token')).toBeNull();
    await userEvent.type(code, '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Doğrula' }));
    expect(await screen.findByText('Kod doğru değil.')).toBeInTheDocument();
    await userEvent.clear(code);
    await userEvent.type(code, '123456');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Bu cihazı 30 gün hatırla' }));
    await userEvent.click(screen.getByRole('button', { name: 'Doğrula' }));
    expect(await screen.findByRole('heading', { name: 'Merhaba Ayşe' })).toBeInTheDocument();
    expect(api.find('POST', '/auth/login/2fa').at(-1)!.body).toEqual({ challenge: 'adim-jetonu', code: '123456', rememberDevice: true });
    expect(localStorage.getItem('ik.token')).toBe('tok');
    expect(localStorage.getItem('ik.device')).toBe('tdv_cihaz');
  });

  it('hatırlanan cihaz jetonu girişte gönderilir; yedek kod seçeneği alanı değiştirir', async () => {
    localStorage.setItem('ik.device', 'tdv_eski');
    const { api } = renderApp('/giris', {
      routes: { 'POST /auth/login': { twoFactorRequired: true, challenge: 'c', expiresInSeconds: 300 } },
    });
    await login();
    expect(api.find('POST', '/auth/login')[0].body).toEqual({ email: 'ayse@ornek.com', password: 'gizli-parola', deviceToken: 'tdv_eski' });
    await screen.findByLabelText(/Doğrulama kodu/);
    await userEvent.click(screen.getByRole('button', { name: 'Telefonum yanımda değil: yedek kod kullan' }));
    expect(screen.getByLabelText(/Yedek kod/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Geri dön' }));
    expect(screen.getByRole('button', { name: 'Giriş yap' })).toBeInTheDocument();
  });
});
