/** Seçenekte ürüne göre sınır, şube fiyatı, ayrı KDV ve boy çarpanı (docs/sozlesme/secenek-sinir-fiyat-boy.md). */
import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuItem as PosMenuItem, OptionGroupAdmin } from '../../../lib/pos';
import { limitDrafts, limitList, limitProblem } from '../../../lib/posPanel';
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
const PAGE = '/panel/satis-ekrani/secenekler';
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

describe('ürüne göre seçim sınırı', () => {
  it('yardımcılar: boş taraf grubun sınırıdır; hatalı sınır söylenir', () => {
    const g = { minSelect: 1, maxSelect: 3 };
    expect(limitDrafts({ a: { minSelect: 0, maxSelect: null } })).toEqual({ a: { min: '0', max: '' } });
    expect(limitList(['a', 'b'], { a: { min: '', max: '2' }, b: { min: ' ', max: '' }, c: { min: '1', max: '' } })).toEqual([{ groupId: 'a', minSelect: null, maxSelect: 2 }]);
    expect(limitProblem(g, { min: '', max: '2' }, 50)).toBeNull();
    expect(limitProblem(g, { min: '4', max: '' }, 50)).toBe('En az seçim en çok seçimden büyük olamaz.');
    expect(limitProblem(g, { min: '', max: '0' }, 50)).toBe('En az 0 ile 50, en çok 1 ile 50 arasında bir sayı olmalı.');
    expect(limitProblem(g, { min: '', max: '51' }, 50)).toBe('En az 0 ile 50, en çok 1 ile 50 arasında bir sayı olmalı.');
  });

  it('ürün penceresinde yazılan sınır tam listeyle gider; boy grubunda sınır sorulmaz', async () => {
    const user = userEvent.setup();
    const put = `/pos/menu/items/${LATTE}/option-groups`;
    const { api } = renderApp(CATALOG, { ...signedIn, routes: routes({ [`PATCH /pos/menu/items/${LATTE}`]: item(), [`PUT ${put}`]: { itemId: LATTE, groupIds: [] } }) });
    const dialog = await openItem(user);
    const card = within(await dialog.findByRole('listitem', { name: 'Yanında' }));
    expect(within(dialog.getByRole('listitem', { name: 'Porsiyon' })).queryByRole('button', { name: /seçim sınırı/ })).toBeNull();
    await user.click(card.getByRole('button', { name: 'Yanında: bu üründe seçim sınırı' }));
    await user.type(card.getByRole('textbox', { name: 'Yanında: bu üründe en az' }), '3');
    await user.type(card.getByRole('textbox', { name: 'Yanında: bu üründe en çok' }), '2');
    expect(card.getByRole('alert')).toHaveTextContent('En az seçim en çok seçimden büyük olamaz.');
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(api.find('PUT', put)).toHaveLength(0);
    await user.clear(card.getByRole('textbox', { name: 'Yanında: bu üründe en az' }));
    await user.type(card.getByRole('textbox', { name: 'Yanında: bu üründe en az' }), '1');
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', put)).toHaveLength(1));
    expect(api.find('PUT', put)[0].body).toEqual({ groupIds: [BOY, SOS], conditions: [], limits: [{ groupId: SOS, minSelect: 1, maxSelect: 2 }] });
  });

  it('kayıtlı sınır görünür, silinince grubun sınırına döner', async () => {
    const user = userEvent.setup();
    const put = `/pos/menu/items/${LATTE}/option-groups`;
    const m = menu({ items: [item({ optionGroupLimits: { [SOS]: { minSelect: 1, maxSelect: 1 } } })] });
    const { api } = renderApp(CATALOG, { ...signedIn, routes: routes({ [`PATCH /pos/menu/items/${LATTE}`]: item(), [`PUT ${put}`]: { itemId: LATTE, groupIds: [] } }, m) });
    const dialog = await openItem(user);
    const card = within(await dialog.findByRole('listitem', { name: 'Yanında' }));
    expect(card.getByText('Bu üründe ayrı sınır')).toBeInTheDocument();
    await user.clear(card.getByRole('textbox', { name: 'Yanında: bu üründe en az' }));
    await user.clear(card.getByRole('textbox', { name: 'Yanında: bu üründe en çok' }));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', put)).toHaveLength(1));
    expect(api.find('PUT', put)[0].body).toMatchObject({ limits: [] });
  });

  it('sunucu eskiyse sınır düğmesi yok', async () => {
    const user = userEvent.setup();
    renderApp(CATALOG, { ...signedIn, routes: routes({ 'GET /pos/option-groups': { groups: groups() } }) });
    const dialog = await openItem(user);
    await dialog.findByRole('listitem', { name: 'Yanında' });
    expect(dialog.queryByRole('button', { name: /seçim sınırı/ })).toBeNull();
  });
});

