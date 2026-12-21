import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { KioskQr } from '../../api/types';
import { extractQrToken } from '../../lib/qr';
import { type FakeRequest } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { KIOSK_TOKEN_KEY } from './KioskPage';

const DEVICE = '66666666-6666-4666-8666-666666666666';
const SIG = 'A'.repeat(22);

function qr(mode: 'shift' | 'break', code: string | null): KioskQr {
  const now = Date.now();
  const token = `${mode === 'break' ? 'M1' : 'K1'}.${DEVICE}.abc12.${SIG}`;
  return {
    kiosk: { id: DEVICE, name: 'Kapı tableti', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul' },
    token, url: `https://ornek.com/m/qr#${token}`, svg: `<svg xmlns="http://www.w3.org/2000/svg" data-mode="${mode}"></svg>`,
    serverTime: new Date(now).toISOString(), refreshAt: new Date(now + 20_000).toISOString(), expiresAt: new Date(now + 40_000).toISOString(), mode, code,
  };
}

describe('kiosk: mola modu ve sayısal kod', () => {
  it('mola jetonu da giriş-çıkış jetonu gibi tanınır', () => {
    expect(extractQrToken(`M1.${DEVICE}.abc12.${SIG}`)).toBe(`M1.${DEVICE}.abc12.${SIG}`);
    expect(extractQrToken(`https://ornek.com/m/qr#M1.${DEVICE}.abc12.${SIG}`)).toBe(`M1.${DEVICE}.abc12.${SIG}`);
    expect(extractQrToken(`X1.${DEVICE}.abc12.${SIG}`)).toBeNull();
  });

  it('mod değişince mola kodu istenir, seçim hatırlanır ve dört haneli kod gösterilir', async () => {
    localStorage.setItem(KIOSK_TOKEN_KEY, 'ikk_secret');
    const { api } = renderApp('/kiosk', { routes: { 'GET /kiosk/qr': (req: FakeRequest) => (req.query.get('mode') === 'break' ? qr('break', '7731') : qr('shift', '0458')) } });
    expect(await screen.findByRole('img', { name: 'Giriş-çıkış QR kodu' })).toBeInTheDocument();
    const code = screen.getByRole('group', { name: 'Sayısal kod' });
    expect(code).toHaveTextContent('0458');
    const modes = screen.getByRole('group', { name: 'Kiosk modu' });
    await userEvent.click(within(modes).getByRole('button', { name: 'Mola başlat / bitir' }));
    expect(await screen.findByRole('img', { name: 'Mola QR kodu' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('group', { name: 'Sayısal kod' })).toHaveTextContent('7731'));
    expect(api.find('GET', '/kiosk/qr').some((c) => c.query.get('mode') === 'break')).toBe(true);
    expect(localStorage.getItem('ik.kiosk.mode')).toBe('break');
  });

  it('yenilenmeye kalan süreyi gösterir; Yenile hemen yeni kod ister', async () => {
    localStorage.setItem(KIOSK_TOKEN_KEY, 'ikk_secret');
    localStorage.removeItem('ik.kiosk.mode');
    const { api } = renderApp('/kiosk', { routes: { 'GET /kiosk/qr': () => qr('shift', '0458') } });
    expect(await screen.findByRole('img', { name: 'Giriş-çıkış QR kodu' })).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent(/^(19|20|21) saniye sonra kod yenilenir$/);
    const before = api.find('GET', '/kiosk/qr').length;
    await userEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    await waitFor(() => expect(api.find('GET', '/kiosk/qr').length).toBe(before + 1));
  });

  it('işletme sayısal kodu kapattıysa kod alanı gösterilmez', async () => {
    localStorage.setItem(KIOSK_TOKEN_KEY, 'ikk_secret');
    localStorage.removeItem('ik.kiosk.mode');
    renderApp('/kiosk', { routes: { 'GET /kiosk/qr': qr('shift', null) } });
    expect(await screen.findByRole('img', { name: 'Giriş-çıkış QR kodu' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Sayısal kod' })).not.toBeInTheDocument();
  });
});
