/** POS-1b: satış kataloğu ekleri (panel). */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuCategory, MenuItem as PosMenuItem, PriceImportResult } from '../../../lib/pos';
import { MAX_IMAGE_BYTES } from '../../../lib/posCatalog';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH2 = '66666666-6666-4666-8666-666666666666';
const LATTE = '77777777-7777-4777-8777-777777777777';
const FILTRE = '77777777-7777-4777-8777-777777777778';
const PEYNIR = '77777777-7777-4777-8777-777777777779';
const CAT = '88888888-8888-4888-8888-888888888888';
const CAT2 = '99999999-9999-4999-8999-999999999999';
const SUB = '88888888-8888-4888-8888-888888888889';
const PATH = '/panel/satis-ekrani/katalog';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const item = (over: Partial<PosMenuItem> = {}): PosMenuItem => ({
  id: LATTE,
  name: 'Latte',
  code: 'LT',
  barcode: '8690000000017',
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
  itemCount: 1,
  parentId: null,
  showOnPos: true,
  nameI18n: {},
  ...over,
});

const menu = (over: Partial<MenuAdmin> = {}): MenuAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [
    { id: BRANCH_ID, name: 'Kadıköy', editable: true },
    { id: BRANCH2, name: 'Moda', editable: true },
  ],
  productCategories: [],
  categories: [
    cat({}),
    cat({ id: CAT2, name: 'Şarküteri', color: null, sortOrder: 1 }),
    cat({ id: SUB, name: 'Soğuk kahveler', color: null, sortOrder: 2, parentId: CAT, itemCount: 0 }),
    cat({ id: 'cat-gizli', name: 'Personel', color: null, sortOrder: 3, showOnPos: false, itemCount: 0 }),
  ],
  items: [
    item({ imageUrl: '/pos/images/acc/latte.webp', branchPrices: [{ branchId: BRANCH2, price: 9000, available: true, marginBp: null }] }),
    item({ id: FILTRE, name: 'Filtre kahve', code: null, barcode: null, productKey: 'filtre', price: 4520, sortOrder: 1, branchPrices: [{ branchId: BRANCH2, price: null, available: false, marginBp: null }] }),
    item({ id: PEYNIR, name: 'Beyaz peynir', code: null, barcode: null, productKey: 'peynir', menuCategoryId: CAT2, price: 12_000, taxRateBp: 100, saleUnit: 'KG', sortOrder: 2 }),
  ],
  ...over,
});

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [
    { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
    { id: BRANCH2, name: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
  ],
  'GET /pos/menu': menu(),
  'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
  'GET /pos/option-groups': { groups: [] },
  'GET /pos/set-slots': { slots: [] },
  ...extra,
});

async function openItem(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole('button', { name: `${name} ürününü düzenle` }));
  return screen.findByRole('dialog', { name: 'Ürünü düzenle' });
}

