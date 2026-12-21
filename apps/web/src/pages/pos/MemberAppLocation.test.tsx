import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ACCOUNT_ID } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

/** k4-sadakat 15 · kartta konum: kart ekranında şube, yol tarifi, en yakın şube ve izin reddi. */
const TOKEN = `${ACCOUNT_ID}.b1.imza`;
const program = { name: 'Kahve puan', type: 'POINTS', stampThreshold: 10, stampReward: 'Kahve', codeFormat: 'QR', cardTitle: null, earnRateBp: 500, discountRateBp: 1000 };
const home = { business: 'Deneme Kahve', program, stories: [], sliders: [], popup: null, campaigns: [], pushPublicKey: 'BAAA', smsLogin: true, payments: 'FAKE' };
const me = {
  business: 'Deneme Kahve', member: { id: 'm1', name: 'Ayşe Yılmaz', code: '12345678', balance: 1500, visitCount: 3, frozen: false },
  program, transactions: [], orders: [], gifts: [], giftsLeftToday: 3, payments: [], devices: 0,
};
const branch = (id: string, name: string, latitude: number, longitude: number) => ({
  id, name, address: name + ' Cad. 1', latitude, longitude, phone: null, note: null, hours: [],
  state: { known: false, open: false, closesInMin: null, opensAt: null },
  directionsUrl: `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`, mapUrl: null,
});
const moda = branch('moda', 'Moda', 40.9853, 29.0264);
const levent = branch('levent', 'Levent', 41.0813, 29.0107);
const ankara = branch('ankara', 'Ankara', 39.9208, 32.8541);
const branches = { items: [ankara, levent, moda], card: { location: 'Sahil tarafı', branchId: 'levent' } };

let geo: { getCurrentPosition: ReturnType<typeof vi.fn> };
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('uye-uygulama', TOKEN);
  localStorage.setItem('uye-oturum:b1', 'oturum');
  geo = { getCurrentPosition: vi.fn() };
  Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
});
afterEach(() => { Reflect.deleteProperty(navigator, 'geolocation'); });

const open = (over: Record<string, unknown> = {}) => renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/branches': branches, ...over } });

it('izin yokken kartın şubesi, yol tarifi ve tüm şubeler görünür; konum istenmeden okunmaz', async () => {
  open();
  const box = await screen.findByLabelText('Kart konumu');
  expect(within(box).getByText('Levent')).toBeVisible();
  expect(within(box).getByText('Sahil tarafı')).toBeVisible();
  expect(within(box).getByRole('link', { name: 'Yol tarifi' })).toHaveAttribute('href', levent.directionsUrl);
  expect(within(box).getByText(/bize gönderilmez/)).toBeVisible();
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  fireEvent.click(within(box).getByRole('button', { name: 'Tüm şubeler (3)' }));
  const list = await screen.findByRole('list', { name: 'Şubeler' });
  expect(within(list).getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)).toEqual(['Levent', 'Ankara', 'Moda']);
});

it('izin verilince en yakın şube mesafeyle üstte; konum sunucuya gitmez', async () => {
  geo.getCurrentPosition.mockImplementation((ok: PositionCallback) => ok({ coords: { latitude: 40.99, longitude: 29.03 } } as GeolocationPosition));
  const { api } = open();
  const box = await screen.findByLabelText('Kart konumu');
  fireEvent.click(within(box).getByRole('button', { name: 'En yakın şubeyi bul' }));
  expect(await within(box).findByText('Moda')).toBeVisible();
  expect(screen.getByText('Size en yakın şube')).toBeVisible();
  expect(within(box).getByText(/^\d+ m$/)).toBeVisible();
  expect(within(box).getByRole('link', { name: 'Yol tarifi' })).toHaveAttribute('href', moda.directionsUrl);
  // Şubeler sekmesi aynı konumu kullanır, yeniden sormaz.
  fireEvent.click(within(box).getByRole('button', { name: 'Tüm şubeler (3)' }));
  const list = await screen.findByRole('list', { name: 'Şubeler' });
  expect(within(list).getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)).toEqual(['Moda', 'Levent', 'Ankara']);
  expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
  const sent = JSON.stringify(api.calls);
  expect(sent).not.toContain('40.99');
  expect(sent).not.toContain('29.03');
});

it('izin reddedilince açıklama görünür, kartın şubesi üstte kalır', async () => {
  geo.getCurrentPosition.mockImplementation((_ok: PositionCallback, fail: PositionErrorCallback) => fail({ code: 1, message: 'denied' } as GeolocationPositionError));
  open();
  const box = await screen.findByLabelText('Kart konumu');
  fireEvent.click(within(box).getByRole('button', { name: 'En yakın şubeyi bul' }));
  expect(await within(box).findByText(/Konum izni verilmedi/)).toBeVisible();
  expect(within(box).getByText('Levent')).toBeVisible();
  expect(within(box).queryByRole('button', { name: 'En yakın şubeyi bul' })).toBeNull();
});

it('tek şube ve kart konumu yoksa yalnız şube ve yol tarifi; şube listesi alınamazsa kart yine açılır', async () => {
  open({ 'GET /mobile-app/branches': { items: [moda] } });
  const box = await screen.findByLabelText('Kart konumu');
  expect(within(box).getByText('Moda')).toBeVisible();
  expect(within(box).queryByRole('button', { name: /Tüm şubeler|En yakın/ })).toBeNull();
});

it('şube listesi alınamazsa kart ekranı bozulmaz', async () => {
  open({ 'GET /mobile-app/branches': undefined });
  expect(await screen.findByText('Kasada bu kodu gösterin.')).toBeVisible();
  expect(screen.queryByLabelText('Kart konumu')).toBeNull();
});
