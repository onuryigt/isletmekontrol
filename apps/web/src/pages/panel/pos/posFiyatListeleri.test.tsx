/** Adlı fiyat listeleri (docs/sozlesme/fiyat-listeleri.md): liste, fiyatlar, toplu doldurma, bağlar. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { COLOR_PREF_KEY } from '../../../lib/colorMode';
import { tokensFor } from '../../../design/tokens';
import { renderApp } from '../../../test/render';

const PATH = '/panel/satis-ekrani/fiyat-listeleri';
const LIST = '55555555-5555-4555-8555-555555555501';
const LATTE = '77777777-7777-4777-8777-777777777701';
const MOCHA = '77777777-7777-4777-8777-777777777702';
const COFFEE = '88888888-8888-4888-8888-888888888801';
const BIG = '99999999-9999-4999-8999-999999999901';
const SYRUP = '99999999-9999-4999-8999-999999999902';
const GARDEN = '66666666-6666-4666-8666-666666666601';
const AT = '2026-12-28T08:00:00.000Z';

function access(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}
const item = (id: string, name: string, price: number, over: object = {}) => ({
  id, name, price, code: null, barcode: null, productKey: name, menuCategoryId: COFFEE, productCategoryId: null, taxRateBp: 1000, color: null, sortOrder: 0, active: true, archived: false, updatedByName: null, updatedAt: AT,
  recipe: null, marginBp: null, branchPrices: [], kind: 'ITEM', optionGroupIds: [], setSlots: [], setCost: null, saleUnit: 'PIECE', imageUrl: null, barcodes: [], nameI18n: {}, scheduledPrices: [], ...over,
});
const row = (over: object = {}) => ({ id: LIST, name: 'Bahçe', priceCount: 1, branchIds: [], areaIds: [GARDEN], orderTypes: [], updatedByName: 'Ayşe', updatedAt: AT, ...over });
const view = (over: object = {}) => ({ id: LIST, businessId: BUSINESS_ID, name: 'Bahçe', branchIds: [], areaIds: [GARDEN], orderTypes: [], updatedByName: 'Ayşe', updatedAt: AT, prices: [{ target: `item:${LATTE}`, name: 'Latte', centerPrice: 8500, price: 9500 }], ...over });
const option = (id: string, name: string, priceDelta: number) => ({ id, name, priceDelta, isDefault: false, active: true, saleKey: id, barcode: null, stock: null });
const group = (id: string, name: string, kind: string, options: object[]) => ({ id, name, kind, prompt: null, minSelect: 0, maxSelect: null, allowRepeat: false, sortOrder: 0, archived: false, updatedByName: null, updatedAt: AT, options, items: [] });

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(access()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': {
    business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' }, canEditCatalog: true, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [],
    categories: [{ id: COFFEE, name: 'Kahve', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 2, parentId: null, showOnPos: true, nameI18n: {}, kind: 'MAIN', imageUrl: null }],
    items: [item(LATTE, 'Latte', 8500), item(MOCHA, 'Mocha', 11000)],
  },
  'GET /pos/option-groups': { groups: [group('g1', 'Boy', 'PORTION', [option(BIG, 'Büyük', 1500)]), group('g2', 'Şurup', 'OPTION', [option(SYRUP, 'Vanilya', 1000)])] },
  'GET /pos/settings': { settings: { orderTypes: ['Wolt'] }, profiles: [] },
  'GET /pos/floor-plan': { branch: { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID }, defaultColorRules: [], areas: [{ id: GARDEN, name: 'Bahçe katı', sortOrder: 0, tables: [], archived: false }] },
  'GET /pos-admin/price-lists': { canEdit: true, lists: [row()] },
  [`GET /pos-admin/price-lists/${LIST}`]: view(),
  ...extra,
});
const open = (path = PATH, extra: Record<string, unknown> = {}) => renderApp(path, { token: 'tok', accountId: ACCOUNT_ID, routes: routes(extra) });
const detail = `${PATH}?liste=${LIST}`;

describe('fiyat listeleri', () => {
  it('liste fiyat sayısını ve nerede geçtiğini söyler', async () => {
    open();
    expect(await screen.findByRole('heading', { level: 1, name: 'Fiyat listeleri' })).toBeInTheDocument();
    const li = within(await screen.findByRole('listitem', { name: 'Bahçe' }));
    expect(li.getByText(/1 fiyat/)).toHaveTextContent('1 bölüm');
  });

  it('yeni liste başka listeden kopyalanarak açılır', async () => {
    const user = userEvent.setup();
    const { api } = open(PATH, { 'POST /pos-admin/price-lists': reply(201, view({ name: 'Sahil' })) });
    await user.click(await screen.findByRole('button', { name: 'Yeni liste' }));
    const d = within(await screen.findByRole('dialog', { name: 'Yeni fiyat listesi' }));
    fireEvent.change(d.getByRole('textbox', { name: /Liste adı/ }), { target: { value: ' Sahil ' } });
    await user.click(d.getByRole('combobox', { name: 'Fiyatları kopyala' }));
    await user.click(await screen.findByRole('option', { name: 'Bahçe' }));
    await user.click(d.getByRole('button', { name: 'Oluştur' }));
    await waitFor(() => expect(api.find('POST', '/pos-admin/price-lists')[0]?.body).toEqual({ businessId: BUSINESS_ID, name: 'Sahil', copyFromId: LIST }));
  });

  it('silmeden önce etkisi söylenir', async () => {
    const user = userEvent.setup();
    const { api } = open(PATH, { [`DELETE /pos-admin/price-lists/${LIST}`]: { canEdit: true, lists: [] } });
    await user.click(await screen.findByRole('button', { name: 'Bahçe listesini sil' }));
    const d = within(await screen.findByRole('dialog'));
    expect(d.getByText(/önceki fiyatlarına döner/)).toBeInTheDocument();
    await user.click(d.getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', `/pos-admin/price-lists/${LIST}`)).toHaveLength(1));
  });

  it('düzenleme yetkisi olmayan kişi yalnız görür', async () => {
    open(PATH, { 'GET /pos-admin/price-lists': { canEdit: false, lists: [row()] } });
    expect(await screen.findByRole('listitem', { name: 'Bahçe' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yeni liste' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Bahçe' })).toBeNull();
  });
});

describe('liste fiyatları', () => {
  it('yalnız değişen fiyat gider; boşaltılan listeden çıkar', async () => {
    const user = userEvent.setup();
    const { api } = open(detail, { [`PUT /pos-admin/price-lists/${LIST}/prices`]: view() });
    const latte = await screen.findByRole('textbox', { name: 'Latte: liste fiyatı' });
    expect(latte).toHaveValue('95');
    expect(screen.getByText(/hemen geçer/)).toBeInTheDocument();
    fireEvent.change(latte, { target: { value: '' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Mocha: liste fiyatı' }), { target: { value: '120,50' } });
    await user.click(screen.getByRole('button', { name: '2 fiyatı kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/prices`)[0]?.body).toEqual({ prices: [{ target: `item:${LATTE}`, price: null }, { target: `item:${MOCHA}`, price: 12050 }] }));
  });

  it('başkasının değiştirdiği fiyat ezilmez: yeni fiyat satırda yazar, ikinci kayıt onu görerek gider', async () => {
    const user = userEvent.setup();
    let now = 9500;
    const { api } = open(detail, {
      [`GET /pos-admin/price-lists/${LIST}`]: () => view({ acceptsWas: true, prices: [{ target: `item:${LATTE}`, name: 'Latte', centerPrice: 8500, price: now }] }),
      [`PUT /pos-admin/price-lists/${LIST}/prices`]: () => {
        if (now === 9700) return view({ acceptsWas: true });
        now = 9700;
        return reply(409, { statusCode: 409, code: 'POS_PRICE_LIST_STALE', message: 'x', prices: [{ target: `item:${LATTE}`, price: 9700 }] });
      },
    });
    fireEvent.change(await screen.findByRole('textbox', { name: 'Latte: liste fiyatı' }), { target: { value: '100' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Mocha: liste fiyatı' }), { target: { value: '120' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Ara' }), { target: { value: 'moc' } });
    await user.click(screen.getByRole('button', { name: '2 fiyatı kaydet' }));
    expect(await screen.findByText(/^Bu arada ₺97(,00)? oldu$/)).toBeInTheDocument();
    expect(screen.getByText(/siz düzenlerken değişti/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Latte: liste fiyatı' })).toHaveValue('100');
    await user.click(screen.getByRole('button', { name: '2 fiyatı kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/prices`)).toHaveLength(2));
    const sent = api.find('PUT', `/pos-admin/price-lists/${LIST}/prices`).map((c) => (c.body as { prices: object[] }).prices);
    expect(sent[0]).toEqual([{ target: `item:${LATTE}`, price: 10000, was: 9500 }, { target: `item:${MOCHA}`, price: 12000, was: null }]);
    expect(sent[1]).toEqual([{ target: `item:${LATTE}`, price: 10000, was: 9700 }, { target: `item:${MOCHA}`, price: 12000, was: null }]);
  });

  it('kayıt sürerken fiyat değişmez; ikinci kayıt ilkiyle yarışmaz', async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { api } = open(detail, { [`PUT /pos-admin/price-lists/${LIST}/prices`]: async () => { await gate; return view(); } });
    const latte = await screen.findByRole('textbox', { name: 'Latte: liste fiyatı' });
    fireEvent.change(latte, { target: { value: '100' } });
    await user.click(screen.getByRole('button', { name: '1 fiyatı kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/prices`)).toHaveLength(1));
    expect(latte).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Değişiklikleri at' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '1 fiyatı kaydet' })).toBeDisabled();
    release();
    await waitFor(() => expect(latte).toBeEnabled());
    expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/prices`)).toHaveLength(1);
  });

  it.each(['light', 'dark'] as const)('okunamayan fiyatla kayıt gitmez, hata panel renginde görünür (%s)', async mode => {
    localStorage.setItem(COLOR_PREF_KEY, mode);
    const user = userEvent.setup();
    const { api } = open(detail);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Mocha: liste fiyatı' }), { target: { value: 'yüz' } });
    await user.click(screen.getByRole('button', { name: '1 fiyatı kaydet' }));
    const error = await screen.findByText('Fiyatı TL olarak yazın.');
    expect(error).toHaveStyle({ color: tokensFor(mode).crit });
    const input = screen.getByRole('textbox', { name: 'Mocha: liste fiyatı' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const outline = input.closest('.MuiOutlinedInput-root')?.querySelector('fieldset');
    expect(outline).toHaveStyle({ borderColor: tokensFor(mode).crit });
    expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/prices`)).toHaveLength(0);
  });

  it('seçenekte eksi fiyat yalnız boy grubunda olur', async () => {
    const user = userEvent.setup();
    const { api } = open(detail, { [`PUT /pos-admin/price-lists/${LIST}/prices`]: view() });
    await user.click(await screen.findByRole('button', { name: 'Seçenekler' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Boy · Büyük: liste fiyatı' }), { target: { value: '-5' } });
    const syrup = screen.getByRole('textbox', { name: 'Şurup · Vanilya: liste fiyatı' });
    fireEvent.change(syrup, { target: { value: '-5' } });
    await user.click(screen.getByRole('button', { name: '2 fiyatı kaydet' }));
    expect(await screen.findByText('Bu seçenekte ek fiyat eksi olamaz.')).toBeInTheDocument();
    fireEvent.change(syrup, { target: { value: '10' } });
    await user.click(screen.getByRole('button', { name: '2 fiyatı kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/prices`)[0]?.body).toEqual({ prices: [{ target: `option:${BIG}`, price: -500 }, { target: `option:${SYRUP}`, price: 1000 }] }));
  });

  it('listedeki fiyata yapılan toplu zam gördüğü sürümü bildirir', async () => {
    const user = userEvent.setup();
    const { api } = open(detail, { [`POST /pos-admin/price-lists/${LIST}/fill`]: reply(409, { statusCode: 409, code: 'POS_PRICE_LIST_CHANGED', message: 'Fiyat listesi bu arada değişti. Listeyi yenileyip yeniden deneyin.' }) });
    await user.click(await screen.findByRole('button', { name: 'Toplu doldur' }));
    const d = within(await screen.findByRole('dialog', { name: 'Toplu doldur' }));
    await user.click(d.getByRole('radio', { name: /Listedeki fiyattan/ }));
    fireEvent.change(d.getByRole('textbox', { name: 'Yüzde' }), { target: { value: '10' } });
    await user.click(d.getByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(api.find('POST', `/pos-admin/price-lists/${LIST}/fill`)[0]?.body).toEqual({ from: 'LIST', percentBp: 1000, roundTo: 50, expectedUpdatedAt: AT }));
    expect(await d.findByText(/bu arada değişti/)).toBeInTheDocument();
  });

  const euro = (over: object = {}) => view({ acceptsWas: true, currency: 'EUR', roundTo: 500, rate: 54, currencies: ['EUR', 'USD'], prices: [{ target: `item:${LATTE}`, name: 'Latte', centerPrice: 8500, price: 8000, foreignPrice: 150 }], ...over });

  it('yazarken liste başka birime geçerse yazılan sayı eski birimiyle gönderilir', async () => {
    const user = userEvent.setup();
    let unit: string | null = null;
    const { api } = open(detail, {
      [`GET /pos-admin/price-lists/${LIST}`]: () => (unit ? euro() : view({ acceptsWas: true })),
      [`PUT /pos-admin/price-lists/${LIST}/prices`]: () => { unit = 'EUR'; return reply(409, { statusCode: 409, code: 'POS_PRICE_LIST_STALE', message: 'x', prices: [{ target: `item:${LATTE}`, price: 150 }] }); },
    });
    fireEvent.change(await screen.findByRole('textbox', { name: 'Latte: liste fiyatı' }), { target: { value: '250' } });
    await user.click(screen.getByRole('button', { name: '1 fiyatı kaydet' }));
    expect(await screen.findByText(/Kur: 1 EUR = 54 TL/)).toBeInTheDocument();
    expect(screen.queryByText(/Kasada/)).toBeNull();
    await user.click(screen.getByRole('button', { name: '1 fiyatı kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/prices`)).toHaveLength(2));
    expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/prices`)[1].body).not.toHaveProperty('currency');
  });

  it('dövizli listede fiyat dövizle yazılır, kasadaki TL karşılığı satırda görünür', async () => {
    const user = userEvent.setup();
    const { api } = open(detail, { [`GET /pos-admin/price-lists/${LIST}`]: euro(), [`PUT /pos-admin/price-lists/${LIST}/prices`]: euro(), [`POST /pos-admin/price-lists/${LIST}/fill`]: euro() });
    const latte = await screen.findByRole('textbox', { name: 'Latte: liste fiyatı' });
    expect(latte).toHaveValue('1,50');
    expect(screen.getByText(/Kur: 1 EUR = 54 TL/)).toBeInTheDocument();
    expect(screen.getByText(/Kasada ₺80/)).toBeInTheDocument();
    fireEvent.change(latte, { target: { value: '2' } });
    expect(screen.getByText(/Kasada ₺110/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '1 fiyatı kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/prices`)[0]?.body).toEqual({ currency: 'EUR', prices: [{ target: `item:${LATTE}`, price: 200, was: 150 }] }));
    await user.click(await screen.findByRole('button', { name: 'Toplu doldur' }));
    const d = within(await screen.findByRole('dialog', { name: 'Toplu doldur' }));
    fireEvent.change(d.getByRole('textbox', { name: 'Tutar (EUR)' }), { target: { value: '0,5' } });
    await user.click(d.getByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(api.find('POST', `/pos-admin/price-lists/${LIST}/fill`)[0]?.body).toEqual({ from: 'CENTER', amount: 50, roundTo: 10, currency: 'EUR' }));
  });

  it('listenin para birimi yuvarlamasıyla seçilir; yazılı fiyatların çevrileceği söylenir', async () => {
    const user = userEvent.setup();
    const { api } = open(detail, { [`GET /pos-admin/price-lists/${LIST}`]: view({ currency: null, roundTo: 1, rate: null, currencies: ['EUR'] }), [`PUT /pos-admin/price-lists/${LIST}/currency`]: euro() });
    await user.click(await screen.findByRole('button', { name: 'Para birimi: TRY' }));
    const d = within(await screen.findByRole('dialog', { name: 'Listenin para birimi' }));
    await user.click(d.getByRole('combobox', { name: 'Fiyatlar hangi parayla yazılsın?' }));
    await user.click(await screen.findByRole('option', { name: 'EUR' }));
    expect(d.getByText(/Yazılı 1 fiyat bugünkü kurla EUR olur/)).toBeInTheDocument();
    await user.click(d.getByRole('combobox', { name: 'TL fiyatı yuvarlansın' }));
    await user.click(await screen.findByRole('option', { name: '5 TL' }));
    await user.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/currency`)[0]?.body).toEqual({ currency: 'EUR', roundTo: 500 }));
  });

  it('kaydedilmemiş fiyat varken toplu doldurma kapalıdır', async () => {
    open(detail);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Mocha: liste fiyatı' }), { target: { value: '120' } });
    expect(screen.getByRole('button', { name: 'Toplu doldur' })).toBeDisabled();
  });

  it('adı değişen türü sessizce düşürmez, yeni bağı kaydetmeden önce eskiyi kaldırmayı ister', async () => {
    const user = userEvent.setup();
    const { api } = open(detail, {
      [`GET /pos-admin/price-lists/${LIST}`]: view({ orderTypes: ['Eski', 'İÇ SERVİS'] }),
      'GET /pos/settings': { settings: { orderTypes: ['İç servis', 'Gel al'] }, profiles: [] },
      [`PUT /pos-admin/price-lists/${LIST}/links`]: {},
    });
    await user.click(await screen.findByRole('button', { name: 'Nerede geçerli?' }));
    const d = within(await screen.findByRole('dialog', { name: 'Nerede geçerli?' }));
    const add = await d.findByRole('checkbox', { name: 'Gel al' });
    const renamed = d.getByRole('checkbox', { name: 'İç servis' });
    expect(renamed).not.toBeChecked();
    expect(d.getByRole('alert')).toHaveTextContent('Eski, İÇ SERVİS');
    const save = d.getByRole('button', { name: 'Kaydet' });
    expect(save).toBeEnabled();
    await user.click(add);
    expect(save).toBeDisabled();
    await user.click(d.getByRole('checkbox', { name: 'Eski' }));
    expect(save).toBeDisabled();
    await user.click(d.getByRole('checkbox', { name: 'İÇ SERVİS' }));
    await user.click(renamed);
    await user.click(save);
    await waitFor(() => expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/links`)[0]?.body.orderTypes).toEqual(['Gel al', 'İç servis']));
  });

  it('şube, bölüm ve kendi sipariş türü birlikte bağlanır; hazır olmayan kasa adıyla söylenir', async () => {
    const user = userEvent.setup();
    const { api } = open(detail, { [`PUT /pos-admin/price-lists/${LIST}/links`]: reply(409, { statusCode: 409, code: 'POS_AREA_PRICES_NOT_READY', terminals: ['Kasa 1'], message: 'Şu kasaların ekranı ayrı fiyatı göstermiyor: Kasa 1. Ekranlarını yenileyip yeniden deneyin.' }) });
    await user.click(await screen.findByRole('button', { name: 'Nerede geçerli?' }));
    const d = within(await screen.findByRole('dialog', { name: 'Nerede geçerli?' }));
    await user.click(d.getByRole('checkbox', { name: 'Kadıköy: bütün şube' }));
    await user.click(d.getByRole('button', { name: 'Kadıköy: bölümler' }));
    expect(await d.findByRole('checkbox', { name: 'Bahçe katı' })).toBeChecked();
    await user.click(await d.findByRole('checkbox', { name: 'Wolt' }));
    await user.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos-admin/price-lists/${LIST}/links`)[0]?.body).toEqual({ branchIds: [BRANCH_ID], areaIds: [GARDEN], orderTypes: ['Wolt'] }));
    expect(await d.findByText(/Kasa 1/)).toBeInTheDocument();
  });
});
