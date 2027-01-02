/** Kaydetme bitmeden form kapanmaz; bağlantı yokken kayıt bekletilmez, hata hemen görünür. */
import { onlineManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { gate, reply, type Route } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess } from './fixtures';

afterEach(() => onlineManager.setOnline(true));

async function fill(create: Route) {
  const user = userEvent.setup({ delay: null });
  const { api } = renderApp('/panel/stok/tanimlar?sekme=birimler', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'POST /stock/units': create } });
  await user.click(await screen.findByRole('button', { name: 'Özel birim ekle' }));
  const dialog = await screen.findByRole('dialog', { name: 'Özel birim ekle' });
  await user.type(within(dialog).getByRole('textbox', { name: /Birim adı/ }), 'Kasa');
  await user.type(within(dialog).getByRole('textbox', { name: /Kısaltma/ }), 'kasa');
  await user.type(within(dialog).getByRole('textbox', { name: /Çevrim oranı/ }), '20');
  return { user, api, dialog, save: within(dialog).getByRole('button', { name: /kaydet|ekle/i }) };
}

it('kayıt sürerken Escape ve Vazgeç kapatmaz; reddedilince hata formda görünür', async () => {
  const held = gate(reply(409, { statusCode: 409, message: 'Bu birim zaten var.' }));
  const { user, dialog, save } = await fill(held.route);
  await user.click(save);
  expect(within(dialog).getByRole('button', { name: 'Vazgeç' })).toBeDisabled();
  await user.keyboard('{Escape}');
  held.open();
  expect(await within(dialog).findByText('Bu birim zaten var.')).toBeVisible();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
});

it('bağlantı yokken kayıt askıda kalmaz: hata hemen görünür, form kapatılabilir', async () => {
  const { user, dialog, save } = await fill(() => { throw new TypeError('Failed to fetch'); });
  onlineManager.setOnline(false);
  await user.click(save);
  expect(await within(dialog).findByText(/Sunucuya ulaşılamadı/)).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'Vazgeç' })).toBeEnabled();
});
