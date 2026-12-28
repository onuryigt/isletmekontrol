import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it } from 'vitest';
import { createPosDb } from './offline/idb';
import { Snapshots } from './offline/snapshots';
import { home, offlineServer, renderPos } from './offlineTestKit';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});

it('ilk terminal isteği düşerse bağlantı değişmeden yeniden dener, seçilen kişi ve yarım PIN korunur', async () => {
  const srv = offlineServer();
  const factory = new IDBFactory();
  await new Snapshots(createPosDb(factory)).save('home', home);
  const request = srv.fetchImpl;
  let reads = 0;
  srv.fetchImpl = async (input, init) => {
    if (new URL(String(input), 'http://test.local').pathname.endsWith('/pos/terminal') && ++reads === 1) {
      throw new TypeError('Failed to fetch');
    }
    return request(input, init);
  };
  renderPos(srv, { factory });
  const offline = /Sunucuya ulaşılamıyor; yalnız bu cihazda daha önce/;
  await screen.findByText(offline);
  await userEvent.click(await screen.findByRole('button', { name: /^Ayşe Yılmaz/ }));
  await userEvent.keyboard('12');
  await waitFor(() => expect(screen.queryByText(offline)).toBeNull(), { timeout: 5500 });
  expect(reads).toBe(2);
  await userEvent.keyboard('34{Enter}');
  expect(await screen.findByRole('button', { name: /^Çay, ₺/ })).toBeInTheDocument();
});