describe('seçeneğin şube fiyatı', () => {
  const put = `/pos/option-groups/${SOS}/branches/${MODA}/prices`;

  it('yalnız değişen seçenek gider; boş kutu merkez fiyatına döndürür, 0 ücretsizdir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}/${SOS}`, { ...signedIn, routes: routes({ [`PUT ${put}`]: { groupId: SOS, branchId: MODA, changed: 2, prices: [{ optionId: KETCAP, priceDelta: 0 }] } }) });
    const box = within(await screen.findByRole('region', { name: 'Yanında: şube fiyatları' }));
    await user.click(await box.findByRole('combobox', { name: 'Şube' }));
    await user.click(await screen.findByRole('option', { name: 'Moda (1 ayrı fiyat)' }));
    expect(box.getByRole('textbox', { name: 'Şarap: Moda fiyatı' })).toHaveValue('150');
    expect(box.getByRole('button', { name: 'Şube fiyatlarını kaydet' })).toBeDisabled();
    await user.clear(box.getByRole('textbox', { name: 'Şarap: Moda fiyatı' }));
    await user.type(box.getByRole('textbox', { name: 'Ketçap: Moda fiyatı' }), '-5');
    expect(box.getByText('Eksi fiyat yalnız porsiyonda girilir (ör. küçük boy).')).toBeInTheDocument();
    expect(box.getByRole('button', { name: 'Şube fiyatlarını kaydet' })).toBeDisabled();
    await user.clear(box.getByRole('textbox', { name: 'Ketçap: Moda fiyatı' }));
    await user.type(box.getByRole('textbox', { name: 'Ketçap: Moda fiyatı' }), '0');
    await user.click(box.getByRole('button', { name: 'Şube fiyatlarını kaydet' }));
    await waitFor(() => expect(api.find('PUT', put)).toHaveLength(1));
    expect(api.find('PUT', put)[0].body).toEqual({ prices: [{ optionId: KETCAP, priceDelta: 0 }, { optionId: SARAP, priceDelta: null }] });
    expect(await box.findByText('Moda şubesinin fiyatları kaydedildi.')).toBeInTheDocument();
  });

  it('yazarken şube yetkisi değişirse taslak başka şubeye geçmez; hiç şube kalmazsa kayıt yoktur', async () => {
    const user = userEvent.setup();
    let now = prices();
    renderApp(`${PAGE}/${SOS}`, { ...signedIn, routes: routes({ [`GET /pos/option-groups/${SOS}/branch-prices`]: () => now }) });
    const box = within(await screen.findByRole('region', { name: 'Yanında: şube fiyatları' }));
    const refresh = () => act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true); });
    await user.type(await box.findByRole('textbox', { name: 'Ketçap: Kadıköy fiyatı' }), '45');
    now = prices({ branches: [{ id: MODA, name: 'Moda' }] });
    await refresh();
    expect(await box.findByRole('textbox', { name: 'Ketçap: Moda fiyatı' })).toHaveValue('');
    expect(box.getByRole('button', { name: 'Şube fiyatlarını kaydet' })).toBeDisabled();
    expect(box.getByText('Seçtiğiniz şube artık listede yok. Kaydedilmemiş fiyatlar silindi.')).toBeVisible();
    await user.type(box.getByRole('textbox', { name: 'Ketçap: Moda fiyatı' }), '45');
    now = prices({ branches: [] });
    await refresh();
    expect(await box.findByText('Fiyatını değiştirebileceğiniz şube yok.')).toBeVisible();
    expect(box.queryByRole('button', { name: 'Şube fiyatlarını kaydet' })).toBeNull();
  });

  it('işletme yetkisi olmayan şube müdürü seçenekler sayfasında kendi fiyatını yazar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, {
      ...signedIn,
      routes: routes(
        { [`GET /pos/option-groups/${BOY}/branch-prices`]: prices({ groupId: BOY, name: 'Porsiyon', kind: 'PORTION', branches: [{ id: MODA, name: 'Moda' }], options: [{ id: TEK, name: 'Tek', priceDelta: 0, branchPrices: [] }] }), [`PUT /pos/option-groups/${BOY}/branches/${MODA}/prices`]: { groupId: BOY, branchId: MODA, changed: 1, prices: [] } },
        menu({ canEditCatalog: false }),
      ),
    });
    const box = within(await screen.findByRole('region', { name: 'Porsiyon: şube fiyatları' }));
    await user.type(await box.findByRole('textbox', { name: 'Tek: Moda fiyatı' }), '-5');
    await user.click(box.getByRole('button', { name: 'Şube fiyatlarını kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/option-groups/${BOY}/branches/${MODA}/prices`)[0]?.body).toEqual({ prices: [{ optionId: TEK, priceDelta: -500 }] }));
    expect(api.find('GET', '/pos/option-groups')).toHaveLength(0);
  });
});

