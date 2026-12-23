/** Sunucu QR'ı kendi ana adresiyle (SITE_ADDRESS) yazar. Roof POS uygulaması bu adresi de tanır; başka hiçbir adresin izni genişlemez. */
import { screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { ACCOUNT_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { adresiIzle, kamerayiKaldir } from '../../test/kamera';
import { renderApp } from '../../test/render';

afterEach(() => { kamerayiKaldir(); delete window.__APP_SITE_HOST__; });

it('sunucunun kendi SITE_ADDRESS adresini taşıyan terminal kodu app.roofpos.com içinde de onay ekranını açar', async () => {
  window.__APP_SITE_HOST__ = 'app.ornekalanadi.com';
  adresiIzle({ origin: 'https://app.roofpos.com' });
  renderApp(`/m/qr#https://app.ornekalanadi.com/m/pos-giris#${'c'.repeat(43)}`, { token: 'tok', accountId: ACCOUNT_ID, routes: signedInRoutes(staffAccess()) });
  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/m/pos-giris'));
});

const TERMINAL = `/m/pos-giris#${'c'.repeat(43)}`;
const PURCHASE = `/m/puanim/onay/${'k'.repeat(32)}`;
const KASA = 'kasa.ornek.com';
async function open(origin: string, code: string, site?: string) {
  if (site !== undefined) window.__APP_SITE_HOST__ = site;
  adresiIzle({ origin });
  renderApp(`/m/qr#${code}`, { token: 'tok', accountId: ACCOUNT_ID, routes: signedInRoutes(staffAccess()) });
}

it.each(['https://app.roofpos.com', 'https://pos.roofpos.com'])('%s kasa adresiyle üretilen personel alımı kodunu açar', async origin => {
  await open(origin, `https://${KASA}${PURCHASE}`, KASA);
  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(PURCHASE));
});

it.each([
  ['başka kurulum Roof POS kodunu almaz', 'https://baska.ornek.com', `https://app.roofpos.com${TERMINAL}`, 'baska.ornek.com'],
  ['başka kurulum kasa adresinin kodunu almaz', 'https://baska.ornek.com', `https://${KASA}${PURCHASE}`, KASA],
  ['roofpos.com içindeki öbür adres almaz', 'https://menu.roofpos.com', `https://${KASA}${TERMINAL}`, KASA],
  ['sonuna ek yapılmış adres geçmez', 'https://app.roofpos.com', `https://${KASA}.sahte.com${TERMINAL}`, KASA],
  ['alt adres geçmez', 'https://app.roofpos.com', `https://x.${KASA}${TERMINAL}`, KASA],
  ['farklı kapı geçmez', 'https://app.roofpos.com', `https://${KASA}:8443${TERMINAL}`, KASA],
  ['şifresiz bağlantı geçmez', 'https://app.roofpos.com', `http://${KASA}${TERMINAL}`, KASA],
  ['kullanıcı adı gizlenmiş adres geçmez', 'https://app.roofpos.com', `https://a:b@${KASA}${TERMINAL}`, KASA],
  ['ana adres boşsa kasa adresi geçmez', 'https://app.roofpos.com', `https://${KASA}${TERMINAL}`, ''],
])('%s', async (_, origin, code, site) => {
  await open(origin, code, site);
  expect(await screen.findByText(/Bu QR bir giriş-çıkış kodu değil/)).toBeVisible();
  expect(screen.getByTestId('location')).toHaveTextContent('/m/qr');
});