describe('kategoriler (POS-1b)', () => {
  it('alt kategoriler girintili, gizliler işaretli; alt kategori eklenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'POST /pos/menu/categories': reply(201, { id: 'new' }) }) });
    const list = await screen.findByRole('list', { name: 'Kategoriler' });
    const names = within(list).getAllByRole('button', { name: /ürün/ }).map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Kahveler, 1 ürün', 'Alt kategori Soğuk kahveler, 0 ürün', 'Şarküteri, 1 ürün', 'Personel, 0 ürün, satış ekranında gizli']);

    // Seçili kök kategorinin altına.
    await user.click(within(list).getByRole('button', { name: 'Kahveler, 1 ürün' }));
    await user.click(screen.getByRole('button', { name: 'Alt kategori ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Alt kategori ekle' });
    expect(within(dialog).getByLabelText('Üst kategori')).toHaveTextContent('Kahveler');
    await user.type(within(dialog).getByLabelText(/Kategori adı/), 'Buzlu');
    const show = within(dialog).getByRole('switch', { name: 'Satış ekranında göster' });
    expect(show).toBeChecked();
    expect(show).toHaveAccessibleDescription(/arama ve barkodla yine satılır/);
    await user.click(show);
    await user.click(within(dialog).getByRole('button', { name: /Diğer diller/ }));
    await user.type(within(dialog).getByLabelText('İngilizce ad'), 'Iced');
    await user.click(within(dialog).getByRole('button', { name: 'Kategoriyi ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/categories')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/categories')[0].body).toEqual({
      businessId: BUSINESS_ID,
      name: 'Buzlu',
      color: null,
      productCategoryId: null,
      parentId: CAT,
      showOnPos: false,
      nameI18n: { en: 'Iced' },
    });
  });

  it('alt kategorisi olan kategori başka kategorinin altına alınamaz; kardeşler arasında sıralanır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'PUT /pos/menu/categories/order': { ok: true } }) });
    await user.click(await screen.findByRole('button', { name: 'Kahveler kategorisi işlemleri' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kategoriyi düzenle' });
    // menu2: ağaç derinleşebilir; yardım metni sınırı ve kendi alt ağacına taşınamayacağını söyler.
    expect(within(dialog).getByText(/en çok 5 seviye; kategori kendi alt kategorisinin altına taşınamaz/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    // Alt kategorinin tek kardeşi yok: tutamağı yok. Kök "Şarküteri" yukarı taşınınca alt kategori yerinde kalır.
    expect(screen.getByRole('button', { name: 'Soğuk kahveler yukarı taşı' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Soğuk kahveler: sırasını değiştir' })).not.toBeInTheDocument();
    screen.getByRole('button', { name: 'Şarküteri: sırasını değiştir' }).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');
    await waitFor(() => expect(api.find('PUT', '/pos/menu/categories/order')).toHaveLength(1));
    expect(api.find('PUT', '/pos/menu/categories/order')[0].body).toEqual({ businessId: BUSINESS_ID, ids: [CAT2, CAT, SUB, 'cat-gizli'] });
  });
});

describe('ürün kartı (POS-1b)', () => {
  it('yeni ürün: kilogram, iç barkod üretimi (düğme ve Ctrl+B), ek barkod ve diğer diller gönderilir', async () => {
    const user = userEvent.setup();
    let n = 0;
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        'POST /pos/menu/barcodes/generate': () => ({ barcode: `200000000001${++n}` }),
        'POST /pos/menu/items': (r: FakeRequest) => reply(201, item({ id: 'new', name: r.body.name })),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Ürün ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürün ekle' });
    await user.click(within(dialog).getByRole('combobox', { name: /^Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Şarküteri' }));
    await user.type(within(dialog).getByLabelText(/Ürün adı/), 'Kaşar');
    await user.click(within(dialog).getByRole('button', { name: 'Kilogram' }));
    expect(within(dialog).getByText(/Fiyat 1 kg içindir/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Fiyat \(KDV dahil\)/), '320');
    await user.click(within(dialog).getByRole('button', { name: /İç barkod üret/ }));
    await waitFor(() => expect(within(dialog).getByLabelText('Barkod')).toHaveValue('2000000000011'));
    expect(api.find('POST', '/pos/menu/barcodes/generate')[0].query.get('businessId')).toBe(BUSINESS_ID);
    // Asıl barkod doluyken Ctrl+B ek barkod ekler.
    await user.keyboard('{Control>}b{/Control}');
    expect(await within(dialog).findByLabelText('Ek barkod 1')).toHaveValue('2000000000012');
    await user.click(within(dialog).getByRole('button', { name: 'Ek barkod ekle' }));
    await user.type(within(dialog).getByLabelText('Ek barkod 2'), '8690001');
    await user.click(within(dialog).getByRole('button', { name: /Diğer diller/ }));
    await user.type(within(dialog).getByLabelText('Rusça ad'), 'Сыр');
    await user.click(within(dialog).getByRole('button', { name: 'Ürünü ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items')[0].body).toMatchObject({
      name: 'Kaşar',
      price: 32_000,
      barcode: '2000000000011',
      saleUnit: 'KG',
      barcodes: ['2000000000012', '8690001'],
      nameI18n: { ru: 'Сыр' },
    });
  }, 30_000);

  it('başka üründe kullanılan barkod (409) alanın altında söylenir; ek barkod silinir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        'GET /pos/menu': menu({ items: [item({ barcodes: ['111', '222'] })] }),
        [`PATCH /pos/menu/items/${LATTE}`]: reply(409, { statusCode: 409, code: 'BARCODE_TAKEN', message: '222 barkodu "Filtre kahve" ürününde kullanılıyor.' }),
      }),
    });
    const dialog = await openItem(user, 'Latte');
    await user.click(within(dialog).getByRole('button', { name: 'Ek barkod 1 sil' }));
    expect(within(dialog).getByLabelText('Ek barkod 1')).toHaveValue('222');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    const alerts = await within(dialog).findAllByRole('alert');
    expect(alerts.map((a) => a.textContent)).toContain('222 barkodu "Filtre kahve" ürününde kullanılıyor.');
    expect(within(dialog).getByLabelText('Barkod')).toHaveAccessibleDescription(/Filtre kahve/);
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[0].body.barcodes).toEqual(['222']);
  });

  it('görsel: seçilince yüklenir, 2 MB üstü yüklenmeden uyarılır, kaldırılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        [`POST /pos/menu/items/${LATTE}/image`]: { imageUrl: '/pos/images/acc/yeni.webp' },
        [`DELETE /pos/menu/items/${LATTE}/image`]: { imageUrl: null },
      }),
    });
    const dialog = await openItem(user, 'Latte');
    expect(within(dialog).getByAltText('Ürün görseli ön izlemesi').getAttribute('src')).toMatch(/\/pos\/images\/acc\/latte\.webp$/);
    const input = within(dialog).getByLabelText('Görsel dosyası');

    fireEvent.change(input, { target: { files: [new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'buyuk.jpg', { type: 'image/jpeg' })] } });
    expect(await within(dialog).findByText(/en çok 2 MB olabilir/)).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [new File(['x'], 'belge.pdf', { type: 'application/pdf' })] } });
    expect(await within(dialog).findByText('Görsel JPEG, PNG ya da WebP olmalı.')).toBeInTheDocument();
    expect(api.find('POST', `/pos/menu/items/${LATTE}/image`)).toHaveLength(0);

    fireEvent.change(input, { target: { files: [new File([new Uint8Array(1000)], 'latte.png', { type: 'image/png' })] } });
    await waitFor(() => expect(api.find('POST', `/pos/menu/items/${LATTE}/image`)).toHaveLength(1));
    const form = api.find('POST', `/pos/menu/items/${LATTE}/image`)[0].body as FormData;
    expect((form.get('file') as File).size).toBe(1000);
    await waitFor(() => expect(within(dialog).getByAltText('Ürün görseli ön izlemesi').getAttribute('src')).toMatch(/yeni\.webp$/));

    await user.click(within(dialog).getByRole('button', { name: 'Görseli kaldır' }));
    await waitFor(() => expect(api.find('DELETE', `/pos/menu/items/${LATTE}/image`)).toHaveLength(1));
    await waitFor(() => expect(within(dialog).queryByAltText('Ürün görseli ön izlemesi')).not.toBeInTheDocument());
  });

  it('ileri tarihli fiyat planlanır ve iptal edilir; fiyat geçmişi açılınca yüklenir', async () => {
    const user = userEvent.setup();
    const future = new Date(Date.now() + 3 * 86_400_000);
    future.setSeconds(0, 0);
    const p = (x: number) => String(x).padStart(2, '0');
    const local = `${future.getFullYear()}-${p(future.getMonth() + 1)}-${p(future.getDate())}T${p(future.getHours())}:${p(future.getMinutes())}`;
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        'GET /pos/menu': menu({
          items: [item({ scheduledPrices: [{ id: 'sp1', branchId: BRANCH2, price: 9500, effectiveFrom: '2027-01-01T06:00:00.000Z', reason: 'Yeni yıl', createdByName: 'Ayşe Yılmaz' }] })],
        }),
        [`POST /pos/menu/items/${LATTE}/scheduled-prices`]: reply(201, { id: 'sp2' }),
        'DELETE /pos/menu/scheduled-prices/sp1': { ok: true },
        [`GET /pos/menu/items/${LATTE}/price-history`]: {
          changes: [{ id: 'h1', branchId: null, branchName: null, oldPrice: 8000, newPrice: 8500, reason: 'Süt zammı', changedByName: 'Ayşe Yılmaz', changedAt: '2026-12-01T09:00:00.000Z' }],
        },
      }),
    });
    const dialog = await openItem(user, 'Latte');
    const pending = within(dialog).getByRole('list', { name: 'Bekleyen fiyatlar' });
    expect(within(pending).getByText(/₺95,00 · Moda/)).toBeInTheDocument();
    expect(within(pending).getByText(/Yeni yıl · Planlayan: Ayşe Yılmaz/)).toBeInTheDocument();
    await user.click(within(pending).getByRole('button', { name: /fiyatını iptal et/ }));
    await waitFor(() => expect(api.find('DELETE', '/pos/menu/scheduled-prices/sp1')).toHaveLength(1));

    const when = within(dialog).getByLabelText('Başlangıç');
    fireEvent.change(when, { target: { value: local } });
    await user.type(within(dialog).getByLabelText('Yeni fiyat'), '92,50');
    await user.type(within(dialog).getByLabelText('Neden'), 'Kampanya bitişi');
    await user.click(within(dialog).getByRole('button', { name: 'Fiyatı planla' }));
    await waitFor(() => expect(api.find('POST', `/pos/menu/items/${LATTE}/scheduled-prices`)).toHaveLength(1));
    expect(api.find('POST', `/pos/menu/items/${LATTE}/scheduled-prices`)[0].body).toEqual({ price: 9250, effectiveFrom: future.toISOString(), branchId: null, reason: 'Kampanya bitişi' });
    expect(await within(dialog).findByText(/₺92,50 planlandı/)).toBeInTheDocument();

    // Geçmiş tarih reddedilir.
    fireEvent.change(when, { target: { value: '2020-01-01T10:00' } });
    await user.type(within(dialog).getByLabelText('Yeni fiyat'), '90');
    await user.click(within(dialog).getByRole('button', { name: 'Fiyatı planla' }));
    expect(await within(dialog).findByText('Başlangıç ileri bir tarih olmalı.')).toBeInTheDocument();

    expect(api.find('GET', `/pos/menu/items/${LATTE}/price-history`)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Fiyat geçmişi' }));
    const history = await within(dialog).findByRole('list', { name: 'Fiyat değişiklikleri' });
    expect(within(history).getByText('₺80,00 → ₺85,00 · Varsayılan fiyat')).toBeInTheDocument();
    expect(within(history).getByText(/Süt zammı/)).toBeInTheDocument();
  });

  it('fiyat geçmişi boşsa söylenir', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes({ [`GET /pos/menu/items/${LATTE}/price-history`]: { changes: [] } }) });
    const dialog = await openItem(user, 'Latte');
    await user.click(within(dialog).getByRole('button', { name: 'Fiyat geçmişi' }));
    expect(await within(dialog).findByText('Bu ürünün fiyatı henüz değişmedi.')).toBeInTheDocument();
  });
});

