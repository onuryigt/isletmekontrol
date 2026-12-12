import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { extractQrToken } from '../src/lib/qr';
import { AttendanceScreen } from '../src/screens/AttendanceScreen';
import { QrScanScreen } from '../src/screens/QrScanScreen';
import { fakeFetch, me, renderWithSession, seedSession } from '../test/helpers';

const camera = () => require('expo-camera').__camera as { state: { permission: unknown }; scan(d: string): void; requestPermission: jest.Mock };
const router = () => require('expo-router').__router as { push: jest.Mock; back: jest.Mock };

const DEVICE = '66666666-6666-4666-8666-666666666666';
const TOKEN = `K1.${DEVICE}.abc12.${'A'.repeat(22)}`;
const record = { id: 'r1', branchId: 'b1', branchName: 'Merkez', membershipId: 'm1', personName: 'Ayşe', clockInAt: '2026-12-12T06:00:00Z', clockOutAt: null, clockInDistanceM: null, clockOutDistanceM: null, source: 'SELF', clockInMethod: 'QR', clockOutMethod: null, note: null, edited: false };

describe('QR jetonu', () => {
  it('bağlantıdan ya da düz metinden çıkar; başka QR reddedilir', () => {
    expect(extractQrToken(`https://ornek.com/m/qr#${TOKEN}`)).toBe(TOKEN);
    expect(extractQrToken(TOKEN)).toBe(TOKEN);
    expect(extractQrToken('https://ornek.com/menu')).toBeNull();
  });
});

describe('QR ile giriş-çıkış', () => {
  it('kiosk QR okutulunca jeton gönderilir ve sonuç gösterilir', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'POST /attendance/qr': { action: 'in', record } });
    await renderWithSession(<QrScanScreen />, f.impl);
    await screen.findByLabelText('Kamera görüntüsü');
    await act(async () => camera().scan(`https://ornek.com/m/qr#${TOKEN}`));
    expect(await screen.findByText('Giriş yapıldı')).toBeTruthy();
    const post = f.calls.filter((c) => c.method === 'POST' && c.path === '/attendance/qr');
    expect(post).toHaveLength(1);
    expect(post[0].body).toEqual({ token: TOKEN });
    await fireEvent.press(screen.getByText('Tamam'));
    expect(router().back).toHaveBeenCalled();
  });

  it('başka bir QR uyarı verir, istek gönderilmez', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me });
    await renderWithSession(<QrScanScreen />, f.impl);
    await screen.findByLabelText('Kamera görüntüsü');
    await act(async () => camera().scan('https://ornek.com/menu'));
    expect(await screen.findByText(/giriş-çıkış kodu değil/)).toBeTruthy();
    expect(f.calls.some((c) => c.path === '/attendance/qr')).toBe(false);
  });

  it('süresi dolmuş QR için sunucunun mesajı ve tekrar okutma', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'POST /attendance/qr': () => ({ status: 400, body: { code: 'QR_EXPIRED', message: "QR'ın süresi dolmuş. Kiosktaki güncel QR'ı okutun." } }) });
    await renderWithSession(<QrScanScreen />, f.impl);
    await screen.findByLabelText('Kamera görüntüsü');
    await act(async () => camera().scan(TOKEN));
    expect(await screen.findByText(/süresi dolmuş/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Tekrar okut'));
    expect(await screen.findByLabelText('Kamera görüntüsü')).toBeTruthy();
  });

  it('kamera izni yoksa izin ister', async () => {
    camera().state.permission = { granted: false, canAskAgain: true, status: 'undetermined' };
    await seedSession();
    const f = fakeFetch({ 'GET /me': me });
    await renderWithSession(<QrScanScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Kameraya izin ver'));
    await waitFor(() => expect(camera().requestPermission).toHaveBeenCalled());
  });

  it('giriş-çıkış ekranından QR okutmaya gidilir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /attendance/me': { open: null, branches: [{ id: 'b1', name: 'Merkez', businessName: 'Deneme Kafe', requiresLocation: false, radiusM: null }], recent: [], upcomingShifts: [] },
    });
    await renderWithSession(<AttendanceScreen />, f.impl);
    await fireEvent.press(await screen.findByText("Kiosk QR'ı ile giriş"));
    expect(router().push).toHaveBeenCalledWith('/qr-okut');
  });
});
