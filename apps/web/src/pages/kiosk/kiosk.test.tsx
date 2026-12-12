import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { AttendanceRecord, KioskDevice, KioskQr } from '../../api/types';
import { extractQrToken } from '../../lib/qr';
import { ACCOUNT_ID, BRANCH_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { KIOSK_TOKEN_KEY } from './KioskPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const DEVICE = '66666666-6666-4666-8666-666666666666';
const TOKEN = `K1.${DEVICE}.abc12.${'A'.repeat(22)}`;

const kiosk = (over: Partial<KioskDevice> = {}): KioskDevice => ({
  id: DEVICE, name: 'Kapı tableti', branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', status: 'PAIRED',
  tokenPrefix: 'ikk_abcd', pairingExpiresAt: null, pairedAt: '2026-12-12T08:00:00Z', lastSeenAt: '2026-12-12T09:00:00Z', revokedAt: null, createdAt: '2026-12-12T07:00:00Z', ...over,
});

const record = (over: Partial<AttendanceRecord> = {}): AttendanceRecord => ({
  id: 'r1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe Yılmaz', clockInAt: '2026-12-12T06:00:00Z', clockOutAt: null,
  clockInDistanceM: null, clockOutDistanceM: null, source: 'SELF', clockInMethod: 'QR', clockOutMethod: null, note: null, edited: false,
  grossMinutes: 60, breakMinutes: 0, unpaidBreakMinutes: 0, netMinutes: 60, breaks: [], openBreak: null, longBreaks: 0, ...over,
});

function qr(n: number): KioskQr {
  const now = Date.now();
  return {
    kiosk: { id: DEVICE, name: 'Kapı tableti', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul' },
    token: `${TOKEN}${n}`, url: `https://ornek.com/m/qr#${TOKEN}`, svg: `<svg xmlns="http://www.w3.org/2000/svg" data-n="${n}"></svg>`,
    serverTime: new Date(now).toISOString(), refreshAt: new Date(now + 20_000).toISOString(), expiresAt: new Date(now + 40_000).toISOString(),
  };
}

describe('QR jetonu', () => {
  it('düz jeton, bağlantının # kısmı ya da ?k= biçiminden çıkar', () => {
    expect(extractQrToken(TOKEN)).toBe(TOKEN);
    expect(extractQrToken(`https://ornek.com/m/qr#${TOKEN}`)).toBe(TOKEN);
    expect(extractQrToken(`https://ornek.com/m/qr?k=${encodeURIComponent(TOKEN)}`)).toBe(TOKEN);
    expect(extractQrToken('https://ornek.com/menu')).toBeNull();
    expect(extractQrToken('K1.sadece.iki')).toBeNull();
    expect(extractQrToken('x'.repeat(600))).toBeNull();
  });
});

describe('kiosk yönetimi (panel)', () => {
  it('kiosklar listelenir; yeni kiosk eklenince eşleştirme kodu bir kez gösterilir', async () => {
    const { api } = renderApp('/panel/giris-cikis/kiosk', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /kiosks': [kiosk(), kiosk({ id: 'k2', name: 'Arka kapı', status: 'PAIRING', pairedAt: null, lastSeenAt: null, pairingExpiresAt: '2026-12-12T09:15:00Z' })],
        'POST /kiosks': () => reply(201, { kiosk: kiosk({ id: 'k3', name: 'Kasa yanı', status: 'PAIRING', pairedAt: null }), pairingCode: 'ABCD-2345', pairingExpiresAt: '2026-12-12T09:15:00Z' }),
      },
    });
    const first = await screen.findByRole('region', { name: 'Kiosk Kapı tableti' });
    expect(within(first).getByText('Eşleşti')).toBeInTheDocument();
    expect(screen.getByText('Kod bekliyor')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Kiosk ekle' }));
    const name = screen.getByLabelText(/^Ad/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Kasa yanı');
    await userEvent.click(screen.getByRole('button', { name: 'Ekle ve kod al' }));
    await waitFor(() => expect(api.find('POST', '/kiosks')).toHaveLength(1));
    expect(await screen.findByText('ABCD-2345')).toBeInTheDocument();
    expect(api.find('POST', '/kiosks')[0].body).toEqual({ branchId: BRANCH_ID, name: 'Kasa yanı' });
  });

  it('eşleşmiş cihaz değiştirilince eski cihazın düştüğü söylenir; kaldırma onay ister', async () => {
    const { api } = renderApp('/panel/giris-cikis/kiosk', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /kiosks': [kiosk()],
        [`POST /kiosks/${DEVICE}/pairing-code`]: () => reply(201, { kiosk: kiosk({ status: 'PAIRING', pairedAt: null }), pairingCode: 'WXYZ-6789', pairingExpiresAt: '2026-12-12T09:15:00Z' }),
        [`POST /kiosks/${DEVICE}/revoke`]: kiosk({ status: 'REVOKED' }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Cihazı değiştir' }));
    expect(await screen.findByText(/eski cihazın eşleşmesi kaldırıldı/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Tamam' }));
    await userEvent.click(screen.getByRole('button', { name: 'Kaldır' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(api.find('POST', `/kiosks/${DEVICE}/revoke`)).toHaveLength(1));
  });

  it('giriş-çıkış listesinde QR ile yapılan kayıt işaretlenir ve kiosk sayfasına bağlantı var', async () => {
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [record()] },
    });
    expect(await screen.findByText('QR')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kiosk ve QR' })).toHaveAttribute('href', '/panel/giris-cikis/kiosk');
  });

  it('yetkisi olmayan kiosk sayfasını açamaz', async () => {
    const access = ownerAccess();
    delete access.permissions.ATTENDANCE_MANAGE;
    renderApp('/panel/giris-cikis/kiosk', { ...signedIn, routes: { ...signedInRoutes(access), 'GET /kiosks': [] } });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
  });
});

describe('kiosk ekranı', () => {
  it('kodla eşleşir, cihaz anahtarını saklar ve QR gösterir', async () => {
    const { api } = renderApp('/kiosk', {
      routes: {
        'POST /kiosk/pair': (req: FakeRequest) => (req.body.code === 'ABCD-2345' ? { deviceToken: 'ikk_secret', kiosk: { id: DEVICE, name: 'Kapı tableti', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe' } } : reply(400, { message: 'Kod geçersiz.' })),
        'GET /kiosk/qr': () => qr(1),
      },
    });
    await userEvent.type(await screen.findByLabelText('Eşleştirme kodu'), 'abcd-2345');
    await userEvent.click(screen.getByRole('button', { name: 'Eşleştir' }));
    const img = await screen.findByRole('img', { name: 'Giriş-çıkış QR kodu' });
    expect(img.getAttribute('src')).toContain(encodeURIComponent('data-n="1"'));
    expect(screen.getByRole('heading', { name: 'Yılmaz Kafe · Kadıköy' })).toBeInTheDocument();
    expect(localStorage.getItem(KIOSK_TOKEN_KEY)).toBe('ikk_secret');
    const get = api.find('GET', '/kiosk/qr')[0];
    expect(get.headers.Authorization).toBe('Bearer ikk_secret');
    expect(get.headers['X-Account-Id']).toBeUndefined();
  });

  it('kişinin oturumu açık olsa da kiosk kendi anahtarını kullanır; eşleşme kalkınca kod ekranına döner', async () => {
    localStorage.setItem(KIOSK_TOKEN_KEY, 'ikk_old');
    const { api } = renderApp('/kiosk', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /kiosk/qr': reply(401, { code: 'KIOSK_NOT_PAIRED', message: 'Eşleşmemiş.' }) },
    });
    expect(await screen.findByLabelText('Eşleştirme kodu')).toBeInTheDocument();
    expect(api.find('GET', '/kiosk/qr')[0].headers.Authorization).toBe('Bearer ikk_old');
    expect(localStorage.getItem(KIOSK_TOKEN_KEY)).toBeNull();
    // Kişinin oturumu kapanmaz.
    expect(localStorage.getItem('ik.token')).toBe('tok');
  });

  it('salt okunur hesapta QR yerine açıklama gösterir', async () => {
    localStorage.setItem(KIOSK_TOKEN_KEY, 'ikk_x');
    renderApp('/kiosk', {
      routes: { 'GET /kiosk/qr': reply(403, { code: 'ACCOUNT_READ_ONLY', message: 'Hesap şu an salt okunur; QR ile giriş-çıkış yapılamıyor. Hesap sahibine haber verin.' }) },
    });
    expect(await screen.findByText(/salt okunur/)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Giriş-çıkış QR kodu' })).not.toBeInTheDocument();
  });
});

describe('personel QR okutma', () => {
  const attendanceMe = { open: null, branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessName: 'Yılmaz Kafe', requiresLocation: false, radiusM: null }], recent: [], upcomingShifts: [] };

  it('kamera bağlantısıyla gelen jeton hemen gönderilir ve sonuç gösterilir', async () => {
    const { api } = renderApp(`/m/qr#${TOKEN}`, {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'POST /attendance/qr': { action: 'in', record: record() } },
    });
    expect(await screen.findByText('Giriş yapıldı')).toBeInTheDocument();
    expect(api.find('POST', '/attendance/qr')).toHaveLength(1);
    expect(api.find('POST', '/attendance/qr')[0].body).toEqual({ token: TOKEN });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/m/qr'));
  });

  it('süresi dolmuş QR için anlaşılır hata', async () => {
    renderApp(`/m/qr#${TOKEN}`, {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'POST /attendance/qr': reply(400, { code: 'QR_EXPIRED', message: "QR'ın süresi dolmuş. Kiosktaki güncel QR'ı okutun." }) },
    });
    expect(await screen.findByText(/süresi dolmuş/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kamerayı aç' })).toBeInTheDocument();
  });

  it('giriş-çıkış ekranında QR seçeneği var', async () => {
    renderApp('/m/giris-cikis', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /attendance/me': attendanceMe } });
    expect(await screen.findByRole('link', { name: /Kiosk QR'ı ile giriş/ })).toHaveAttribute('href', '/m/qr');
  });
});
