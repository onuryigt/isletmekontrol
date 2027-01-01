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
  // Bölüm fiyatı şubesinin yanında kendi sütununda durur.
  expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Ürün', 'Merkez', 'Merkez', 'BahçeMerkez', 'Sahil', 'Açıklık']);
  expect(within(table).getByRole('cell', { name: 'Merkez · Bahçe: ₺27,00, bölüme özel fiyat' })).toHaveTextContent('₺27,00');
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

const LIST = '/pos-admin/price-lists/l1';
const listRoutes = (price: () => number | null, canEdit = true) => ({
  'GET /pos-admin/price-lists': { canEdit, lists: [{ id: 'l1', name: 'Açık hava', priceCount: 1, branchIds: [], areaIds: ['a1', 'a2'], orderTypes: ['Gel al'], updatedByName: null, updatedAt: '2026-06-01T10:00:00.000Z' }] }, // i18n-ignore: test verisi
  [`GET ${LIST}`]: () => ({ id: 'l1', businessId: BUSINESS_ID, name: 'Açık hava', branchIds: [], areaIds: ['a1', 'a2'], updatedByName: null, updatedAt: '2026-06-01T10:00:00.000Z', prices: price() === null ? [] : [{ target: 'item:i1', name: 'Çay', centerPrice: 2000, price: price() }] }), // i18n-ignore: test verisi
});
const twoAreas = (price: number | null) =>
  matrix([cell(BRANCH_ID, 2000), cell(B2, 2300, { override: true })], {
    areas: [{ id: 'a1', name: 'Bahçe', branchId: BRANCH_ID, listId: 'l1', revenueCenter: { id: 'r1', name: 'Bar' } }, { id: 'a2', name: 'Teras', branchId: B2, listId: 'l1', revenueCenter: null }],
    items: [{ ...(matrix([cell(BRANCH_ID, 2000), cell(B2, 2300, { override: true })]).items[0]), areaPrices: price === null ? [] : [{ areaId: 'a1', price }, { areaId: 'a2', price }] }],
  });
const type = async (user: ReturnType<typeof userEvent.setup>, name: string, text: string) => {
  const box = await screen.findByRole('textbox', { name });
  await user.clear(box);
  if (text) await user.type(box, text);
  return box;
};

it('bölüm fiyatı aynı tablodan yazılır; listenin geçtiği öteki yerler kaydetmeden görünür', async () => {
  const user = userEvent.setup();
  const { api } = open({ 'GET /pos/menu/branch-matrix': twoAreas(2700), ...listRoutes(() => 2700), [`PUT ${LIST}/prices`]: {}, 'PUT /pos/menu/branch-matrix': { changed: 1, drafted: 0 } });
  const table = await tab(user);
  expect(within(table).getByRole('columnheader', { name: /Bahçe/ })).toHaveTextContent('BahçeMerkez · Bar');
  await user.click(screen.getByRole('button', { name: 'Fiyatları düzenle' }));
  await type(user, 'Çay, Merkez · Bahçe fiyatı', '3x');
  expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  await type(user, 'Çay, Merkez · Bahçe fiyatı', '31');
  // Aynı liste iki bölümde: tek değer, iki sütunda da görünür.
  expect(screen.getByRole('textbox', { name: 'Çay, Sahil · Teras fiyatı' })).toHaveValue('31');
  expect(screen.getByRole('list', { name: 'Değişecek fiyat listeleri' })).toHaveTextContent('"Açık hava" listesinde 1 fiyat değişir. Geçerli olduğu yer: Merkez · Bahçe, Sahil · Teras, Gel al.');
  await type(user, 'Çay, Sahil fiyatı', '24');
  expect(screen.getByRole('status')).toHaveTextContent('2 hücre değişti.');
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  expect(await screen.findByText(/1 hücre kaydedildi\. 1 liste fiyatı kaydedildi/)).toBeInTheDocument();
  expect(api.find('PUT', `${LIST}/prices`).map((c) => c.body)).toEqual([{ prices: [{ target: 'item:i1', price: 3100 }] }]);
  expect(api.find('PUT', '/pos/menu/branch-matrix')).toHaveLength(1);
});