describe('toplu fiyat (POS-1b)', () => {
  it('A·P-60/15–16 işletmenin özel oranını gösterir, boş seçimde Uygula kapanır', async () => {
    const user = userEvent.setup();
    const data = menu({ taxGroups: [{ id: 'ozel', name: 'Özel', rateBp: 775 }] });
    renderApp(`${PATH}?gorunum=toplu`, { ...signedIn, routes: routes({ 'GET /pos/menu': data }) });
    const select = await screen.findByLabelText('Şarküteri kategorisine KDV');
    const apply = screen.getByRole('button', { name: 'Şarküteri kategorisindeki ürünlere KDV uygula' });
    await user.click(select);
    await user.click(await screen.findByRole('option', { name: '%7,75' }));
    expect(apply).toBeEnabled();
    await user.click(select);
    await user.click(await screen.findByRole('option', { name: 'Oran seçilmedi' }));
    expect(apply).toBeDisabled();
  });

  it('kategori ürün sayısını ve menü rozetini gösterir, menünün KDV oranını bileşenlerine bırakır', async () => {
    const data = menu({ items: [item({ kind: 'SET', name: 'Örnek menü' }), item({ id: FILTRE, name: 'Filtre kahve' })] });
    renderApp(`${PATH}?gorunum=toplu`, { ...signedIn, routes: routes({ 'GET /pos/menu': data }) });
    const table = await screen.findByRole('table', { name: 'Kahveler ürünleri' });
    expect(screen.getByText('2 ürün')).toBeInTheDocument();
    expect(within(table).getByText('Menü')).toBeInTheDocument();
    expect(within(table).getByText('Bileşenlerden')).toBeInTheDocument();
    expect(within(table).queryByLabelText('Örnek menü: KDV')).not.toBeInTheDocument();
  });

  it('tek satırı kaydederken başka bir ürünün fiyat taslağını korur', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?gorunum=toplu`, {
      ...signedIn,
      routes: routes({ 'PUT /pos/menu/items/bulk': { updated: 1, scheduled: 0, unchanged: 0 } }),
    });
    const table = await screen.findByRole('table', { name: 'Kahveler ürünleri' });
    fireEvent.change(within(table).getByLabelText('Latte: fiyat'), { target: { value: '89,50' } });
    fireEvent.change(within(table).getByLabelText('Filtre kahve: fiyat'), { target: { value: '55' } });
    await user.click(within(table).getByRole('button', { name: 'Latte satırını kaydet' }));
    expect(await screen.findByText('Latte kaydedildi.')).toBeInTheDocument();
    expect(api.find('PUT', '/pos/menu/items/bulk')[0].body).toEqual({ businessId: BUSINESS_ID, items: [{ id: LATTE, price: 8950 }] });
    expect(within(table).getByLabelText('Filtre kahve: fiyat')).toHaveValue('55');
  });

  it('satır düzenlenir, seçililere %10 + 0,50 yuvarlama, kategoriye KDV; tek Kaydet nedenle gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?gorunum=toplu`, {
      ...signedIn,
      routes: routes({ 'PUT /pos/menu/items/bulk': { updated: 3, scheduled: 0, unchanged: 0 }, [`PATCH /pos/menu/items/${FILTRE}`]: { ok: true } }),
    });
    const kahve = await screen.findByRole('table', { name: 'Kahveler ürünleri' });
    expect(screen.getByRole('tab', { name: 'Toplu fiyat' })).toHaveAttribute('aria-selected', 'true');
    // Arama barkodu da bulur.
    await user.type(screen.getByLabelText('Ara'), '869000');
    expect(screen.queryByRole('table', { name: 'Şarküteri ürünleri' })).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('Ara'));

    await user.click(within(kahve).getByRole('checkbox', { name: 'Kahveler: hepsini seç' }));
    await user.type(screen.getByLabelText('Yüzde'), '10');
    await user.click(screen.getByRole('button', { name: 'Uygula' }));
    expect(within(kahve).getByLabelText('Latte: fiyat')).toHaveValue('93,50');
    expect(within(kahve).getByLabelText('Filtre kahve: fiyat')).toHaveValue('49,50');
    expect(within(kahve).getAllByText('Değişti')).toHaveLength(2);

    const filtre = within(kahve).getByLabelText('Filtre kahve: ad');
    await user.clear(filtre);
    await user.type(filtre, 'Filtre kahve (büyük)');

    const sark = screen.getByRole('table', { name: 'Şarküteri ürünleri' });
    expect(within(sark).getByText('Kilogramla satılır')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Şarküteri kategorisine KDV'));
    await user.click(await screen.findByRole('option', { name: '%10' }));
    await user.click(screen.getByRole('button', { name: 'Şarküteri kategorisindeki ürünlere KDV uygula' }));
    expect(screen.getByText('3 üründe değişiklik')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Kaydet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Değişiklikleri kaydet' });
    const summary = within(dialog).getByRole('list', { name: 'Değişiklik özeti' });
    expect(summary).toHaveTextContent('2 ürünün fiyatı');
    expect(summary).toHaveTextContent('1 ürünün KDV oranı');
    expect(summary).toHaveTextContent('1 ürünün adı ya da barkodu');
    await user.type(within(dialog).getByLabelText('Fiyat değişikliğinin nedeni'), 'Yıllık zam');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/menu/items/bulk')).toHaveLength(1));
    expect(api.find('PUT', '/pos/menu/items/bulk')[0].body).toEqual({
      businessId: BUSINESS_ID,
      items: [
        { id: LATTE, price: 9350 },
        { id: FILTRE, price: 4950 },
        { id: PEYNIR, taxRateBp: 1000 },
      ],
      priceReason: 'Yıllık zam',
      effectiveFrom: null,
    });
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${FILTRE}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/menu/items/${FILTRE}`)[0].body).toEqual({ name: 'Filtre kahve (büyük)' });
    expect(await screen.findByText(/3 ürün güncellendi, 1 ürünün adı ya da barkodu değişti/)).toBeInTheDocument();
  });

  it('barkod liste satırında değişir: yalnız barkod gönderilir, boşaltılınca kaldırılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?gorunum=toplu`, {
      ...signedIn,
      routes: routes({ 'GET /pos/menu': menu({ items: [item({ barcode: null }), item({ id: FILTRE, name: 'Filtre kahve', barcode: '8690000000024' })] }), [`PATCH /pos/menu/items/${LATTE}`]: { ok: true }, [`PATCH /pos/menu/items/${FILTRE}`]: { ok: true } }),
    });
    const table = await screen.findByRole('table', { name: 'Kahveler ürünleri' });
    await user.type(within(table).getByLabelText('Latte: barkod'), '8690000000017');
    await user.clear(within(table).getByLabelText('Filtre kahve: barkod'));
    expect(within(table).getAllByText('Değişti')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Kaydet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Değişiklikleri kaydet' });
    expect(within(dialog).getByRole('list', { name: 'Değişiklik özeti' })).toHaveTextContent('2 ürünün adı ya da barkodu');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText(/2 ürünün adı ya da barkodu değişti/)).toBeInTheDocument();
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`).map((c) => c.body)).toEqual([{ barcode: '8690000000017' }]);
    expect(api.find('PATCH', `/pos/menu/items/${FILTRE}`).map((c) => c.body)).toEqual([{ barcode: null }]);
    expect(api.find('PUT', '/pos/menu/items/bulk')).toHaveLength(0);
  });

  it('fiyatlar ileri tarihte uygulanmak üzere gönderilebilir; geçersiz fiyatta Kaydet kapalı', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?gorunum=toplu`, { ...signedIn, routes: routes({ 'PUT /pos/menu/items/bulk': { updated: 0, scheduled: 1, unchanged: 0 } }) });
    const kahve = await screen.findByRole('table', { name: 'Kahveler ürünleri' });
    const price = within(kahve).getByLabelText('Latte: fiyat');
    await user.clear(price);
    await user.type(price, 'abc');
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    expect(screen.getByText(/1 satırda hata/)).toBeInTheDocument();
    await user.clear(price);
    await user.type(price, '90');
    await user.click(screen.getByRole('button', { name: 'Kaydet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Değişiklikleri kaydet' });
    await user.click(within(dialog).getByRole('checkbox', { name: 'Fiyatları şu tarihte uygula' }));
    fireEvent.change(within(dialog).getByLabelText('Uygulama zamanı'), { target: { value: '2099-01-01T09:00' } });
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/menu/items/bulk')).toHaveLength(1));
    expect(api.find('PUT', '/pos/menu/items/bulk')[0].body).toMatchObject({ items: [{ id: LATTE, price: 9000 }], effectiveFrom: new Date(2099, 0, 1, 9, 0).toISOString() });
    expect(await screen.findByText(/1 fiyat .* için planlandı/)).toBeInTheDocument();
  });
});

