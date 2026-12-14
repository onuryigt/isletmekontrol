/**
 * POS-2 geriye dönük (Kardo çizelgesi 1.B, d1c): Seçenekler sayfasında
 * adresli durum ve ad sıralaması, adla kopyalama, bölüm "geçici kapalı",
 * notlarda A→Z; seçim grubu / menü bölümü detay sayfaları (satır içi
 * malzeme, "Tüm seçeneklere uygula", rapor bağlantıları); ürün penceresinde
 * "Yeni bölüm", "Bu ürüne özel seçenek" ve "Bu üründe gizle".
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuItem as PosMenuItem, NotePresetAdmin, OptionGroupAdmin, OptionRecipes, SetSlotAdmin } from '../../../lib/pos';
import { alphabeticalOrder, groupTabFromParam, nameSortFromParam, nextNameSort, sortByName } from '../../../lib/posOptionPages';
import { ACCOUNT_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH_ID = '33333333-3333-4333-8333-333333333333';
const CAT_ID = '88888888-8888-4888-8888-888888888888';
const LATTE = '77777777-7777-4777-8777-777777777771';
const FILTRE = '77777777-7777-4777-8777-777777777772';
const MENU_ID = '77777777-7777-4777-8777-777777777774';
const G_SUT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const G_BOY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const G_EKSTRA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const S_ANA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const S_ICECEK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
const CHEDDAR = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
const KAP = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT', STOCK_MANAGE: 'ACCOUNT' }, modules: { POS: true, STOCK: true } } as MyAccess;
}

const item = (over: Partial<PosMenuItem> = {}): PosMenuItem => ({
  id: LATTE,
  name: 'Latte',
  code: null,
  barcode: null,
  productKey: 'latte',
  menuCategoryId: CAT_ID,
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
  ...over,
});

const menu = (): MenuAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }],
  productCategories: [],
  categories: [{ id: CAT_ID, name: 'Kahveler', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 2, parentId: null, showOnPos: true, nameI18n: {} }],
  items: [
    item({ optionGroupIds: [G_SUT], stationNames: ['Sıcak'] }),
    item({ id: FILTRE, name: 'Filtre kahve', productKey: 'filtre', sortOrder: 1 }),
    item({ id: MENU_ID, name: 'Burger menü', productKey: 'burger-menu', menuCategoryId: null, price: 30000, kind: 'SET', setSlots: [{ slotId: S_ANA, alternativeGroup: null }] }),
  ],
});

const option = (id: string, name: string, over: Partial<OptionGroupAdmin['options'][number]> = {}) => ({ id, name, priceDelta: 0, isDefault: false, active: true, saleKey: `o:${name}`, barcode: null, stock: null, ...over });
const group = (over: Partial<OptionGroupAdmin> = {}): OptionGroupAdmin => ({
  id: G_SUT,
  name: 'Süt',
  prompt: 'Hangi süt olsun?',
  kind: 'OPTION',
  minSelect: 1,
  maxSelect: 1,
  allowRepeat: false,
  sortOrder: 0,
  archived: false,
  updatedByName: 'Onur',
  updatedAt: '2026-12-10T09:00:00.000Z',
  options: [option('o1', 'Tam yağlı', { isDefault: true }), option('o2', 'Yulaf', { priceDelta: 1500 }), option('o3', 'Badem', { priceDelta: 1800 })],
  items: [{ id: LATTE, name: 'Latte' }],
  ...over,
});
const groups = (): OptionGroupAdmin[] => [
  group(),
  group({ id: G_BOY, name: 'Boy', prompt: null, kind: 'PORTION', sortOrder: 1, options: [option('b1', 'Küçük'), option('b2', 'Orta', { isDefault: true })], items: [] }),
  group({ id: G_EKSTRA, name: 'Ekstralar', prompt: null, minSelect: 0, maxSelect: null, sortOrder: 2, options: [option('e1', 'Şurup', { priceDelta: 1000 })], items: [], archived: true }),
];
const slot = (over: Partial<SetSlotAdmin> = {}): SetSlotAdmin => ({
  id: S_ANA,
  name: 'Ana yemek',
  prompt: null,
  minSelect: 1,
  maxSelect: 1,
  allowRepeat: false,
  sourceCategoryId: null,
  sortOrder: 0,
  archived: false,
  updatedByName: null,
  items: [{ menuItemId: LATTE, name: 'Latte', listPrice: 8500, archived: false, priceDelta: 0, isDefault: true, active: true }],
  usedBy: [{ id: MENU_ID, name: 'Burger menü', alternativeGroup: null }],
  ...over,
});
const slots = (): SetSlotAdmin[] => [slot(), slot({ id: S_ICECEK, name: 'İçecek', sortOrder: 1, paused: true, usedBy: [] })];
const notes = (): NotePresetAdmin[] => [
  { id: 'n1', text: 'Soğansız', sortOrder: 0, archived: false },
  { id: 'n2', text: 'Az pişmiş', sortOrder: 1, archived: false },
  { id: 'n3', text: 'Çok acılı', sortOrder: 2, archived: false },
];
const recipes = (): OptionRecipes => ({
  group: { id: G_SUT, name: 'Süt', kind: 'OPTION' },
  items: [
    { id: LATTE, name: 'Latte' },
    { id: FILTRE, name: 'Filtre kahve' },
  ],
  options: [
    { optionId: 'o1', name: 'Tam yağlı', priceDelta: 0, lines: [], covered: 0, varies: false, elsewhere: [] },
    { optionId: 'o2', name: 'Yulaf', priceDelta: 1500, lines: [{ productId: CHEDDAR, productName: 'Yulaf sütü', quantity: 150, unitId: 'u-ml', unit: 'ml' }], covered: 1, varies: true, elsewhere: [] },
    { optionId: 'o3', name: 'Badem', priceDelta: 1800, lines: [], covered: 0, varies: false, elsewhere: [] },
  ],
});
const lookup = {
  items: [
    { id: CHEDDAR, name: 'Yulaf sütü', code: 'S-001', barcodes: [], brand: null, categoryName: 'Süt', unitId: 'u-lt', displayUnitId: 'u-ml', family: 'VOLUME', lastCost: 6000 },
    { id: KAP, name: 'Karton bardak', code: 'S-002', barcodes: [], brand: null, categoryName: 'Ambalaj', unitId: 'u-adet', displayUnitId: null, family: 'COUNT', lastCost: 100 },
  ],
  units: [
    { id: 'u-ml', name: 'Mililitre', abbreviation: 'ml', family: 'VOLUME', ratio: 0.001 },
    { id: 'u-lt', name: 'Litre', abbreviation: 'lt', family: 'VOLUME', ratio: 1 },
    { id: 'u-adet', name: 'Adet', abbreviation: 'adet', family: 'COUNT', ratio: 1 },
  ],
};

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': menu(),
  'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
  'GET /pos/option-groups': { groups: groups() },
  'GET /pos/option-groups/stock-options': { options: [] },
  'GET /pos/set-slots': { slots: slots() },
  'GET /pos/note-presets': { notes: notes() },
  [`GET /pos/option-owner/${G_SUT}`]: { kind: 'group', businessId: BUSINESS_ID },
  [`GET /pos/option-owner/${S_ANA}`]: { kind: 'slot', businessId: BUSINESS_ID },
  [`GET /pos/option-groups/${G_SUT}/recipes`]: recipes(),
  'GET /stock/products/lookup': lookup,
  ...extra,
});

const PAGE = '/panel/satis-ekrani/secenekler';
const rowNames = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).getAllByRole('cell').find((c) => c.querySelector('a'))!.querySelector('a')!.textContent);

describe('yardımcılar (d1c)', () => {
  it('adres parametreleri, Türkçe ad sıralaması ve A→Z', () => {
    expect(groupTabFromParam('porsiyon')).toBe('portion');
    expect(groupTabFromParam('istege-bagli')).toBe('optional');
    expect(groupTabFromParam('saçma')).toBe('all');
    expect(nameSortFromParam('ad-azalan')).toBe('desc');
    expect([nextNameSort('manual'), nextNameSort('asc'), nextNameSort('desc')]).toEqual(['asc', 'desc', 'manual']);
    expect(sortByName(['Şurup', 'Süt', 'Çay', 'Cola', 'İnek', 'Işık'], 'asc', (x) => x)).toEqual(['Cola', 'Çay', 'Işık', 'İnek', 'Süt', 'Şurup']);
    expect(alphabeticalOrder(notes())).toEqual(['n2', 'n3', 'n1']);
    expect(alphabeticalOrder([{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }])).toBeNull();
  });
});

describe('seçenekler listesi (D2-3, D2-4)', () => {
  it('adresle açılan sayfa doğru tür sekmesinde ve arşiv görünümünde', async () => {
    renderApp(`${PAGE}?tur=porsiyon`, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('tab', { name: 'Porsiyon (1)' })).toHaveAttribute('aria-selected', 'true');
    expect(rowNames(screen.getByRole('table', { name: 'Seçim grupları' }))).toEqual(['Boy']);
  });

  it('arsiv=1 yalnız arşivi açar, etkin gruplar da eklenebilir', async () => {
    renderApp(`${PAGE}?arsiv=1`, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('checkbox', { name: 'Arşivdekileri göster' })).toBeChecked();
    expect(rowNames(screen.getByRole('table', { name: 'Seçim grupları' }))).toEqual(['Ekstralar']);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Etkinleri de göster' }));
    expect(rowNames(screen.getByRole('table', { name: 'Seçim grupları' }))).toEqual(['Süt', 'Boy', 'Ekstralar']);
    expect(screen.getByText('Arşivde')).toBeInTheDocument();
  });

  it('menü bölümlerinde arşiv dahil adresiyle etkin ve arşivdeki bölümler birlikte açılır', async () => {
    renderApp(`${PAGE}?sekme=bolumler&arsiv=dahil`, {
      ...signedIn, routes: routes({ 'GET /pos/set-slots': { slots: [slot(), slot({ id: S_ICECEK, name: 'İçecek', archived: true })] } }),
    });
    expect(rowNames(await screen.findByRole('table', { name: 'Menü bölümleri' }))).toEqual(['Ana yemek', 'İçecek']);
    expect(screen.getByRole('button', { name: 'İçecek bölümünü arşivden geri al' })).toBeInTheDocument();
  });

  it('Ad başlığı: elle sıra → A→Z → Z→A; sıralıyken sürükleme tutamağı yok', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Seçim grupları' });
    expect(rowNames(table)).toEqual(['Süt', 'Boy']);
    expect(within(table).getByRole('button', { name: 'Süt: sırasını değiştir' })).toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: /^Ad \(elle sıra/ }));
    expect(rowNames(screen.getByRole('table', { name: 'Seçim grupları' }))).toEqual(['Boy', 'Süt']);
    expect(screen.queryByRole('button', { name: 'Süt: sırasını değiştir' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Ad \(A→Z/ }));
    expect(rowNames(screen.getByRole('table', { name: 'Seçim grupları' }))).toEqual(['Süt', 'Boy']);
    await user.click(screen.getByRole('button', { name: /^Ad \(Z→A/ }));
    expect(screen.getByRole('button', { name: 'Süt: sırasını değiştir' })).toBeInTheDocument();
  });

  it('grup adı detay sayfasına götürür; kopyalamada ad o anda düzenlenir, Enter kopyalar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ [`POST /pos/option-groups/${G_SUT}/copy`]: reply(201, { id: 'copy-1' }) }) });
    const table = await screen.findByRole('table', { name: 'Seçim grupları' });
    expect(within(table).getByRole('link', { name: 'Süt grubunun ayrıntısı' })).toHaveAttribute('href', `${PAGE}/${G_SUT}`);
    await user.click(within(table).getByRole('button', { name: 'Süt grubunu kopyala' }));
    const dialog = await screen.findByRole('dialog', { name: '"Süt" kopyalansın mı?' });
    const name = within(dialog).getByLabelText(/Yeni ad/);
    expect(name).toHaveValue('Süt (kopya)');
    await user.clear(name);
    await user.type(name, 'Bitkisel süt{Enter}');
    await waitFor(() => expect(api.find('POST', `/pos/option-groups/${G_SUT}/copy`)).toHaveLength(1));
    expect(api.find('POST', `/pos/option-groups/${G_SUT}/copy`)[0].body).toEqual({ name: 'Bitkisel süt' });
    expect(await screen.findByText('"Süt" kopyalandı: "Bitkisel süt" listenin sonunda.')).toBeInTheDocument();
  });

  it('bölüm geçici kapat: kullanılan bölümde etkisi söylenir; kapalı bölüm rozetle ve "Satışa aç"la görünür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}?sekme=bolumler`, {
      ...signedIn,
      routes: routes({ [`PATCH /pos/set-slots/${S_ANA}`]: { id: S_ANA }, [`PATCH /pos/set-slots/${S_ICECEK}`]: { id: S_ICECEK } }),
    });
    const table = await screen.findByRole('table', { name: 'Menü bölümleri' });
    const icecek = within(table).getByRole('row', { name: /İçecek/ });
    expect(within(icecek).getByText('Geçici kapalı')).toBeInTheDocument();
    await user.click(within(icecek).getByRole('button', { name: 'İçecek bölümünü satışa aç' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/set-slots/${S_ICECEK}`)[0]?.body).toEqual({ paused: false }));

    await user.click(within(table).getByRole('button', { name: 'Ana yemek bölümünü geçici kapat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bölümü geçici kapat' });
    expect(dialog).toHaveTextContent('Zorunlu bölüm: Burger menü satış ekranından kalkar; eklenmek istenirse nedeni söylenir.');
    await user.click(within(dialog).getByRole('button', { name: 'Geçici kapat' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/set-slots/${S_ANA}`)[0]?.body).toEqual({ paused: true }));
    expect(await screen.findByText('"Ana yemek" geçici kapatıldı; satış ekranında sorulmaz.')).toBeInTheDocument();
  });

  it('arşivde arama etkin notları etkilemez, bulunan not yerinde geri alınır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}?sekme=notlar`, { ...signedIn, routes: routes({
      'GET /pos/note-presets': { notes: [ ...notes(), { id: 'n4', text: 'Buzlu', archived: true }, { id: 'n5', text: 'Ilık', archived: true } ] },
      'PATCH /pos/note-presets/n4': { id: 'n4', text: 'Buzlu', archived: false },
    }) });
    await user.type(await screen.findByLabelText('Arşivde not ara'), 'buz');
    expect(screen.getByRole('list', { name: 'Arşivdeki notlar' })).not.toHaveTextContent('Ilık');
    expect(screen.getByRole('list', { name: 'Hazır notlar' })).toHaveTextContent('Soğansız');
    await user.click(screen.getByRole('button', { name: /Buzlu.*geri al/ }));
    await waitFor(() => expect(api.find('PATCH', '/pos/note-presets/n4')[0]?.body).toEqual({ archived: false }));
  });

  it('notlar: "A→Z sırala" sırayı bir kez alfabetik yapar; "Geri al" önceki sırayı gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}?sekme=notlar`, { ...signedIn, routes: routes({ 'PUT /pos/note-presets/order': { ok: true } }) });
    await user.click(await screen.findByRole('button', { name: 'A→Z sırala' }));
    await waitFor(() => expect(api.find('PUT', '/pos/note-presets/order')).toHaveLength(1));
    expect(api.find('PUT', '/pos/note-presets/order')[0].body).toEqual({ businessId: BUSINESS_ID, ids: ['n2', 'n3', 'n1'] });
    const done = await screen.findByText(/Notlar alfabetik sıraya dizildi/);
    await user.click(within(done.closest('[role="status"]') as HTMLElement).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('PUT', '/pos/note-presets/order')).toHaveLength(2));
    expect(api.find('PUT', '/pos/note-presets/order')[1].body).toEqual({ businessId: BUSINESS_ID, ids: ['n1', 'n2', 'n3'] });
  });
});

describe('seçim grubu detay sayfası (D2-2)', () => {
  it('doğrudan adresle açılır: kırıntı, kullanan ürünler, seçenekler, malzemeler ve rapor bağlantısı', async () => {
    renderApp(`${PAGE}/${G_SUT}`, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Süt', level: 1 })).toBeInTheDocument();
    const crumbs = screen.getByRole('navigation', { name: 'Konum' });
    expect(within(crumbs).getByRole('link', { name: 'Seçenekler' })).toHaveAttribute('href', PAGE);
    expect(within(screen.getByRole('list', { name: 'Kullanan ürünler' })).getByText('Latte')).toBeInTheDocument();
    const yulaf = await screen.findByRole('listitem', { name: 'Yulaf' });
    expect(yulaf).toHaveTextContent('Yulaf sütü 150 ml');
    expect(yulaf).toHaveTextContent('1/2 ürünün reçetesinde');
    expect(yulaf).toHaveTextContent('Ürünlere göre farklı');
    expect(screen.getByRole('link', { name: 'Seçim grubu satışları raporu →' })).toHaveAttribute('href', `/panel/satis-raporlari/option-sales?optionGroups=${G_SUT}`);
  });

  it('seçeneğin malzemesi satır içinde yazılır ve bütün ürünlere gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}/${G_SUT}`, { ...signedIn, routes: routes({ [`PUT /pos/option-groups/${G_SUT}/options/o3/recipe`]: { recipes: 2, recipesCreated: 1, options: 1 } }) });
    const badem = await screen.findByRole('listitem', { name: 'Badem' });
    await user.click(await within(badem).findByRole('button', { name: 'Badem malzemelerini düzenle' }));
    const form = within(badem).getByRole('form', { name: 'Badem malzemeleri' });
    await user.click(within(form).getByRole('button', { name: '2 ürüne kaydet' }));
    expect(await within(form).findByText('Malzeme için bir stok kartı seçin.')).toBeInTheDocument();
    await user.click(within(form).getByLabelText(/Stok kartı/));
    await user.click(await screen.findByRole('option', { name: /Yulaf sütü/ }));
    await user.type(within(form).getByLabelText('Badem 1. malzeme miktarı'), '120');
    await user.click(within(form).getByRole('button', { name: '2 ürüne kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/option-groups/${G_SUT}/options/o3/recipe`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/option-groups/${G_SUT}/options/o3/recipe`)[0].body).toEqual({ lines: [{ productId: CHEDDAR, quantity: 120, unitId: 'u-ml' }] });
    expect(await within(badem).findByText('2 ürün reçetesine yazıldı (1 reçete açıldı).')).toBeInTheDocument();
  });

  it('"Tüm seçeneklere uygula" onayla gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}/${G_SUT}`, { ...signedIn, routes: routes({ [`POST /pos/option-groups/${G_SUT}/recipes/apply-all`]: { recipes: 2, recipesCreated: 0, options: 3 } }) });
    const form = await screen.findByRole('form', { name: 'Tüm seçeneklere uygula' });
    await user.click(within(form).getByLabelText(/Stok kartı/));
    await user.click(await screen.findByRole('option', { name: /Karton bardak/ }));
    await user.type(within(form).getByLabelText('Tüm seçenekler miktarı'), '1');
    await user.click(within(form).getByRole('button', { name: 'Tümüne uygula' }));
    const dialog = await screen.findByRole('dialog', { name: 'Tüm seçeneklere uygula' });
    expect(dialog).toHaveTextContent('Karton bardak 1 adet; "Süt" grubunun 3 seçeneğine, 2 ürünün (Latte, Filtre kahve) reçetesine yazılır.');
    await user.click(within(dialog).getByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(api.find('POST', `/pos/option-groups/${G_SUT}/recipes/apply-all`)).toHaveLength(1));
    expect(api.find('POST', `/pos/option-groups/${G_SUT}/recipes/apply-all`)[0].body).toEqual({ productId: KAP, quantity: 1, unitId: 'u-adet' });
    expect(await within(form).findByText('Karton bardak 3 seçeneğe, 2 ürün reçetesine yazıldı.')).toBeInTheDocument();
  });

  it('bilinmeyen kimlikte açıklayıcı boş durum', async () => {
    renderApp(`${PAGE}/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee`, { ...signedIn, routes: routes({ 'GET /pos/option-owner/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee': reply(404, { message: 'Bulunamadı.' }) }) });
    expect(await screen.findByText('Seçim grubu bulunamadı')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Seçeneklere dön' })).toHaveAttribute('href', PAGE);
  });
});

describe('menü bölümü detay sayfası (D2-2, D2-4)', () => {
  it('doğrudan adresle açılır; bileşenler, kullanan menüler, "Bileşen satışları" bağlantısı ve geçici kapat', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}/bolum/${S_ANA}`, { ...signedIn, routes: routes({ [`PATCH /pos/set-slots/${S_ANA}`]: { id: S_ANA } }) });
    expect(await screen.findByRole('heading', { name: 'Ana yemek', level: 1 })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Bileşenler' })).getByText('Latte')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Kullanan menüler' })).getByText('Burger menü')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Bileşen satışları raporu →' })).toHaveAttribute('href', '/panel/satis-raporlari/set-components?q=Ana%20yemek');
    await user.click(screen.getByRole('button', { name: 'Geçici kapat' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Bölümü geçici kapat' })).getByRole('button', { name: 'Geçici kapat' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/set-slots/${S_ANA}`)[0]?.body).toEqual({ paused: true }));
  });
});

describe('ürün penceresi kısa yolları (D2-6, D2-7)', () => {
  it('menü ürününde "Yeni bölüm": açılan bölüm listeye eklenir ve kaydedince bağlanır; bölüm adı detay sayfasına (yeni sekme)', async () => {
    const user = userEvent.setup();
    const NEW = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9';
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes({ 'POST /pos/set-slots': reply(201, { id: NEW }), [`PATCH /pos/menu/items/${MENU_ID}`]: item({ id: MENU_ID }), [`PUT /pos/menu/items/${MENU_ID}/set-slots`]: { itemId: MENU_ID, slots: [] } }),
    });
    await user.click(await screen.findByRole('button', { name: 'Burger menü ürününü düzenle' }));
    await user.click(await screen.findByRole('combobox', { name: /^Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Kahveler' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    const link = await within(dialog).findByRole('link', { name: 'Ana yemek bölümünün ayrıntısı (yeni sekmede açılır)' });
    expect(link).toHaveAttribute('href', `${PAGE}/bolum/${S_ANA}`);
    await user.click(within(dialog).getByText('Bileşen yönlendirmesi (1)'));
    expect(within(dialog).getByText(/→ Sıcak/)).toBeVisible();
    expect(link).toHaveAttribute('target', '_blank');
    await user.click(within(dialog).getByRole('button', { name: 'Yeni bölüm' }));
    const slotDialog = await screen.findByRole('dialog', { name: 'Menü bölümü ekle' });
    await user.type(within(slotDialog).getByRole('textbox', { name: /^Ad/ }), 'Tatlı');
    await user.click(within(slotDialog).getByLabelText('Ürün ekle'));
    await user.click(await screen.findByRole('option', { name: /Filtre kahve/ }));
    await user.click(within(slotDialog).getByRole('button', { name: 'Bölümü ekle' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Menü bölümü ekle' })).not.toBeInTheDocument());
    expect(await within(dialog).findByText('Bölüm açıldı ve menüye eklendi; ürünü kaydedince bağlanır.')).toBeInTheDocument();
    // Ürün penceresi bölüm penceresinin gönderimiyle kaydedilmedi.
    expect(api.find('PATCH', `/pos/menu/items/${MENU_ID}`)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/menu/items/${MENU_ID}/set-slots`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/menu/items/${MENU_ID}/set-slots`)[0].body).toEqual({ slots: [{ slotId: S_ANA, alternativeGroup: null }, { slotId: NEW, alternativeGroup: null }] });
  }, 40_000);

  it('"Bu ürüne özel seçenek" grubu açar ve ürüne bağlar; "Bu üründe gizle" yalnız değişince gönderilir', async () => {
    const user = userEvent.setup();
    const NEWG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9';
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes({ 'POST /pos/option-groups': reply(201, { id: NEWG }), [`PATCH /pos/menu/items/${LATTE}`]: item(), [`PUT /pos/menu/items/${LATTE}/option-groups`]: { itemId: LATTE, groupIds: [] } }),
    });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    await within(dialog).findByRole('list', { name: 'Seçim grupları' });
    // Gizle: Süt grubunda yulaf bu üründe yok.
    await user.click(within(dialog).getByRole('button', { name: 'Süt: bu üründe gizlenecek seçenekler' }));
    await user.click(within(dialog).getByLabelText('Süt: bu üründe gizle'));
    await user.click(await screen.findByRole('option', { name: 'Yulaf' }));
    await user.keyboard('{Escape}');
    expect(within(dialog).getByText('1 gizli')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Bu ürüne özel seçenek' }));
    const g = await screen.findByRole('dialog', { name: 'Latte: bu ürüne özel seçenek' });
    expect(within(g).getByRole('textbox', { name: /^Ad/ })).toHaveValue('Latte seçenekleri');
    await user.type(within(within(g).getByRole('listitem', { name: '1. seçenek' })).getByLabelText('Seçenek adı'), 'Karamel');
    await user.click(within(g).getByRole('button', { name: 'Grubu ekle' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Latte: bu ürüne özel seçenek' })).not.toBeInTheDocument());
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/menu/items/${LATTE}/option-groups`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/menu/items/${LATTE}/option-groups`)[0].body).toEqual({ groupIds: [G_SUT, NEWG], conditions: [], hidden: [{ groupId: G_SUT, optionIds: ['o2'] }] });
  }, 40_000);
});
