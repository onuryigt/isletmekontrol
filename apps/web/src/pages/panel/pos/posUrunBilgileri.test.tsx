/** Ürün etiketleri, işletmenin ek alanları ve şubeye özel ürün sırası (docs/sozlesme/urun-etiketleri.md, urun-ek-alanlari.md, sube-urun-sirasi.md). */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuCategory, MenuItem as PosMenuItem } from '../../../lib/pos';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const PATH = '/panel/satis-ekrani/katalog';
const COFFEE = '88888888-8888-4888-8888-888888888801';
const LATTE = '77777777-7777-4777-8777-777777777701';
const MOCHA = '77777777-7777-4777-8777-777777777702';
const VEGAN = '99999999-9999-4999-8999-999999999901';
const NEW = '99999999-9999-4999-8999-999999999902';
const OLD = '99999999-9999-4999-8999-999999999903';
const SHELF = '66666666-6666-4666-8666-666666666601';
const ROOM = '66666666-6666-4666-8666-666666666602';
const UNTIL = '66666666-6666-4666-8666-666666666603';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT', STOCK_MANAGE: 'ACCOUNT' }, modules: { POS: true, STOCK: true } } as MyAccess;
}

const category = { id: COFFEE, name: 'Kahve', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 2, parentId: null, showOnPos: true, nameI18n: {}, kind: 'MAIN', imageUrl: null, showOnQr: true, showOnKiosk: true, courseNo: null } as MenuCategory;

const item = (over: Partial<PosMenuItem> = {}): PosMenuItem => ({
  id: LATTE, name: 'Latte', code: null, barcode: null, productKey: 'latte', menuCategoryId: COFFEE, productCategoryId: null, price: 8500, taxRateBp: 1000, color: null, sortOrder: 0,
  active: true, archived: false, updatedByName: null, updatedAt: '2026-12-10T09:00:00.000Z', recipe: null, marginBp: null, branchPrices: [], kind: 'ITEM', optionGroupIds: [], setSlots: [], setCost: null,
  saleUnit: 'PIECE', imageUrl: null, barcodes: [], nameI18n: {}, scheduledPrices: [], favorite: false, allergens: [], ...over,
});

const shelf = { id: SHELF, name: 'Raf ömrü', kind: 'NUMBER', options: [], sortOrder: 0, archived: false } as const;
const room = { id: ROOM, name: 'Depo rafı', kind: 'CHOICE', options: ['A1', 'B2'], sortOrder: 1, archived: false } as const;
const until = { id: UNTIL, name: 'Sözleşme bitişi', kind: 'DATE', options: [], sortOrder: 2, archived: false } as const;

const menu = (over: Partial<MenuAdmin> = {}): MenuAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }],
  productCategories: [],
  categories: [category],
  items: [item({ tagIds: [VEGAN], fields: { [SHELF]: '2.5', [ROOM]: 'C3' } }), item({ id: MOCHA, name: 'Mocha', productKey: 'mocha', sortOrder: 1, tagIds: [], fields: {} })],
  tags: [{ id: VEGAN, name: 'Vegan', group: 'Beslenme', quick: true }, { id: NEW, name: 'Yeni', group: null, quick: false }],
  itemFields: [shelf, room, until],
  branchItemOrder: true,
  ...over,
}) as MenuAdmin;

