/** KIRMIZI: QR'ı sunucu SITE_ADDRESS ile yazar (API `appUrl()`). Aynı sunucu app.roofpos.com adresinden de açılıyorsa kod yabancı sayılıyor. */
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
