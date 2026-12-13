/** D1b: ürün detay sayfası, katalog listesi ekleri, etkileşimli ön izleme, toplu fiyatı geri alma. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuCategory, MenuItem as PosMenuItem } from '../../../lib/pos';
import { i18nPayload, LANG_LABEL, LANGS } from '../../../lib/posCatalog';
import { fillDays, matchesCatalogSearch } from '../../../lib/posD1b';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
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
    expect(screen.getByRole('link', { name: /Kahveler kategorisi/ })).toHaveAttribute('href', `${PATH}?kategori=${CAT}`);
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
    const today = new Date().toISOString().slice(0, 10);
    const withRecipe = menu({ items: [item({ recipe: { id: RECIPE, name: 'Latte', cost: 2_000, incomplete: false }, marginBp: 7400, barcode: '8690000000017', barcodes: ['LT-2'] })] });
    renderApp(`${PATH}/urun/${LATTE}?isletme=${BUSINESS_ID}`, {
      ...signedIn,
      routes: routes({
        'GET /pos/menu': withRecipe,
        [`GET /pos/menu/items/${LATTE}/sales`]: { days: 30, quantity: 12, revenue: 102_000, receipts: 9, daily: [{ day: today, quantity: 12, revenue: 102_000, receipts: 9 }] },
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
        'GET /stock/lookup': { items: [], units: [] },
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
    await user.click(within(recipe).getByRole('button', { name: 'Satırları düzenle' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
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

  it('bulunamayan ürün açıklanır', async () => {
    renderApp(`${PATH}/urun/00000000-0000-4000-8000-000000000000`, { ...signedIn, routes: routes() });
    expect(await screen.findByText('Ürün bulunamadı')).toBeInTheDocument();
  });
});

describe('katalog listesi ekleri (D1-7, D1-5)', () => {
  it('kategori süzgeci ve arşiv görünümü adreste; kategori başlığı, 30 gün adet ve pay', async () => {
    renderApp(`${PATH}?kategori=${CAT}`, { ...signedIn, routes: routes() });
    const header = await screen.findByRole('region', { name: 'Kahveler kategorisi' });
    expect(within(header).getByText('Kahveler · 2 ürün')).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Ürünler' });
    expect(await within(table).findByText('30 · %85')).toBeInTheDocument();
    expect(within(table).getByText('10 · %15')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Latte' })).toHaveAttribute('href', `${PATH}/urun/${LATTE}?isletme=${BUSINESS_ID}`);
  });

  it('boş kategori "Yeni ürün" sunar; ürün o kategoriye eklenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?kategori=${EMPTY}`, { ...signedIn, routes: routes({ 'POST /pos/menu/items': (r: FakeRequest) => reply(201, item({ id: 'n', name: r.body.name })) }) });
    expect(await screen.findByText('Bu kategoride henüz ürün yok')).toBeInTheDocument();
    const empty = screen.getAllByRole('button', { name: 'Yeni ürün' });
    await user.click(empty[empty.length - 1]);
    const dialog = await screen.findByRole('dialog', { name: 'Ürün ekle' });
    expect(within(dialog).getByLabelText('Kategori')).toHaveTextContent('Tatlılar');
    await user.type(within(dialog).getByLabelText(/Ürün adı/), 'Sufle');
    await user.type(within(dialog).getByLabelText(/Fiyat \(KDV dahil\)/), '120');
    await user.click(within(dialog).getByRole('button', { name: 'Ürünü ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items')[0].body).toMatchObject({ name: 'Sufle', menuCategoryId: EMPTY });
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

    await user.click(screen.getByRole('button', { name: 'Latte ürünü işlemleri' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Kopyala' }));
    await waitFor(() => expect(api.find('POST', `/pos/menu/items/${LATTE}/copy`)).toHaveLength(1));
    expect(await screen.findByText(/"Latte \(kopya\)" açıldı/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Latte ürünü işlemleri' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Arşivle' }));
    expect(await screen.findByText('"Latte" ürünü arşivlendi.')).toBeInTheDocument();
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[1].body).toEqual({ archived: true });
    await user.click(screen.getByRole('button', { name: 'Geri al' }));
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
    await user.type(within(dialog).getByLabelText(/Fiyat \(KDV dahil\)/), '95');
    await user.click(within(dialog).getByRole('button', { name: 'Ürünü ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items')[0].body).toMatchObject({ name: 'Mocha', menuCategoryId: CAT });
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
    expect(JSON.parse(localStorage.getItem('ik.pos.catalog.pref') ?? '{}')).toMatchObject({ view: 'onizleme', editPreview: true });
  });
});

describe('toplu fiyatı geri alma (D1b-3)', () => {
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