describe('seçenekte KDV ve boy çarpanı', () => {
  const edit = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(await screen.findByRole('button', { name: `${name} grubunu düzenle` }));
    return within(await screen.findByRole('dialog', { name: 'Seçim grubunu düzenle' }));
  };

  it('seçeneğe KDV grubundaki oran verilir; şubede ayrı fiyatı olan seçenek işaretlenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ [`PATCH /pos/option-groups/${SOS}`]: { id: SOS } }) });
    const dialog = await edit(user, 'Yanında');
    const row = within(dialog.getByRole('listitem', { name: 'Şarap' }));
    expect(row.getByText('Ayrı fiyatı olan şube: Moda')).toBeInTheDocument();
    expect(row.queryByRole('textbox', { name: 'Şarap: çarpan' })).toBeNull();
    await user.click(row.getByRole('combobox', { name: 'KDV' }));
    await user.click(await screen.findByRole('option', { name: '%1' }));
    expect(row.getByText('Bu oranın KDV grubu yok; grup açılmadan yazar kasaya gönderilemez.')).toBeInTheDocument();
    await user.click(row.getByRole('combobox', { name: 'KDV' }));
    await user.click(await screen.findByRole('option', { name: '%20 (Alkol)' }));
    expect(row.queryByText(/KDV grubu yok/)).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/option-groups/${SOS}`)).toHaveLength(1));
    const { options } = api.find('PATCH', `/pos/option-groups/${SOS}`)[0].body as { options: Record<string, unknown>[] };
    expect(options.map((o) => o.taxRateBp)).toEqual([null, 2000]);
    expect(options.every((o) => !('multiplier' in o))).toBe(true);
  });

  it('seçeneğin hesap ve mutfak fişinde yazılması ayrı kapatılır; ücretli seçenek hesapta hep yazılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ [`PATCH /pos/option-groups/${SOS}`]: group({}) }) });
    const dialog = await edit(user, 'Yanında');
    const box = (o: string, slip: string) => dialog.getByRole('checkbox', { name: `${o}: ${slip} fişinde yaz` });
    expect(box('Ketçap', 'hesap')).toBeChecked();
    expect(box('Şarap', 'hesap')).toBeChecked();
    expect(box('Şarap', 'hesap')).toBeDisabled();
    await user.click(box('Ketçap', 'hesap'));
    await user.click(box('Şarap', 'mutfak'));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/option-groups/${SOS}`)).toHaveLength(1));
    // Değişmeyen tercih gönderilmez.
    const { options } = api.find('PATCH', `/pos/option-groups/${SOS}`)[0].body as { options: { id: string; printBill?: boolean; printKitchen?: boolean }[] };
    expect(options.map((o) => [o.id, o.printBill, o.printKitchen])).toEqual([[KETCAP, false, undefined], [SARAP, undefined, false]]);
  });

  it('kayıtlı seçeneğe görsel satırından yüklenir ve kaldırılır; yeni satıra kayıttan sonra', async () => {
    const user = userEvent.setup();
    const path = `/pos/options/${KETCAP}/image`;
    const withImages = [group({ options: [option(KETCAP, 'Ketçap', { imageUrl: null }), option(SARAP, 'Şarap', { imageUrl: '/pos/images/a/b.webp' })] })];
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /pos/option-groups': { groups: withImages, ...caps }, [`POST ${path}`]: { imageUrl: '/pos/images/a/c.png' }, [`DELETE ${path}`]: { imageUrl: null } }) });
    const dialog = await edit(user, 'Yanında');
    const field = within(dialog.getByRole('group', { name: 'Ketçap görseli' }));
    expect(within(dialog.getByRole('group', { name: 'Şarap görseli' })).getByRole('img')).toHaveAttribute('src', expect.stringContaining('/pos/images/a/b.webp'));
    expect(field.queryByRole('img')).toBeNull();
    await user.upload(field.getByLabelText('Ketçap görseli dosyası'), new File(['x'], 'k.png', { type: 'image/png' }));
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
    await user.click(await field.findByRole('button', { name: 'Görseli kaldır' }));
    await waitFor(() => expect(api.find('DELETE', path)).toHaveLength(1));
    expect(dialog.queryByText(/grup kaydedildikten sonra yüklenir/)).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Seçenek ekle' }));
    expect(dialog.getByText('Yeni eklenen satıra görsel, grup kaydedildikten sonra yüklenir.')).toBeInTheDocument();
    expect(dialog.getAllByRole('group', { name: /görseli$/ })).toHaveLength(2);
  });

  it('boya çarpan yazılır; aralık denetlenir, stok bağı varken uyarılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ [`PATCH /pos/option-groups/${BOY}`]: { id: BOY } }) });
    const dialog = await edit(user, 'Porsiyon');
    const row = within(dialog.getByRole('listitem', { name: 'Duble' }));
    expect(row.queryByRole('combobox', { name: 'KDV' })).toBeNull();
    await user.type(row.getByRole('textbox', { name: 'Duble: çarpan' }), '21');
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(row.getByText('0,001 ile 20 arasında, en çok üç ondalık yazın.')).toBeInTheDocument();
    expect(api.find('PATCH', `/pos/option-groups/${BOY}`)).toHaveLength(0);
    await user.clear(row.getByRole('textbox', { name: 'Duble: çarpan' }));
    await user.type(row.getByRole('textbox', { name: 'Duble: çarpan' }), '1,5');
    expect(row.getByText(/Reçete 1,5 ile çarpılır; bağlı stok malzemesi ayrıca bir kez düşer/)).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/option-groups/${BOY}`)).toHaveLength(1));
    const { options } = api.find('PATCH', `/pos/option-groups/${BOY}`)[0].body as { options: Record<string, unknown>[] };
    expect(options.map((o) => o.multiplier)).toEqual([null, 1.5]);
    expect(options.every((o) => !('taxRateBp' in o))).toBe(true);
  });
});
