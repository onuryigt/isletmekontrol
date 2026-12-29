/** Davet kabul edilirken PIN kaldırıldıysa kişi yenisini belirlemesi gerektiğini öğrenir. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { ACCOUNT_ID, reply, signedInRoutes, staffAccess, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const token = `${ACCOUNT_ID}.inv.secret`;
const preview = (email: string, hasUser: boolean) => ({ accountName: 'Yılmaz Gıda', email, roleName: 'Müdür', expiresAt: '2026-12-31T00:00:00Z', hasUser });
const notice = /Satış ekranı PIN'iniz kaldırıldı.*Hesabım/;

it('yeni kişi: meşgul yanıtında yazılanlar durur, katılınca PIN uyarısını görüp devam eder', async () => {
  let n = 0;
  const { api } = renderApp(`/davet#${token}`, {
    routes: {
      ...signedInRoutes(staffAccess()),
      'POST /invitations/preview': preview('mehmet@ornek.com', false),
      'POST /invitations/accept': () => (n++ ? { accessToken: 'davetli', accountId: ACCOUNT_ID, pinRemoved: true } : reply(409, { code: 'POS_PIN_BUSY', message: 'Biraz sonra yeniden deneyin.' })),
    },
  });
  await userEvent.type(await screen.findByLabelText('Ad soyad'), 'Mehmet Kaya');
  await userEvent.type(screen.getByLabelText('Parola belirleyin'), 'parola-123');
  await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
  await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Katıl' }));
  // Özlük bilgileri açıkken form uzundur: ileti basılan düğmenin yanında çıkar.
  const retry = await screen.findByRole('button', { name: 'Tekrar dene' });
  expect(screen.getByRole('checkbox', { name: /KVKK/ }).compareDocumentPosition(retry)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  await userEvent.click(retry);
  expect(await screen.findByText(notice)).toBeInTheDocument();
  expect(api.find('POST', '/invitations/accept').map((c) => c.body.password)).toEqual(['parola-123', 'parola-123']);
  await userEvent.click(screen.getByRole('button', { name: 'Devam et' }));
  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/m'));
});

it('oturumu açık kişi de uyarıyı görür', async () => {
  renderApp(`/davet#${token}`, {
    token: 'tok',
    routes: { ...signedInRoutes(staffAccess()), 'POST /invitations/preview': preview(user.email, true), 'POST /invitations/accept': { accountId: ACCOUNT_ID, pinRemoved: true } },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Daveti kabul et' }));
  expect(await screen.findByText(notice)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Devam et' }));
  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/m'));
});
