import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { bestSellers } from './CatalogPane';
import { ITEM_CAY, ITEM_TOST, offlineServer, pkg, renderPos } from './offlineTestKit';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

function start(ids?: string[], soldOut = false) {
  const srv = offlineServer({ allowCash: false, replay: true });
  const send = srv.fetchImpl;
  srv.fetchImpl = async (input, init) => {
    if (!String(input).includes('/pos/menu/terminal')) return send(input, init);
    return Response.json({ ...pkg, topSellingItemIds: ids,
      items: pkg.items.map(i => i.id === ITEM_TOST ? { ...i, soldOut } : i) });
  };
  renderPos(srv, { signedIn: true });
}

it('çok satanlarda sunucu sırası korunur, tekrar ve bilinmeyen ürün atlanır, güncel fiyatla eklenir', async () => {
  start([ITEM_TOST, 'yok', ITEM_TOST, ITEM_CAY]);
  await userEvent.click(await screen.findByRole('button', { name: 'En çok satanlar' }));
  const list = within(screen.getByRole('list', { name: 'Ürünler' }));
  const rows = list.getAllByRole('listitem');
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent('Tost');
  expect(rows[1]).toHaveTextContent('Çay');
  await userEvent.click(list.getByRole('button', { name: /^Tost, ₺60,00/ }));
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺60,00'));
});

it.each([{ ids: undefined }, { ids: [] }, { ids: ['yok', ITEM_TOST] }])('satılabilir sonuç yoksa sekme görünmez (%j)', async ({ ids }) => {
  start(ids, true);
  await screen.findByRole('button', { name: /^Çay, ₺15,00/ });
  expect(screen.queryByRole('button', { name: 'En çok satanlar' })).toBeNull();
});

it('gizli kategoriyi atlar ve en fazla on iki güncel ürün döndürür', () => {
  const all = Array.from({ length: 16 }, (_, i) => ({ ...pkg.items[0], id: String(i), categoryId: i === 0 ? 'hidden' : null }));
  const byId = new Map(all.map(item => [item.id, item]));
  expect(bestSellers([...byId.keys()], byId, new Set(['hidden']))).toEqual(all.slice(1, 13));
});
