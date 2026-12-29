/** Ürün penceresi: kaydedilmemiş değişiklik sayısı, kapatırken soru, hatalı alana odak. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuItem as PosMenuItem, OptionGroupAdmin } from '../../../lib/pos';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const LATTE = '77777777-7777-4777-8777-777777777771';
const CAT = '88888888-8888-4888-8888-888888888888';
const MODA = '99999999-9999-4999-8999-999999999991';
const SOS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const BOY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const KETCAP = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
const SARAP = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';
const TEK = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3';
const BUCUK = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4';
const CATALOG = `/panel/satis-ekrani/katalog?isletme=${BUSINESS_ID}`;

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const item = (over: Partial<PosMenuItem> = {}) =>
  ({
    id: LATTE, name: 'Kebap', code: null, barcode: null, productKey: 'kebap', menuCategoryId: CAT, productCategoryId: null, price: 30000, taxRateBp: 1000, color: null, sortOrder: 0,
    active: true, archived: false, updatedByName: null, updatedAt: '2026-12-10T09:00:00.000Z', recipe: null, marginBp: null, branchPrices: [], kind: 'ITEM', optionGroupIds: [BOY, SOS], setSlots: [],
    setCost: null, saleUnit: 'PIECE', imageUrl: null, barcodes: [], nameI18n: {}, scheduledPrices: [], ...over,
  }) as PosMenuItem;

const menu = (over: Partial<MenuAdmin> = {}) =>
  ({
    business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
    canEditCatalog: true,
    branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }, { id: MODA, name: 'Moda', editable: true }],
    productCategories: [],
    categories: [{ id: CAT, name: 'Izgara', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 1, parentId: null, showOnPos: true, nameI18n: {} }],
    taxGroups: [{ id: 't1', name: 'Alkol', rateBp: 2000 }],
    items: [item()],
    ...over,
  }) as MenuAdmin;

const option = (id: string, name: string, over = {}) => ({ id, name, priceDelta: 0, isDefault: false, active: true, saleKey: `o:${name}`, barcode: null, stock: null, taxRateBp: null, multiplier: null, branchPrices: [], ...over });
const group = (over: Partial<OptionGroupAdmin>): OptionGroupAdmin => ({
  id: SOS, name: 'Yanında', prompt: null, kind: 'OPTION', minSelect: 0, maxSelect: null, allowRepeat: false, sortOrder: 0, archived: false, updatedByName: null, updatedAt: '2026-12-10T09:00:00.000Z',
  options: [option(KETCAP, 'Ketçap'), option(SARAP, 'Şarap', { priceDelta: 12000, branchPrices: [{ branchId: MODA, priceDelta: 15000 }] })],
  items: [{ id: LATTE, name: 'Kebap' }], ...over,
});
const groups = () => [
  group({}),
  group({ id: BOY, name: 'Porsiyon', kind: 'PORTION', minSelect: 1, maxSelect: 1, sortOrder: 1, options: [option(TEK, 'Tek', { isDefault: true }), option(BUCUK, 'Duble', { stock: { optionId: 's1', label: 'Kebap › Et', cost: 900 } })] }),
];
const caps = { itemLimitMax: 50, optionBranchPrices: true, multiplierMax: 20 };
const prices = (over = {}) => ({
  groupId: SOS, name: 'Yanında', kind: 'OPTION',
  branches: [{ id: BRANCH_ID, name: 'Kadıköy' }, { id: MODA, name: 'Moda' }],
  options: [{ id: KETCAP, name: 'Ketçap', priceDelta: 0, branchPrices: [] }, { id: SARAP, name: 'Şarap', priceDelta: 12000, branchPrices: [{ branchId: MODA, priceDelta: 15000, updatedByName: 'Mine', updatedAt: '2026-12-10T09:00:00.000Z' }] }],
  ...over,
});

const routes = (extra: Record<string, unknown> = {}, m = menu()) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }, { id: MODA, name: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': m,
  'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
  'GET /pos/option-groups': { groups: groups(), ...caps },
  'GET /pos/option-groups/stock-options': { options: [] },
  'GET /pos/set-slots': { slots: [] },
  'GET /pos/note-presets': { notes: [] },
  [`GET /pos/option-owner/${SOS}`]: { kind: 'group', businessId: BUSINESS_ID },
  [`GET /pos/option-groups/${SOS}/recipes`]: { items: [], options: [] },
  [`GET /pos/option-groups/${SOS}/branch-prices`]: prices(),
  ...extra,
});

const openItem = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'Kebap ürününü düzenle' }));
  return within(await screen.findByRole('dialog', { name: 'Ürünü düzenle' }));
};

describe('ürün formu', () => {
  // Uzun formda etikete göre arama saniyeler sürüyor; alan kendi işaretinden bulunur.
  const field = (key: string) => document.querySelector<HTMLInputElement>(`[data-alan="${key}"] input`)!;

  it('değişen alan sayısını söyler; kapatırken sorar, geri alınca sormaz', async () => {
    const user = userEvent.setup();
    renderApp(CATALOG, { ...signedIn, routes: routes() });
    const dialog = await openItem(user);
    await dialog.findByText('Yanında');
    expect(dialog.queryByText(/değişiklik kaydedilmedi/)).toBeNull();
    const name = field('name');
    fireEvent.change(name, { target: { value: 'Kebap X' } });
    await user.click(dialog.getByText('Satışta'));
    expect(dialog.getByText('2 değişiklik kaydedilmedi')).toBeInTheDocument();
    expect(dialog.getByText('Ayrıntılar').closest('a')).toHaveAttribute('target', '_blank');

    await user.click(dialog.getByText('Vazgeç'));
    const ask = within(await screen.findByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' }));
    expect(ask.getByText('Üründe 2 değişiklik kaydedilmedi. Kapatırsanız kaybolur.')).toBeInTheDocument();
    await user.click(ask.getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' })).toBeNull());
    expect(name).toHaveValue('Kebap X');

    fireEvent.change(name, { target: { value: 'Kebap' } });
    await user.click(dialog.getByText('Satışta'));
    expect(dialog.queryByText(/değişiklik kaydedilmedi/)).toBeNull();
    await user.click(dialog.getByText('Vazgeç'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('hatalı kayıtta ilk hatalı alana gider; kapalı bölümdeyse açar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(CATALOG, { ...signedIn, routes: routes() });
    const dialog = await openItem(user);
    await dialog.findByText('Yanında');
    const save = () => user.click(dialog.getByText('Kaydet'));
    const price = field('price');
    fireEvent.change(price, { target: { value: '' } });
    await save();
    expect(price).toHaveFocus();
    expect(price).toBeInvalid();
    fireEvent.change(price, { target: { value: '300' } });

    const info = dialog.getByText(/Açıklama, alerjen ve kalori/);
    await user.click(info);
    fireEvent.change(field('calories'), { target: { value: '99999' } });
    await user.click(info);
    await waitFor(() => expect(field('calories')).toBeNull());
    await save();
    await waitFor(() => expect(field('calories')).toHaveFocus());
    expect(dialog.getByRole('alert')).toHaveTextContent('Kaloriyi 0–20.000 arasında');
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(0);
  });
});
