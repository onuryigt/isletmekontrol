/** KIRMIZI: kesintide kampanyanın kullanım sınırı cihazda satılan adisyonlarla azalmaz. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { autoPromo, autoPromotions, terminalOps } from './offline/hub/fiyatOrnekleri';
import { offlineServer, renderPos } from './offlineTestKit';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
const slow = { timeout: 20_000 };

it('KIRMIZI · son kampanya hakkı kesintide ödenen ilk adisyonda biter; ikinci adisyon indirimsizdir', async () => {
  // Sunucu kuyruğu sırayla işler: ilk adisyon ödenince kullanım 1/1 olur, ikincisine 60,00 der.
  const srv = offlineServer({ replay: true, ops: terminalOps({ autoPromotions: autoPromotions(autoPromo({ scope: 'TICKET', usageLimit: 1, used: 0 })) }) });
  renderPos(srv, { signedIn: true });
  const tost = await screen.findByRole('button', { name: /^Tost, ₺/ }, slow);
  srv.net.down = true;
  await userEvent.click(tost);
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺54,00'), slow);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled(), slow);
  await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
  const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }, slow);
  await userEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
  const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' }, slow);
  await userEvent.click(within(paid).getByRole('button', { name: /^Yeni satış/ }));

  await userEvent.click(await screen.findByRole('button', { name: /^Tost, ₺/ }, slow));
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent(/₺(54|60),00/), slow);
  expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺60,00');
}, 60_000);

it('KIRMIZI · bağlantı varken dolan kullanım sınırı kesintide unutulmaz', async () => {
  // Kasa kuralları açılışta 0/1 okudu; son hak bağlantı varken başka kasada kullanıldı, sonra internet kesildi.
  const last = autoPromo({ scope: 'TICKET', usageLimit: 1, used: 0 });
  const srv = offlineServer({ replay: true, ops: terminalOps({ autoPromotions: autoPromotions(last) }) });
  renderPos(srv, { signedIn: true });
  const tost = await screen.findByRole('button', { name: /^Tost, ₺/ }, slow);
  await screen.findByLabelText('Toplam', undefined, slow);
  last.used = 1; // sunucu bundan sonraki her soruda 1/1 der
  await new Promise((r) => setTimeout(r, 1_000)); // kasanın öğrenmesi için süre
  srv.net.down = true;
  await userEvent.click(tost);
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent(/₺(54|60),00/), slow);
  await new Promise((r) => setTimeout(r, 1_000));
  // Kesin tutar (60,00) ya da ödemenin durması kabul; bitmiş indirimle ödeme açmak değil.
  const stopped = !!screen.queryByText(/Hesap tutarı doğrulanamadı/);
  expect(['durdu', '₺60,00']).toContain(stopped ? 'durdu' : screen.getByLabelText('Toplam').textContent);
}, 60_000);
