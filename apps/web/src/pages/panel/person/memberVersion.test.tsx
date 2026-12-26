import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { ownerAccess, reply } from '../../../test/fakeApi';
import { card, detailRoutes, ID, signedIn } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';

const path = `/panel/kisiler/${ID}?sekme=hesap`;
const conflict = reply(409, { code: 'MEMBER_CHANGED', message: 'Kişi değişti, kaydı yenileyin.' });

it('rol penceresinde yalnız değiştirilen durumu ve açılış sürümünü yollar, çakışmada yeniden göndermez', async () => {
  const profile = card({ version: 'ilk' });
  const { api } = renderApp(path, {
    ...signedIn, routes: { ...detailRoutes(ownerAccess(), profile), [`PATCH /members/${ID}`]: conflict },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Rol ve birimleri düzenle' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Ali Demir' }));
  await userEvent.click(dialog.getByRole('switch'));
  await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
  expect(await dialog.findByText(/Kişi değişti/)).toBeVisible();
  expect(dialog.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  expect(api.find('PATCH', `/members/${ID}`).map(r => r.body)).toEqual([{ status: 'DISABLED', expectedVersion: 'ilk' }]);
  await waitFor(() => expect(api.find('GET', `/personnel/people/${ID}`).length).toBeGreaterThan(1));
});

it.each(['employment', 'departure', 'rehire'] as const)('%s sürümlü kartı korur', async action => {
  const profile = card({ version: 'ilk', ...(action === 'rehire' ? {
    status: 'DISABLED', state: 'DEPARTED', leftOn: '2026-11-30', leaveReason: 'RESIGNED',
  } as const : {}) });
  const method = action === 'employment' ? 'PATCH' : 'POST';
  const url = `/personnel/people/${ID}/${action}`;
  const { api } = renderApp(path, {
    ...signedIn, routes: { ...detailRoutes(ownerAccess(), profile), [`${method} ${url}`]: conflict },
  });
  if (action === 'employment') {
    await userEvent.click(await screen.findByRole('switch', { name: 'Mesai aktif' }));
  } else {
    const leave = action === 'departure';
    await userEvent.click(await screen.findByRole('button', { name: leave ? 'İşten ayrılışı kaydet' : 'Ayrılışı geri al (yeniden işe al)' }));
    const dialog = within(await screen.findByRole('dialog'));
    const save = dialog.getByRole('button', { name: leave ? 'Ayrılışı kaydet' : 'Yeniden işe al' });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
  }
  expect(await screen.findByText(/Kişi değişti/)).toBeVisible();
  expect(api.find(method, url).map(r => r.body)).toEqual([expect.objectContaining({ expectedVersion: 'ilk' })]);
});
