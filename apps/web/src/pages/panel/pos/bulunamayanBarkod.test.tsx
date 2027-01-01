/** Satış kataloğunda "Kasada bulunamayan barkodlar": ürüne bağlama, menüye ekleme, gizleme. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const KOLA = '8690000000012', CIPS = '8690000000029';
const row = (barcode: string, over: object = {}) => ({ barcode, scans: 12, lastAt: '2027-01-01T09:00:00.000Z', branches: ['Kadıköy'], stockName: null, item: null, ...over });
const item = (id: string, name: string, over: object = {}) => ({ id, name, code: null, barcode: null, productKey: `n:${name}`, menuCategoryId: null, productCategoryId: null, price: 2_000, taxRateBp: 1_000, color: null, sortOrder: 0, active: true, archived: false, updatedByName: null, updatedAt: '2026-12-10T09:00:00.000Z', recipe: null, marginBp: null, branchPrices: [], kind: 'ITEM', optionGroupIds: [], setSlots: [], setCost: null, saleUnit: 'PIECE', imageUrl: null, barcodes: [], nameI18n: {}, scheduledPrices: [], ...over });
const open = (items: object[], menu: object = {}) => {
  const a = ownerAccess();
  return renderApp('/panel/satis-ekrani/katalog', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes({ ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess),
    'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
    'GET /pos/menu': { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' }, canEditCatalog: true, unknownBarcodes: true, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [], categories: [], ...menu,
      items: [item('i1', 'Çay'), item('i2', 'Cips', { barcode: '96385074', barcodes: ['036000291452'] })] },
    'GET /pos/menu/link-options': { recipes: [], soldProducts: [] }, 'GET /pos/option-groups': { groups: [] }, 'GET /pos/set-slots': { slots: [] },
    'GET /pos/menu/unknown-barcodes': { days: 30, items },
    'PATCH /pos/menu/items/i1': {}, 'PATCH /pos/menu/items/i2': {}, 'POST /pos/menu/unknown-barcodes/hide': { ok: true },
  } });
};

it('stokta aynı adlı ürüne tek dokunuşla, ötekine seçerek bağlanır; var olan barkodlar korunur', async () => {
  const user = userEvent.setup();
  const { api } = open([row(CIPS, { stockName: 'CİPS', item: { id: 'i2', name: 'Cips' } }), row(KOLA)]);
  await user.click(await screen.findByRole('button', { name: 'Cips ürününe bağla' }));
  await waitFor(() => expect(api.find('PATCH', '/pos/menu/items/i2')[0]?.body).toEqual({ barcodes: ['036000291452', CIPS] }));
  expect(await screen.findByText(`${CIPS} barkodu Cips ürününe bağlandı.`)).toBeVisible();
  await user.click(screen.getByRole('button', { name: `${KOLA} barkodunu bir ürüne bağla` }));
  await user.type(screen.getByRole('combobox', { name: 'Hangi ürün?' }), 'Ça');
  await user.click(await screen.findByRole('option', { name: 'Çay' }));
  await waitFor(() => expect(api.find('PATCH', '/pos/menu/items/i1')[0]?.body).toEqual({ barcode: KOLA }));
});

it('menüye ekleme penceresi barkod dolu açılır; gizlenen barkod sunucuya yazılır', async () => {
  const user = userEvent.setup();
  const { api } = open([row(KOLA, { stockName: 'Kola' })]);
  await user.click(await screen.findByRole('button', { name: `${KOLA} barkoduyla menüye ürün ekle` }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('textbox', { name: /^Ürün adı/ })).toHaveValue('Kola');
  expect(dialog.getByRole('textbox', { name: 'Barkod' })).toHaveValue(KOLA);
  await user.keyboard('{Escape}');
  await user.click(await screen.findByRole('button', { name: `${KOLA} barkodunu listede gösterme` }));
  await waitFor(() => expect(api.find('POST', '/pos/menu/unknown-barcodes/hide')[0]?.body).toEqual({ businessId: BUSINESS_ID, barcode: KOLA }));
  await user.click(await screen.findByRole('button', { name: `${KOLA} barkodunu yeniden göster` }));
  await waitFor(() => expect(api.find('POST', '/pos/menu/unknown-barcodes/hide')[1]?.body).toEqual({ businessId: BUSINESS_ID, barcode: KOLA, hidden: false }));
  await waitFor(() => expect(screen.queryByRole('button', { name: `${KOLA} barkodunu yeniden göster` })).toBeNull());
});

it('eski sunucuda, düzenleme yetkisi yokken ve liste boşken görünmez', async () => {
  for (const [rows, menu] of [[[row(KOLA)], { unknownBarcodes: undefined }], [[row(KOLA)], { canEditCatalog: false }], [[], {}]] as [object[], object][]) {
    const view = open(rows, menu);
    expect((await screen.findAllByText('Çay')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Kasada bulunamayan barkodlar')).toBeNull();
    view.unmount();
  }
});
