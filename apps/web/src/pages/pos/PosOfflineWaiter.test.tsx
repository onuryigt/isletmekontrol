/** Kesintide garson değiştirme (docs/sozlesme/kesintide-garson-degistirme.md). */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { kuyruk } from './kesintiKorumaKit';
import { offlineServer, renderPos, terminalOps } from './offlineTestKit';

let factory: IDBFactory;
beforeEach(() => { factory = new IDBFactory(); });
afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); });

async function masada(setWaiter: boolean, viewAllTickets = true) {
  const srv = offlineServer({ tables: true, assignWaiter: true, replay: true, ops: {
    offlineOps: { moveTable: false, soleTerminal: true, setWaiter }, can: { ...terminalOps().can, viewAllTickets }, rules: [],
  } });
  renderPos(srv, { signedIn: true, factory });
  await screen.findByRole('button', { name: /^Çay, ₺/ });
  await userEvent.keyboard('{Escape}');
  const masa = await screen.findByRole('button', { name: /^Masa 3, Boş/ });
  srv.net.down = true;
  window.dispatchEvent(new Event('offline'));
  await userEvent.click(masa);
  await screen.findByRole('heading', { name: /^Masa 3 ·/ });
  await userEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }));
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı, kuyrukta 2 işlem/ });
  await userEvent.keyboard('{F6}');
  const menu = within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' }));
  return { srv, ata: menu.getByRole('menuitem', { name: /^(Başka personele ata|Garson)/ }) };
}

it('garson kesintide seçilir, hemen görünür, bağlantı gelince bir kez gönderilir', async () => {
  const { srv, ata } = await masada(true);
  expect(ata).toBeEnabled();
  await userEvent.click(ata);
  const pencere = within(await screen.findByRole('dialog', { name: 'Garson' }));
  await userEvent.click(pencere.getByRole('radio', { name: /Ali Demir/ }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Garson' })).toBeNull());
  const kayit = (await kuyruk(factory)).at(-1);
  expect(kayit).toMatchObject({ offline: true, waiterName: 'Ali Demir', cmd: { type: 'SET_WAITER', membershipId: 'm-ali' } });
  expect((await screen.findAllByText('Ali Demir')).length).toBeGreaterThan(0);
  await userEvent.keyboard('{F6}');
  const menu = within(await screen.findByRole('dialog', { name: 'Adisyon işlemleri' }));
  expect(menu.getByText('Garson: Ali Demir')).toBeVisible();
  await userEvent.click(menu.getByRole('menuitem', { name: 'Başka personele ata' }));
  expect(within(await screen.findByRole('dialog', { name: 'Garson' })).getByRole('radio', { name: /Ali Demir/ })).toBeChecked();
  srv.net.down = false;
  window.dispatchEvent(new Event('online'));
  await waitFor(async () => expect(await kuyruk(factory)).toEqual([]), { timeout: 5000 });
  const gelen = srv.applied.filter(c => c.type === 'SET_WAITER');
  expect(gelen).toMatchObject([{ membershipId: 'm-ali', offline: true }]);
  expect(gelen[0]).not.toHaveProperty('waiterName');
});

it('sunucu bildirmiyorsa kapalı kalır', async () => {
  const { ata } = await masada(false);
  expect(ata).toBeDisabled();
});

it('bütün adisyonları göremeyen kişi kesintide yalnız kendini seçebilir', async () => {
  const { ata } = await masada(true, false);
  await userEvent.click(ata);
  const pencere = within(await screen.findByRole('dialog', { name: 'Garson' }));
  expect(pencere.getAllByRole('radio')).toHaveLength(1);
  expect(pencere.queryByRole('radio', { name: /Ali Demir/ })).toBeNull();
});
