/** menu2: derin kategori ağacı, QR/kiosk görünürlüğü, servis sırası, ürün menü bilgileri, favori yıldızı. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuCategory, MenuItem as PosMenuItem } from '../../../lib/pos';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const PATH = '/panel/satis-ekrani/katalog';
const ROOT = '88888888-8888-4888-8888-888888888801';
const MID = '88888888-8888-4888-8888-888888888802';
const LEAF = '88888888-8888-4888-8888-888888888803';
const UNDER = '88888888-8888-4888-8888-888888888804';
const OTHER = '88888888-8888-4888-8888-888888888805';
const LATTE = '77777777-7777-4777-8777-777777777701';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT', STOCK_MANAGE: 'ACCOUNT' }, modules: { POS: true, STOCK: true } } as MyAccess;
}

const cat = (id: string, name: string, parentId: string | null, over: Partial<MenuCategory> = {}): MenuCategory => ({
  id,
  name,
  color: null,
  sortOrder: 0,
  productCategoryId: null,
  archived: false,
  itemCount: 0,
  parentId,
  showOnPos: true,
  nameI18n: {},
  kind: 'MAIN',
  imageUrl: null,
  showOnQr: true,
  showOnKiosk: true,
  courseNo: null,
  ...over,
});

const item = (over: Partial<PosMenuItem> = {}): PosMenuItem => ({
  id: LATTE,
  name: 'Latte',
  code: null,
  barcode: null,
  productKey: 'latte',
  menuCategoryId: LEAF,
  productCategoryId: null,
  price: 8500,
  taxRateBp: 1000,
  color: null,
  sortOrder: 0,
  active: true,
  archived: false,
  updatedByName: null,
  updatedAt: '2026-12-10T09:00:00.000Z',
  recipe: null,
  marginBp: null,
  branchPrices: [],
  kind: 'ITEM',
  optionGroupIds: [],
  setSlots: [],
  setCost: null,
  saleUnit: 'PIECE',
  imageUrl: null,
  barcodes: [],
  nameI18n: {},
  scheduledPrices: [],
  favorite: false,
  allergens: [],
  ...over,
});

// İçecekler › Sıcak › Kahve › Espresso bazlı ; Tatlılar (QR'da gizli)
const categories = [
  cat(ROOT, 'İçecekler', null, { courseNo: 1 }),
  cat(MID, 'Sıcak', ROOT, { sortOrder: 1 }),
  cat(LEAF, 'Kahve', MID, { itemCount: 1 }),
  cat(UNDER, 'Espresso bazlı', LEAF),
  cat(OTHER, 'Tatlılar', null, { sortOrder: 1, showOnQr: false }),
];

const menu = (over: Partial<MenuAdmin> = {}): MenuAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }],
  productCategories: [],
  categories,
  items: [item()],
  ...over,
}) as MenuAdmin;

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': menu(),
  'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
  'GET /pos/option-groups': { groups: [] },
  'GET /pos/set-slots': { slots: [] },
  'GET /pos/menu/sales': { days: 30, items: [] },
  'GET /pos/menu/price-batches/last': { batch: null },
  'GET /stock/products/lookup': { items: [], units: [] },
  [`GET /pos/menu/items/${LATTE}/sales`]: { days: 30, quantity: 0, revenue: 0, receipts: 0, daily: [] },
  [`GET /pos/menu/items/${LATTE}/price-history`]: { changes: [] },
  ...extra,
});

describe('derin kategori ağacı (M11)', () => {
  it('kategori düzenlemede üst kategori tam yolla gelir, kendi alt ağacı çıkar; QR/kiosk ve servis sırası yalnız değişince gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?kategori=${LEAF}`, { ...signedIn, routes: routes({ [`PATCH /pos/menu/categories/${LEAF}`]: cat(LEAF, 'Kahve', MID) }) });
    await user.click(await screen.findByRole('button', { name: 'Düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Kategoriyi düzenle' }));
    await user.click(dialog.getByRole('combobox', { name: /Üst kategori/ }));
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(options.some((o) => o?.trim().endsWith('İçecekler › Sıcak'))).toBe(true);
    expect(options.some((o) => o?.includes('Espresso bazlı'))).toBe(false);
    expect(options.some((o) => o?.trim().endsWith('Kahve'))).toBe(false);
    await user.keyboard('{Escape}');

    // Boş servis sırası en yakın atadan (İçecekler: 1) miras gösterir.
    expect(dialog.getByText(/"İçecekler" kategorisinden 1\. servis/)).toBeInTheDocument();
    await user.click(dialog.getByRole('switch', { name: 'QR menüde göster' }));
    await user.click(dialog.getByRole('combobox', { name: /Varsayılan servis sırası/ }));
    await user.click(await screen.findByRole('option', { name: '3. servis' }));
    await user.click(dialog.getByRole('button', { name: /Kaydet/ }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/categories/${LEAF}`)).toHaveLength(1));
    const body = api.find('PATCH', `/pos/menu/categories/${LEAF}`)[0].body as Record<string, unknown>;
    expect(body).toMatchObject({ showOnQr: false, courseNo: 3, parentId: MID });
    expect(body).not.toHaveProperty('showOnKiosk');
  });

  it('uygulamada göster seçimi yalnız sunucu bilirse çıkar ve QR menüden bağımsız yazılır', async () => {
    const user = userEvent.setup();
    const base = menu();
    const categories = base.categories.map((c) => ({ ...c, showOnApp: null }));
    const { api, unmount } = renderApp(`${PATH}?kategori=${LEAF}`, { ...signedIn, routes: routes({ 'GET /pos/menu': menu({ categories }), [`PATCH /pos/menu/categories/${LEAF}`]: { ...base.categories.find((c) => c.id === LEAF)!, showOnApp: false } }) });
    await user.click(await screen.findByRole('button', { name: 'Düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Kategoriyi düzenle' }));
    await user.click(dialog.getByRole('combobox', { name: 'Müşteri uygulamasında' }));
    await user.click(await screen.findByRole('option', { name: 'Gizle' }));
    await user.click(dialog.getByRole('button', { name: /Kaydet/ }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/categories/${LEAF}`)).toHaveLength(1));
    const body = api.find('PATCH', `/pos/menu/categories/${LEAF}`)[0].body as Record<string, unknown>;
    expect(body.showOnApp).toBe(false);
    expect(body).not.toHaveProperty('showOnQr');
    unmount();
    renderApp(`${PATH}?kategori=${LEAF}`, { ...signedIn, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Düzenle' }));
    expect(within(await screen.findByRole('dialog', { name: 'Kategoriyi düzenle' })).queryByRole('combobox', { name: 'Müşteri uygulamasında' })).toBeNull();
  });

  it('listede alt kategoriler girintili ve tam yollu; gizli kanal rozeti görünür', async () => {
    renderApp(PATH, { ...signedIn, routes: routes() });
    const list = within(await screen.findByRole('list', { name: 'Kategoriler' }));
    expect(list.getByRole('button', { name: /^Alt kategori Espresso bazlı \(İçecekler › Sıcak › Kahve\)/ })).toBeInTheDocument();
    expect(list.getByText('QR gizli')).toBeInTheDocument();
  });
});

describe('ürün menü bilgileri (M23, M31, M33, M26)', () => {
  it('yeni üründe favori, servis sırası, açıklama, alerjen ve kalori gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'POST /pos/menu/items': reply(201, item({ id: 'yeni', name: 'Mocha' })) }) });
    await user.click(await screen.findByRole('button', { name: 'Ürün ekle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Ürün ekle' }));
    fireEvent.change(dialog.getByLabelText(/Ürün adı/), { target: { value: 'Mocha' } });
    fireEvent.change(dialog.getByLabelText(/Fiyat \(KDV dahil\)/), { target: { value: '95' } });
    await user.click(dialog.getByRole('combobox', { name: /^Kategori/ }));
    await user.click(await screen.findByRole('option', { name: /İçecekler › Sıcak › Kahve$/ }));
    // Kategori servis sırası yok, kök kategoriden (1) miras.
    expect(dialog.getByText(/"İçecekler" kategorisinden 1\. servis/)).toBeInTheDocument();
    expect(dialog.getByText('(gece)')).toBeInTheDocument();
    await user.click(dialog.getByRole('switch', { name: /Favori/ }));
    await user.click(dialog.getByRole('button', { name: /Açıklama, alerjen ve kalori/ }));
    // Alanlar yalnız açılan bölümde aranır: bütün formu her aramada gezmek saniyeler sürer.
    const info = within(dialog.getByRole('region'));
    fireEvent.change(info.getByRole('textbox', { name: 'Açıklama' }), { target: { value: 'Çikolatalı' } });
    await user.click(info.getByRole('checkbox', { name: 'Süt (laktoz dahil)' }));
    fireEvent.change(info.getByRole('textbox', { name: 'Kalori' }), { target: { value: '3a10' } });
    expect(info.getByRole('textbox', { name: 'Kalori' })).toHaveValue('310');
    await user.click(dialog.getByText('Ürünü ekle'));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items')).toHaveLength(1), { timeout: 5000 });
    expect(api.find('POST', '/pos/menu/items')[0].body).toMatchObject({ name: 'Mocha', menuCategoryId: LEAF, favorite: true, description: 'Çikolatalı', allergens: ['MILK'], calories: 310 });
    expect(api.find('POST', '/pos/menu/items')[0].body).not.toHaveProperty('courseNo');
  }, 30_000);

  it('hazırlama süresi yazılır, boşaltılınca kaldırılır; sınır dışıysa gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/menu': menu({ items: [item({ calories: 250, prepMinutes: 12 })] }), [`PATCH /pos/menu/items/${LATTE}`]: item({ prepMinutes: null }) }) });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Ürünü düzenle' }));
    const prep = dialog.getByRole('textbox', { name: 'Hazırlama süresi' });
    expect(prep).toHaveValue('12');
    fireEvent.change(prep, { target: { value: '601' } });
    await user.click(dialog.getByText('Kaydet'));
    expect(await dialog.findByText('Hazırlama süresi 1 ile 600 dakika arasında olmalı.')).toBeInTheDocument();
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(0);
    fireEvent.change(prep, { target: { value: '' } });
    await user.click(dialog.getByText('Kaydet'));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[0].body).toMatchObject({ prepMinutes: null });
  }, 30_000);

  it('kalori sınır dışıysa gönderilmez ve neden söylenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Ürünü düzenle' }));
    await user.click(dialog.getByRole('button', { name: /Açıklama, alerjen ve kalori/ }));
    const info = within(dialog.getByRole('region'));
    fireEvent.change(info.getByRole('textbox', { name: 'Kalori' }), { target: { value: '25000' } });
    await user.click(dialog.getByRole('button', { name: /Kaydet/ }));
    expect(await dialog.findByText(/0–20\.000 arasında/)).toBeInTheDocument();
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(0);
  });

  it('listedeki yıldız favoriyi tek dokunuşla açar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`PATCH /pos/menu/items/${LATTE}`]: item({ favorite: true }) }) });
    const star = await screen.findByRole('button', { name: 'Latte: favori' });
    expect(star).toHaveAttribute('aria-pressed', 'false');
    await user.click(star);
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[0]?.body).toEqual({ favorite: true }));
  });

  it('ürün detayında menü bilgileri ve kiosk görseli kartı', async () => {
    renderApp(`${PATH}/urun/${LATTE}`, {
      ...signedIn,
      routes: routes({ 'GET /pos/menu': menu({ items: [item({ allergens: ['GLUTEN', 'MILK'], calories: 250, description: 'Sütlü kahve', favorite: true })] }) }),
    });
    const card = within(await screen.findByRole('region', { name: 'Menü bilgileri' }));
    expect(card.getByText(/Gluten içeren tahıllar, Süt/)).toBeInTheDocument();
    expect(card.getByText('250 kcal')).toBeInTheDocument();
    expect(card.getByText('Sütlü kahve')).toBeInTheDocument();
    expect(card.getByText(/1\. servis \(kategoriden: İçecekler\)/)).toBeInTheDocument();
    expect(card.getByRole('switch', { name: /Favori/ })).toBeChecked();
    const kiosk = within(screen.getByRole('region', { name: 'Kiosk görseli' }));
    expect(kiosk.getByLabelText('Kiosk görseli dosyası')).toBeInTheDocument();
  });
});
