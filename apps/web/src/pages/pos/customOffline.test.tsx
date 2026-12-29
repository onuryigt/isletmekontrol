import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { offlineServer, renderPos } from './offlineTestKit';

afterEach(() => { sessionStorage.clear(); localStorage.clear(); });

it('kesintide menü dışı kalem adisyonu korur ve dönüşte satış anıyla bir kez eşitlenir', async () => {
  const srv = offlineServer({ layout: 'AUTO', customItems: true, replay: true });
  renderPos(srv, { signedIn: true });
  await screen.findByRole('button', { name: /^Çay,/ });
  await userEvent.click(screen.getByRole('button', { name: 'Diğer işlemler' }));
  await userEvent.click(await screen.findByText('Menü dışı ürün'));
  const box = within(await screen.findByRole('dialog', { name: 'Menü dışı ürün' }));
  fireEvent.change(box.getByLabelText('Ürün adı'), { target: { value: 'Pasta' } });
  fireEvent.change(box.getByLabelText('KDV dahil fiyat'), { target: { value: '43,21' } });
  fireEvent.click(box.getByRole('button', { name: '%20' }));
  srv.net.down = true;
  await userEvent.click(box.getByRole('button', { name: /^Ekle/ }));
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ });
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('43,21'));
  expect(srv.applied).toHaveLength(0);
  srv.net.down = false;
  await waitFor(() => expect(srv.applied).toHaveLength(1));
  expect(srv.applied[0]).toMatchObject({ type: 'ADD_ITEM', offline: true, clientAt: expect.any(String),
    customItem: { name: 'Pasta', price: 4321, taxRateBp: 2000 } });
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('43,21'));
});
