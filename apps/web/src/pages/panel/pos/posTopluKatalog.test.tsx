/** Katalogda ve seçim gruplarında toplu işler: ürün düzenleme, merkeze döndürme, yakın zam uyarısı, grup düzenleme. */
import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuCategory, MenuItem as PosMenuItem } from '../../../lib/pos';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const LATTE = '77777777-7777-4777-8777-777777777777';
const FILTRE = '77777777-7777-4777-8777-777777777778';
const CAT = '88888888-8888-4888-8888-888888888888';
const MODA = '99999999-9999-4999-8999-999999999991';
const BAR = '99999999-9999-4999-8999-999999999992';
const SUT = '99999999-9999-4999-8999-999999999993';
const BOY = '99999999-9999-4999-8999-999999999994';
const PATH = `/panel/satis-ekrani/katalog?isletme=${BUSINESS_ID}`;
const EDIT = '/pos/menu/items/bulk-edit';
const RESET = '/pos/menu/items/branch-reset';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT', SALES_VIEW: 'ACCOUNT' }, modules: { POS: true, STOCK: true, SALES: true } } as MyAccess;
}

const item = (over: Partial<PosMenuItem> = {}) =>
  ({
    id: LATTE, name: 'Latte', code: 'LT', barcode: null, productKey: 'c:lt', menuCategoryId: CAT, productCategoryId: null, price: 8500, taxRateBp: 1000, color: null, sortOrder: 0,
    active: true, archived: false, updatedByName: null, updatedAt: '2026-12-10T09:00:00.000Z', recipe: null, marginBp: null, branchPrices: [], kind: 'ITEM', optionGroupIds: [], setSlots: [],
    setCost: null, saleUnit: 'PIECE', imageUrl: null, barcodes: [], nameI18n: {}, scheduledPrices: [], ...over,
  }) as PosMenuItem;

const menu = (over: Partial<MenuAdmin> = {}) =>
  ({
    bulkMax: 5000,
    business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
    canEditCatalog: true,
    branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }, { id: MODA, name: 'Moda', editable: true }],
    productCategories: [],
    categories: [{ id: CAT, name: 'Kahveler', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 2, parentId: null, showOnPos: true, nameI18n: {}, kind: 'MAIN', imageUrl: null } as MenuCategory],
    items: [item(), item({ id: FILTRE, name: 'Filtre kahve', code: null, productKey: 'n:filtre kahve', price: 4500, sortOrder: 1 })],
    ...over,
  }) as MenuAdmin;

const group = (id: string, name: string) => ({ id, name, prompt: null, kind: 'OPTION', minSelect: 0, maxSelect: 1, allowRepeat: false, sortOrder: 0, archived: false, updatedByName: null, updatedAt: '2026-12-01T00:00:00Z', options: [], items: [] });

const routes = (extra: Record<string, unknown> = {}, m = menu()) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }, { id: MODA, name: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': m,
  'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
  'GET /pos/option-groups': { groups: [group(SUT, 'Süt'), group(BOY, 'Boy')] },
  'GET /pos/set-slots': { slots: [] },
  'GET /pos/menu/sales': { days: 30, items: [] },
  'GET /pos/menu/price-batches/last': { batch: null },
  'GET /pos/menu/branch-resets/last': { batch: null },
  'GET /pos/stations': { stations: [{ id: BAR, name: 'Bar', kind: 'BAR', archived: false }] },
  ...extra,
});

const editResult = (over: Record<string, unknown> = {}) => ({ scope: 'BUSINESS', branchId: null, selected: 2, changed: 2, unchanged: 0, fields: {}, ...over });
const resetResult = (over: Record<string, unknown> = {}) => ({
  selected: 2, unchangedItems: 0, items: 2, changed: 3, cells: 3, prices: 2, availability: 1,
  branches: [{ id: MODA, name: 'Moda', cells: 2 }, { id: BRANCH_ID, name: 'Kadıköy', cells: 1 }], batchId: null, ...over,
});

const bar = () => within(screen.getByRole('region', { name: 'Toplu işlemler' }));

async function selectAll(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Seç' }));
  await user.click(within(screen.getByRole('table', { name: 'Ürünler' })).getByRole('checkbox', { name: 'Görünen 2 ürünün tümünü seç' }));
}

async function choose(user: ReturnType<typeof userEvent.setup>, dialog: ReturnType<typeof within>, field: string, option: string) {
  await user.click(dialog.getByRole('combobox', { name: field }));
  await user.click(await screen.findByRole('option', { name: option }));
}

