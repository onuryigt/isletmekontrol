/** Kaydetme bitmeden form kapanmaz; bağlantı yokken kayıt bekletilmez, hata hemen görünür. */
import { onlineManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { gate, reply, type Route } from '../../../test/fakeApi';
import { WRITE_TIMEOUT_MS } from '../../../lib/writeTimeout';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess } from './fixtures';

afterEach(() => { onlineManager.setOnline(true); vi.useRealTimers(); });

async function fill(create: Route, more: Record<string, Route> = {}) {
  const user = userEvent.setup({ delay: null });
  const { api } = renderApp('/panel/stok/tanimlar?sekme=birimler', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'POST /stock/units': create, ...more } });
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

it('kayıt yazılınca yavaş gelen liste pencereyi kilitli tutmaz', async () => {
  const units = baseRoutes(stockAccess())['GET /stock/units'];
  let reads = 0;
  const { user, dialog, save } = await fill({ id: 'u-9' }, { 'GET /stock/units': () => (++reads > 1 ? new Promise(() => undefined) : units) });
  await user.click(save);
  await waitFor(() => expect(dialog).not.toBeInTheDocument(), { timeout: 3_000 });
  expect(reads).toBeGreaterThan(1);
});

it('yanıtı kaybolan kayıttan sonra arkadaki liste yenilenir; hiç gitmeyen kayıtta yenilenmez', async () => {
  const { user, api, dialog, save } = await fill(reply(503, { message: 'Yanıt yok' }));
  const reads = () => api.find('GET', '/stock/units').length;
  const before = reads();
  onlineManager.setOnline(false);
  await user.click(save);
  await within(dialog).findByText(/Sunucuya ulaşılamadı/);
  onlineManager.setOnline(true);
  expect(reads()).toBe(before);
  await user.click(save);
  await within(dialog).findByText(/Yanıt yok/);
  await waitFor(() => expect(reads()).toBeGreaterThan(before));
});

it('sunucu hiç yanıt vermezse süre dolunca kilit açılır, yazılanlar durur', async () => {
  const { dialog, save } = await fill(() => new Promise(() => undefined));
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
  await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(save);
  expect(within(dialog).getByRole('button', { name: 'Vazgeç' })).toBeDisabled();
  await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
  expect(await within(dialog).findByRole('alert')).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'Vazgeç' })).toBeEnabled();
  expect(within(dialog).getByRole('textbox', { name: /Birim adı/ })).toHaveValue('Kasa');
});
