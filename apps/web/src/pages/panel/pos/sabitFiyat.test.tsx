/** Satış kataloğunda "Fiyatı hep aynı yazılan ürünler": tek onayla fiyat sabitlenir. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

// Sayfalar ilk açılışta yüklenir; yükleme süresi testin bekleme süresinden yemesin.
beforeAll(async () => { await import('../PanelLayout'); await import('./PosCatalogPage'); }, 120_000);

const row = (over: object = {}) => ({ itemId: 'i1', name: 'Günün pastası', price: 40_000, sales: 42, days: 12, others: 2, ...over });
const open = (items: object[], menu: object = {}) => {
  const a = ownerAccess();
  let left = items;
  return renderApp('/panel/satis-ekrani/katalog', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes({ ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess),
    'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
    'GET /pos/menu': { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' }, canEditCatalog: true, steadyPrices: true, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [], categories: [], items: [], ...menu },
    'GET /pos/menu/link-options': { recipes: [], soldProducts: [] }, 'GET /pos/option-groups': { groups: [] }, 'GET /pos/set-slots': { slots: [] },
    'GET /pos/menu/steady-prices': () => ({ days: 60, items: left }),
    'PATCH /pos/menu/items/i1': () => { left = []; return {}; },
    'POST /pos/menu/steady-prices/keep': (r: { body?: unknown }) => { left = (r.body as { price: number | null }).price === null ? items : []; return { ok: true }; },
  } });
};

it('fiyat sabitlenir; QR menüde de görüneceği onaydan önce yazar', async () => {
  const user = userEvent.setup();
  const view = open([row()]);
  expect(await screen.findByRole('heading', { name: 'Fiyatı hep aynı yazılan ürünler' })).toBeVisible();
  expect(screen.getByText(/42 satışın 40/)).toHaveTextContent('Günün pastası · 12 günde 42 satışın 40 tanesi ₺400,00');
  await user.click(screen.getByRole('button', { name: 'Günün pastası fiyatını sabitle' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(/QR menüde ve kioskta da görünür/)).toBeVisible();
  await user.click(dialog.getByRole('button', { name: 'Fiyatı sabitle' }));
  await waitFor(() => expect(view.api.find('PATCH', '/pos/menu/items/i1')[0]?.body).toEqual({ openPrice: false, price: 40_000 }));
  expect(await screen.findByRole('status')).toHaveTextContent('Günün pastası artık ₺400,00; kasada fiyat sorulmaz.');
  expect(screen.queryByRole('heading', { name: 'Fiyatı hep aynı yazılan ürünler' })).toBeNull();
});

it('sorulmaya devam etsin denir ve geri alınır', async () => {
  const user = userEvent.setup();
  const view = open([row()]);
  await user.click(await screen.findByRole('button', { name: 'Günün pastası fiyatı sorulmaya devam etsin' }));
  await waitFor(() => expect(view.api.find('POST', '/pos/menu/steady-prices/keep')[0]?.body).toEqual({ businessId: BUSINESS_ID, itemId: 'i1', price: 40_000 }));
  await user.click(await screen.findByRole('button', { name: 'Geri al' }));
  expect(await screen.findByRole('heading', { name: 'Fiyatı hep aynı yazılan ürünler' })).toBeVisible();
});

it('eski sunucuda sorulmaz', async () => {
  const view = open([row()], { steadyPrices: undefined });
  await screen.findByRole('button', { name: 'Ürün ekle' });
  expect(view.api.find('GET', '/pos/menu/steady-prices')).toHaveLength(0);
});
