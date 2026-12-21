/**
 * Seçim grubunu kategoriden doldurma: form seçimi (kategori yolu), kaynaklı
 * seçeneğin adı salt okunur, listede "Kategoriden" rozeti, detayda "Şimdi eşitle".
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuItem as PosMenuItem, OptionGroupAdmin } from '../../../lib/pos';
import { sourceBadgeLabel, sourceCategoryChoices, sourceItemsOf, syncSummary } from '../../../lib/posOptionPages';
import { ACCOUNT_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH_ID = '33333333-3333-4333-8333-333333333333';
const CAT_ID = '88888888-8888-4888-8888-888888888888';
const LATTE = '77777777-7777-4777-8777-777777777771';
const FILTRE = '77777777-7777-4777-8777-777777777772';
const MENU_ID = '77777777-7777-4777-8777-777777777774';
const G_SUT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const ICECEK = '88888888-8888-4888-8888-888888888889';
const SOGUK = '88888888-8888-4888-8888-88888888888a';
const KOLA = '77777777-7777-4777-8777-777777777775';
const AYRAN = '77777777-7777-4777-8777-777777777776';
const G_EKSTRA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';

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
  categories: [
    { id: CAT_ID, name: 'Kahveler', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 2, parentId: null, showOnPos: true, nameI18n: {} },
    { id: ICECEK, name: 'İçecekler', color: null, sortOrder: 1, productCategoryId: null, archived: false, itemCount: 0, parentId: null, showOnPos: true, nameI18n: {} },
    { id: SOGUK, name: 'Soğuk', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 2, parentId: ICECEK, showOnPos: true, nameI18n: {} },
  ],
  items: [
    item({ optionGroupIds: [G_SUT], stationNames: ['Sıcak'] }),
    item({ id: FILTRE, name: 'Filtre kahve', productKey: 'filtre', sortOrder: 1 }),
    item({ id: KOLA, name: 'Kola', productKey: 'kola', menuCategoryId: SOGUK }),
    item({ id: AYRAN, name: 'Ayran', productKey: 'ayran', menuCategoryId: SOGUK, active: false }),
    item({ id: MENU_ID, name: 'Burger menü', productKey: 'burger-menu', menuCategoryId: null, price: 30000, kind: 'SET', setSlots: [] }),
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

const sourced = (): OptionGroupAdmin =>
  group({
    id: G_EKSTRA,
    name: 'Yan içecek',
    prompt: null,
    minSelect: 0,
    maxSelect: 1,
    archived: false,
    sourceCategoryId: SOGUK,
    options: [option('k1', 'Kola', { sourceItemId: KOLA, priceDelta: 500 }), option('m1', 'Su', { priceDelta: 0 })],
    items: [{ id: LATTE, name: 'Latte' }],
  });

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': menu(),
  'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
  'GET /pos/option-groups': { groups: [group(), sourced()] },
  'GET /pos/option-groups/stock-options': { options: [] },
  'GET /pos/set-slots': { slots: [] },
  'GET /pos/note-presets': { notes: [] },
  [`GET /pos/option-owner/${G_EKSTRA}`]: { kind: 'group', businessId: BUSINESS_ID },
  [`GET /pos/option-groups/${G_EKSTRA}/recipes`]: { group: { id: G_EKSTRA, name: 'Yan içecek', kind: 'OPTION' }, items: [{ id: LATTE, name: 'Latte' }], options: [] },
  'GET /stock/products/lookup': { items: [], units: [] },
  ...extra,
});

const PAGE = '/panel/satis-ekrani/secenekler';

describe('kategoriden doldurma yardımcıları', () => {
  it('kategori yolu, rozet, uygun ürünler ve eşitleme özeti', () => {
    const m = menu();
    expect(sourceCategoryChoices(m.categories).map((c) => c.label)).toEqual(['Kahveler', 'İçecekler', 'İçecekler › Soğuk']);
    expect(sourceBadgeLabel(m.categories, SOGUK)).toBe('Kategoriden: İçecekler › Soğuk');
    // Yalnız doğrudan o kategori; kapalı ürün ve menü ürünü girmez; alt kategori dahil değil.
    expect(sourceItemsOf(m.items, SOGUK).map((i) => i.name)).toEqual(['Kola']);
    expect(sourceItemsOf(m.items, ICECEK)).toEqual([]);
    expect(syncSummary({ created: 2, restored: 1, renamed: 0, archived: 1, skipped: [] })).toBe('2 seçenek eklendi, 1 seçenek yeniden açıldı, 1 seçenek arşivlendi.');
    expect(syncSummary({ created: 0, restored: 0, renamed: 0, archived: 0, skipped: ['Su'] })).toBe('Seçenekler kategoriyle zaten aynı. Elle seçenekle aynı adı taşıdığı için atlanan: Su.');
  });
});

describe('seçim grubunu kategoriden doldurma', () => {
  it('yeni grup: kategori yolu seçilir, seçenek girmeden kaydedilir, kaynak gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/option-groups': reply(201, { id: 'new-group', sync: { created: 1, restored: 0, renamed: 0, archived: 0, skipped: [] } }) }) });
    await user.click(await screen.findByRole('button', { name: 'Seçim grubu ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Seçim grubu ekle' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Ad/ }), 'Yan içecek');
    await user.click(within(dialog).getByRole('radio', { name: 'Seçenekleri bu kategorinin ürünlerinden doldur' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Kaynak kategori' }));
    await user.click(await screen.findByRole('option', { name: 'İçecekler › Soğuk' }));
    expect(within(dialog).getByText(/alt kategoriler dahil değil/)).toBeVisible();
    expect(within(dialog).getByText(/1 ürün: Kola/)).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Grubu ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/option-groups')).toHaveLength(1));
    const body = api.find('POST', '/pos/option-groups')[0].body as Record<string, unknown>;
    expect(body).toMatchObject({ name: 'Yan içecek', kind: 'OPTION', sourceCategoryId: SOGUK, options: [] });
  });

  it('porsiyon grubunda kaynak seçimi yok', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Seçim grubu ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Seçim grubu ekle' });
    expect(within(dialog).getByRole('radio', { name: 'Elle girilen seçenekler' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: /Porsiyon \(boy\)/ }));
    expect(within(dialog).queryByRole('radio', { name: 'Elle girilen seçenekler' })).not.toBeInTheDocument();
  });

  it('listede "Kategoriden" rozeti görünür', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes() });
    expect((await screen.findAllByText('Kategoriden: İçecekler › Soğuk')).length).toBeGreaterThan(0);
  });

  it('düzenleme: kaynaklı seçeneğin adı salt okunur, fiyatı değişir, kaldırılamaz; elle seçenek serbest', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}/${G_EKSTRA}`, { ...signedIn, routes: routes({ [`PATCH /pos/option-groups/${G_EKSTRA}`]: { id: G_EKSTRA } }) });
    await user.click(await screen.findByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Seçim grubunu düzenle' });
    const kola = within(dialog).getByRole('listitem', { name: 'Kola' });
    expect(within(kola).getByLabelText('Seçenek adı')).toBeDisabled();
    expect(within(kola).getByText('Kategoriden; adı ürünü izler')).toBeVisible();
    expect(within(kola).getByRole('button', { name: /Kola kategoriden geliyor; kaldırılamaz/ })).toBeDisabled();
    const price = within(kola).getByLabelText('Ek fiyat');
    await user.clear(price);
    await user.type(price, '7,50');
    const su = within(dialog).getByRole('listitem', { name: 'Su' });
    expect(within(su).getByLabelText('Seçenek adı')).toBeEnabled();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/option-groups/${G_EKSTRA}`)).toHaveLength(1));
    const body = api.find('PATCH', `/pos/option-groups/${G_EKSTRA}`)[0].body as { sourceCategoryId: string; options: { id?: string; priceDelta: number }[] };
    expect(body.sourceCategoryId).toBe(SOGUK);
    expect(body.options.find((o) => o.id === 'k1')?.priceDelta).toBe(750);
  });

  it('detay: kaynak gösterilir, "Şimdi eşitle" sonucu özetlenir; hata gösterilir', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const { api } = renderApp(`${PAGE}/${G_EKSTRA}`, {
      ...signedIn,
      routes: routes({
        [`POST /pos/option-groups/${G_EKSTRA}/sync-source`]: () =>
          ++calls === 1 ? reply(400, { statusCode: 400, message: 'Arşivli grup eşitlenmez; önce arşivden çıkarın.' }) : { created: 1, restored: 0, renamed: 0, archived: 2, skipped: [] },
      }),
    });
    expect(await screen.findByRole('heading', { name: 'Yan içecek', level: 1 })).toBeInTheDocument();
    expect(screen.getAllByText('Kategoriden: İçecekler › Soğuk').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Şimdi eşitle' }));
    expect(await screen.findByText('Arşivli grup eşitlenmez; önce arşivden çıkarın.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Şimdi eşitle' }));
    expect(await screen.findByText('Kategoriyle eşitlendi. 1 seçenek eklendi, 2 seçenek arşivlendi.')).toBeInTheDocument();
    expect(api.find('POST', `/pos/option-groups/${G_EKSTRA}/sync-source`)).toHaveLength(2);
  });

  it('elle grupta "Şimdi eşitle" yok', async () => {
    renderApp(`${PAGE}/${G_SUT}`, { ...signedIn, routes: routes({ [`GET /pos/option-owner/${G_SUT}`]: { kind: 'group', businessId: BUSINESS_ID }, [`GET /pos/option-groups/${G_SUT}/recipes`]: { group: { id: G_SUT, name: 'Süt', kind: 'OPTION' }, items: [], options: [] } }) });
    expect(await screen.findByRole('heading', { name: 'Süt', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Şimdi eşitle' })).not.toBeInTheDocument();
  });
});
