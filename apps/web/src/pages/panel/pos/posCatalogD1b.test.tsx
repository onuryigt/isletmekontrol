/** D1b: ürün detay sayfası, katalog listesi ekleri, etkileşimli ön izleme, toplu fiyatı geri alma. */
import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuCategory, MenuItem as PosMenuItem } from '../../../lib/pos';
import { i18nPayload, LANG_LABEL, LANGS } from '../../../lib/posCatalog';
import { fillDays, matchesCatalogSearch, type PriceBatch } from '../../../lib/posD1b';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, user as testUser } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const LATTE = '77777777-7777-4777-8777-777777777777';
const FILTRE = '77777777-7777-4777-8777-777777777778';
const OLD = '77777777-7777-4777-8777-777777777779';
const CAT = '88888888-8888-4888-8888-888888888888';
const EMPTY = '88888888-8888-4888-8888-888888888889';
const DEP = '88888888-8888-4888-8888-88888888888a';
const RECIPE = '99999999-9999-4999-8999-999999999999';
const PATH = '/panel/satis-ekrani/katalog';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT', STOCK_MANAGE: 'ACCOUNT' }, modules: { POS: true, STOCK: true } } as MyAccess;
}

const item = (over: Partial<PosMenuItem> = {}): PosMenuItem => ({
  id: LATTE,
  name: 'Latte',
  code: 'LT',
  barcode: null,
  productKey: 'latte',
  menuCategoryId: CAT,
  productCategoryId: null,
  price: 8500,
  taxRateBp: 1000,
  color: null,
  sortOrder: 0,
  active: true,
  archived: false,
  updatedByName: 'Ayşe Yılmaz',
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
  ...over,
});

const cat = (over: Partial<MenuCategory>): MenuCategory => ({
  id: CAT,
  name: 'Kahveler',
  color: '#1F5FBF',
  sortOrder: 0,
  productCategoryId: null,
  archived: false,
  itemCount: 2,
  parentId: null,
  showOnPos: true,
  nameI18n: {},
  kind: 'MAIN',
  imageUrl: null,
  ...over,
});

const menu = (over: Partial<MenuAdmin> = {}): MenuAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }],
  productCategories: [],
  categories: [cat({}), cat({ id: EMPTY, name: 'Tatlılar', sortOrder: 1, itemCount: 0 }), cat({ id: DEP, name: 'Depozito', sortOrder: 2, itemCount: 0, kind: 'EXCLUDED' })],
  items: [item(), item({ id: FILTRE, name: 'Filtre kahve', code: null, productKey: 'filtre', price: 4500, sortOrder: 1 }), item({ id: OLD, name: 'Eski kek', code: null, productKey: 'kek', archived: true, sortOrder: 2 })],
  ...over,
});

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': menu(),
  'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
  'GET /pos/option-groups': { groups: [] },
  'GET /pos/set-slots': { slots: [] },
  'GET /pos/menu/sales': { days: 30, items: [{ itemId: LATTE, quantity: 30, revenue: 255_000 }, { itemId: FILTRE, quantity: 10, revenue: 45_000 }] },
  'GET /pos/menu/price-batches/last': { batch: null },
  [`GET /pos/menu/items/${LATTE}/sales`]: { days: 30, quantity: 0, revenue: 0, receipts: 0, daily: [] },
  [`GET /pos/menu/items/${LATTE}/price-history`]: { changes: [] },
  ...extra,
});

describe('yardımcılar (D1b)', () => {
  it('içerik dillerinde Hollandaca (D1b-5)', () => {
    expect(LANGS).toContain('nl');
    expect(LANG_LABEL.nl).toBe('Hollandaca');
    expect(i18nPayload({ nl: ' Koffie ' }, {})).toEqual({ nl: 'Koffie' });
  });

  it('arama kategori adına (ve üst kategorinin adına) genişler; boş günler sıfırla doldurulur', () => {
    const cats = [cat({}), cat({ id: 'sub', name: 'Soğuk', parentId: CAT })];
    expect(matchesCatalogSearch(item(), 'kahve', cats)).toBe(true);
    expect(matchesCatalogSearch(item({ menuCategoryId: 'sub' }), 'KAHVELER', cats)).toBe(true);
    expect(matchesCatalogSearch(item({ barcodes: ['ABC-9'] }), 'abc', cats)).toBe(true);
    expect(matchesCatalogSearch(item(), 'çay', cats)).toBe(false);
    const days = fillDays([{ day: '2026-12-12', quantity: 2, revenue: 100, receipts: 1 }], 3, new Date('2026-12-13T10:00:00Z'));
    expect(days.map((d) => [d.day, d.quantity])).toEqual([
      ['2026-12-11', 0],
      ['2026-12-12', 2],
      ['2026-12-13', 0],
    ]);
  });
});

