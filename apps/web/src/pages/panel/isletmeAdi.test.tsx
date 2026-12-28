import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { Business } from '../../api/types';
import { ACCOUNT_ID, branch, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

it('işletme adı kaydedilince başlığın ve hesap seçicinin okuduğu ad yeniden alınır', async () => {
  let saved = { id: BUSINESS_ID, name: 'Yılmaz Kafe', legalName: null, taxNumber: null, taxOffice: null, sector: null, timezone: 'Europe/Istanbul', currency: 'TRY', createdAt: '2026-01-01T00:00:00Z' } as Business;
  const { api } = renderApp('/panel/isletmeler', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(ownerAccess()),
      'GET /businesses': () => [saved],
      'GET /branches': [branch],
      [`PATCH /businesses/${BUSINESS_ID}`]: (req: FakeRequest) => (saved = { ...saved, ...req.body }),
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Yılmaz Kafe düzenle' }));
  const form = await screen.findByRole('dialog');
  const name = within(form).getByLabelText(/^İşletme adı/);
  await userEvent.clear(name);
  await userEvent.type(name, 'Deniz Kafe');
  const before = { access: api.find('GET', '/me/access').length, me: api.find('GET', '/me').length };
  await userEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await waitFor(() => {
    expect(api.find('GET', '/me/access').length).toBeGreaterThan(before.access);
    expect(api.find('GET', '/me').length).toBeGreaterThan(before.me);
  });
});