const tag = (id: string, name: string, over: object = {}) => ({ id, name, nameI18n: {}, group: null, groupI18n: {}, quick: false, sortOrder: 0, archived: false, itemCount: 0, ...over });
const tags = (over: object = {}) => ({
  canEdit: true,
  languages: ['en', 'ru', 'de'],
  limits: { tags: 100, perItem: 10, quick: 3 },
  tags: [tag(VEGAN, 'Vegan', { group: 'Beslenme', nameI18n: { en: 'Vegan', de: 'Vegan' }, quick: true, itemCount: 1 }), tag(NEW, 'Yeni'), tag(OLD, 'Eski', { archived: true })],
  presets: [{ name: 'Glutensiz', nameI18n: { en: 'Gluten-free' }, group: 'Beslenme', groupI18n: { en: 'Dietary' } }],
  ...over,
});
const fields = (over: object = {}) => ({ canEdit: true, limit: 30, kinds: ['TEXT', 'NUMBER', 'DATE', 'CHOICE'], fields: [{ ...shelf, itemCount: 1 }, { ...room, itemCount: 1 }, { ...until, itemCount: 0 }], ...over });

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': menu(),
  'GET /pos/item-tags': tags(),
  'GET /pos/item-fields': fields(),
  'GET /pos-admin/branch-item-order': { categories: [] },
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
const open = (view: string, extra: Record<string, unknown> = {}) => renderApp(`${PATH}?gorunum=${view}`, { ...signedIn, routes: routes(extra) });