describe('Excel ile fiyat (POS-1b)', () => {
  const preview: PriceImportResult = {
    summary: { changes: 1, same: 1, errors: 1, notFound: 1 },
    rows: [
      { row: 2, status: 'change', itemId: LATTE, name: 'Latte', oldPrice: 8500, newPrice: 9550, oldTaxRateBp: 1000, newTaxRateBp: 1000, message: null },
      { row: 3, status: 'same', itemId: FILTRE, name: 'Filtre kahve', oldPrice: 4520, newPrice: 4520, oldTaxRateBp: 1000, newTaxRateBp: 1000, message: null },
      { row: 4, status: 'error', itemId: PEYNIR, name: 'Beyaz peynir', oldPrice: 12_000, newPrice: null, oldTaxRateBp: 100, newTaxRateBp: null, message: 'Fiyat okunamadı: "on iki"' },
      { row: 5, status: 'notFound', itemId: null, name: 'Simit', oldPrice: null, newPrice: null, oldTaxRateBp: null, newTaxRateBp: null, message: 'Ürün bulunamadı.' },
    ],
  };

  it('A·P-61/06–07 aranan alt kategoriyi indirir, yalnız 25 MB üstünü reddeder', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/menu/price-list': 'dosya' }) });
    await user.click(await screen.findByRole('button', { name: 'Excel ile fiyat' }));
    const d = within(await screen.findByRole('dialog', { name: 'Excel ile fiyat' }));
    const search = d.getByRole('combobox', { name: 'Kategori' });
    await user.clear(search);
    await user.type(search, 'Soğuk');
    await user.click(await screen.findByRole('option', { name: /Soğuk kahveler/ }));
    await user.click(d.getByText('CSV indir'));
    expect(api.find('GET', '/pos/menu/price-list')[0].query.get('categoryId')).toBe(SUB);
    const upload = (size: number) => {
      const file = new File(['Ürün;Fiyat\nÇay;12'], 'fiyat.csv');
      Object.defineProperty(file, 'size', { value: size });
      fireEvent.change(d.getByLabelText('Fiyat dosyası'), { target: { files: [file] } });
    };
    upload(25 * 1024 * 1024 + 1);
    expect(await d.findByText(/Fiyat dosyası en çok 25 MB/)).toBeInTheDocument();
    upload(25 * 1024 * 1024);
    expect(await d.findByRole('button', { name: 'Devam et' })).toBeEnabled();
  });

  it('dışa aktarır; dosyayı okuyup ön izler, satır no ve mesajı gösterir, Uygula yalnız geçerlileri uygular', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        'GET /pos/menu/price-list': 'dosya',
        'POST /pos/menu/price-import': (r: FakeRequest) => (r.body.dryRun ? preview : { ...preview, applied: 1 }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Excel ile fiyat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Excel ile fiyat' });
    await user.click(within(dialog).getByRole('button', { name: 'Excel (.xlsx) indir' }));
    await waitFor(() => expect(api.find('GET', '/pos/menu/price-list')).toHaveLength(1));
    const q = api.find('GET', '/pos/menu/price-list')[0].query;
    expect([q.get('businessId'), q.get('format')]).toEqual([BUSINESS_ID, 'xlsx']);

    const csv = ['Kimlik;Ürün;Fiyat (TL);KDV (%)', `${LATTE};Latte;95,50;10`, `${FILTRE};Filtre kahve;45,20;10`, `${PEYNIR};Beyaz peynir;on iki;1`, ';Simit;20;10'].join('\n');
    fireEvent.change(within(dialog).getByLabelText('Fiyat dosyası'), { target: { files: [new File([csv], 'fiyatlar.csv', { type: 'text/csv' })] } });
    await user.click(await screen.findByRole('button', { name: 'Devam et' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/price-import')).toHaveLength(1));
    const dry = api.find('POST', '/pos/menu/price-import')[0].body;
    expect(dry.dryRun).toBe(true);
    expect(dry.businessId).toBe(BUSINESS_ID);
    expect(dry.rows[0]).toEqual({ row: 2, id: LATTE, name: 'Latte', price: '95,50', taxPercent: '10' });
    expect(dry.rows[3]).toEqual({ row: 5, id: null, name: 'Simit', price: '20', taxPercent: '10' });
    expect(within(dialog).getByText(/Tanınan sütunlar: Kimlik, Ürün, Fiyat \(TL\), KDV \(%\)/)).toBeInTheDocument();

    const summary = await within(dialog).findByLabelText('Ön izleme özeti');
    expect(summary).toHaveTextContent('1 değişecek');
    expect(summary).toHaveTextContent('1 hatalı');
    const changes = within(dialog).getByRole('table', { name: 'Değişecek satırlar' });
    expect(within(changes).getByText('₺85,00 → ₺95,50')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('tab', { name: 'Hatalı (1)' }));
    const errors = within(dialog).getByRole('table', { name: 'Hatalı satırlar' });
    expect(within(errors).getByText('4')).toBeInTheDocument();
    expect(within(errors).getByText('Fiyat okunamadı: "on iki"')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('tab', { name: 'Bulunamadı (1)' }));
    expect(within(dialog).getByText('Ürün bulunamadı.')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Fiyat değişikliğinin nedeni'), 'Yeni liste');
    await user.click(within(dialog).getByRole('button', { name: 'Uygula (1 değişiklik)' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/price-import')).toHaveLength(2));
    expect(api.find('POST', '/pos/menu/price-import')[1].body).toMatchObject({ dryRun: false, priceReason: 'Yeni liste', effectiveFrom: null });
    expect(await within(dialog).findByText('1 satır uygulandı.')).toBeInTheDocument();
  });

  it('fiyat versiyonu açıkken ön izlemede uyarır, uygulayınca taslağa eklendiğini söyler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        'POST /pos/menu/price-import': (r: FakeRequest) => (r.body.dryRun ? { ...preview, priceDraft: true } : { ...preview, applied: 1, priceDraft: true, drafted: 1 }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Excel ile fiyat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Excel ile fiyat' });
    const csv = ['Kimlik;Ürün;Fiyat (TL);KDV (%)', `${LATTE};Latte;95,50;10`].join('\n');
    fireEvent.change(within(dialog).getByLabelText('Fiyat dosyası'), { target: { files: [new File([csv], 'fiyatlar.csv', { type: 'text/csv' })] } });
    await user.click(await screen.findByRole('button', { name: 'Devam et' }));
    expect(await within(dialog).findByText(/Fiyat versiyonları açık: uygulanan fiyatlar önce taslağa yazılır/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Uygula (1 değişiklik)' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/price-import')).toHaveLength(2));
    expect(await within(dialog).findByText(/1 fiyat açık taslağa eklendi/)).toBeInTheDocument();
    expect(within(dialog).queryByText('1 satır uygulandı.')).not.toBeInTheDocument();
  });

  it('sürükleyip bırakılan dosyayı yalnız ön izlemeye gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'POST /pos/menu/price-import': preview }) });
    await user.click(await screen.findByRole('button', { name: 'Excel ile fiyat' }));
    const zone = await screen.findByRole('group', { name: 'Fiyat dosyası bırakma alanı' });
    const file = new File(['Ürün;Fiyat (TL)\nLatte;95,50'], 'ornek.csv', { type: 'text/csv' });
    fireEvent.drop(zone, { dataTransfer: { files: [file, file] } });
    expect(await screen.findByText('Her seferinde bir fiyat dosyası bırakın.')).toBeInTheDocument();
    fireEvent.drop(zone, { dataTransfer: { files: [file] } });
    await user.click(await screen.findByRole('button', { name: 'Devam et' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/price-import')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/price-import')[0].body).toMatchObject({ dryRun: true, rows: [{ name: 'Latte', price: '95,50' }] });
  });

  it('başlıkları tanınmayan dosya gönderilmeden açıklanır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Excel ile fiyat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Excel ile fiyat' });
    fireEvent.change(within(dialog).getByLabelText('Fiyat dosyası'), { target: { files: [new File(['A;B\n1;2'], 'x.csv', { type: 'text/csv' })] } });
    expect(await within(dialog).findByText(/ürünü bulacak bir sütun yok/)).toBeInTheDocument();
    expect(api.find('POST', '/pos/menu/price-import')).toHaveLength(0);
  });
});