describe('ürün detay sayfası (D1-6)', () => {
  it('doğrudan adresle açılır; her kartın boş durumu söylenir', async () => {
    renderApp(`${PATH}/urun/${LATTE}`, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { level: 1, name: 'Latte' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Kahveler kategorisi/ })).toHaveAttribute('href', `${PATH}?kategori=${CAT}&isletme=${BUSINESS_ID}`);
    expect(await within(screen.getByRole('region', { name: 'Son 30 gün satış' })).findByText('Son 30 günde bu ürün satılmadı.')).toBeInTheDocument();
    expect(await within(screen.getByRole('region', { name: 'Fiyat geçmişi' })).findByText(/fiyatı henüz değişmedi/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Seçenekler' })).getByText(/bağlı seçim grubu yok/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Reçete' })).getByText(/reçetesi yok/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Barkodlar' })).getByText(/barkodu yok/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Görsel' })).getByRole('button', { name: 'Görsel seç' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Satış bilgileri' })).getByText(/varsayılan fiyat/)).toBeInTheDocument();
  });

  it('dolu kartlar: satış grafiği, fiyat geçmişi (ilk fiyat), reçete satırları; reçete üründen düzenlenir', async () => {
    const user = userEvent.setup();
    const today = '2026-12-12';
    const withRecipe = menu({ items: [item({ recipe: { id: RECIPE, name: 'Latte', cost: 2_000, incomplete: false }, marginBp: 7400, grossProfit: 5727, barcode: '8690000000017', barcodes: ['LT-2'] })] });
    renderApp(`${PATH}/urun/${LATTE}?isletme=${BUSINESS_ID}`, {
      ...signedIn,
      routes: routes({
        'GET /pos/menu': withRecipe,
        [`GET /pos/menu/items/${LATTE}/sales`]: { days: 30, today, quantity: 12, revenue: 102_000, receipts: 9, daily: [{ day: today, quantity: 12, revenue: 102_000, receipts: 9 }] },
        [`GET /pos/menu/items/${LATTE}/price-history`]: {
          changes: [{ id: 'c1', branchId: BRANCH_ID, branchName: 'Kadıköy', oldPrice: 8000, newPrice: 8500, reason: 'Süt zammı', changedByName: 'Ayşe', changedAt: '2026-12-01T09:00:00Z' }],
        },
        [`GET /stock/recipes/${RECIPE}`]: {
          id: RECIPE,
          kind: 'MENU',
          name: 'Latte',
          lines: [{ productId: 'p1', productName: 'Süt', productCode: '', productType: 'RAW', archived: false, quantity: 0.2, unitId: 'u', unit: 'lt', baseQuantity: 0.2, baseUnit: 'lt' }],
          groups: [],
          cost: { cost: 2_000, min: 2_000, max: 2_000, unitCost: 2_000, incomplete: false, missing: [], grossProfit: null, margin: null, markup: null },
          canManage: true,
        },
        'GET /stock/products/lookup': { items: [], units: [] },
      }),
    });
    const sales = await screen.findByRole('region', { name: 'Son 30 gün satış' });
    expect(await within(sales).findByRole('img', { name: /12 adet/ })).toBeInTheDocument();
    const history = screen.getByRole('region', { name: 'Fiyat geçmişi' });
    expect(await within(history).findByText(/₺80,00 → ₺85,00 · Kadıköy/)).toBeInTheDocument();
    expect(within(history).getByText('İlk fiyat')).toBeInTheDocument();
    const recipe = screen.getByRole('region', { name: 'Reçete' });
    expect(await within(recipe).findByRole('cell', { name: 'Süt' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Barkodlar' })).getByDisplayValue('LT-2')).toBeInTheDocument();
    expect(screen.getByText(/Brüt kâr .*57,27/)).toBeVisible();
    await user.click(within(recipe).getByText('Ham madde rehberi'));
    expect(within(recipe).getByText(/18 g kahve/)).toBeVisible();
    await user.click(within(recipe).getByRole('button', { name: 'Satırları düzenle' }));
    const editor = within(await screen.findByRole('dialog'));
    expect(await editor.findByRole('combobox', { name: /1. malzeme/ })).toBeDisabled();
    await user.click(editor.getByRole('button', { name: /1. satırı sil/ }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Malzeme çıkarılsın mı?' })).getByRole('button', { name: 'Vazgeç' }));
    expect(editor.getByRole('combobox', { name: /1. malzeme/, hidden: true })).toBeDisabled();
  });

  it('A·P-58/56–57 S barkodu ister, boş ek barkodla kaydetmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}/urun/${LATTE}`, {
      ...signedIn, routes: routes({ 'POST /pos/menu/barcodes/generate': { barcode: 'S000000001' } }),
    });
    const card = within(await screen.findByRole('region', { name: 'Barkodlar' }));
    await user.type(card.getByLabelText('Barkod'), ' ');
    expect(card.getByText(/Barkod boş olamaz/)).toBeVisible();
    await user.click(card.getByText('S barkodu üret'));
    expect(await card.findByDisplayValue('S000000001')).toBeInTheDocument();
    expect(api.find('POST', '/pos/menu/barcodes/generate')[0].query.get('format')).toBe('S10');
    await user.click(card.getByText('Ek barkod ekle'));
    expect(card.getByText(/Ek barkod boş olamaz/)).toBeInTheDocument();
    expect(card.getByText('Barkodları kaydet')).toBeDisabled();
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(0);
  });

  it('kopyala: kopyanın sayfasına gider; seçenekler ve barkodlar karttan kaydedilir', async () => {
    const user = userEvent.setup();
    const copyId = '77777777-7777-4777-8777-77777777777a';
    const { api } = renderApp(`${PATH}/urun/${LATTE}`, {
      ...signedIn,
      routes: routes({
        [`POST /pos/menu/items/${LATTE}/copy`]: reply(201, item({ id: copyId, name: 'Latte (kopya)' })),
        [`PATCH /pos/menu/items/${LATTE}`]: item(),
        'POST /pos/menu/barcodes/generate': { barcode: '2000000000015' },
      }),
    });
    const barcodes = await screen.findByRole('region', { name: 'Barkodlar' });
    await user.click(within(barcodes).getByRole('button', { name: /İç barkod üret/ }));
    expect(await within(barcodes).findByDisplayValue('2000000000015')).toBeInTheDocument();
    await user.click(within(barcodes).getByRole('button', { name: 'Barkodları kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[0].body).toEqual({ barcode: '2000000000015', barcodes: [] });

    await user.click(screen.getByRole('button', { name: 'Kopyala' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`${PATH}/urun/${copyId}`));
  });

  it('hazır ürünü stok kartına tek satırlı reçeteyle bağlar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}/urun/${LATTE}`, {
      ...signedIn,
      routes: routes({
        'GET /stock/products/lookup': { items: [{ id: 'kutu', name: 'Paketli kahve', code: 'PK', unitId: 'adet', categoryName: 'Hazır' }] },
        'POST /stock/recipes': reply(201, { id: RECIPE }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: /Stoğa ekle/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Stoğa ekle' });
    await user.click(await within(dialog).findByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: /Paketli kahve/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Stoğa ekle' }));
    await waitFor(() => expect(api.find('POST', '/stock/recipes')[0].body).toMatchObject({
      businessId: BUSINESS_ID, productKey: 'latte', lines: [{ productId: 'kutu', quantity: 1, unitId: 'adet' }],
    }));
  });

  it('paket fiyatını şubeye göre gösterir, boş kayıtta şube fiyatına döner', async () => {
    const user = userEvent.setup();
    const product = item({ openPrice: true, saleWindow: { from: '07:00', to: '11:00', days: [1, 6] }, deliveryPrices: [{ branchId: BRANCH_ID, price: 9250 }] });
    const { api } = renderApp(`${PATH}/urun/${LATTE}`, {
      ...signedIn,
      routes: routes({ 'GET /pos/menu': menu({ items: [product] }), [`PATCH /pos/menu/items/${LATTE}`]: product }),
    });
    expect(await screen.findByText(/Kadıköy · ₺92,50/)).toBeInTheDocument();
    expect(screen.getByText('Satış sırasında sorulur')).toBeInTheDocument();
    expect(screen.getByText('Pzt, Cmt · 07:00–11:00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    const input = within(dialog).getByLabelText('Paket servis fiyatı (TL)');
    expect(input).toHaveValue('92,50');
    await user.clear(input);
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[0].body.deliveryPrices).toEqual([{ branchId: BRANCH_ID, price: null }]));
  });

  it('bulunamayan ürün açıklanır', async () => {
    renderApp(`${PATH}/urun/00000000-0000-4000-8000-000000000000`, { ...signedIn, routes: routes() });
    expect(await screen.findByText('Ürün bulunamadı')).toBeInTheDocument();
  });
});

describe('katalog listesi ekleri (D1-7, D1-5)', () => {
  it('kategori süzgeci ve arşiv görünümü adreste; kategori başlığı, 30 gün adet ve pay', async () => {
    const user = userEvent.setup();
    localStorage.setItem(`ik.pos.catalog.pref.${ACCOUNT_ID}.${testUser.id}`, JSON.stringify({ view: 'onizleme' }));
    const { api } = renderApp(`${PATH}?kategori=${CAT}&isletme=${BUSINESS_ID}`, {
      ...signedIn,
      routes: routes({ 'GET /me/branches': [
        { id: 'ikinci', name: 'İkinci', businessId: 'b2', businessName: 'Örnek işletme' },
        { id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Örnek kafe' },
      ] }),
    });
    const header = await screen.findByRole('region', { name: 'Kahveler kategorisi' });
    expect(within(header).getByText('Kahveler · 2 ürün')).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Ürünler' });
    expect(await within(table).findByText('30 · %85')).toBeInTheDocument();
    expect(within(table).getByText('10 · %15')).toBeInTheDocument();
    expect(api.find('GET', '/pos/menu')[0].query.get('businessId')).toBe(BUSINESS_ID);
    await user.type(screen.getByLabelText('Ara'), 'Latte');
    expect(within(table).getByText('30 · %85')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Latte' })).toHaveAttribute('href', `${PATH}/urun/${LATTE}?isletme=${BUSINESS_ID}`);
  });

  it('rehberden kategori açılır ve kayıt sonucu bildirilir', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes({ 'POST /pos/menu/categories': (r: FakeRequest) => reply(201, cat({ id: 'yeni', name: r.body.name })) }) });
    await user.click(await screen.findByRole('button', { name: /Rehber/ }));
    const guide = within(await screen.findByRole('dialog', { name: 'Satış kataloğu rehberi' }));
    expect(guide.getByRole('status')).toHaveTextContent('Adım 1 / 6');
    await user.click(guide.getByRole('button', { name: 'Kategori ekle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Kategori ekle' }));
    await user.type(dialog.getByLabelText(/Kategori adı/), 'Çorbalar');
    await user.click(dialog.getByRole('button', { name: 'Kategoriyi ekle' }));
    expect(await screen.findByText('Kategori oluşturuldu.')).toBeInTheDocument();
  });

  it('boş kategori "Yeni ürün" sunar; ürün o kategoriye eklenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?kategori=${EMPTY}`, { ...signedIn, routes: routes({ 'POST /pos/menu/items': (r: FakeRequest) => reply(201, item({ id: 'n', name: r.body.name })) }) });
    expect(await screen.findByText('Bu kategoride henüz ürün yok')).toBeInTheDocument();
    const empty = screen.getAllByRole('button', { name: 'Yeni ürün' });
    await user.click(empty[empty.length - 1]);
    const dialog = await screen.findByRole('dialog', { name: 'Ürün ekle' });
    expect(within(dialog).getByRole('combobox', { name: /^Kategori/ })).toHaveTextContent('Tatlılar');
    await user.type(within(dialog).getByLabelText(/Ürün adı/), 'Sufle');
    await user.type(within(dialog).getByLabelText(/Fiyat \(KDV dahil\)/), '120');
    await user.click(within(dialog).getByRole('button', { name: 'Ürünü ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items')[0].body).toMatchObject({ name: 'Sufle', menuCategoryId: EMPTY });
    expect(await screen.findByText('Ürün oluşturuldu.')).toBeInTheDocument();
  });

  it('arşiv görünümü adreste: arşivdekiler listelenir ve geri alınır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?arsiv=1`, { ...signedIn, routes: routes({ [`PATCH /pos/menu/items/${OLD}`]: item() }) });
    expect(await screen.findByRole('button', { name: 'Arşiv (1)', pressed: true })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Ürünler' });
    expect(within(table).getByText('Eski kek')).toBeInTheDocument();
    expect(within(table).queryByText('Latte')).not.toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: 'Eski kek ürününü arşivden geri al' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${OLD}`)).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: /Satıştakiler/ }));
    expect(screen.getByTestId('location').getAttribute('data-search')).not.toContain('arsiv');
  });

  it('arama kategori adına genişler', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/menu': menu({ items: [item(), item({ id: FILTRE, name: 'Su', productKey: 'su', menuCategoryId: DEP })] }) }) });
    await user.type(await screen.findByLabelText('Ara'), 'depoz');
    const table = screen.getByRole('table', { name: 'Ürünler' });
    expect(within(table).getByText('Su')).toBeInTheDocument();
    expect(within(table).queryByText('Latte')).not.toBeInTheDocument();
  });

  it('satırda "Satışta" anahtarı; arşivlemede 5 sn "Geri al" bildirimi; kopyala', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({ [`PATCH /pos/menu/items/${LATTE}`]: item(), [`POST /pos/menu/items/${LATTE}/copy`]: reply(201, item({ id: 'k', name: 'Latte (kopya)' })) }),
    });
    await user.click(await screen.findByRole('switch', { name: 'Latte: satışta' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[0].body).toEqual({ active: false });

    await user.click(screen.getByRole('button', { name: 'Latte: diğer işlemler' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Kopyala' }));
    await waitFor(() => expect(api.find('POST', `/pos/menu/items/${LATTE}/copy`)).toHaveLength(1));
    expect(await screen.findByText(/"Latte \(kopya\)" açıldı/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Latte: diğer işlemler' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Arşivle' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Arşivlensin mi?' })).getByRole('button', { name: 'Arşivle' }));
    expect(await screen.findByText('"Latte" ürünü arşivlendi.')).toBeInTheDocument();
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[1].body).toEqual({ archived: true });
    await user.click(await screen.findByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(3));
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[2].body).toEqual({ archived: false });
  });

  it('kategori: satırda "satış ekranında göster" anahtarı; tip ve görsel; kopyala', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        [`PATCH /pos/menu/categories/${CAT}`]: cat({}),
        [`POST /pos/menu/categories/${CAT}/copy`]: reply(201, { id: 'kk', name: 'Kahveler (kopya)', copiedItems: 2 }),
        [`POST /pos/menu/categories/${CAT}/image`]: { imageUrl: '/pos/images/a/b.webp' },
      }),
    });
    await user.click(await screen.findByRole('switch', { name: 'Kahveler: satış ekranında göster' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/categories/${CAT}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/menu/categories/${CAT}`)[0].body).toEqual({ showOnPos: false });
    expect(screen.getByRole('button', { name: /Depozito, 0 ürün/ })).toHaveTextContent('Ciro dışı');

    await user.click(screen.getByRole('button', { name: 'Kahveler kategorisi işlemleri' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kategoriyi düzenle' });
    await user.click(within(dialog).getByLabelText('Kategori tipi'));
    await user.click(await screen.findByRole('option', { name: 'Ciro dışı' }));
    expect(within(dialog).getByText(/ciroya girmez/)).toBeInTheDocument();
    const file = new File([new Uint8Array(10)], 'k.png', { type: 'image/png' });
    fireEvent.change(within(dialog).getByLabelText('Görsel dosyası'), { target: { files: [file] } });
    await waitFor(() => expect(api.find('POST', `/pos/menu/categories/${CAT}/image`)).toHaveLength(1));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/categories/${CAT}`)).toHaveLength(2));
    expect(api.find('PATCH', `/pos/menu/categories/${CAT}`)[1].body).toMatchObject({ kind: 'EXCLUDED' });

    await user.click(screen.getByRole('button', { name: 'Kahveler kategorisi işlemleri' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Kopyala' }));
    const copy = await screen.findByRole('dialog', { name: 'Kategoriyi kopyala' });
    expect(within(copy).getByRole('checkbox', { name: /2 ürünü de kopyala/ })).toBeChecked();
    await user.click(within(copy).getByRole('button', { name: 'Kopyala' }));
    await waitFor(() => expect(api.find('POST', `/pos/menu/categories/${CAT}/copy`)).toHaveLength(1));
    expect(api.find('POST', `/pos/menu/categories/${CAT}/copy`)[0].body).toEqual({ withItems: true });
    await waitFor(() => expect(screen.getByTestId('location').getAttribute('data-search')).toContain('kategori=kk'));
  });
});

describe('satış ekranı ön izlemesi (D1b-2)', () => {
  it.each([['00:00', '12:00'], ['12:00', '00:00']])('ön izlemede satış saati %s–%s olan ürün düzenlenebilir', async (from, to) => {
    const user = userEvent.setup();
    renderApp(`${PATH}?gorunum=onizleme`, {
      ...signedIn, routes: routes({ 'GET /pos/menu/preview': {
        categories: [cat({})],
        items: [{ ...item(), name: 'Saatli latte', groupIds: [], slots: [], saleWindow: { from, to } }],
      } }),
    });
    const card = await screen.findByRole('button', { name: /^Saatli latte,/ });
    expect(card).toBeEnabled();
    expect(card).not.toHaveAccessibleName(/Satış saati dışında/);
    await user.click(card);
    expect(await screen.findByRole('dialog', { name: 'Ürünü düzenle' })).toBeInTheDocument();
  });

  it('ön izlemede kategori taşınır, kopyalama ve arşivleme menüden açılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?gorunum=onizleme`, {
      ...signedIn, routes: routes({ [`PATCH /pos/menu/categories/${CAT}`]: cat({ parentId: EMPTY }) }),
    });
    await user.click(await screen.findByRole('switch', { name: 'Düzenleme kipi' }));
    await user.click(screen.getByRole('button', { name: 'Kahveler' }));
    await user.click(screen.getByRole('button', { name: 'Kahveler kategorisi işlemleri' }));
    expect(await screen.findByRole('menuitem', { name: 'Kopyala' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Arşivle' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Kahveler: düzenle ya da taşı' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kategoriyi düzenle' });
    await user.click(within(dialog).getByLabelText('Üst kategori'));
    await user.click(await screen.findByRole('option', { name: 'Tatlılar' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/categories/${CAT}`)[0].body.parentId).toBe(EMPTY));
  });

  it('düzenleme kipi hatırlanır; "+ Ürün" ile eklenen ürün listede görünür; kutucuklar klavyeyle sıralanır', async () => {
    const user = userEvent.setup();
    let added: PosMenuItem | null = null;
    const { api } = renderApp(`${PATH}?gorunum=onizleme`, {
      ...signedIn,
      routes: routes({
        'GET /pos/menu': () => menu(added ? { items: [...menu().items, added] } : {}),
        'POST /pos/menu/items': (r: FakeRequest) => {
          added = item({ id: 'yeni', name: r.body.name, productKey: 'yeni', menuCategoryId: r.body.menuCategoryId, sortOrder: 5 });
          return reply(201, added);
        },
        'PUT /pos/menu/items/order': { ok: true },
      }),
    });
    await user.click(await screen.findByRole('switch', { name: 'Düzenleme kipi' }));
    const region = screen.getByRole('region', { name: 'Satış ekranı ön izlemesi' });
    await user.click(within(within(region).getByRole('navigation', { name: 'Kategoriler' })).getByRole('button', { name: 'Kahveler' }));
    await user.click(within(region).getByRole('button', { name: 'Yeni ürün ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürün ekle' });
    await user.type(within(dialog).getByLabelText(/Ürün adı/), 'Mocha');
    await user.type(within(dialog).getByLabelText('Paket servis fiyatı (TL)'), '101,50');
    await user.type(within(dialog).getByLabelText(/Fiyat \(KDV dahil\)/), '95');
    await user.click(within(dialog).getByRole('button', { name: 'Ürünü ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items')[0].body).toMatchObject({ name: 'Mocha', menuCategoryId: CAT, deliveryPrices: [{ branchId: BRANCH_ID, price: 10150 }] });
    expect(await within(region).findByRole('button', { name: /^Mocha, ₺85,00: ürünü düzenle/ })).toBeInTheDocument();

    // Klavyeyle sıralama: Filtre kahve başa.
    screen.getByRole('button', { name: 'Filtre kahve: sırasını değiştir' }).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');
    await waitFor(() => expect(api.find('PUT', '/pos/menu/items/order')).toHaveLength(1));
    const ids: string[] = api.find('PUT', '/pos/menu/items/order')[0].body.ids;
    expect(ids.indexOf(FILTRE)).toBeLessThan(ids.indexOf(LATTE));

    // Tercih hatırlanır: Ürünler sekmesine geçip dönünce düzenleme kipi açık.
    await user.click(screen.getByRole('tab', { name: 'Ürünler' }));
    await user.click(screen.getByRole('tab', { name: 'Satış ekranı görünümü' }));
    expect(screen.getByRole('switch', { name: 'Düzenleme kipi' })).toBeChecked();
    expect(JSON.parse(localStorage.getItem(`ik.pos.catalog.pref.${ACCOUNT_ID}.${testUser.id}`) ?? '{}')).toMatchObject({ view: 'onizleme', editPreview: true });
  });
});

it('yalnız ad düzenlenirken yenilenen fiyat ve barkod eski değerlerle gönderilmez', async () => {
  const user = userEvent.setup();
  let current = menu();
  const path = `/pos/menu/items/${LATTE}`;
  const { api } = renderApp(`${PATH}?gorunum=toplu`, { ...signedIn, routes: routes({
    'GET /pos/menu': () => current,
    [`PATCH ${path}`]: {},
    'PUT /pos/menu/items/bulk': { updated: 1, scheduled: 0, unchanged: 0 },
  }) });
  fireEvent.change(await screen.findByRole('textbox', { name: 'Latte: ad' }), { target: { value: 'Sütlü Latte' } });
  current = menu({ items: [item({ price: 9900, barcode: '789' }), item({ id: FILTRE, name: 'Yeni filtre' })] });
  await act(async () => {
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
  });
  await screen.findByRole('textbox', { name: 'Yeni filtre: ad' });
  await user.click(screen.getByRole('button', { name: 'Latte satırını kaydet' }));
  expect(await screen.findByText('Latte kaydedildi.')).toBeVisible();
  expect.soft(api.find('PATCH', path).map(call => call.body)).toEqual([{ name: 'Sütlü Latte' }]);
  expect(api.find('PUT', '/pos/menu/items/bulk')).toHaveLength(0);
});

it('toplu kayıtta fiyat düzenlenirken diğer ekranda değişen ad ve KDV korunur', async () => {
  const user = userEvent.setup();
  let current = menu();
  const { api } = renderApp(`${PATH}?gorunum=toplu`, { ...signedIn, routes: routes({
    'GET /pos/menu': () => current,
    'PUT /pos/menu/items/bulk': { updated: 1, scheduled: 0, unchanged: 0 },
  }) });
  const name = await screen.findByRole('textbox', { name: 'Latte: ad' });
  fireEvent.change(name, { target: { value: 'Latte XL' } });
  fireEvent.change(name, { target: { value: 'Latte' } });
  fireEvent.change(screen.getByLabelText('Latte: fiyat'), { target: { value: '95' } });
  current = menu({ items: [item({ name: 'Yeni Latte', taxRateBp: 2000 })] });
  await act(async () => {
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
  });
  expect(await screen.findByLabelText('Yeni Latte: ad')).toHaveValue('Yeni Latte');
  await user.click(screen.getByRole('button', { name: /^Kaydet/ }));
  const confirm = within(await screen.findByRole('dialog', { name: 'Değişiklikleri kaydet' }));
  await user.click(confirm.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.find('PUT', '/pos/menu/items/bulk').map(call => call.body)).toEqual([
    expect.objectContaining({ items: [{ id: LATTE, price: 9500 }] }),
  ]);
  expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(0);
});

describe('toplu fiyatı geri alma (D1b-3)', () => {
  const excel: PriceBatch = { id: 'e1', source: 'IMPORT', reason: null, effectiveFrom: null, createdByName: null, createdAt: '2026-12-12T09:00:00Z', itemCount: 3, priceCount: 0, taxCount: 0,
    scheduledCount: 0, branchPriceCount: 3, branchAvailabilityCount: 2 };
  const skipped = { itemId: LATTE, itemName: 'Latte', branchId: BRANCH_ID, branchName: 'Moda', field: 'price',
    reason: 'CHANGED', previous: null, imported: 9500, current: 9000 };

  it('bağlantı dönünce son Excel değişirse eski onay yeni dosyayı geri alamaz', async () => {
    const user = userEvent.setup();
    let batch = excel;
    const { api } = renderApp(`${PATH}?gorunum=toplu`, { ...signedIn, routes: routes({
      'GET /pos/menu/price-batches/last': () => ({ batch }),
    }) });
    await user.click(await screen.findByRole('button', { name: 'Son toplu değişikliği geri al' }));
    const dialog = await screen.findByRole('dialog');
    batch = { ...excel, id: 'e2', createdByName: 'Yeni kullanıcı' };
    await act(async () => {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    await screen.findByText(/Yeni kullanıcı/);
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('POST', '/pos/menu/price-batches/e2/undo')).toHaveLength(0);
  });

  it('Excel yalnız şubeleri değiştirmişse onayda ayrı adetler, sonuçta bir kez ve doğru gerekçeyle atlananlar görünür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?gorunum=toplu`, { ...signedIn, routes: routes({
      'GET /pos/menu/price-batches/last': { batch: excel },
      'POST /pos/menu/price-batches/e1/undo': { prices: 0, taxes: 0, cancelled: 0, branchPrices: 1, branchAvailability: 1,
        skipped: ['Latte (Moda)', 'Latte (Merkez)', 'Kek'],
        branchSkipped: [skipped, { ...skipped, branchId: 'b2', branchName: 'Merkez', reason: 'NO_ACCESS', current: 77777 },
          { ...skipped, branchId: 'b2', branchName: 'Merkez', field: 'available', reason: 'NO_ACCESS', previous: true, imported: false, current: true }] },
    }) });
    await user.click(await screen.findByRole('button', { name: 'Son toplu değişikliği geri al' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Şube fiyatı: 3');
    expect(dialog).toHaveTextContent('Satış durumu: 2');
    expect(dialog).not.toHaveTextContent('3 ürünün fiyatı ve KDV');
    await user.click(within(dialog).getByRole('button', { name: 'Geri al' }));
    const result = await screen.findByText('Latte (Moda)');
    expect(result.parentElement).toHaveTextContent('Varsayılan fiyat');
    expect(result.parentElement).toHaveTextContent(/95,00.*90,00/);
    expect(screen.getAllByText('Latte (Merkez)')).toHaveLength(1);
    expect(screen.getByText('Latte (Merkez)').parentElement).toHaveTextContent(/yetki/i);
    expect(screen.queryByText(/777,77/)).toBeNull();
    expect(screen.getByText(/dokunulmayan: Kek/)).not.toHaveTextContent('Latte');
    expect(screen.getByText(/Geri alınan şube fiyatı: 1/)).toHaveTextContent('Satış durumu: 1');
    expect(api.find('POST', '/pos/menu/price-batches/e1/undo')).toHaveLength(1);
  });

  it('Excel satırlarının tamamı yetki dışındaysa geri alındı veya sonradan değişti demez', async () => {
    const user = userEvent.setup();
    renderApp(`${PATH}?gorunum=toplu`, { ...signedIn, routes: routes({
      'GET /pos/menu/price-batches/last': { batch: excel },
      'POST /pos/menu/price-batches/e1/undo': { prices: 0, taxes: 0, cancelled: 0, branchPrices: 0, branchAvailability: 0,
        skipped: ['Latte (Moda)'], branchSkipped: [{ ...skipped, reason: 'NO_ACCESS', previous: null, imported: null, current: null }] },
    }) });
    await user.click(await screen.findByRole('button', { name: 'Son toplu değişikliği geri al' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Geri al' }));
    expect(await screen.findByText('Geri alınan değişiklik yok.')).toBeVisible();
    const hidden = screen.getByText('Latte (Moda)').parentElement;
    expect(hidden).toHaveTextContent(/Şube yetkisi yok/);
    expect(hidden).not.toHaveTextContent(/Varsayılan fiyat|₺|Önce:|Excel:|Şimdi:/);
    expect(screen.queryByText(/Toplu değişiklik geri alındı|Sonradan değiştirildiği için/)).toBeNull();
  });

  it('son toplu değişiklik özetlenir, onayla geri alınır, sonuç söylenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?gorunum=toplu`, {
      ...signedIn,
      routes: routes({
        'GET /pos/menu/price-batches/last': { batch: { id: 'b1', source: 'BULK', reason: 'Zam', effectiveFrom: '2026-12-20T09:00:00Z', createdByName: 'Ayşe', createdAt: '2026-12-12T09:00:00Z', itemCount: 3, priceCount: 3, taxCount: 0, scheduledCount: 2 } },
        'POST /pos/menu/price-batches/b1/undo': { prices: 1, taxes: 0, cancelled: 2, skipped: ['Latte'] },
      }),
    });
    expect(await screen.findByText(/Son toplu değişiklik/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Son toplu değişikliği geri al' }));
    const dialog = await screen.findByRole('dialog', { name: 'Toplu değişikliği geri al' });
    expect(within(dialog).getByText(/bekleyen 2 ileri tarihli fiyat iptal edilir/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/price-batches/b1/undo')).toHaveLength(1));
    expect(await screen.findByText(/2 ileri tarihli fiyat iptal edildi/)).toBeInTheDocument();
    expect(screen.getByText(/dokunulmayan: Latte/)).toBeInTheDocument();
  });
});

describe('E09 katalog işlemleri', () => {
  const printers = ['Ön', 'Arka'].map((name, i) => ({ name, id: String(i), branchId: BRANCH_ID, kind: 'PRINTER' }));

  it('A·P-54/21 X-14/01–03 çakışmadan ürüne gider, kapatır ve kataloğa döner', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/menu': menu({ items: [
      item({ barcode: '001' }), item({ id: FILTRE, name: 'Diğer', barcodes: ['001'] }),
    ] }) }) });
    await user.click(await screen.findByRole('button', { name: 'Tekrarlanan barkodlar' }));
    expect(screen.getByText('001')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Diğer · Düzenle' }));
    const form = within(await screen.findByRole('dialog', { name: 'Ürünü düzenle' }));
    expect(form.getByLabelText(/Ürün adı/)).toHaveValue('Diğer');
    await user.click(form.getByRole('button', { name: 'Kapat' }));
    await user.click(await screen.findByRole('button', { name: 'Kataloğa dön' }));
    expect(await screen.findByRole('button', { name: 'Tekrarlanan barkodlar' })).toBeVisible();
  });

  it('A·P-54/15,22 A·P-57/16 X-14/02 kategori içinden yayın ve boş liste', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH + '?kategori=' + CAT, { ...signedIn, routes: routes({ 'POST /pos/menu/publish': { branches: 2 } }) });
    await user.click(await screen.findByRole('button', { name: 'Değişiklikleri POS’a aktar' }));
    expect(await screen.findByText(/2 şubeye katalog/)).toBeVisible();
    expect(api.find('POST', '/pos/menu/publish')[0].body).toEqual({ businessId: BUSINESS_ID });
    expect(screen.getByRole('link', { name: 'Ürün rapor grupları' })).toHaveAttribute('href', '/panel/satis-raporlari/gruplar');
    await user.click(screen.getByRole('button', { name: 'Tekrarlanan barkodlar' }));
    expect(await screen.findByText('Tekrarlanan barkod yok.')).toBeVisible();
  });

  it('A·P-58F/12–15,20,21,24,25,28 kategori zorunlu, gece fiyatı, gruptan KDV, yazıcılar ve stok kartı', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({
      'GET /pos/menu': menu({ printers, taxGroups: [{ id: 'g', name: 'Özel', rateBp: 800 }] }),
      'POST /pos/menu/items': reply(201, item({ name: 'Oda' })),
      'GET /stock/products/lookup': { items: [], units: [] },
    }) });
    await user.click(await screen.findByRole('button', { name: 'Ürün ekle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Ürün ekle' }));
    await user.type(dialog.getByLabelText(/Ürün adı/), 'Oda');
    await user.click(dialog.getByText('Ürünü ekle'));
    expect(dialog.getByText('Ürün kategorisini seçin.')).toBeInTheDocument();
    expect(api.find('POST', '/pos/menu/items')).toHaveLength(0);
    await user.click(dialog.getByRole('combobox', { name: /^Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Kahveler' }));
    await user.click(dialog.getByText('Konaklama'));
    expect(dialog.getByText(/Bir gecenin fiyatı/)).toBeVisible();
    await user.type(dialog.getByLabelText(/Fiyat \(KDV dahil\)/), '100');
    await user.click(dialog.getByLabelText('KDV grubu'));
    await user.click(await screen.findByRole('option', { name: /Özel/ }));
    await user.click(dialog.getByText('Yazıcılar (0)'));
    await user.type(dialog.getByLabelText('Yazıcı ara'), 'arka');
    await user.click(dialog.getByText('Tümünü seç'));
    expect(dialog.getByLabelText(/Arka/)).toBeChecked();
    await user.click(dialog.getByText('Yazıcıları kapat'));
    await user.click(dialog.getByLabelText('Etiket yazdır'));
    await user.click(await screen.findByRole('option', { name: 'Evet' }));
    await user.click(dialog.getByRole('switch', { name: /Stoğa ekle/ }));
    await user.click(dialog.getByText('Ürünü ekle'));
    expect(await screen.findByRole('dialog', { name: 'Stoğa ekle' })).toBeVisible();
    expect(api.find('POST', '/pos/menu/items')[0].body).toMatchObject({ menuCategoryId: CAT, saleUnit: 'LODGING', price: 10000, taxRateBp: 800, fiscalTaxGroupId: 'g', printLabel: true, printerIds: ['1'] });
  });

  const openNew = async (user: ReturnType<typeof userEvent.setup>) => {
    const app = renderApp(PATH + '?kategori=' + CAT, { ...signedIn, routes: routes({
      'GET /pos/menu': menu({ printers }), 'POST /pos/menu/items': reply(201, item({ name: 'Oda' })),
    }) });
    await user.click(await screen.findByRole('button', { name: 'Ürün ekle' }));
    return { ...app, dialog: within(await screen.findByRole('dialog', { name: 'Ürün ekle' })) };
  };
  const kept = () => Object.keys(localStorage).filter((k) => k.startsWith('ik.formDraft.'));

  it('yarım kalan yeni ürün sayfa yenilenince sürdürülür, kaydedilince taslak kalmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const first = await openNew(user);
    let dialog = first.dialog;
    expect(kept()).toHaveLength(0);
    await user.type(dialog.getByLabelText(/Ürün adı/), 'Oda');
    await user.click(dialog.getByText('Konaklama'));
    await user.type(dialog.getByLabelText(/Fiyat \(KDV dahil\)/), '100');
    await user.click(dialog.getByText('Yazıcılar (0)'));
    await user.click(dialog.getByText('Tümünü seç'));
    first.unmount();

    const second = await openNew(user);
    dialog = second.dialog;
    expect(dialog.getByLabelText(/Ürün adı/)).toHaveValue('');
    await user.click(dialog.getByText('Devam et'));
    await user.click(dialog.getByText('Ürünü ekle'));
    await waitFor(() => expect(kept()).toHaveLength(0));
    expect(second.api.find('POST', '/pos/menu/items')[0].body).toMatchObject({ name: 'Oda', menuCategoryId: CAT, saleUnit: 'LODGING', price: 10000, printerIds: printers.map((p) => p.id) });
  });

  it('yeni üründe atılan değişiklik bir daha sorulmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const { dialog } = await openNew(user);
    await user.type(dialog.getByLabelText(/Ürün adı/), 'Çay');
    expect(kept()).toHaveLength(1);
    await user.click(dialog.getByRole('button', { name: 'Kapat' }));
    await user.click(await screen.findByRole('button', { name: 'Değişiklikleri at' }));
    expect(kept()).toHaveLength(0);
  });

  it('A·P-54F/09–12,19,28 kategori yazıcılarını arar, tümünü seçer, etiket tercihini kaydeder', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({
      'GET /pos/menu': menu({ printers }), 'POST /pos/menu/categories': reply(201, cat({})),
    }) });
    await user.click(await screen.findByRole('button', { name: /Rehber/ }));
    await user.click(within(await screen.findByRole('dialog')).getByText('Kategori ekle'));
    const form = within(await screen.findByRole('dialog', { name: 'Kategori ekle' }));
    expect(form.getByRole('button', { name: 'Kapat' })).toBeVisible();
    await user.type(form.getByLabelText(/Kategori adı/), 'Deneme');
    await user.click(form.getByText('Yazıcılar (0)'));
    await user.type(form.getByLabelText('Yazıcı ara'), 'Ön');
    expect(form.queryByLabelText(/Arka/)).toBeNull();
    await user.clear(form.getByLabelText('Yazıcı ara'));
    await user.click(form.getByText('Tümünü seç'));
    await user.click(form.getByText('Yazıcıları kapat'));
    await user.click(form.getByLabelText('Etiket yazdır'));
    await user.click(await screen.findByRole('option', { name: 'Hayır' }));
    await user.click(form.getByText('Kategoriyi ekle'));
    await waitFor(() => expect(api.find('POST', '/pos/menu/categories')[0].body).toMatchObject({ printerIds: ['0', '1'], printLabel: false }));
  });

  it('A·P-55/13 ön izlemede doğrudan üst kategori seçer', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH + '?gorunum=onizleme', { ...signedIn, routes: routes({ [`PATCH /pos/menu/categories/${CAT}`]: cat({ parentId: EMPTY }) }) });
    const edit = await screen.findByRole('switch', { name: 'Düzenleme kipi' });
    if (!(edit as HTMLInputElement).checked) await user.click(edit);
    await user.click(screen.getByRole('button', { name: 'Kahveler' }));
    await user.click(screen.getByLabelText('Kategoriyi taşı'));
    await user.click(await screen.findByRole('option', { name: 'Tatlılar' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/menu/categories/' + CAT)[0].body).toEqual({ parentId: EMPTY }));
  });
});

it('kurulumda elle fiyat, vergi ve açık onay olmadan ürün kaydetmez', async () => {
  const user = userEvent.setup();
  const base = '/pos/onboarding/' + BRANCH_ID;
  const { api } = renderApp(PATH+'?kurulum=1', { ...signedIn, routes: routes({
    ['GET '+base+'/ai']: {enabled:false},
    ['POST '+base+'/apply']: {items:[{id:'p1',name:'Pide',category:'Fırın'}]},
  })});
  await user.click(await screen.findByText('Ürünleri elle gir'));
  const wizard = within(await screen.findByRole('dialog'));
  const save = wizard.getByRole('button',{name:'1 ürünü kaydet'});
  const unsaved = async () => {
    await user.click(save);
    expect(api.find('POST',base+'/apply')).toHaveLength(0);
  };
  await unsaved();
  expect(wizard.getByLabelText('Ürün adı')).toHaveFocus();
  await user.type(wizard.getByLabelText('Ürün adı'), 'Pide');
  await user.type(wizard.getByLabelText('Kategori'), 'Fırın');
  await user.type(wizard.getByLabelText('Fiyat (TL)'), '215,50');
  await user.click(wizard.getByRole('combobox',{name:'KDV'}));
  await user.click(await screen.findByRole('option',{name:'%10'}));
  await user.click(wizard.getByRole('checkbox'));
  await user.type(wizard.getByLabelText('QR menü açıklaması'), 'Kaşarlı');
  await unsaved();
  expect(wizard.getByText('Kaydetmek için yukarıdaki onay kutusunu işaretleyin.')).toBeInTheDocument();
  await user.click(wizard.getByRole('checkbox'));
  await user.click(save);
  expect(await wizard.findByText('Ürün fotoğrafları')).toBeInTheDocument();
  expect(api.find('POST',base+'/apply')[0].body).toEqual({confirmed:true,items:[{
    category:'Fırın',name:'Pide',price:21550,description:'Kaşarlı',taxRateBp:1000,
  }]});
});
