import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { accountSummary, ACCOUNT_ID, ownerAccess, reply, signedInRoutes, staffAccess, user } from '../test/fakeApi';
import { renderApp } from '../test/render';

const smsOn = { 'GET /auth/phone/config': { required: true, codeLength: 6, ttlMinutes: 5, resendSeconds: 60, smsDelivered: true } };
const codeSent = { sent: true, expiresAt: '2026-12-12T12:05:00.000Z', retryAfterSec: 60, smsDelivered: true };

async function fillSignup() {
  await userEvent.type(screen.getByLabelText('Ad soyad'), 'Ayşe Yılmaz');
  await userEvent.type(screen.getByLabelText(/^E-posta/), 'ayse@ornek.com');
  await userEvent.type(screen.getByLabelText(/^Cep telefonu/), '0532 123 45 67');
  await userEvent.type(screen.getByLabelText(/^Parola/), 'gizli-parola');
  await userEvent.type(screen.getByLabelText('İşletme adı'), 'Yılmaz Kafe');
  await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
  await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
}

describe('SMS ile telefon doğrulaması: kayıt', () => {
  it('doğrulama kapalıysa kod alanı görünmez', async () => {
    renderApp('/kayit', { routes: {} });
    await screen.findByLabelText('Ad soyad');
    expect(screen.queryByLabelText('SMS kodu')).not.toBeInTheDocument();
  });

  it('panelde kayıtta SMS doğrulaması kapalıysa kayıt yalnız e-postayla gönderilir', async () => {
    const access = ownerAccess();
    const { api } = renderApp('/kayit', {
      routes: {
        'GET /auth/phone/config': { required: false, codeLength: 6, ttlMinutes: 5, resendSeconds: 60, smsDelivered: true },
        ...signedInRoutes(access),
        'POST /auth/signup': { accessToken: 'yeni', user, account: access.account, business: { id: 'b', name: 'Yılmaz Kafe' }, branch: { id: 's', name: 'Merkez' } },
      },
    });
    await fillSignup();
    expect(screen.queryByLabelText('SMS kodu')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hesabımı oluştur' }));
    await waitFor(() => expect(api.find('POST', '/auth/signup')).toHaveLength(1));
    expect(api.find('POST', '/auth/signup')[0].body).not.toHaveProperty('phoneCode');
    expect(api.find('POST', '/auth/phone/code')).toHaveLength(0);
  });

  it('kod istenmeden kayıt gönderilmez; kodla kayıt olunur', async () => {
    const access = ownerAccess();
    const { api } = renderApp('/kayit', {
      routes: {
        ...smsOn,
        ...signedInRoutes(access),
        'POST /auth/phone/code': codeSent,
        'POST /auth/signup': { accessToken: 'yeni', user, account: access.account, business: { id: 'b', name: 'Yılmaz Kafe' }, branch: { id: 's', name: 'Merkez' } },
      },
    });
    await fillSignup();
    expect(await screen.findByLabelText('SMS kodu')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hesabımı oluştur' }));
    expect(await screen.findByText(/Önce "Kod gönder"/)).toBeInTheDocument();
    expect(api.find('POST', '/auth/signup')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Kod gönder' }));
    await waitFor(() => expect(api.find('POST', '/auth/phone/code')[0]?.body).toEqual({ phone: '0532 123 45 67' }));
    expect(await screen.findByRole('button', { name: /Yeniden gönder \(\d+ sn\)/ })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('SMS kodu'), '12a3456');
    expect(screen.getByLabelText('SMS kodu')).toHaveValue('123456');
    await userEvent.click(screen.getByRole('button', { name: 'Hesabımı oluştur' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel'));
    expect(api.find('POST', '/auth/signup')[0].body).toMatchObject({ phone: '0532 123 45 67', phoneCode: '123456' });
  });

  it('kod gönderilemezse sunucunun mesajını gösterir', async () => {
    renderApp('/kayit', {
      routes: { ...smsOn, 'POST /auth/phone/code': reply(429, { message: 'Çok sık kod istendi. 60 saniye sonra yeniden deneyin.' }) },
    });
    await userEvent.type(await screen.findByLabelText(/^Cep telefonu/), '0532 123 45 67');
    await userEvent.click(await screen.findByRole('button', { name: 'Kod gönder' }));
    expect(await screen.findByText(/Çok sık kod istendi/)).toBeInTheDocument();
  });
});

describe('SMS ile telefon doğrulaması: Telefonum', () => {
  it('doğrulanmamış telefonu gösterir; yeni numarayı kodla kaydeder', async () => {
    const me = { ...user, phone: '+905321234567', phoneVerified: false };
    const access = staffAccess();
    const { api } = renderApp('/m/verilerim', {
      token: 'tok',
      accountId: ACCOUNT_ID,
      routes: {
        ...signedInRoutes(access),
        ...smsOn,
        'GET /me': { user: me, accounts: [accountSummary(access)] },
        'POST /me/phone/code': codeSent,
        'PUT /me/phone': { user: { ...me, phone: '+905339998877', phoneVerified: true } },
      },
    });
    expect(await screen.findByText('Doğrulanmadı')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Doğrula ya da değiştir' }));
    const phone = screen.getByLabelText('Cep telefonu');
    await userEvent.clear(phone);
    await userEvent.type(phone, '0533 999 88 77');
    await userEvent.click(screen.getByRole('button', { name: 'Kod gönder' }));
    await waitFor(() => expect(api.find('POST', '/me/phone/code')[0]?.body).toEqual({ phone: '0533 999 88 77', purpose: 'CHANGE' }));
    await userEvent.type(screen.getByLabelText('SMS kodu'), '654321');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/me/phone')[0]?.body).toEqual({ phone: '0533 999 88 77', phoneCode: '654321' }));
  });

  it('doğrulama kapalıysa telefon kodsuz değişir', async () => {
    const { api } = renderApp('/m/verilerim', {
      token: 'tok',
      accountId: ACCOUNT_ID,
      routes: { ...signedInRoutes(staffAccess()), 'PUT /me/phone': { user: { ...user, phone: '+905339998877' } } },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Telefon ekle' }));
    expect(screen.queryByLabelText('SMS kodu')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Cep telefonu'), '0533 999 88 77');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/me/phone')[0]?.body).toEqual({ phone: '0533 999 88 77' }));
  });
});

describe('SMS ile telefon doğrulaması: yeni hesap', () => {
  it('doğrulanmamış telefonla yeni hesap kod ister', async () => {
    const me = { ...user, phone: '+905321234567', phoneVerified: false };
    const { api } = renderApp('/hesaplar', {
      token: 'tok',
      routes: {
        ...smsOn,
        'GET /me': { user: me, accounts: [] },
        'POST /me/phone/code': codeSent,
        'POST /accounts': { account: { id: ACCOUNT_ID } },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni hesap aç' }));
    expect(screen.getByLabelText('Cep telefonu')).toHaveValue('+905321234567');
    await userEvent.type(screen.getByLabelText('Hesap (firma) adı'), 'Yılmaz Gıda');
    await userEvent.type(screen.getByLabelText('İlk işletmenin adı'), 'Kafe');
    await userEvent.click(screen.getByRole('button', { name: 'Kod gönder' }));
    await waitFor(() => expect(api.find('POST', '/me/phone/code')[0]?.body).toEqual({ phone: '+905321234567', purpose: 'NEW_ACCOUNT' }));
    await userEvent.type(screen.getByLabelText('SMS kodu'), '111222');
    await userEvent.click(screen.getByRole('button', { name: 'Hesabı aç' }));
    await waitFor(() => expect(api.find('POST', '/accounts')[0]?.body).toMatchObject({ phone: '+905321234567', phoneCode: '111222' }));
  });
});
