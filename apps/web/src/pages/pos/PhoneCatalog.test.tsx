import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ITEM_CAY, offlineServer, pkg, renderPos } from './offlineTestKit';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it('telefonda harf ve kategori değiştirmek sipariş vermez, dokunulan çay yalnız bir kez eklenir', async () => {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('max-width:599px'), media: q,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const srv = offlineServer();
  const original = srv.fetchImpl;
  const more = Array.from({ length: 10 }, (_, i) => ({ ...pkg.items[1], id: crypto.randomUUID(), name: 'Tatlı ' + i }));
  srv.fetchImpl = async (input, init) => String(input).endsWith('/pos/menu/terminal')
    ? Response.json({ ...pkg, items: [...pkg.items, ...more] }) : original(input, init);
  renderPos(srv, { signedIn: true });
  const selectTea = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Ürünün baş harfini seç' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ç' }));
    return screen.findByRole('button', { name: /^Çay, ₺/ });
  };
  await selectTea();
  expect(screen.queryByRole('button', { name: /^Tost, ₺/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Kafe' }));
  expect(await screen.findByRole('button', { name: /^Tost, ₺/ })).toBeVisible();
  const tea = await selectTea();
  expect(srv.applied).toHaveLength(0);
  fireEvent.click(tea);
  await waitFor(() => expect(srv.applied).toHaveLength(1));
  expect([...srv.tickets.values()][0].lines.map(l => [l.menuItemId, l.quantity])).toEqual([[ITEM_CAY, 1]]);
});