it('başkası liste fiyatını değiştirdiyse hiçbir şey yazılmaz, yeni fiyat görünür', async () => {
  const user = userEvent.setup();
  let now = 2700, seen = 2700;
  const { api } = open({ 'GET /pos/menu/branch-matrix': () => twoAreas(seen), ...listRoutes(() => now), [`PUT ${LIST}/prices`]: {}, 'PUT /pos/menu/branch-matrix': { changed: 1, drafted: 0 } });
  await tab(user);
  await user.click(screen.getByRole('button', { name: 'Fiyatları düzenle' }));
  await type(user, 'Çay, Merkez · Bahçe fiyatı', '');
  await type(user, 'Çay, Sahil fiyatı', '24');
  now = seen = 2900;
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  expect(await screen.findAllByText('Şimdi: ₺29,00')).toHaveLength(2);
  expect(screen.getByText(/kontrol edip yeniden kaydedin/)).toBeInTheDocument();
  expect(api.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  await screen.findByText(/1 liste fiyatı kaydedildi/);
  expect(api.find('PUT', `${LIST}/prices`)[0].body).toEqual({ prices: [{ target: 'item:i1', price: null }] });
});

it('kayıt yarıda kalırsa yazılan söylenir, yalnız kalan yeniden gider', async () => {
  const user = userEvent.setup();
  let fail = true, sahil = 2300;
  const { api } = open({
    'GET /pos/menu/branch-matrix': () => { const m = twoAreas(2700); m.items[0].cells = [cell(BRANCH_ID, 2000), cell(B2, sahil, { override: true })]; return m; },
    ...listRoutes(() => 2700),
    'PUT /pos/menu/branch-matrix': () => ((sahil = 2400), { changed: 1, drafted: 0 }),
    [`PUT ${LIST}/prices`]: () => (fail ? reply(500, { statusCode: 500, message: 'Sunucu yanıt vermedi.' }) : {}), // i18n-ignore: test verisi
  });
  await tab(user);
  await user.click(screen.getByRole('button', { name: 'Fiyatları düzenle' }));
  await type(user, 'Çay, Sahil fiyatı', '24');
  const box = await type(user, 'Çay, Merkez · Bahçe fiyatı', '31');
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  expect(await screen.findByText('1 hücre kaydedildi.')).toBeInTheDocument();
  expect(box).toHaveValue('31');
  expect(screen.getByRole('status')).toHaveTextContent('1 hücre değişti.');
  fail = false;
  await user.click(screen.getByRole('button', { name: 'Kaydet' }));
  await screen.findByText(/1 liste fiyatı kaydedildi/);
  expect(api.find('PUT', '/pos/menu/branch-matrix')).toHaveLength(1);
  expect(api.find('PUT', `${LIST}/prices`)).toHaveLength(2);
});

it('işletmenin tamamında yetkisi olmayan bölüm fiyatını görür, değiştiremez', async () => {
  const user = userEvent.setup();
  open({ 'GET /pos/menu/branch-matrix': twoAreas(2700), ...listRoutes(() => 2700, false) });
  await tab(user);
  await user.click(screen.getByRole('button', { name: 'Fiyatları düzenle' }));
  await screen.findByRole('textbox', { name: 'Çay, Merkez fiyatı' });
  expect(screen.queryByRole('textbox', { name: 'Çay, Merkez · Bahçe fiyatı' })).not.toBeInTheDocument();
});

it('dövizle yazılan listenin bölüm fiyatı tabloda değiştirilmez', async () => {
  const user = userEvent.setup();
  const m = twoAreas(2700);
  open({ 'GET /pos/menu/branch-matrix': { ...m, areas: m.areas!.map((a: object) => ({ ...a, currency: 'EUR' })) }, ...listRoutes(() => 2700) });
  await tab(user);
  await user.click(screen.getByRole('button', { name: 'Fiyatları düzenle' }));
  expect(await screen.findByRole('textbox', { name: 'Çay, Sahil fiyatı' })).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Çay, Merkez · Bahçe fiyatı' })).not.toBeInTheDocument();
});