describe('seçili ürünleri topluca düzenleme', () => {
  it('tek şubede KDV oranı topluca değişir ya da ürünün oranına döner', async () => {
    const user = userEvent.setup();
    const result = editResult({ scope: 'BRANCH', branchId: MODA, changed: 1, unchanged: 1, fields: { branchTaxRateBp: 1 } });
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`POST ${EDIT}/preview`]: result, [`POST ${EDIT}`]: result }, menu({ branchTax: true })) });
    await selectAll(user);
    await user.click(bar().getByRole('button', { name: 'Düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: '2 ürünü düzenle' }));
    expect(dialog.queryByRole('combobox', { name: /KDV/ })).toBeNull();
    await choose(user, dialog, 'Kapsam', 'Yalnız Moda');
    await choose(user, dialog, 'Moda şubesinde KDV oranı', '%1');
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    expect(await dialog.findByText('Yalnız Moda şubesinde 1 ürün değişecek.')).toBeInTheDocument();
    expect(dialog.getByText('KDV oranı: 1 ürün')).toBeInTheDocument();
    expect(api.find('POST', `${EDIT}/preview`)[0].body).toEqual({ businessId: BUSINESS_ID, ids: [LATTE, FILTRE], branchId: MODA, set: { branchTaxRateBp: 100 } });
    await user.click(dialog.getByRole('button', { name: 'Geri' }));
    await choose(user, dialog, 'Moda şubesinde KDV oranı', 'Ürünün kendi oranı');
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    await waitFor(() => expect(api.find('POST', `${EDIT}/preview`)).toHaveLength(2));
    expect((api.find('POST', `${EDIT}/preview`)[1].body as { set: object }).set).toEqual({ branchTaxRateBp: null });
  });

  it('tek şubede yazıcı ve sorulan seçim grupları değişir; yalnız o şubenin yazıcıları listelenir', async () => {
    const user = userEvent.setup();
    const result = editResult({ scope: 'BRANCH', branchId: MODA, fields: { branchPrinterIds: 2, hideGroupIds: 1 } });
    const printers = [{ id: BAR, name: 'Moda bar', branchId: MODA, kind: 'PRINTER' }, { id: CAT, name: 'Kadıköy bar', branchId: BRANCH_ID, kind: 'PRINTER' }];
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`POST ${EDIT}/preview`]: result, [`POST ${EDIT}`]: result }, menu({ branchRouting: true, printers })) });
    await selectAll(user);
    await user.click(bar().getByRole('button', { name: 'Düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: '2 ürünü düzenle' }));
    await choose(user, dialog, 'Kapsam', 'Yalnız Moda');
    await user.click(dialog.getByRole('checkbox', { name: 'Moda şubesinde yazıcıları değiştir' }));
    await user.click(dialog.getByRole('combobox', { name: 'Yazıcılar' }));
    expect(screen.queryByRole('option', { name: 'Kadıköy bar' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Moda bar' }));
    await user.click(dialog.getByRole('combobox', { name: 'Sorulmayacak seçim grupları' }));
    await user.click(await screen.findByRole('option', { name: 'Boy' }));
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    expect(await dialog.findByText('Yazıcılar: 2 ürün')).toBeInTheDocument();
    expect(dialog.getByText('Sorulmayacak seçim grupları: 1 ürün')).toBeInTheDocument();
    expect(api.find('POST', `${EDIT}/preview`)[0].body).toEqual({ businessId: BUSINESS_ID, ids: [LATTE, FILTRE], branchId: MODA, set: { branchPrinterIds: [BAR], hideGroupIds: [BOY] } });
  });

  it('eski sunucuda ve yalnız şubesini yöneten kişide ortak seçim grupları sorulmaz', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes({}, menu({ branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: false }, { id: MODA, name: 'Moda', editable: true }] })) });
    await selectAll(user);
    await user.click(bar().getByRole('button', { name: 'Düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: '2 ürünü düzenle' }));
    await choose(user, dialog, 'Kapsam', 'Yalnız Moda');
    expect(dialog.queryByRole('checkbox', { name: /yazıcıları/ })).toBeNull();
    expect(dialog.queryByRole('combobox', { name: 'Sorulmayacak seçim grupları' })).toBeNull();
  });

  it('yalnız seçilen alanlar önce ön izlenir, sonra aynı sayıyla kaydedilir', async () => {
    const user = userEvent.setup();
    const fields = { active: 2, courseNo: 1, stationIds: 2, addGroupIds: 2 };
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({ [`POST ${EDIT}/preview`]: editResult({ fields }), [`POST ${EDIT}`]: editResult({ fields }) }),
    });
    await selectAll(user);
    await user.click(bar().getByRole('button', { name: 'Düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: '2 ürünü düzenle' }));
    expect(dialog.getByRole('combobox', { name: 'Kapsam' })).toHaveTextContent('Bütün şubeler');
    expect(dialog.getByRole('button', { name: 'Ön izle' })).toBeDisabled();
    await choose(user, dialog, 'Satış durumu', 'Satışa kapalı');
    await choose(user, dialog, 'Servis sırası', '2. servis');
    await user.click(dialog.getByRole('checkbox', { name: 'Hazırlandığı istasyonları değiştir' }));
    await user.click(dialog.getByRole('combobox', { name: 'İstasyonlar' }));
    await user.click(await screen.findByRole('option', { name: 'Bar' }));
    await user.click(dialog.getByRole('combobox', { name: 'Eklenecek seçim grupları' }));
    await user.click(await screen.findByRole('option', { name: 'Süt' }));
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    const body = { businessId: BUSINESS_ID, ids: [LATTE, FILTRE], set: { active: false, courseNo: 2, stationIds: [BAR], addGroupIds: [SUT] } };
    expect(await dialog.findByText('Bütün şubelerde 2 ürün değişecek.')).toBeInTheDocument();
    expect(dialog.getByText('Servis sırası: 1 ürün')).toBeInTheDocument();
    expect(api.find('POST', `${EDIT}/preview`)[0].body).toEqual(body);
    expect(api.find('POST', EDIT)).toHaveLength(0);
    await user.click(dialog.getByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(api.find('POST', EDIT)).toHaveLength(1));
    expect(api.find('POST', EDIT)[0].body).toEqual({ ...body, expected: 2 });
    expect(await screen.findByText('2 ürün güncellendi.')).toBeInTheDocument();
    expect(bar().getByRole('status')).toHaveTextContent('Ürün seçin');
  });

  it('kapsam tek şube olunca yalnız o şubedeki satış durumu değişir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`POST ${EDIT}/preview`]: editResult({ scope: 'BRANCH', branchId: MODA, fields: { available: 2 } }) }) });
    await selectAll(user);
    await user.click(bar().getByRole('button', { name: 'Düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: '2 ürünü düzenle' }));
    await choose(user, dialog, 'Kapsam', 'Yalnız Moda');
    expect(dialog.queryByRole('combobox', { name: 'Favori' })).toBeNull();
    await choose(user, dialog, 'Moda şubesinde satış durumu', 'Satışta');
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    expect(await dialog.findByText('Yalnız Moda şubesinde 2 ürün değişecek.')).toBeInTheDocument();
    expect(dialog.getByText('Bu şubede tek tek kapatılmış ürünler de satışa açılır.')).toBeInTheDocument();
    expect(api.find('POST', `${EDIT}/preview`)[0].body).toEqual({ businessId: BUSINESS_ID, ids: [LATTE, FILTRE], branchId: MODA, set: { available: true } });
  });

  it('katalog arada değiştiyse kaydetmez, sayıları yenileyip yeniden onay ister', async () => {
    const user = userEvent.setup();
    let previews = 0;
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        [`POST ${EDIT}/preview`]: () => editResult(previews++ ? { changed: 1, unchanged: 1, fields: { favorite: 1 } } : { fields: { favorite: 2 } }),
        [`POST ${EDIT}`]: (r: FakeRequest) => (r.body.expected === 2 ? reply(409, { statusCode: 409, code: 'POS_BULK_STALE', message: 'Katalog değişti.', expected: 2, changed: 1 }) : editResult({ changed: 1, unchanged: 1 })),
      }),
    });
    await selectAll(user);
    await user.click(bar().getByRole('button', { name: 'Düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: '2 ürünü düzenle' }));
    await choose(user, dialog, 'Favori', 'Favorilere ekle');
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    await user.click(await dialog.findByRole('button', { name: 'Uygula' }));
    expect(await dialog.findByText('Katalog bu arada değişti, hiçbir şey kaydedilmedi. Sayılar yenilendi; yeniden onaylayın.')).toBeInTheDocument();
    expect(await dialog.findByText('Bütün şubelerde 1 ürün değişecek.')).toBeInTheDocument();
    expect(dialog.getByText('1 ürün zaten böyle.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(api.find('POST', EDIT)).toHaveLength(2));
    expect(api.find('POST', EDIT)[1].body.expected).toBe(1);
  });

  it('kategoriyi tek şubede kapatma kategori kimliğiyle gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}&kategori=${CAT}`, { ...signedIn, routes: routes({ [`POST ${EDIT}/preview`]: editResult({ scope: 'BRANCH', branchId: MODA, fields: { available: 2 } }) }) });
    await user.click(await screen.findByRole('button', { name: 'Şubede aç ya da kapat' }));
    const dialog = within(await screen.findByRole('dialog', { name: '"Kahveler" kategorisini şubede aç ya da kapat' }));
    await choose(user, dialog, 'Şube', 'Moda');
    await choose(user, dialog, 'Moda şubesinde satış durumu', 'Satışa kapalı');
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    expect(await dialog.findByText('Kategoriye sonradan eklenen ürün bu şubede açık gelir.')).toBeInTheDocument();
    expect(api.find('POST', `${EDIT}/preview`)[0].body).toEqual({ businessId: BUSINESS_ID, categoryId: CAT, branchId: MODA, set: { available: false } });
  });

  it('şube yöneticisi yalnız kendi şubesinde kategoriyi açıp kapatır', async () => {
    const user = userEvent.setup();
    const m = menu({ canEditCatalog: false, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: false }, { id: MODA, name: 'Moda', editable: true }] });
    renderApp(`${PATH}&kategori=${CAT}`, { ...signedIn, routes: routes({}, m) });
    const header = within(await screen.findByRole('region', { name: 'Kahveler kategorisi' }));
    expect(header.queryByRole('button', { name: 'Düzenle' })).toBeNull();
    expect(header.queryByRole('button', { name: 'Yeni ürün' })).toBeNull();
    await user.click(header.getByRole('button', { name: 'Şubede aç ya da kapat' }));
    const dialog = within(await screen.findByRole('dialog', { name: '"Kahveler" kategorisini şubede aç ya da kapat' }));
    expect(dialog.getByRole('combobox', { name: 'Şube' })).toHaveTextContent('Moda');
  });

  it('ön izleme beklenirken alanlar kilitlidir; onaylanan iş ön izlenendir', async () => {
    const user = userEvent.setup();
    let release = (_: unknown) => {};
    const waiting = new Promise((r) => (release = r));
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`POST ${EDIT}/preview`]: () => waiting, [`POST ${EDIT}`]: editResult() }) });
    await selectAll(user);
    await user.click(bar().getByRole('button', { name: 'Düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: '2 ürünü düzenle' }));
    await choose(user, dialog, 'Kapsam', 'Yalnız Moda');
    await choose(user, dialog, 'Moda şubesinde satış durumu', 'Satışa kapalı');
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    const form = dialog.getByRole('group', { name: '2 ürünü düzenle', hidden: true });
    expect(form).toHaveAttribute('inert');
    release(editResult({ scope: 'BRANCH', branchId: MODA, fields: { available: 2 } }));
    expect(await dialog.findByText('Yalnız Moda şubesinde 2 ürün değişecek.')).toBeInTheDocument();
    expect(form).not.toHaveAttribute('inert');
    await user.click(dialog.getByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(api.find('POST', EDIT)).toHaveLength(1));
    expect(api.find('POST', EDIT)[0].body).toMatchObject({ branchId: MODA, set: { available: false } });
  });

  it('eski sunucuda (bulkMax yok) düzenleme ve merkeze döndürme görünmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}&kategori=${CAT}`, { ...signedIn, routes: routes({}, menu({ bulkMax: undefined })) });
    await selectAll(user);
    expect(bar().getByRole('button', { name: 'Taşı' })).toBeEnabled();
    expect(bar().queryByRole('button', { name: 'Düzenle' })).toBeNull();
    expect(bar().queryByRole('button', { name: 'Merkez fiyatına döndür' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Şubede aç ya da kapat' })).toBeNull();
    expect(api.find('GET', '/pos/menu/branch-resets/last')).toHaveLength(0);
  });
});

describe('şube farklarını merkeze döndürme', () => {
  it('ön izleme şubeleri sayar; kayıt aynı sayıyla gider ve sonuç yazılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`POST ${RESET}/preview`]: resetResult(), [`POST ${RESET}`]: resetResult({ batchId: 'b1' }) }) });
    await selectAll(user);
    await user.click(bar().getByRole('button', { name: 'Merkez fiyatına döndür' }));
    const dialog = within(await screen.findByRole('dialog', { name: '2 ürünü merkeze döndür' }));
    await user.type(dialog.getByRole('textbox', { name: 'Neden' }), 'Merkez fiyatı');
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    expect(await dialog.findByText('2 şube fiyatı ve 1 satış durumu merkeze döner.')).toBeInTheDocument();
    expect(dialog.getByText('Moda: 2 kayıt')).toBeInTheDocument();
    expect(dialog.getByText('Fiyat versiyonu kullanıyor olsanız da değişiklik hemen geçerli olur.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(api.find('POST', RESET)).toHaveLength(1));
    expect(api.find('POST', RESET)[0].body).toEqual({ businessId: BUSINESS_ID, ids: [LATTE, FILTRE], branchIds: [BRANCH_ID, MODA], parts: ['PRICE', 'AVAILABLE'], reason: 'Merkez fiyatı', expected: 3 });
    expect(await screen.findByText('2 şube fiyatı ve 1 satış durumu merkeze döndü.')).toBeInTheDocument();
  });

  it('şubeye özel KDV oranı kapalı gelir ve korunduğu yazılır; seçilirse o da döner', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`POST ${RESET}/preview`]: resetResult({ taxesKept: 4 }), [`POST ${RESET}`]: resetResult({ batchId: 'b1', taxes: 4 }) }, menu({ branchTaxReset: true })) });
    await selectAll(user);
    await user.click(bar().getByRole('button', { name: 'Merkez fiyatına döndür' }));
    const dialog = within(await screen.findByRole('dialog', { name: '2 ürünü merkeze döndür' }));
    expect(dialog.getByRole('checkbox', { name: 'Şubeye özel KDV oranı' })).not.toBeChecked();
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    expect(await dialog.findByText('4 kayıtta şubeye özel KDV oranı var; seçmediğiniz için değişmez.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Geri' }));
    await user.click(dialog.getByRole('checkbox', { name: 'Şubeye özel KDV oranı' }));
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    await user.click(await dialog.findByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(api.find('POST', RESET)).toHaveLength(1));
    expect(api.find('POST', RESET)[0].body.parts).toEqual(['PRICE', 'AVAILABLE', 'TAX']);
    expect(await screen.findByText('2 şube fiyatı ve 1 satış durumu merkeze döndü. KDV oranı: 4.')).toBeInTheDocument();
  });

  it('yalnız yetkili olunan şubeler seçilebilir, şubesiz ya da bölümsüz ön izleme kapalıdır', async () => {
    const user = userEvent.setup();
    const m = menu({ branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: false }, { id: MODA, name: 'Moda', editable: true }] });
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`POST ${RESET}/preview`]: resetResult({ prices: 0, availability: 1, changed: 1, branches: [{ id: MODA, name: 'Moda', cells: 1 }] }) }, m) });
    await selectAll(user);
    await user.click(bar().getByRole('button', { name: 'Merkez fiyatına döndür' }));
    const dialog = within(await screen.findByRole('dialog', { name: '2 ürünü merkeze döndür' }));
    expect(dialog.queryByRole('checkbox', { name: 'Kadıköy' })).toBeNull();
    await user.click(dialog.getByRole('checkbox', { name: 'Moda' }));
    expect(dialog.getByRole('button', { name: 'Ön izle' })).toBeDisabled();
    await user.click(dialog.getByRole('checkbox', { name: 'Moda' }));
    await user.click(dialog.getByRole('checkbox', { name: 'Şube fiyatları' }));
    await user.click(dialog.getByRole('button', { name: 'Ön izle' }));
    await waitFor(() => expect(api.find('POST', `${RESET}/preview`)).toHaveLength(1));
    expect(api.find('POST', `${RESET}/preview`)[0].body).toEqual({ businessId: BUSINESS_ID, ids: [LATTE, FILTRE], branchIds: [MODA], parts: ['AVAILABLE'] });
  });

  it('son dönüş onayla geri alınır; dokunulmayan ürünler adlarıyla yazılır', async () => {
    const user = userEvent.setup();
    const batch = { id: 'b1', reason: 'Merkez fiyatı', createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-28T09:00:00.000Z', items: 2, cells: 3, prices: 2, availability: 1, branchIds: [MODA] };
    const { api } = renderApp(`${PATH}&gorunum=subeler`, {
      ...signedIn,
      routes: routes({ 'GET /pos/menu/branch-resets/last': { batch }, 'POST /pos/menu/branch-resets/b1/undo': { prices: 1, availability: 1, skipped: ['Latte'] } }),
    });
    await user.click(await screen.findByRole('button', { name: 'Son merkeze döndürmeyi geri al' }));
    const confirm = within(await screen.findByRole('dialog', { name: 'Merkeze döndürmeyi geri al' }));
    await user.click(confirm.getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/branch-resets/b1/undo')).toHaveLength(1));
    expect(await screen.findByText(/1 şube fiyatı ve 1 satış durumu geri geldi\./)).toBeInTheDocument();
    expect(screen.getByText(/Sonradan değiştiği için dokunulmayan ürünler: Latte/)).toBeInTheDocument();
  });

  it.each([['doğrudan', false], ['arada kayıt yokken', true]])('onay penceresi açıkken son dönüş değişirse eski onay yenisini geri alamaz (%s)', async (_ad, bosluk) => {
    const user = userEvent.setup();
    const b1 = { id: 'b1', reason: null, createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-28T09:00:00.000Z', items: 2, cells: 3, prices: 2, availability: 1, branchIds: [MODA] };
    let batch: typeof b1 | null = b1;
    const { api } = renderApp(`${PATH}&gorunum=subeler`, { ...signedIn, routes: routes({ 'GET /pos/menu/branch-resets/last': () => ({ batch }) }) });
    const refresh = () => act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true); });
    await user.click(await screen.findByRole('button', { name: 'Son merkeze döndürmeyi geri al' }));
    await screen.findByRole('dialog', { name: 'Merkeze döndürmeyi geri al' });
    if (bosluk) {
      batch = null;
      await refresh();
      await waitFor(() => expect(screen.queryByText(/Ayşe Yılmaz/)).toBeNull());
    }
    batch = { ...b1, id: 'b2', createdByName: 'Yeni kullanıcı' };
    await refresh();
    await screen.findByText(/Yeni kullanıcı/);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.find('POST', '/pos/menu/branch-resets/b2/undo')).toHaveLength(0);
  });
});

