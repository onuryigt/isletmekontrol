/** Şube fiyat tablosunda düzenleme: docs/sozlesme/sube-fiyat-tablosu.md */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const B2 = '99999999-9999-4999-8999-999999999992';
const access = { ...ownerAccess(), permissions: { ...ownerAccess().permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
const cell = (branchId: string, price: number, over: object = {}) => ({ branchId, price, override: false, available: true, soldOut: false, reopenAt: null, deviationBp: null, listPrice: null, ...over });
const matrix = (cells: object[], over: object = {}) => ({
  branches: [{ id: BRANCH_ID, name: 'Merkez' }, { id: B2, name: 'Sahil' }],
  items: [{ id: 'i1', name: 'Çay', code: null, categoryId: null, active: true, price: 2000, cells, spread: 300, spreadBp: 1500, closedIn: 0, soldOutIn: 0, overrides: 1, areaPrices: [{ areaId: 'a1', price: 2700 }] }],
  areas: [{ id: 'a1', name: 'Bahçe', branchId: BRANCH_ID, listId: 'l1', revenueCenter: null }],
  lists: [],
  ...over,
});
const open = (routes: Record<string, unknown>) =>
  renderApp('/panel/satis-ekrani/katalog', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Kafe' }],
      'GET /pos/menu': { business: { id: BUSINESS_ID, name: 'Kafe', currency: 'TRY' }, canEditCatalog: true, branches: [{ id: BRANCH_ID, name: 'Merkez', editable: true }], productCategories: [], categories: [], items: [] },
      'GET /pos/menu/price-batches/last': { batch: null },
      ...routes,
    },
  });
const tab = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('tab', { name: 'Şube fiyatları' }));
  return screen.findByRole('table', { name: 'Ürün ve şube fiyat tablosu' });
};

it('yalnız değişen hücreler görülen fiyatla gider; boş fiyat merkeze döner', async () => {
  const user = userEvent.setup();
  const { api } = open({ 'GET /pos/menu/branch-matrix': matrix([cell(BRANCH_ID, 2000), cell(B2, 2300, { override: true })]), 'PUT /pos/menu/branch-matrix': { changed: 2, drafted: 1 } });
  const table = await tab(user);
  expect(api.find('GET', '/pos/menu/branch-matrix')[0].query.get('areas')).toBe('1');
  expect(table).toHaveTextContent('Bahçe: ₺27');
  await user.click(screen.getByRole('button', { name: 'Fiyatları düzenle' }));
  const first = screen.getByRole('textbox', { name: 'Çay, Merkez fiyatı' });
  const save = screen.getByRole('button', { name: 'Kaydet' });
  await user.type(first, '1x');
  expect(screen.getByRole('status')).toHaveTextContent('1 fiyat okunamadı.');
  expect(save).toBeDisabled();
  await user.clear(first);
  expect(save).toBeDisabled();
  await user.type(first, '25,50');
  await user.clear(screen.getByRole('textbox', { name: 'Çay, Sahil fiyatı' }));
  await user.click(screen.getByRole('switch', { name: 'Çay, Sahil satışta' }));
  await user.type(screen.getByRole('textbox', { name: 'Değişiklik nedeni' }), 'Yaz');
  await user.click(save);
  expect(await screen.findByText(/2 hücre kaydedildi\. 1 fiyat taslağa yazıldı/)).toBeInTheDocument();
  expect(api.find('PUT', '/pos/menu/branch-matrix')[0].body).toEqual({
    businessId: BUSINESS_ID,
    reason: 'Yaz',
    cells: [{ itemId: 'i1', branchId: BRANCH_ID, price: 2550, was: null }, { itemId: 'i1', branchId: B2, price: null, was: 2300, available: false }],
  });
});

it('başkası değiştirdiyse yazılan durur, yeni fiyat görünür ve ikinci kayıt onunla gider', async () => {
  const user = userEvent.setup();
  let now = 2300;
  const { api } = open({
    'GET /pos/menu/branch-matrix': () => matrix([cell(BRANCH_ID, 2000, { listPrice: 2900 }), cell(B2, now, { override: true })]),
    'PUT /pos/menu/branch-matrix': () => (now === 2300 ? ((now = 2400), reply(409, { statusCode: 409, code: 'POS_MATRIX_STALE', message: 'Bazı fiyatlar siz düzenlerken değişti; tabloyu yenileyin.', cells: [] })) : { changed: 1, drafted: 0 }), // i18n-ignore: test verisi
  });
  await tab(user);
  await user.click(screen.getByRole('button', { name: 'Fiyatları düzenle' }));
  expect(screen.getByRole('textbox', { name: 'Çay, Merkez fiyatı' })).toBeDisabled();
  expect(screen.getByText('Listeden: ₺29,00')).toBeInTheDocument();
  const box = screen.getByRole('textbox', { name: 'Çay, Sahil fiyatı' });
  await user.clear(box);
  await user.type(box, '26');
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  expect(await screen.findByText('Şimdi: ₺24,00')).toBeInTheDocument();
  expect(box).toHaveValue('26');
  expect(screen.getByText(/kontrol edip yeniden kaydedin/)).toBeInTheDocument();
  await user.click(screen.getByRole('tab', { name: 'Ürünler' }));
  const ask = await screen.findByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' });
  await user.click(within(ask).getByRole('button', { name: 'Vazgeç' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  await screen.findByText('1 hücre kaydedildi.');
  expect(api.find('PUT', '/pos/menu/branch-matrix')[1].body).toEqual({ businessId: BUSINESS_ID, cells: [{ itemId: 'i1', branchId: B2, price: 2600, was: 2400 }] });
});

it('eski sunucuda tablo salt okunurdur', async () => {
  const user = userEvent.setup();
  open({ 'GET /pos/menu/branch-matrix': matrix([cell(BRANCH_ID, 2000), cell(B2, 2300, { override: true })], { areas: undefined }) });
  await tab(user);
  expect(screen.queryByRole('button', { name: 'Fiyatları düzenle' })).not.toBeInTheDocument();
});