describe('ürün etiketleri', () => {
  it('sunucu desteklemiyorsa etiket, ek alan ve şube sırası sekmeleri görünmez', async () => {
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/menu': menu({ tags: undefined, itemFields: undefined, branchItemOrder: undefined }) }) });
    expect(await screen.findByRole('tab', { name: 'Şube fiyatları' })).toBeInTheDocument();
    for (const name of ['Etiketler', 'Ek alanlar', 'Şube sırası']) expect(screen.queryByRole('tab', { name })).toBeNull();
  });

  it('hazır etiket tek dokunuşla açılır', async () => {
    const user = userEvent.setup();
    const { api } = open('etiketler', { 'POST /pos/item-tags': reply(201, tag('x', 'Glutensiz')) });
    await user.click(await screen.findByRole('button', { name: 'Glutensiz etiketini ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/item-tags')[0]?.body).toEqual({ businessId: BUSINESS_ID, name: 'Glutensiz', group: 'Beslenme' }));
  });

  it('yeni etiket adı, grubu, çevirisi ve hızlı süzgeciyle gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = open('etiketler', { 'POST /pos/item-tags': reply(201, tag('x', 'Acılı')) });
    await user.click(await screen.findByRole('button', { name: 'Etiket ekle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Etiket ekle' }));
    fireEvent.change(dialog.getByRole('textbox', { name: /Etiket adı/ }), { target: { value: ' Acılı ' } });
    fireEvent.change(dialog.getByRole('combobox', { name: 'Grup' }), { target: { value: 'Tat' } });
    await user.click(dialog.getByRole('switch', { name: /Hızlı süzgeç/ }));
    await user.click(dialog.getByRole('button', { name: /Etiket adı: diğer diller/ }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Almanca ad' }), { target: { value: 'Scharf' } });
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/pos/item-tags')[0]?.body).toEqual({ businessId: BUSINESS_ID, name: 'Acılı', group: 'Tat', quick: true, nameI18n: { de: 'Scharf' } }));
  });

  it('düzenlemede yalnız değişen gider; çeviri tam liste olarak yazılır', async () => {
    const user = userEvent.setup();
    const { api } = open('etiketler', { [`PATCH /pos/item-tags/${VEGAN}`]: tag(VEGAN, 'Vegan') });
    await user.click(await screen.findByRole('button', { name: 'Vegan etiketini düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Etiketi düzenle' }));
    await user.click(dialog.getByRole('button', { name: /Etiket adı: diğer diller/ }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Rusça ad' }), { target: { value: 'Веган' } });
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/item-tags/${VEGAN}`)[0]?.body).toEqual({ nameI18n: { en: 'Vegan', de: 'Vegan', ru: 'Веган' } }));
  });

  it('ad ya da grup değişince eski anlamdaki çeviri yeni adın altında kalmaz', async () => {
    const user = userEvent.setup();
    const eski = tag(VEGAN, 'Glutensiz', { group: 'Beslenme', nameI18n: { en: 'Gluten-free', de: 'Glutenfrei' }, groupI18n: { en: 'Dietary' } });
    const { api } = open('etiketler', { 'GET /pos/item-tags': tags({ tags: [eski] }), [`PATCH /pos/item-tags/${VEGAN}`]: eski });
    await user.click(await screen.findByRole('button', { name: 'Glutensiz etiketini düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Etiketi düzenle' }));
    const name = dialog.getByRole('textbox', { name: /Etiket adı/ });
    await user.click(dialog.getByRole('button', { name: /Etiket adı: diğer diller/ }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Rusça ad' }), { target: { value: 'Без лактозы' } });
    fireEvent.change(name, { target: { value: 'Laktozsuz' } });
    expect(dialog.getByRole('textbox', { name: 'İngilizce ad' })).toHaveValue('');
    expect(dialog.getByRole('textbox', { name: 'Rusça ad' })).toHaveValue('Без лактозы');
    expect(dialog.getAllByText(/eski çeviriler silinir/)).toHaveLength(1);
    // Eski ada dönülürse çevirileri de döner.
    fireEvent.change(name, { target: { value: 'Glutensiz' } });
    expect(dialog.getByRole('textbox', { name: 'İngilizce ad' })).toHaveValue('Gluten-free');
    fireEvent.change(name, { target: { value: 'Laktozsuz' } });
    fireEvent.change(dialog.getByRole('combobox', { name: 'Grup' }), { target: { value: 'İçerik' } });
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/item-tags/${VEGAN}`)[0]?.body).toEqual({ name: 'Laktozsuz', nameI18n: { ru: 'Без лактозы' }, group: 'İçerik', groupI18n: {} }));
  });

  it('hızlı süzgeç sınırındaki sunucu uyarısı gösterilir', async () => {
    const user = userEvent.setup();
    open('etiketler', { [`PATCH /pos/item-tags/${NEW}`]: reply(400, { statusCode: 400, code: 'POS_TAG_QUICK_LIMIT', message: 'En çok 3 etiket hızlı süzgeç olabilir. Önce birini kapatın.' }) });
    await user.click(await screen.findByRole('switch', { name: 'Yeni: hızlı süzgeç' }));
    expect(await screen.findByText(/En çok 3 etiket hızlı süzgeç/)).toBeInTheDocument();
  });

  it('etiket ürünlere topluca verilir ve kaldırılır', async () => {
    const user = userEvent.setup();
    const { api } = open('etiketler', { [`POST /pos/item-tags/${VEGAN}/items`]: { added: 1, removed: 1 } });
    await user.click(await screen.findByRole('button', { name: 'Vegan etiketinin ürünleri' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Vegan: ürünler' }));
    expect(dialog.getByRole('checkbox', { name: 'Latte' })).toBeChecked();
    await user.click(dialog.getByRole('checkbox', { name: 'Latte' }));
    await user.click(dialog.getByRole('checkbox', { name: 'Mocha' }));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', `/pos/item-tags/${VEGAN}/items`)[0]?.body).toEqual({ add: [MOCHA], remove: [LATTE] }));
  });

  it('arşivdeki etiket geri alınır', async () => {
    const user = userEvent.setup();
    const { api } = open('etiketler', { [`PATCH /pos/item-tags/${OLD}`]: tag(OLD, 'Eski') });
    await screen.findByRole('button', { name: 'Etiket ekle' });
    expect(screen.queryByText('Eski')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Arşiv/ }));
    await user.click(await screen.findByRole('button', { name: 'Eski etiketini arşivden geri al' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/item-tags/${OLD}`)[0]?.body).toEqual({ archived: false }));
  });

  it('sıra klavyeyle değişir', async () => {
    const user = userEvent.setup();
    const { api } = open('etiketler', { 'PUT /pos/item-tags/order': { ok: true } });
    const handle = await screen.findByRole('button', { name: 'Vegan: sırasını değiştir' });
    act(() => handle.focus());
    await user.keyboard(' {ArrowDown} ');
    await waitFor(() => expect(api.find('PUT', '/pos/item-tags/order')[0]?.body).toEqual({ businessId: BUSINESS_ID, ids: [NEW, VEGAN] }));
  });

  it('yalnız şube yetkisi olan kişi etiketleri görür, değiştiremez', async () => {
    open('etiketler', { 'GET /pos/item-tags': tags({ canEdit: false }), 'GET /pos/menu': menu({ canEditCatalog: false }) });
    expect(await screen.findByText('Vegan')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Etiket ekle' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Vegan etiketini düzenle' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Glutensiz etiketini ekle' })).toBeNull();
  });

  it('ürün listesi etikete göre süzülür', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('link', { name: 'Mocha' })).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Etiket' }));
    await user.click(await screen.findByRole('option', { name: 'Vegan' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Mocha' })).toBeNull());
    expect(screen.getByRole('link', { name: 'Latte' })).toBeInTheDocument();
  });
});

describe('ürün penceresi ve ayrıntısı', () => {
  it('değişen etiketler tam liste, değişen alanlar tek tek gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`PATCH /pos/menu/items/${LATTE}`]: item() }) });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Ürünü düzenle' }));
    await user.click(dialog.getByRole('combobox', { name: 'Etiketler' }));
    await user.click(await screen.findByRole('option', { name: 'Yeni' }));
    expect(dialog.getByRole('textbox', { name: 'Raf ömrü' })).toHaveValue('2,5');
    fireEvent.change(dialog.getByRole('textbox', { name: 'Raf ömrü' }), { target: { value: '' } });
    fireEvent.change(dialog.getByLabelText('Sözleşme bitişi'), { target: { value: '2027-06-30' } });
    // Listeden çıkarılmış eski değer (C3) ürünün üstünde görünmeye devam eder.
    expect(dialog.getByRole('combobox', { name: 'Depo rafı' })).toHaveTextContent('C3');
    await user.click(dialog.getByRole('button', { name: /Kaydet/ }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(1), { timeout: 5000 });
    const body = api.find('PATCH', `/pos/menu/items/${LATTE}`)[0].body as Record<string, unknown>;
    expect(body.tagIds).toEqual([VEGAN, NEW]);
    expect(body.fields).toEqual({ [SHELF]: null, [UNTIL]: '2027-06-30' });
  }, 30_000);

  it('dokunulmayan etiket ve alan gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`PATCH /pos/menu/items/${LATTE}`]: item() }) });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Ürünü düzenle' }));
    await user.click(dialog.getByRole('button', { name: /Kaydet/ }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(1), { timeout: 5000 });
    const body = api.find('PATCH', `/pos/menu/items/${LATTE}`)[0].body;
    expect(body).not.toHaveProperty('tagIds');
    expect(body).not.toHaveProperty('fields');
  }, 30_000);

  it('sayı alanına yazı girilirse gönderilmez ve neden söylenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Ürünü düzenle' }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Raf ömrü' }), { target: { value: 'iki gün' } });
    await user.click(dialog.getByRole('button', { name: /Kaydet/ }));
    expect(await dialog.findByText('"Raf ömrü" alanına sayı yazın.')).toBeInTheDocument();
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(0);
  }, 30_000);

  it('ayrıntı sayfası etiketleri ve dolu alanları gösterir', async () => {
    renderApp(`${PATH}/urun/${LATTE}`, { ...signedIn, routes: routes() });
    const card = within(await screen.findByRole('region', { name: 'Menü bilgileri' }));
    expect(card.getByText('Vegan')).toBeInTheDocument();
    expect(card.getByText('Raf ömrü')).toBeInTheDocument();
    expect(card.getByText('2,5')).toBeInTheDocument();
    expect(card.queryByText('Sözleşme bitişi')).toBeNull();
  });
});

describe('ek alanlar', () => {
  it('seçmeli alan seçenekleriyle açılır', async () => {
    const user = userEvent.setup();
    const { api } = open('alanlar', { 'POST /pos/item-fields': reply(201, room) });
    await user.click(await screen.findByRole('button', { name: 'Alan ekle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Alan ekle' }));
    fireEvent.change(dialog.getByRole('textbox', { name: /Alan adı/ }), { target: { value: 'Menşe' } });
    await user.click(dialog.getByRole('combobox', { name: 'Tür' }));
    await user.click(await screen.findByRole('option', { name: 'Seçmeli' }));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(await dialog.findByText('En az bir seçenek yazın.')).toBeInTheDocument();
    fireEvent.change(dialog.getByRole('textbox', { name: /Seçenekler/ }), { target: { value: 'Yerli\n\n İthal ' } });
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/pos/item-fields')[0]?.body).toEqual({ businessId: BUSINESS_ID, name: 'Menşe', kind: 'CHOICE', options: ['Yerli', 'İthal'] }));
  });

  it('düzenlemede tür kapalıdır ve yalnız değişen gider', async () => {
    const user = userEvent.setup();
    const { api } = open('alanlar', { [`PATCH /pos/item-fields/${ROOM}`]: room });
    await user.click(await screen.findByRole('button', { name: 'Depo rafı alanını düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Alanı düzenle' }));
    expect(dialog.getByRole('combobox', { name: 'Tür' })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.change(dialog.getByRole('textbox', { name: /Seçenekler/ }), { target: { value: 'A1\nB2\nB3' } });
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/item-fields/${ROOM}`)[0]?.body).toEqual({ options: ['A1', 'B2', 'B3'] }));
  });

  it('arşivleme onay sorar', async () => {
    const user = userEvent.setup();
    const { api } = open('alanlar', { [`PATCH /pos/item-fields/${SHELF}`]: shelf });
    await user.click(await screen.findByRole('button', { name: 'Raf ömrü alanını arşivle' }));
    expect(api.find('PATCH', `/pos/item-fields/${SHELF}`)).toHaveLength(0);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/item-fields/${SHELF}`)[0]?.body).toEqual({ archived: true }));
  });
});

describe('şubeye özel ürün sırası', () => {
  it('kategorinin tam dizilişi şubeye yazılır', async () => {
    const user = userEvent.setup();
    const { api } = open('sira', { 'PUT /pos-admin/branch-item-order': { categories: [{ categoryId: COFFEE, itemIds: [MOCHA, LATTE] }] } });
    expect(await screen.findByText(/işletmenin sırası geçerli/)).toBeInTheDocument();
    const handle = await screen.findByRole('button', { name: 'Latte: sırasını değiştir' });
    act(() => handle.focus());
    await user.keyboard(' {ArrowDown} ');
    await waitFor(() => expect(api.find('PUT', '/pos-admin/branch-item-order')[0]?.body).toEqual({ branchId: BRANCH_ID, categoryId: COFFEE, itemIds: [MOCHA, LATTE] }));
  });

  it('şubenin sırası gösterilir ve işletme sırasına dönülür', async () => {
    const user = userEvent.setup();
    const { api } = open('sira', { 'GET /pos-admin/branch-item-order': { categories: [{ categoryId: COFFEE, itemIds: [MOCHA, LATTE] }] }, 'PUT /pos-admin/branch-item-order': { categories: [] } });
    const list = await screen.findByRole('list', { name: 'Ürün sırası' });
    expect(within(list).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual(['Mocha', 'Latte']);
    await user.click(screen.getByRole('button', { name: 'İşletmenin sırasına dön' }));
    await waitFor(() => expect(api.find('PUT', '/pos-admin/branch-item-order')[0]?.body).toEqual({ branchId: BRANCH_ID, categoryId: COFFEE, itemIds: [] }));
  });

  it('yıldız yalnız bu şubenin favorisini değiştirir; işletmeden ayrılan ürün işaretlenir', async () => {
    const user = userEvent.setup();
    const { api } = open('sira', {
      'GET /pos/menu': menu({ branchFavorites: true, items: [item({ favorite: true }), item({ id: MOCHA, name: 'Mocha', productKey: 'mocha', sortOrder: 1 })] }),
      'GET /pos-admin/branch-favorites': { favorites: [{ itemId: LATTE, favorite: false }] },
      'PUT /pos-admin/branch-favorites': { favorites: [{ itemId: LATTE, favorite: false }, { itemId: MOCHA, favorite: true }] },
    });
    const latte = within(await screen.findByRole('listitem', { name: 'Latte' }));
    expect(await latte.findByRole('button', { name: 'Latte: bu şubede favori' })).toHaveAttribute('aria-pressed', 'false');
    expect(latte.getByText('Favori: şubeye özel')).toBeInTheDocument();
    const mocha = within(screen.getByRole('listitem', { name: 'Mocha' }));
    expect(mocha.queryByText('Favori: şubeye özel')).toBeNull();
    await user.click(mocha.getByRole('button', { name: 'Mocha: bu şubede favori' }));
    await waitFor(() => expect(api.find('PUT', '/pos-admin/branch-favorites')[0]?.body).toEqual({ branchId: BRANCH_ID, itemId: MOCHA, favorite: true }));
    expect(api.find('GET', '/pos-admin/branch-favorites')[0].query.get('branchId')).toBe(BRANCH_ID);
  });

  it('eski sunucuda yıldız çıkmaz, favori istenmez', async () => {
    const { api } = open('sira');
    await screen.findByRole('listitem', { name: 'Latte' });
    expect(screen.queryByRole('button', { name: 'Latte: bu şubede favori' })).toBeNull();
    expect(api.find('GET', '/pos-admin/branch-favorites')).toHaveLength(0);
  });

  it('sıra yazılırken şube ve kategori değişmez', async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    open('sira', {
      'GET /pos-admin/branch-item-order': { categories: [{ categoryId: COFFEE, itemIds: [MOCHA, LATTE] }] },
      'PUT /pos-admin/branch-item-order': async () => { await gate; return { categories: [] }; },
    });
    await user.click(await screen.findByRole('button', { name: 'İşletmenin sırasına dön' }));
    const branch = screen.getByRole('combobox', { name: 'Şube' });
    await waitFor(() => expect(branch).toHaveAttribute('aria-disabled', 'true'));
    expect(screen.getByRole('combobox', { name: 'Kategori' })).toHaveAttribute('aria-disabled', 'true');
    release();
    await waitFor(() => expect(branch).not.toHaveAttribute('aria-disabled'));
  });

  it('kataloğu düzenleyemeyen şube yöneticisi kendi şubesini sıralar', async () => {
    open('sira', { 'GET /pos/menu': menu({ canEditCatalog: false, branches: [{ id: 'baska', name: 'Bostancı', editable: false }, { id: BRANCH_ID, name: 'Kadıköy', editable: true }] }) });
    expect(await screen.findByRole('button', { name: 'Latte: sırasını değiştir' })).toBeEnabled();
    expect(screen.queryByText('Bostancı')).toBeNull();
  });
});

it('ürün listesi etikete göre süzülmüşken sürükleyerek sıralama kapalıdır', async () => {
  const { unmount } = renderApp(`${PATH}?gorunum=urunler&kategori=${COFFEE}`, { ...signedIn, routes: routes() });
  expect(await screen.findByRole('button', { name: 'Latte: sırasını değiştir' })).toBeInTheDocument();
  unmount();
  renderApp(`${PATH}?gorunum=urunler&kategori=${COFFEE}&etiket=${VEGAN}`, { ...signedIn, routes: routes() });
  expect(await screen.findByText('Aramadayken ya da süzerken sıralama kapalı.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Latte: sırasını değiştir' })).toBeNull();
});
