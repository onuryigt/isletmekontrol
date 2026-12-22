/** KIRMIZI: izin reddedildikten sonra kamera yeniden açılınca eski hata açık kameranın üstünde kalıyor. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { ACCOUNT_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { kamerayiKaldir, sahteKamera, yayin } from '../../test/kamera';
import { renderApp } from '../../test/render';

afterEach(kamerayiKaldir);

it('kamera yeniden açılınca önceki hata kalkar', async () => {
  const kamera = sahteKamera();
  renderApp('/m/qr', { token: 'tok', accountId: ACCOUNT_ID, routes: signedInRoutes(staffAccess()) });
  fireEvent.click(await screen.findByRole('button', { name: 'Kamerayı aç' }));
  await kamera.izin.liste[0]!.hata();
  expect(await screen.findByText(/Kameraya izin verilmedi/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Kamerayı aç' }));
  await kamera.izin.liste[1]!.tamam(yayin());
  expect(screen.getByLabelText('Kamera görüntüsü')).toBeInTheDocument();
  expect(screen.queryByText(/Kameraya izin verilmedi/)).not.toBeInTheDocument();
});

it('yanlış kod uyarısı kamera yeniden açılınca kalkar', async () => {
  const kamera = sahteKamera();
  renderApp('/m/qr?alim=1', { token: 'tok', accountId: ACCOUNT_ID, routes: signedInRoutes(staffAccess()) });
  fireEvent.click(await screen.findByRole('button', { name: 'Kamerayı aç' }));
  await kamera.izin.liste[0]!.tamam(yayin());
  await kamera.oynat.liste[0]!.tamam();
  await waitFor(() => expect(kamera.kare.liste).toHaveLength(1));
  await kamera.kare.liste[0]!.tamam([{ rawValue: `K1.66666666-6666-4666-8666-666666666666.abc12.${'A'.repeat(22)}` }]);
  expect(await screen.findByText('Kasadaki personel alımı QR kodunu okutun.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Kamerayı aç' }));
  await kamera.izin.liste[1]!.tamam(yayin());
  expect(screen.queryByText('Kasadaki personel alımı QR kodunu okutun.')).not.toBeInTheDocument();
});
