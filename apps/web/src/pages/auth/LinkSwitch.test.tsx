import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';

import { App, makeQueryClient } from '../../App';
import { fakeApi, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

function openLinks(first: string, second: string, routes: Record<string, Route>) {
  const api = fakeApi(routes);
  render(
    <MemoryRouter initialEntries={[first]}>
      <App fetchImpl={api.fetchImpl} queryClient={makeQueryClient()} />
      <Link to={second}>İkinci bağlantı</Link>
    </MemoryRouter>,
  );
  return api;
}

it('aynı sekmede ikinci davet açıldığında ad ve onay önceki davetten taşınmaz', async () => {
  const path = '/invitations/preview';
  const api = openLinks('/davet#bir.test.ilk', '/davet#iki.test.yeni', {
    [`POST ${path}`]: { accountName: 'Deneme', email: 'demo@example.com', roleName: 'Personel', hasUser: false },
  });
  fireEvent.change(await screen.findByLabelText('Ad soyad'), { target: { value: 'Örnek Kişi' } });
  const terms = () => screen.getByRole('checkbox', { name: /Kullanım koşullarını/ });
  fireEvent.click(terms());
  expect(terms()).toBeChecked();
  fireEvent.click(screen.getByText('İkinci bağlantı'));
  await waitFor(() => expect(api.find('POST', path)).toHaveLength(2));
  expect(await screen.findByLabelText('Ad soyad')).toHaveValue('');
  expect(terms()).not.toBeChecked();
});

it('ikinci parola bağlantısı boş form açar', async () => {
  const path = '/auth/password/reset/check';
  const api = openLinks('/sifre-yenile#ilk', '/sifre-yenile#ikinci', { [`POST ${path}`]: { valid: true } });
  const repeat = () => screen.findByLabelText(/^Yeni parola \(tekrar\)/);
  fireEvent.change(await repeat(), { target: { value: 'örnek-girdi' } });
  expect(await repeat()).toHaveValue('örnek-girdi');
  fireEvent.click(screen.getByText('İkinci bağlantı'));
  await waitFor(() => expect(api.find('POST', path)).toHaveLength(2));
  expect(await repeat()).toHaveValue('');
});

it('bozuk davet bağlantısı formu açmaz ve başka davetle devam etmez', async () => {
  const { api } = renderApp('/davet?t=eski#%zz', { routes: {} });
  expect(await screen.findByText('Davet bağlantısı eksik')).toBeVisible();
  expect(api.find('POST', '/invitations/preview')).toHaveLength(0);
});