describe('yakın zamanda zam görmüş ürün uyarısı', () => {
  const recent = { recentDays: 7, recentIncreases: [{ itemId: LATTE, name: 'Latte', branchId: null, oldPrice: 8000, newPrice: 8500, changedAt: '2026-12-24T09:00:00.000Z', changedByName: 'Ayşe Yılmaz' }] };

  async function raise(user: ReturnType<typeof userEvent.setup>) {
    const price = await screen.findByRole('textbox', { name: 'Latte: fiyat' });
    await user.clear(price);
    await user.type(price, '95');
    await user.click(screen.getByRole('button', { name: /^Kaydet/ }));
    return within(await screen.findByRole('dialog', { name: 'Değişiklikleri kaydet' }));
  }

  it('toplu fiyatta eski ve yeni fiyatıyla uyarır, kaydı engellemez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}&gorunum=toplu`, {
      ...signedIn,
      routes: routes({ 'POST /pos/menu/items/bulk/preview': { updated: 1, scheduled: 0, unchanged: 0, batchId: null, ...recent }, 'PUT /pos/menu/items/bulk': { updated: 1, scheduled: 0, unchanged: 0 } }),
    });
    const dialog = await raise(user);
    expect(await dialog.findByText('1 ürünün fiyatı son 7 günde zaten arttı.')).toBeInTheDocument();
    expect(dialog.getByText(/Latte: ₺80,00 → ₺85,00/)).toHaveTextContent('Ayşe Yılmaz');
    expect(api.find('POST', '/pos/menu/items/bulk/preview')[0].body).toEqual({ businessId: BUSINESS_ID, items: [{ id: LATTE, price: 9500 }] });
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/menu/items/bulk')).toHaveLength(1));
  });

  it('denetim yapılamazsa söyler, kayıt yine açıktır; eski sunucuya hiç sorulmaz', async () => {
    const user = userEvent.setup();
    const first = renderApp(`${PATH}&gorunum=toplu`, { ...signedIn, routes: routes({ 'POST /pos/menu/items/bulk/preview': () => reply(500, { message: 'olmadı' }) }) });
    const dialog = await raise(user);
    expect(await dialog.findByText('Yakın tarihli zamlar denetlenemedi; kaydedebilirsiniz.')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Kaydet' })).toBeEnabled();
    first.unmount();
    const { api } = renderApp(`${PATH}&gorunum=toplu`, { ...signedIn, routes: routes({}, menu({ bulkMax: undefined })) });
    await raise(user);
    expect(api.find('POST', '/pos/menu/items/bulk/preview')).toHaveLength(0);
  });

  it('Excel ön izlemesinde şubenin kendi zammı şube adıyla yazılır', async () => {
    const user = userEvent.setup();
    const preview = {
      summary: { changes: 1, same: 0, errors: 0, notFound: 0 },
      rows: [{ row: 2, status: 'change', itemId: LATTE, name: 'Latte', oldPrice: 8500, newPrice: 9500, oldTaxRateBp: 1000, newTaxRateBp: 1000, message: null }],
      recentDays: 7,
      recentIncreases: [{ ...recent.recentIncreases[0], branchId: MODA }],
    };
    renderApp(PATH, { ...signedIn, routes: routes({ 'POST /pos/menu/price-import': preview }) });
    await user.click(await screen.findByRole('button', { name: 'Excel ile fiyat' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Excel ile fiyat' }));
    fireEvent.change(dialog.getByLabelText('Fiyat dosyası'), { target: { files: [new File([`Kimlik;Ürün;Fiyat (TL)\n${LATTE};Latte;95`], 'f.csv', { type: 'text/csv' })] } });
    await user.click(await dialog.findByRole('button', { name: 'Devam et' }));
    expect(await dialog.findByText(/Latte \(Moda\): ₺80,00 → ₺85,00/)).toBeInTheDocument();
  });
});

describe('seçim gruplarını topluca düzenleme', () => {
  const OPTIONS = `/panel/satis-ekrani/secenekler?isletme=${BUSINESS_ID}`;
  const groupRoutes = (extra: Record<string, unknown> = {}, bulkMax: number | undefined = 200) =>
    routes({ 'GET /pos/option-groups': { bulkMax, groups: [{ ...group(SUT, 'Süt'), items: [{ id: LATTE, name: 'Latte' }] }, group(BOY, 'Boy')] }, ...extra });

  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Seç' }));
    await user.click(screen.getByRole('checkbox', { name: 'Süt grubunu seç' }));
    await user.click(screen.getByRole('checkbox', { name: 'Boy grubunu seç' }));
    await user.click(within(screen.getByRole('region', { name: 'Toplu işlemler' })).getByRole('button', { name: 'Düzenle' }));
    return within(await screen.findByRole('dialog', { name: '2 seçim grubunu düzenle' }));
  }

  it('yalnız değiştirilen alanlar ve ada göre sıra gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(OPTIONS, { ...signedIn, routes: groupRoutes({ 'POST /pos/option-groups/bulk': { selected: 2, changed: 2, unchanged: 0, moved: 2 } }) });
    const dialog = await openDialog(user);
    expect(dialog.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await choose(user, dialog, 'En çok seçim', 'Sınırsız');
    await choose(user, dialog, 'Satış ekranında', 'Geçici kapat');
    await user.click(dialog.getByRole('checkbox', { name: 'Seçilenleri ada göre sırala' }));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/pos/option-groups/bulk')).toHaveLength(1));
    expect(api.find('POST', '/pos/option-groups/bulk')[0].body).toEqual({ businessId: BUSINESS_ID, ids: [BOY, SUT], reorder: true, set: { maxSelect: null, paused: true } });
    expect(await screen.findByText('2 seçim grubu güncellendi, 2 grubun sırası değişti.')).toBeInTheDocument();
  });

  it('arşivlemeden önce kaç ürünün etkileneceğini söyler; engelleyen grubun adı hatada görünür', async () => {
    const user = userEvent.setup();
    renderApp(OPTIONS, { ...signedIn, routes: groupRoutes({ 'POST /pos/option-groups/bulk': () => reply(400, { statusCode: 400, code: 'POS_OPTIONS_INVALID', message: 'En az seçim en çok seçimden büyük olamaz.', groupId: BOY, groupName: 'Boy' }) }) });
    const dialog = await openDialog(user);
    await choose(user, dialog, 'Arşiv', 'Arşivle');
    expect(dialog.getByText('Bu gruplar 1 üründe kullanılıyor; arşivlenince satış ekranında sorulmaz.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(await dialog.findByText('"Boy" grubu uygun değil, hiçbir grup değişmedi.')).toBeInTheDocument();
    expect(dialog.getByText('En az seçim en çok seçimden büyük olamaz.')).toBeInTheDocument();
  });

  it('eski sunucuda seçim kipi görünmez', async () => {
    renderApp(OPTIONS, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('link', { name: 'Süt grubunun ayrıntısı' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Seç' })).toBeNull();
  });
});

describe('stok seçeneğini ürünlerden kaldırma', () => {
  const OPTIONS = `/panel/satis-ekrani/secenekler?isletme=${BUSINESS_ID}`;
  const lookup = {
    items: [{ id: 'st-c', name: 'Cheddar', unitId: 'u-g', displayUnitId: 'u-g', family: 'MASS', categoryName: null, lastPrice: null }],
    units: [{ id: 'u-g', name: 'Gram', abbreviation: 'g', family: 'MASS', factor: 1 }],
  };
  const extras = { ...group(SUT, 'Ekstralar'), options: [{ id: 'o1', name: 'Cheddar', priceDelta: 1500, isDefault: false, active: true }], items: [{ id: LATTE, name: 'Latte' }] };
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Stok kartından ekle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Stok kartından seçenek ekle' }));
    await user.click(await dialog.findByLabelText(/Stok kartı/));
    await user.click(await screen.findByRole('option', { name: /Cheddar/ }));
    return dialog;
  };

  it('stok kartı değişince ilk kartın adı, miktarı, fiyatı ve ürün seçimleri taşınmaz', async () => {
    const user = userEvent.setup();
    const cards = { ...lookup, items: [...lookup.items, { ...lookup.items[0], id: 'st-z', name: 'Zeytin' }] };
    renderApp(OPTIONS, {
      ...signedIn,
      routes: routes({ 'GET /pos/option-groups': { groups: [extras], bulkMax: 200 }, 'GET /stock/products/lookup': cards }),
    });
    const dialog = await open(user);
    fireEvent.change(dialog.getByLabelText(/^Seçenek adı/), { target: { value: 'Cheddar' } });
    fireEvent.change(dialog.getByLabelText(/^Miktar/), { target: { value: '12' } });
    fireEvent.change(dialog.getByLabelText(/^Ek fiyat/), { target: { value: '30' } });
    await user.click(dialog.getByLabelText(/^Ürünler/));
    await user.click(await screen.findByRole('option', { name: 'Filtre kahve' }));
    await user.keyboard('{Escape}');
    await user.click(dialog.getByLabelText('Kaldırılacak ürünler'));
    await user.click(await screen.findByRole('option', { name: 'Latte' }));
    await user.keyboard('{Escape}');
    await user.click(dialog.getByRole('checkbox', { name: /₺15,00 → ₺30,00/ }));
    await user.click(dialog.getByLabelText(/Stok kartı/));
    await user.click(await screen.findByRole('option', { name: /Zeytin/ }));
    expect(dialog.getByLabelText(/Stok kartı/)).toHaveValue('Zeytin');
    expect(dialog.getByLabelText(/^Ek fiyat/)).toHaveValue('');
    expect(dialog.getByLabelText(/^Miktar/)).toHaveValue('');
    expect(dialog.getByLabelText(/^Seçenek adı/)).toHaveValue('');
    expect(dialog.queryByText('Filtre kahve')).toBeNull();
    expect(dialog.queryByText('Latte')).toBeNull();
    expect(dialog.queryByRole('checkbox')).toBeNull();
  });

  it.each(['', '0', '19,75'])('stok ek fiyatı boşsa korunur, değişecekse önce onaylanır (%s)', async price => {
    const user = userEvent.setup();
    const path = '/pos/option-groups/from-stock';
    const { api } = renderApp(OPTIONS, {
      ...signedIn,
      routes: routes({ 'GET /pos/option-groups': { groups: [extras] }, 'GET /stock/products/lookup': lookup,
        [`POST ${path}`]: reply(201, { groupId: SUT, optionId: 'o1', saleKey: 'k', items: 1, linked: 1, recipesCreated: 0 }) }),
    });
    const dialog = await open(user);
    expect(dialog.getByText(/₺15,00.*korunur/)).toBeVisible();
    await user.type(dialog.getByLabelText(/^Miktar/), '2');
    await user.click(dialog.getByLabelText(/^Ürünler/));
    await user.click(await screen.findByRole('option', { name: 'Filtre kahve' }));
    await user.keyboard('{Escape}');
    const submit = dialog.getByRole('button', { name: 'Ekle' });
    if (price) {
      const input = dialog.getByLabelText(/^Ek fiyat/);
      fireEvent.change(input, { target: { value: '1' } });
      await user.click(dialog.getByRole('checkbox', { name: /₺15,00 → ₺1,00/ }));
      fireEvent.change(input, { target: { value: price } });
      const confirm = dialog.getByRole('checkbox', { name: price === '0' ? /₺15,00 → ₺0,00/ : /₺15,00 → ₺19,75/ });
      expect(confirm).not.toBeChecked();
      fireEvent.submit(submit.closest('form')!);
      expect(api.find('POST', path)).toHaveLength(0);
      await user.click(confirm);
    }
    await user.click(submit);
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
    const body = api.find('POST', path)[0].body;
    if (!price) expect(body).not.toHaveProperty('priceDelta');
    else expect(body).toHaveProperty('priceDelta', price === '0' ? 0 : 1975);
  });

  it('yalnız kaldırmada miktar istemez; grubun ürünleri arasından seçilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(OPTIONS, {
      ...signedIn,
      routes: routes({ 'GET /pos/option-groups': { bulkMax: 200, groups: [extras] }, 'GET /stock/products/lookup': lookup, 'POST /pos/option-groups/from-stock': reply(201, { groupId: SUT, optionId: 'o1', saleKey: 'k', items: 0, linked: 0, recipesCreated: 0, added: 0, removed: 1 }) }),
    });
    const dialog = await open(user);
    fireEvent.change(dialog.getByLabelText(/^Ek fiyat/), { target: { value: '3' } });
    await user.click(dialog.getByLabelText('Kaldırılacak ürünler'));
    expect(screen.queryByRole('option', { name: 'Filtre kahve' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Latte' }));
    await user.keyboard('{Escape}');
    await user.click(dialog.getByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(api.find('POST', '/pos/option-groups/from-stock')).toHaveLength(1));
    expect(api.find('POST', '/pos/option-groups/from-stock')[0].body).not.toHaveProperty('priceDelta');
    expect(api.find('POST', '/pos/option-groups/from-stock')[0].body).toMatchObject({ groupName: 'Ekstralar', itemIds: [], removeItemIds: [LATTE] });
    expect(await dialog.findByText('"Cheddar" 1 üründen kaldırıldı.')).toBeInTheDocument();
  });

  it('eski sunucuda ya da grupta o seçenek yokken kaldırma alanı görünmez', async () => {
    const user = userEvent.setup();
    const first = renderApp(OPTIONS, { ...signedIn, routes: routes({ 'GET /pos/option-groups': { groups: [extras] }, 'GET /stock/products/lookup': lookup }) });
    expect((await open(user)).queryByLabelText('Kaldırılacak ürünler')).toBeNull();
    first.unmount();
    renderApp(OPTIONS, { ...signedIn, routes: routes({ 'GET /pos/option-groups': { bulkMax: 200, groups: [{ ...extras, options: [] }] }, 'GET /stock/products/lookup': lookup }) });
    expect((await open(user)).queryByLabelText('Kaldırılacak ürünler')).toBeNull();
  });
});

describe('terazi dosyası', () => {
  const kg = () => menu({ items: [item({ saleUnit: 'KG', name: 'Beyaz peynir' })] });
  const list = {
    branchId: BRANCH_ID, branchName: 'Kadıköy', prefix: '27',
    items: [{ itemId: LATTE, code: '00012', name: 'Beyaz peynir', pricePerKg: 45_000 }],
    skipped: [{ itemId: FILTRE, name: 'Lor', reason: 'CODE_TAKEN', takenBy: 'Beyaz peynir' }, { itemId: MODA, name: 'Zeytin', reason: 'NO_CODE', takenBy: null }],
  };

  it('dosyaya girecek ve giremeyen ürünleri gösterir; seçilen şube ve önekle indirir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/menu/scale-export': list }, kg()) });
    await user.click(await screen.findByRole('button', { name: 'Terazi dosyası' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Terazi dosyası' }));
    expect(await dialog.findByText('1 ürün dosyaya girer.')).toBeInTheDocument();
    expect(dialog.getByRole('row', { name: '00012 Beyaz peynir ₺450,00' })).toBeInTheDocument();
    expect(dialog.getByText('2 ürün dosyaya giremiyor')).toBeInTheDocument();
    expect(dialog.getByText('Lor: kodu kasada "Beyaz peynir" ürününü buluyor.')).toBeInTheDocument();
    expect(dialog.getByText('Zeytin: 1-5 haneli sayısal kısa kodu yok.')).toBeInTheDocument();
    await choose(user, dialog, 'Şube', 'Moda');
    await choose(user, dialog, 'Terazi etiketi', '28 · tutar');
    expect(dialog.getByText('Tutar basan etikete en çok 999,99 TL sığar.')).toBeInTheDocument();
    await waitFor(() => expect(api.find('GET', '/pos/menu/scale-export').at(-1)!.query.get('prefix')).toBe('28'));
    await user.click(await dialog.findByRole('button', { name: 'CSV indir' }));
    await waitFor(() => expect(api.find('GET', '/pos/menu/scale-export').at(-1)!.query.get('format')).toBe('csv'));
    const q = api.find('GET', '/pos/menu/scale-export').at(-1)!.query;
    expect([q.get('branchId'), q.get('prefix')]).toEqual([MODA, '28']);
  });

  it('dosyayı kendi e-postasına gönderir; e-posta kapalıysa düğme çıkmaz', async () => {
    const user = userEvent.setup();
    const mail = { ...list, currency: 'EUR', mailTo: 'sahip@example.com' };
    const first = renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/menu/scale-export': mail, 'POST /pos/menu/scale-export/mail': { to: 'sahip@example.com', items: 1 } }, kg()) });
    await user.click(await screen.findByRole('button', { name: 'Terazi dosyası' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Terazi dosyası' }));
    expect(await dialog.findByRole('row', { name: '00012 Beyaz peynir €450,00' })).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'E-postama gönder' }));
    expect(await dialog.findByText('Dosya sahip@example.com adresine gönderildi.')).toBeInTheDocument();
    expect(first.api.find('POST', '/pos/menu/scale-export/mail').at(-1)!.body).toEqual({ branchId: BRANCH_ID, prefix: '27', format: 'csv' });
    // Başka dosya seçilince eski sonuç kalmaz.
    await choose(user, dialog, 'Terazi etiketi', '28 · tutar');
    expect(dialog.queryByText(/adresine gönderildi/)).toBeNull();
    expect(dialog.getByText('Tutar basan etikete en çok 999,99 EUR sığar.')).toBeInTheDocument();
    first.unmount();
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/menu/scale-export': { ...mail, mailTo: null } }, kg()) });
    await user.click(await screen.findByRole('button', { name: 'Terazi dosyası' }));
    expect(await screen.findByText('1 ürün dosyaya girer.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'E-postama gönder' })).toBeNull();
  });

  it('kilogramla satılan ürün ya da sunucu desteği yoksa düğme görünmez', async () => {
    const first = renderApp(PATH, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('button', { name: 'Seç' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Terazi dosyası' })).toBeNull();
    first.unmount();
    renderApp(PATH, { ...signedIn, routes: routes({}, { ...kg(), bulkMax: undefined }) });
    expect(await screen.findByRole('button', { name: 'Seç' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Terazi dosyası' })).toBeNull();
  });
});
