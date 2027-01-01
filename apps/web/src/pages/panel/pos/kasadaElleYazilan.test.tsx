/** Satış kataloğunda "Kasada elle yazılan ürünler": tek dokunuşla hazır dolu ürün penceresi. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const sale = (name: string, over: object = {}) => ({ name, sales: 12, days: 7, lastDay: '2027-03-01', price: 7_500, minPrice: 7_500, maxPrice: 7_500, taxRateBp: 2_000, itemId: null, ...over });
const open = (items: object[], menu: object = {}) => {
  const a = ownerAccess();
  return renderApp('/panel/satis-ekrani/katalog', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes({ ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess),
    'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
    'GET /pos/menu': { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' }, canEditCatalog: true, customSales: true, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [], categories: [], ...menu,
      items: [{ id: 'i1', name: 'Çay', code: null, barcode: null, productKey: 'n:çay', menuCategoryId: null, productCategoryId: null, price: 2_000, taxRateBp: 1_000, color: null, sortOrder: 0, active: true, archived: false, updatedByName: null, updatedAt: '2026-12-10T09:00:00.000Z', recipe: null, marginBp: null, branchPrices: [], kind: 'ITEM', optionGroupIds: [], setSlots: [], setCost: null, saleUnit: 'PIECE', imageUrl: null, barcodes: [], nameI18n: {}, scheduledPrices: [] }] },
    'GET /pos/menu/link-options': { recipes: [], soldProducts: [] }, 'GET /pos/option-groups': { groups: [] }, 'GET /pos/set-slots': { slots: [] },
    'GET /pos/menu/custom-sales': { days: 60, items },
  } });
};

it('ürün penceresi ad, fiyat ve KDV dolu açılır; sonraki boş ürün penceresine taşınmaz', async () => {
  const user = userEvent.setup();
  open([sale('Ev limonatası'), sale('Pasta', { minPrice: 7_000, maxPrice: 9_000 }), sale('Çay', { itemId: 'i1' }), sale('Su')]);
  expect(await screen.findByRole('heading', { name: 'Kasada elle yazılan ürünler' })).toBeVisible();
  expect(screen.getByText(/çoğunlukla/)).toHaveTextContent('çoğunlukla ₺75,00 (₺70,00–₺90,00)');
  expect(screen.queryByText('Su')).toBeNull();
  await user.click(screen.getByRole('button', { name: '1 ürün daha' }));
  expect(screen.getByText('Su')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Ev limonatası ürününü menüye ekle' }));
  let dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('textbox', { name: /^Ürün adı/ })).toHaveValue('Ev limonatası');
  expect(dialog.getByRole('textbox', { name: /^Fiyat/ })).toHaveValue('75');
  expect(dialog.getByRole('button', { name: '%20' })).toHaveAttribute('aria-pressed', 'true');
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'Ürün ekle' }));
  dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('textbox', { name: /^Ürün adı/ })).toHaveValue('');
});

it('menüdeki ürün eklenmez, açılır; eski sunucuda ve düzenleme yetkisi yokken sorulmaz', async () => {
  const user = userEvent.setup();
  const view = open([sale('Çay', { itemId: 'i1' })]);
  await user.click(await screen.findByRole('button', { name: 'Çay ürününü aç' }));
  expect(within(await screen.findByRole('dialog')).getByRole('textbox', { name: /^Ürün adı/ })).toHaveValue('Çay');
  expect(screen.queryByRole('button', { name: /menüye ekle/ })).toBeNull();
  view.unmount();
  open([sale('Su')], { canEditCatalog: false });
  await screen.findByText(/^Kataloğu işletme düzeyinde/);
  expect(screen.queryByText('Kasada elle yazılan ürünler')).toBeNull();
});