describe('satış ekranı görünümü (POS-1b)', () => {
  it('önizlemede bağlantıdaki şubeyi korur ve paket fiyatını aynı şubede açar', async () => {
    const user = userEvent.setup();
    renderApp(PATH + '?gorunum=onizleme&sube=' + BRANCH2, { ...signedIn, routes: routes() });
    const region = await screen.findByRole('region', { name: 'Satış ekranı ön izlemesi' });
    expect(screen.getByLabelText('Şube')).toHaveTextContent('Moda');
    await user.click(within(region).getByRole('button', { name: /^Latte, ₺90,00/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    expect(within(dialog).getByLabelText('Paket şubesi')).toHaveTextContent('Moda');
    await user.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    await user.click(screen.getByLabelText('Şube'));
    await user.click(await screen.findByRole('option', { name: 'Kadıköy' }));
    expect(screen.getByTestId('location').getAttribute('data-search')).toContain('sube=' + BRANCH_ID);
    expect(within(region).getByRole('button', { name: /^Latte, ₺85,00/ })).toBeVisible();
  });
  it('panelde son seçilen şubenin işletmesini ilk sıradaki işletmeye tercih eder', async () => {
    localStorage.setItem('secili-sube:' + ACCOUNT_ID, BRANCH2);
    const { api } = renderApp(PATH + '?gorunum=onizleme', { ...signedIn, routes: routes({
      'GET /me/branches': [
        { id: BRANCH_ID, name: 'Kadıköy', businessId: 'other', businessName: 'Diğer' },
        { id: BRANCH2, name: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
      ],
    }) });
    expect(await screen.findByRole('button', { name: /^Latte, ₺90,00/ })).toBeVisible();
    expect(api.find('GET', '/pos/menu').map(r => r.query.get('businessId'))).toEqual([BUSINESS_ID]);
  });
  it('geçersiz şube bağlantısını başka şubenin fiyatlarına yönlendirmez', async () => {
    renderApp(PATH + '?gorunum=onizleme&sube=removed', { ...signedIn, routes: routes() });
    expect(await screen.findByText(/Seçili şube bu işletme için doğrulanamadı/)).toBeVisible();
    expect(screen.queryByRole('region', {name:'Satış ekranı ön izlemesi'})).toBeNull();
  });
  it('şubeye göre fiyat ve satışa kapalılık; gizli kategori listelenmez; alt kategori çipleri; kutucuğa dokununca ürün açılır', async () => {
    const user = userEvent.setup();
    const { container } = renderApp(`${PATH}?gorunum=onizleme`, { ...signedIn, routes: routes() });
    const region = await screen.findByRole('region', { name: 'Satış ekranı ön izlemesi' });
    const rail = within(region).getByRole('navigation', { name: 'Kategoriler' });
    expect(within(rail).getAllByRole('button').map((b) => b.textContent)).toEqual(['Tümü', 'Kahveler', 'Şarküteri']);
    const latte = within(region).getByRole('button', { name: /^Latte, ₺85,00/ });
    // D1b-2: ön izleme etkileşimli; kutucuk ürün penceresini açar.
    await user.click(latte);
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    await user.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    expect(container.querySelector('img[alt="Latte"]')).not.toBeNull();
    expect(within(region).getByRole('button', { name: /^Beyaz peynir, ₺120,00 \/ kg/ })).toBeInTheDocument();
    await user.click(within(rail).getByRole('button', { name: 'Kahveler' }));
    expect(within(region).getByRole('navigation', { name: 'Kahveler alt kategorileri' })).toBeInTheDocument();

    // Moda: Latte'nin şube fiyatı, Filtre kahve satışa kapalı.
    await user.click(screen.getByLabelText('Şube'));
    await user.click(await screen.findByRole('option', { name: 'Moda' }));
    await user.click(within(rail).getByRole('button', { name: 'Tümü' }));
    expect(within(region).getByRole('button', { name: /^Latte, ₺90,00/ })).toBeInTheDocument();
    expect(within(region).queryByRole('button', { name: /^Filtre kahve,/ })).not.toBeInTheDocument();
  });
});

it('A·P-60/12 anlık kayıt açıkken satırdan çıkınca yalnız o satırı gönderir', async () => {
  const { api } = renderApp(PATH + '?gorunum=toplu', {
    ...signedIn, routes: routes({ 'PUT /pos/menu/items/bulk': { updated: 1, scheduled: 0, unchanged: 0 } }),
  });
  fireEvent.click(await screen.findByLabelText('Satırdan çıkınca kaydet'));
  const input = screen.getByLabelText('Latte: fiyat');
  fireEvent.change(input, { target: { value: '95,25' } });
  const next = screen.getByLabelText('Filtre kahve: fiyat');
  fireEvent.blur(input, { relatedTarget: next });
  fireEvent.change(next, { target: { value: '56' } });
  fireEvent.blur(next);
  await waitFor(() => expect(api.find('PUT', '/pos/menu/items/bulk').map(r => r.body)).toEqual([
    { businessId: BUSINESS_ID, items: [{ id: LATTE, price: 9525 }] },
    { businessId: BUSINESS_ID, items: [{ id: FILTRE, price: 5600 }] },
  ]));
});
