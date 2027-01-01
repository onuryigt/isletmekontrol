import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuItem as PosMenuItem, NotePresetAdmin, OptionGroupAdmin, SetSlotAdmin } from '../../../lib/pos';
import { conditionList, deltaText, groupProblem, lonelyAlternatives, mergeOrder, optionRowProblems, pruneConditions, selectionText, signedKurusOf, signedTlInput } from '../../../lib/posPanel';
import { ACCOUNT_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH_ID = '33333333-3333-4333-8333-333333333333';
const CAT_ID = '88888888-8888-4888-8888-888888888888';
const LATTE = '77777777-7777-4777-8777-777777777771';
const FILTRE = '77777777-7777-4777-8777-777777777772';
const AYRAN = '77777777-7777-4777-8777-777777777773';
const MENU_ID = '77777777-7777-4777-8777-777777777774';
const G_SUT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const G_BOY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const G_EKSTRA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const S_ANA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const S_YAN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const S_ICECEK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
const STOCK_YULAF = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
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
  recipe: { id: 'r1', name: 'Latte', cost: 2000, incomplete: false },
  marginBp: 7412,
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

const menu = (items: PosMenuItem[] = defaultItems()): MenuAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }],
  productCategories: [],
  categories: [{ id: CAT_ID, name: 'Kahveler', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: items.length, parentId: null, showOnPos: true, nameI18n: {} }],
  items,
});

function defaultItems() {
  return [
    item({ optionGroupIds: [G_SUT] }),
    item({ id: FILTRE, name: 'Filtre kahve', productKey: 'filtre', sortOrder: 1, recipe: null, marginBp: null }),
    item({ id: AYRAN, name: 'Ayran', productKey: 'ayran', menuCategoryId: null, price: 3000, sortOrder: 0, recipe: null, marginBp: null }),
    item({
      id: MENU_ID,
      name: 'Burger menü',
      productKey: 'burger-menu',
      menuCategoryId: null,
      price: 30000,
      sortOrder: 1,
      recipe: null,
      marginBp: null,
      kind: 'SET',
      setCost: { min: 8500, max: 12000, incomplete: true },
    }),
  ];
}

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
  updatedByName: null,
  updatedAt: '2026-12-10T09:00:00.000Z',
  options: [option('o1', 'Tam yağlı', { isDefault: true }), option('o2', 'Yulaf', { priceDelta: 1500, stock: { optionId: STOCK_YULAF, label: 'Latte › Süt › Yulaf', cost: 900 } })],
  items: [{ id: LATTE, name: 'Latte' }],
  ...over,
});

const groups = (): OptionGroupAdmin[] => [
  group(),
  group({ id: G_BOY, name: 'Boy', prompt: null, kind: 'PORTION', sortOrder: 1, options: [option('b1', 'Küçük', { priceDelta: -1000 }), option('b2', 'Orta', { isDefault: true }), option('b3', 'Büyük', { priceDelta: 1500 })], items: [] }),
  group({ id: G_EKSTRA, name: 'Ekstralar', prompt: null, minSelect: 0, maxSelect: null, allowRepeat: true, sortOrder: 2, options: [option('e1', 'Ekstra şurup', { priceDelta: 1000 })], items: [] }),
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
  usedBy: [],
  ...over,
});

const slots = (): SetSlotAdmin[] => [
  slot(),
  slot({ id: S_YAN, name: 'Patates', sortOrder: 1, items: [] }),
  slot({ id: S_ICECEK, name: 'İçecek', sortOrder: 2, sourceCategoryId: CAT_ID, items: [], usedBy: [{ id: MENU_ID, name: 'Burger menü', alternativeGroup: null }] }),
];

const notes = (): NotePresetAdmin[] => [
  { id: 'n1', text: 'Az pişmiş', sortOrder: 0, archived: false },
  { id: 'n2', text: 'Soğansız', sortOrder: 1, archived: false },
  { id: 'n3', text: 'Acılı', sortOrder: 2, archived: true },
];

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': menu(),
  'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
  'GET /pos/option-groups': { groups: groups() },
  'GET /pos/option-groups/stock-options': { options: [{ id: STOCK_YULAF, label: 'Latte › Süt › Yulaf', saleKey: null, cost: 900 }] },
  'GET /pos/set-slots': { slots: slots() },
  'GET /pos/note-presets': { notes: notes() },
  ...extra,
});

const PAGE = '/panel/satis-ekrani/secenekler';

describe('POS-2 yardımcıları', () => {
  it('işaretli tutar, seçim metni, birleşik sıra ve alternatif grup', () => {
    expect(signedKurusOf('-2,50')).toBe(-250);
    expect(signedKurusOf('−10')).toBe(-1000);
    expect(signedKurusOf('+7,5')).toBe(750);
    expect(signedKurusOf('')).toBe(0);
    expect(signedKurusOf('abc')).toBeNull();
    expect(signedTlInput(-50)).toBe('-0,50');
    expect(signedTlInput(1500)).toBe('15');
    expect(deltaText(-1000)).toBe('−10,00 ₺');
    expect(selectionText({ minSelect: 0, maxSelect: 1, allowRepeat: false })).toBe('Tekli');
    expect(selectionText({ minSelect: 1, maxSelect: 3, allowRepeat: false })).toBe('Çoklu · en az 1, en çok 3');
    expect(selectionText({ minSelect: 0, maxSelect: null, allowRepeat: true })).toBe('Çoklu · sınırsız · tekrar');
    expect(mergeOrder(['a', 'b', 'c', 'd'], ['d', 'b'])).toEqual(['a', 'd', 'c', 'b']);
    expect(lonelyAlternatives([{ alternativeGroup: 'Yan' }, { alternativeGroup: ' Yan ' }, { alternativeGroup: 'Tatlı' }, { alternativeGroup: null }])).toEqual(['Tatlı']);
  });

  it('grup kuralları sunucuyla aynı', () => {
    const base = { kind: 'OPTION' as const, name: 'Sos', minSelect: 0, maxSelect: 1 as number | null, allowRepeat: false, options: [{ name: 'Ketçap', priceDelta: 0, isDefault: true, active: true }] };
    expect(groupProblem(base)).toBeNull();
    expect(groupProblem({ ...base, minSelect: 2, maxSelect: 1 })).toMatch(/En az seçim/);
    expect(groupProblem({ ...base, minSelect: 2, maxSelect: 3 })).toMatch(/en az 2 seçim zorunlu/);
    expect(groupProblem({ ...base, options: [...base.options, { name: 'Mayonez', priceDelta: 0, isDefault: true, active: true }] })).toMatch(/yalnız bir seçenek varsayılan/);
    expect(optionRowProblems({ ...base, options: [{ name: 'Küçük', priceDelta: -100, isDefault: false, active: true }, { name: 'küçük', priceDelta: 0, isDefault: false, active: true }] })).toEqual([
      'Eksi fiyat yalnız porsiyonda girilir (ör. küçük boy).',
      '"küçük" grupta iki kez var.',
    ]);
    expect(optionRowProblems({ ...base, kind: 'PORTION', options: [{ name: 'Küçük', priceDelta: -100, isDefault: false, active: true }] })).toEqual([null]);
  });
});

describe('seçenekler: seçim grupları', () => {
  it('listeyi gösterir; tür sekmesi ve seçenek adıyla arama süzer', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Seçim grupları' });
    expect(within(table).getByText('Süt')).toBeInTheDocument();
    expect(within(table).getByText('Hangi süt olsun?')).toBeInTheDocument();
    expect(within(table).getByText(/Yulaf \+15,00 ₺/)).toBeInTheDocument();
    expect(within(table).getByText('Çoklu · sınırsız · tekrar')).toBeInTheDocument();
    expect(within(table).getByLabelText('1 ürün: Latte')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Porsiyon (1)' }));
    expect(within(screen.getByRole('table', { name: 'Seçim grupları' })).getAllByRole('row')).toHaveLength(2);
    expect(screen.getByRole('table', { name: 'Seçim grupları' })).toHaveTextContent('Boy');

    await user.click(screen.getByRole('tab', { name: 'Tümü (3)' }));
    await user.type(screen.getByLabelText('Ara'), 'yulaf');
    const rows = within(screen.getByRole('table', { name: 'Seçim grupları' })).getAllByRole('row');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent('Süt');
  });

  it('grup yoksa ne işe yaradığını anlatır ve örnekle başlatır', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /pos/option-groups': { groups: [] } }) });
    expect(await screen.findByText('Henüz seçim grubu yok')).toBeInTheDocument();
    expect(screen.getByText(/Pişme derecesi/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Örnek "Boy" grubuyla başla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Seçim grubu ekle' });
    expect(within(dialog).getByRole('radio', { name: /Porsiyon \(boy\)/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(dialog).getByDisplayValue('Küçük')).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue('-10')).toBeInTheDocument();
  });

  it('eksi fiyat yalnız porsiyonda; gönderimde kuruş ve stok bağı', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/option-groups': reply(201, { id: 'new-group' }) }) });
    await user.click(await screen.findByRole('button', { name: 'Seçim grubu ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Seçim grubu ekle' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Ad/ }), 'Boy');
    const first = within(dialog).getByRole('listitem', { name: '1. seçenek' });
    await user.type(within(first).getByLabelText('Seçenek adı'), 'Küçük');
    await user.type(within(first).getByLabelText('Ek fiyat'), '-2,50');
    // Enter yeni satır açar ve odağı oraya taşır.
    await user.type(within(dialog).getByDisplayValue('Küçük'), '{Enter}');
    const second = within(dialog).getByRole('listitem', { name: '2. seçenek' });
    await waitFor(() => expect(within(second).getByLabelText('Seçenek adı')).toHaveFocus());
    await user.keyboard('Yulaf sütlü');
    await user.click(within(dialog).getByRole('button', { name: 'Grubu ekle' }));
    expect(await within(dialog).findByText('Eksi fiyat yalnız porsiyonda girilir (ör. küçük boy).')).toBeInTheDocument();
    expect(api.find('POST', '/pos/option-groups')).toHaveLength(0);

    await user.click(within(dialog).getByRole('radio', { name: /Porsiyon \(boy\)/ }));
    const row2 = within(dialog).getByRole('listitem', { name: 'Yulaf sütlü' });
    await user.click(within(row2).getByLabelText('Stok bağı'));
    await user.click(await screen.findByRole('option', { name: /Latte › Süt › Yulaf/ }));
    expect(within(row2).getByText('Maliyet ₺9,00')).toBeInTheDocument();
    await user.click(within(row2).getByRole('checkbox', { name: 'Varsayılan' }));
    // Porsiyonda barkod alanı çıkar; geçersiz barkod gönderilmez.
    const kucukBarkod = within(dialog).getByLabelText('Küçük barkodu');
    await user.type(kucukBarkod, '1');
    await user.click(within(dialog).getByRole('button', { name: 'Grubu ekle' }));
    expect(await within(dialog).findByText('Barkod 3-40 karakter, rakam ve harf olmalı.')).toBeInTheDocument();
    expect(api.find('POST', '/pos/option-groups')).toHaveLength(0);
    await user.type(kucukBarkod, '23456');
    await user.click(within(dialog).getByRole('button', { name: 'Grubu ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/option-groups')).toHaveLength(1));
    expect(api.find('POST', '/pos/option-groups')[0].body).toEqual({
      businessId: BUSINESS_ID,
      name: 'Boy',
      prompt: null,
      kind: 'PORTION',
      minSelect: 1,
      maxSelect: 1,
      allowRepeat: false,
      options: [
        { name: 'Küçük', priceDelta: -250, isDefault: false, active: true, barcode: '123456' },
        { name: 'Yulaf sütlü', priceDelta: 0, isDefault: true, active: true, stockOptionId: STOCK_YULAF, barcode: null },
      ],
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Seçim grubu ekle' })).not.toBeInTheDocument());
  }, 30_000);

  it('düzenlemede çoklu seçim, kullanan ürünler ve sunucu hatası', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const { api } = renderApp(PAGE, {
      ...signedIn,
      routes: routes({
        [`PATCH /pos/option-groups/${G_SUT}`]: () => (++calls === 1 ? reply(400, { statusCode: 400, code: 'POS_OPTIONS_INVALID', message: 'Stok reçetesi opsiyonu bulunamadı.' }) : { id: G_SUT }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Süt grubunu düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Seçim grubunu düzenle' });
    await user.click(within(dialog).getByRole('button', { name: 'Çoklu' }));
    const max = within(dialog).getByLabelText('En çok');
    await user.clear(max);
    await user.type(max, '2');
    await user.click(within(dialog).getByLabelText('Bu grubu kullanan ürünler'));
    await user.click(await screen.findByRole('option', { name: 'Filtre kahve' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Stok reçetesi opsiyonu bulunamadı.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/option-groups/${G_SUT}`)).toHaveLength(2));
    expect(api.find('PATCH', `/pos/option-groups/${G_SUT}`)[1].body).toEqual({
      name: 'Süt',
      prompt: 'Hangi süt olsun?',
      kind: 'OPTION',
      minSelect: 1,
      maxSelect: 2,
      allowRepeat: false,
      options: [
        { id: 'o1', name: 'Tam yağlı', priceDelta: 0, isDefault: true, active: true },
        { id: 'o2', name: 'Yulaf', priceDelta: 1500, isDefault: false, active: true },
      ],
      itemIds: [LATTE, FILTRE],
    });
  });

  it('grupları klavyeyle sıralar; kullanılan grubu onayla arşivler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, {
      ...signedIn,
      routes: routes({ 'PUT /pos/option-groups/order': { ok: true }, [`PATCH /pos/option-groups/${G_SUT}`]: { id: G_SUT } }),
    });
    const handle = await screen.findByRole('button', { name: 'Ekstralar: sırasını değiştir' });
    handle.focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');
    await waitFor(() => expect(api.find('PUT', '/pos/option-groups/order')).toHaveLength(1));
    expect(api.find('PUT', '/pos/option-groups/order')[0].body).toEqual({ businessId: BUSINESS_ID, ids: [G_SUT, G_EKSTRA, G_BOY] });

    await user.click(screen.getByRole('button', { name: 'Süt grubunu arşivle' }));
    const confirm = await screen.findByRole('dialog', { name: 'Grubu arşivle' });
    expect(confirm).toHaveTextContent(/1 üründe kullanılıyor \(Latte\)/);
    await user.click(within(confirm).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/option-groups/${G_SUT}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/option-groups/${G_SUT}`)[0].body).toEqual({ archived: true });
  });
});

describe('seçenekler: menü bölümleri', () => {
  it('B·P68/29 ve /31 X ile çıkarır, kaydı bildirir, bölümleri listeler; yeni bölümü ürünleri ve fiyat farkıyla gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}?sekme=bolumler`, { ...signedIn, routes: routes({ 'POST /pos/set-slots': reply(201, { id: 'new-slot' }) }) });
    const table = await screen.findByRole('table', { name: 'Menü bölümleri' });
    expect(within(table).getByText('Kategori: Kahveler')).toBeInTheDocument();
    expect(within(table).getByText('Seçilecek ürün yok')).toBeInTheDocument();
    expect(within(table).getByLabelText('1 menü: Burger menü')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Bölüm ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Menü bölümü ekle' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Ad/ }), 'İçecek seçimi');
    await user.click(within(dialog).getByRole('button', { name: 'Bölümü ekle' }));
    expect(await within(dialog).findByText(/en az bir ürün ekleyin/)).toBeInTheDocument();

    await user.click(within(dialog).getByLabelText('Ürün ekle'));
    await user.click(await screen.findByRole('option', { name: /Ayran/ }));
    await user.click(within(dialog).getByLabelText('Ürün ekle'));
    // Menü ürünü bileşen olamaz.
    expect(screen.queryByRole('option', { name: /Burger menü/ })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(within(dialog).getByLabelText('Ürün ekle'));
    await user.click(await screen.findByRole('option', { name: /Filtre kahve/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Filtre kahve ürününü bölümden çıkar' }));
    expect(within(dialog).queryByRole('listitem', { name: 'Filtre kahve' })).toBeNull();
    await user.click(within(dialog).getByLabelText('Ürün ekle'));
    await user.click(await screen.findByRole('option', { name: /Filtre kahve/ }));
    const ayran = within(dialog).getByRole('listitem', { name: 'Ayran' });
    await user.type(within(ayran).getByLabelText('Ayran fiyat farkı'), '5');
    await user.click(within(ayran).getByRole('checkbox', { name: 'Varsayılan' }));
    // Filtre kahve klavyeyle başa alınır.
    within(dialog).getByRole('button', { name: 'Filtre kahve: sırasını değiştir' }).focus();
    await user.keyboard(' {ArrowUp} ');
    await user.click(within(dialog).getByRole('button', { name: 'Bölümü ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/set-slots')).toHaveLength(1));
    expect(await screen.findByText('Menü bölümü eklendi.')).toBeInTheDocument();
    expect(api.find('POST', '/pos/set-slots')[0].body).toEqual({
      businessId: BUSINESS_ID,
      name: 'İçecek seçimi',
      prompt: null,
      minSelect: 1,
      maxSelect: 1,
      allowRepeat: false,
      sourceCategoryId: null,
      items: [
        { menuItemId: FILTRE, priceDelta: 0, isDefault: false, active: true },
        { menuItemId: AYRAN, priceDelta: 500, isDefault: true, active: true },
      ],
    });
  });

  it('kaynak kategori seçilince ürün listesi gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}?sekme=bolumler`, { ...signedIn, routes: routes({ [`PATCH /pos/set-slots/${S_YAN}`]: { id: S_YAN } }) });
    await user.click(await screen.findByRole('button', { name: 'Patates bölümünü düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Menü bölümünü düzenle' });
    await user.click(within(dialog).getByRole('radio', { name: 'Bir satış kategorisinin ürünleri' }));
    expect(within(dialog).getByText(/Kategorinin bütün ürünleri \(2 ürün: Latte, Filtre kahve\)/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/set-slots/${S_YAN}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/set-slots/${S_YAN}`)[0].body).toMatchObject({ sourceCategoryId: CAT_ID, items: [] });
  });
});

describe('seçenekler: hazır notlar', () => {
  it('Enter ile ekler, aynı notta sunucunun mesajını gösterir, arşivler ve geri alır', async () => {
    const user = userEvent.setup();
    let posts = 0;
    const { api } = renderApp(`${PAGE}?sekme=notlar`, {
      ...signedIn,
      routes: routes({
        'POST /pos/note-presets': (r: FakeRequest) => (++posts === 2 ? reply(400, { statusCode: 400, code: 'POS_OPTIONS_INVALID', message: 'Bu not zaten listede.' }) : reply(201, { id: 'n9', text: r.body.text, sortOrder: 3, archived: false })),
        'PATCH /pos/note-presets/n1': { id: 'n1', text: 'Az pişmiş', sortOrder: 0, archived: true },
        'PATCH /pos/note-presets/n3': { id: 'n3', text: 'Acılı', sortOrder: 2, archived: false },
      }),
    });
    expect(await screen.findByRole('list', { name: 'Hazır notlar' })).toHaveTextContent('Az pişmiş');
    expect(screen.getByRole('tab', { name: 'Hazır notlar' })).toHaveAttribute('aria-selected', 'true');
    const input = screen.getByLabelText('Yeni not');
    await user.type(input, 'Bol buzlu{Enter}');
    await waitFor(() => expect(api.find('POST', '/pos/note-presets')).toHaveLength(1));
    expect(api.find('POST', '/pos/note-presets')[0].body).toEqual({ businessId: BUSINESS_ID, text: 'Bol buzlu' });
    await waitFor(() => expect(input).toHaveValue(''));

    await user.type(input, 'soğansız{Enter}');
    expect(await screen.findByText('Bu not zaten listede.')).toBeInTheDocument();
    expect(input).toHaveValue('soğansız');

    await user.click(screen.getByRole('button', { name: '"Az pişmiş" notunu arşivle' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/note-presets/n1')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/note-presets/n1')[0].body).toEqual({ archived: true });
    await user.click(screen.getByRole('button', { name: '"Acılı" notunu arşivden geri al' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/note-presets/n3')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/note-presets/n3')[0].body).toEqual({ archived: false });
  });

  it('notu yerinde düzenler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}?sekme=notlar`, { ...signedIn, routes: routes({ 'PATCH /pos/note-presets/n2': { id: 'n2', text: 'Soğansız olsun', sortOrder: 1, archived: false } }) });
    await user.click(await screen.findByRole('button', { name: '"Soğansız" notunu düzenle' }));
    const field = screen.getByLabelText('Not');
    await user.clear(field);
    await user.type(field, 'Soğansız olsun{Enter}');
    await waitFor(() => expect(api.find('PATCH', '/pos/note-presets/n2')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/note-presets/n2')[0].body).toEqual({ text: 'Soğansız olsun' });
  });
});

describe('katalog: POS-2', () => {
  it('menü rozeti, grup sayısı ve menü ürününün maliyet aralığı', async () => {
    renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Ürünler' });
    expect(within(table).getByText('1 seçim grubu')).toBeInTheDocument();
    expect(within(table).getByText('Menü')).toBeInTheDocument();
    expect(within(table).getByText('Maliyet ₺85,00–₺120,00')).toBeInTheDocument();
    expect(within(table).getByText(/Marj %.*eksik reçete/)).toBeInTheDocument();
  });

  it('ürüne seçim grubu ekler, sıralar ve sırayla gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes({ [`PATCH /pos/menu/items/${LATTE}`]: item(), [`PUT /pos/menu/items/${LATTE}/option-groups`]: { itemId: LATTE, groupIds: [] } }),
    });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    const list = await within(dialog).findByRole('list', { name: 'Seçim grupları' });
    expect(within(list).getByText('Süt')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Grupları yönet →' })).toHaveAttribute('href', '/panel/satis-ekrani/secenekler');
    await user.click(within(dialog).getByLabelText('Seçim grubu ekle'));
    await user.click(await screen.findByRole('option', { name: /^Boy/ }));
    within(dialog).getByRole('button', { name: 'Boy: sırasını değiştir' }).focus();
    await user.keyboard(' {ArrowUp} ');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/menu/items/${LATTE}/option-groups`)).toHaveLength(1));
    // POS-2b: koşullar her kayıtta tam liste gönderilir (verilmezse sunucu koşulları siler).
    expect(api.find('PUT', `/pos/menu/items/${LATTE}/option-groups`)[0].body).toEqual({ groupIds: [G_BOY, G_SUT], conditions: [] });
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[0].body).not.toHaveProperty('kind');
  });

  it('menü ürününe bölümleri alternatif grupla bağlar; tek kalan alternatifi reddeder', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes({ [`PATCH /pos/menu/items/${MENU_ID}`]: item({ id: MENU_ID }), [`PUT /pos/menu/items/${MENU_ID}/set-slots`]: { itemId: MENU_ID, slots: [] } }),
    });
    await user.click(await screen.findByRole('button', { name: 'Burger menü ürününü düzenle' }));
    await user.click(await screen.findByRole('combobox', { name: /^Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Kahveler' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    expect(within(dialog).getByRole('switch', { name: 'Menü ürünü (set menü)' })).toBeChecked();
    expect(within(dialog).getByText('Maliyet ₺85,00–₺120,00')).toBeInTheDocument();
    expect(within(dialog).getByText(/Eksik reçete/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Bölümü olmayan menü ürünü satış ekranında görünmez/)).toBeInTheDocument();
    for (const name of ['Ana yemek', 'Patates', 'İçecek']) {
      await user.click(await within(dialog).findByLabelText('Bölüm ekle'));
      await user.click(await screen.findByRole('option', { name: new RegExp(`^${name}`) }));
    }
    await user.type(within(dialog).getByLabelText('Patates alternatif grubu'), 'Yan');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText(/"Yan" alternatif grubunda tek bölüm var/)).toBeInTheDocument();
    expect(api.find('PATCH', `/pos/menu/items/${MENU_ID}`)).toHaveLength(0);

    await user.type(within(dialog).getByLabelText('İçecek alternatif grubu'), 'Yan');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/menu/items/${MENU_ID}/set-slots`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/menu/items/${MENU_ID}/set-slots`)[0].body).toEqual({
      slots: [
        { slotId: S_ANA, alternativeGroup: null },
        { slotId: S_YAN, alternativeGroup: 'Yan' },
        { slotId: S_ICECEK, alternativeGroup: 'Yan' },
      ],
    });
  }, 30_000);

  it('ürünü menü ürününe çevirince grup bağlarının kalkacağını söyler ve türü gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: routes({ [`PATCH /pos/menu/items/${LATTE}`]: item() }) });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    await user.click(within(dialog).getByRole('switch', { name: 'Menü ürünü (set menü)' }));
    expect(within(dialog).getByText(/1 seçim grubu bağı kaldırılır/)).toBeInTheDocument();
    expect(within(dialog).getByText(/KDV ve stok düşümü bileşenlerden gelir/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[0].body).toMatchObject({ kind: 'SET' });
    expect(api.find('PUT', `/pos/menu/items/${LATTE}/option-groups`)).toHaveLength(0);
  });

  it('kategori içinde ürünü klavyeyle taşır; tam sırayı gönderir, hata olursa eski sıraya döner', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes({ 'PUT /pos/menu/items/order': () => (++calls === 1 ? reply(500, { message: 'Sunucu hatası' }) : { ok: true }) }),
    });
    await screen.findByRole('table', { name: 'Ürünler' });
    expect(screen.getByText('Ürünleri sıralamak için bir kategori seçin.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Latte|Filtre kahve|Ayran): sırasını değiştir/ })).not.toBeInTheDocument();
    await user.click(within(screen.getByRole('list', { name: 'Kategoriler' })).getByRole('button', { name: /^Kahveler, / }));
    const names = () => within(screen.getByRole('table', { name: 'Ürünler' })).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[1].textContent);
    expect(names()[0]).toMatch(/^Latte/);

    const handle = screen.getByRole('button', { name: 'Filtre kahve: sırasını değiştir' });
    handle.focus();
    await user.keyboard(' ');
    expect(handle).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{ArrowUp}');
    expect(names()[0]).toMatch(/^Filtre kahve/);
    await user.keyboard(' ');
    await waitFor(() => expect(api.find('PUT', '/pos/menu/items/order')).toHaveLength(1));
    expect(api.find('PUT', '/pos/menu/items/order')[0].body).toEqual({ businessId: BUSINESS_ID, ids: [FILTRE, LATTE, AYRAN, MENU_ID] });
    // İlk istek başarısız: eski sıra geri gelir ve hata görünür.
    await waitFor(() => expect(names()[0]).toMatch(/^Latte/));
    expect(await screen.findByText('Sıralama kaydedilemedi; eski sıraya dönüldü.')).toBeInTheDocument();

    // Escape ile vazgeçilir, istek gitmez.
    screen.getByRole('button', { name: 'Filtre kahve: sırasını değiştir' }).focus();
    await user.keyboard(' {ArrowUp}{Escape}');
    expect(names()[0]).toMatch(/^Latte/);
    expect(api.find('PUT', '/pos/menu/items/order')).toHaveLength(1);
  });
});

describe('POS-2b: koşullu grup, ürün bayrakları, diller, stok kartından seçenek', () => {
  const STOCK_CHEDDAR = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
  const lookup = {
    items: [
      { id: STOCK_CHEDDAR, name: 'Cheddar', code: 'S-001', barcodes: [], brand: null, categoryName: 'Peynir', unitId: 'u-kg', displayUnitId: 'u-g', family: 'WEIGHT', lastCost: 40_000 },
      { id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2', name: 'Süt', code: 'S-002', barcodes: [], brand: null, categoryName: 'Süt ürünleri', unitId: 'u-lt', displayUnitId: null, family: 'VOLUME', lastCost: 3000 },
    ],
    units: [
      { id: 'u-g', name: 'Gram', abbreviation: 'g', family: 'WEIGHT', ratio: 0.001 },
      { id: 'u-kg', name: 'Kilogram', abbreviation: 'kg', family: 'WEIGHT', ratio: 1 },
      { id: 'u-lt', name: 'Litre', abbreviation: 'lt', family: 'VOLUME', ratio: 1 },
    ],
  };

  it('koşul yardımcıları: yalnız önceki grubun seçeneği kalır; liste tam gönderilir', () => {
    const optionGroup = new Map([['o1', G_SUT], ['o2', G_SUT], ['e1', G_EKSTRA], ['b1', G_BOY]]);
    const conds = { [G_EKSTRA]: ['o2', 'b1'], [G_BOY]: ['e1'], gone: ['o1'] };
    expect(pruneConditions([G_SUT, G_EKSTRA, G_BOY], conds, optionGroup)).toEqual({ [G_EKSTRA]: ['o2'], [G_BOY]: ['e1'] });
    // Ekstralar başa alınınca koşulu düşer.
    expect(pruneConditions([G_EKSTRA, G_SUT, G_BOY], conds, optionGroup)).toEqual({ [G_BOY]: ['e1'] });
    expect(conditionList([G_SUT, G_EKSTRA, G_BOY], { [G_BOY]: ['e1'], [G_EKSTRA]: [] })).toEqual([{ groupId: G_BOY, showWhenOptionIds: ['e1'] }]);
  });

  it('ürünün gruplarında "Şu seçilince sor": yalnız önceki grupların seçenekleri; koşul ve adet bayrağı gönderilir', async () => {
    const user = userEvent.setup();
    const latte = item({ optionGroupIds: [G_SUT, G_EKSTRA], optionGroupConditions: { [G_EKSTRA]: ['o2'] }, splitOptionsPerUnit: false });
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes({
        'GET /pos/menu': menu([latte, ...defaultItems().slice(1)]),
        [`PATCH /pos/menu/items/${LATTE}`]: latte,
        [`PUT /pos/menu/items/${LATTE}/option-groups`]: { itemId: LATTE, groupIds: [], conditions: {} },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    const list = await within(dialog).findByRole('list', { name: 'Seçim grupları' });
    // İlk grubun koşulu olmaz.
    expect(within(within(list).getByRole('listitem', { name: 'Süt' })).queryByLabelText(/Şu seçilince sor/)).not.toBeInTheDocument();
    const ekstra = within(list).getByRole('listitem', { name: 'Ekstralar' });
    expect(within(ekstra).getByText('Yulaf')).toBeInTheDocument();
    expect(within(ekstra).getByText(/Yalnız Yulaf seçilince sorulur/)).toBeInTheDocument();

    // Boy eklenir; koşulu Ekstra şurup ya da Tam yağlı olabilir (porsiyonun kendi seçenekleri yok).
    await user.click(within(dialog).getByLabelText('Seçim grubu ekle'));
    await user.click(await screen.findByRole('option', { name: /^Boy/ }));
    const boy = within(list).getByRole('listitem', { name: 'Boy' });
    await user.click(within(boy).getByLabelText('Boy: Şu seçilince sor'));
    const opts = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(opts).toEqual(expect.arrayContaining(['Tam yağlı', 'Yulaf', 'Ekstra şurup']));
    expect(opts).not.toContain('Orta');
    await user.click(screen.getByRole('option', { name: 'Ekstra şurup' }));
    await user.keyboard('{Escape}');

    // Adet boyunca dağıt anahtarı (yalnız üründe); tek satır anahtarı menü ürününde.
    expect(within(dialog).queryByRole('switch', { name: 'Fişte tek satır yazdır' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('switch', { name: 'Seçenekleri adet boyunca dağıt' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/menu/items/${LATTE}/option-groups`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/menu/items/${LATTE}/option-groups`)[0].body).toEqual({
      groupIds: [G_SUT, G_EKSTRA, G_BOY],
      conditions: [
        { groupId: G_EKSTRA, showWhenOptionIds: ['o2'] },
        { groupId: G_BOY, showWhenOptionIds: ['e1'] },
      ],
    });
    expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)[0].body).toMatchObject({ splitOptionsPerUnit: true });
  });

  it('grup başa alınınca koşulu düşer ve söylenir; yalnız koşul değişince de tam liste gider', async () => {
    const user = userEvent.setup();
    const latte = item({ optionGroupIds: [G_SUT, G_EKSTRA], optionGroupConditions: { [G_EKSTRA]: ['o2'] } });
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes({ 'GET /pos/menu': menu([latte, ...defaultItems().slice(1)]), [`PATCH /pos/menu/items/${LATTE}`]: latte, [`PUT /pos/menu/items/${LATTE}/option-groups`]: { itemId: LATTE, groupIds: [], conditions: {} } }),
    });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    // Grup değişmeden kaydedilince bağlar gönderilmez (koşul korunur).
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${LATTE}`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/menu/items/${LATTE}/option-groups`)).toHaveLength(0);

    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const again = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    within(again).getByRole('button', { name: 'Ekstralar: sırasını değiştir' }).focus();
    await user.keyboard(' {ArrowUp} ');
    expect(await within(again).findByText(/Ekstralar artık ilk sırada; koşulu kaldırıldı/)).toBeInTheDocument();
    await user.click(within(again).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/menu/items/${LATTE}/option-groups`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/menu/items/${LATTE}/option-groups`)[0].body).toEqual({ groupIds: [G_EKSTRA, G_SUT], conditions: [] });
  }, 30_000);

  it('B·A1/04 menü ürününde tek satır için istasyon uyarısı', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: routes({ [`PATCH /pos/menu/items/${MENU_ID}`]: item({ id: MENU_ID }) }) });
    await user.click(await screen.findByRole('button', { name: 'Burger menü ürününü düzenle' }));
    await user.click(await screen.findByRole('combobox', { name: /^Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Kahveler' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    expect(within(dialog).queryByRole('switch', { name: 'Seçenekleri adet boyunca dağıt' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('switch', { name: 'Fişte tek satır yazdır' }));
    expect(within(dialog).getByText(/Bileşenleri kendi istasyonlarına göndermek için/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${MENU_ID}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/menu/items/${MENU_ID}`)[0].body).toMatchObject({ printAsSingleLine: true });
    expect(api.find('PATCH', `/pos/menu/items/${MENU_ID}`)[0].body).not.toHaveProperty('splitOptionsPerUnit');
  });

  it('seçim grubu, seçenek ve menü bölümünde "Diğer diller"; yalnız değişen gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, {
      ...signedIn,
      routes: routes({
        'GET /pos/option-groups': { groups: [group({ nameI18n: { ru: 'Молоко' }, options: [option('o1', 'Tam yağlı', { isDefault: true }), option('o2', 'Yulaf', { nameI18n: { en: 'Oat' } })] }), ...groups().slice(1)] },
        [`PATCH /pos/option-groups/${G_SUT}`]: { id: G_SUT },
        [`PATCH /pos/set-slots/${S_ANA}`]: { id: S_ANA },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Süt grubunu düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Seçim grubunu düzenle' });
    await user.click(within(dialog).getByRole('button', { name: 'Diğer diller (1)' }));
    await user.type(within(within(dialog).getByRole('region', { name: 'Diğer diller (1)' })).getByLabelText('İngilizce ad'), 'Milk');
    const yulaf = within(dialog).getByRole('listitem', { name: 'Yulaf' });
    await user.click(within(yulaf).getByRole('button', { name: 'Yulaf: diğer diller (1)' }));
    const en = within(yulaf).getByLabelText('İngilizce ad');
    await user.clear(en);
    await user.type(en, 'Oat milk');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/option-groups/${G_SUT}`)).toHaveLength(1));
    const body = api.find('PATCH', `/pos/option-groups/${G_SUT}`)[0].body;
    expect(body.nameI18n).toEqual({ en: 'Milk', ru: 'Молоко' });
    expect(body.options).toEqual([
      { id: 'o1', name: 'Tam yağlı', priceDelta: 0, isDefault: true, active: true },
      { id: 'o2', name: 'Yulaf', priceDelta: 0, isDefault: false, active: true, nameI18n: { en: 'Oat milk' } },
    ]);

    await user.click(screen.getByRole('tab', { name: 'Menü bölümleri' }));
    await user.click(await screen.findByRole('button', { name: 'Ana yemek bölümünü düzenle' }));
    const sd = await screen.findByRole('dialog', { name: 'Menü bölümünü düzenle' });
    await user.click(within(sd).getByRole('button', { name: 'Diğer diller' }));
    await user.type(within(sd).getByLabelText('İngilizce ad'), 'Main course');
    await user.click(within(sd).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/set-slots/${S_ANA}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/set-slots/${S_ANA}`)[0].body).toMatchObject({ nameI18n: { en: 'Main course' } });
  });

  it('stok kartından ürünlere seçenek: kart, miktar ve birim, ek fiyat, yeni grup, ürünler; sonuç sayıları', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, {
      ...signedIn,
      routes: routes({
        'GET /stock/products/lookup': lookup,
        'POST /pos/option-groups/from-stock': reply(201, { groupId: 'g-new', optionId: 'o-new', saleKey: 'k', items: 2, linked: 2, recipesCreated: 1 }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Stok kartından ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stok kartından seçenek ekle' });
    await user.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    expect(await within(dialog).findByText('Bir stok kartı seçin.')).toBeInTheDocument();
    expect(api.find('POST', '/pos/option-groups/from-stock')).toHaveLength(0);

    await user.click(within(dialog).getByLabelText(/Stok kartı/));
    await user.click(await screen.findByRole('option', { name: /Cheddar/ }));
    // Birim kartın ailesinden; gösterim birimi önce.
    expect(within(dialog).getByLabelText(/^Birim/)).toHaveTextContent('Gram (g)');
    expect(within(dialog).getByLabelText(/^Seçenek adı/)).toHaveAttribute('placeholder', 'Cheddar');
    await user.type(within(dialog).getByLabelText(/^Miktar/), '30');
    await user.type(within(dialog).getByLabelText(/^Seçenek adı/), 'Ekstra cheddar');
    await user.type(within(dialog).getByLabelText(/^Ek fiyat/), '15');
    await user.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    expect(await within(dialog).findByText('En az bir ürün seçin.')).toBeInTheDocument();

    await user.click(within(dialog).getByLabelText(/^Ürünler/));
    await user.click(await screen.findByRole('option', { name: 'Latte' }));
    // Liste açık kalır (çoklu seçim); menü ürünleri listelenmez.
    expect(screen.queryByRole('option', { name: 'Burger menü' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: 'Filtre kahve' }));
    await user.keyboard('{Escape}');
    await user.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/option-groups/from-stock')).toHaveLength(1));
    expect(api.find('POST', '/pos/option-groups/from-stock')[0].body).toEqual({
      businessId: BUSINESS_ID,
      stockProductId: STOCK_CHEDDAR,
      quantity: 30,
      unitId: 'u-g',
      optionName: 'Ekstra cheddar',
      priceDelta: 1500,
      groupName: 'Ekstralar',
      itemIds: [LATTE, FILTRE],
    });
    const done = await within(dialog).findByRole('status');
    expect(done).toHaveTextContent('"Ekstra cheddar" 2 ürüne eklendi; grup 2 ürüne yeni bağlandı. 1 menü reçetesi açıldı.');
  });

  it('stok kartından seçenek: var olan gruba eklenir; sunucu hatası gösterilir; stok kartı yoksa yönlendirir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, {
      ...signedIn,
      routes: routes({
        'GET /stock/products/lookup': lookup,
        'POST /pos/option-groups/from-stock': reply(400, { statusCode: 400, message: 'Cheddar: birim çevrilemedi.' }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Stok kartından ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stok kartından seçenek ekle' });
    await user.click(within(dialog).getByLabelText(/Stok kartı/));
    await user.click(await screen.findByRole('option', { name: /Cheddar/ }));
    await user.type(within(dialog).getByLabelText(/^Miktar/), '0,5');
    await user.click(within(dialog).getByRole('radio', { name: 'Var olan grup' }));
    await user.click(within(dialog).getByLabelText(/^Seçim grubu/));
    const groupOpts = (await screen.findAllByRole('option')).map((o) => o.textContent);
    // Porsiyon grubuna stok seçeneği eklenmez.
    expect(groupOpts).toEqual(['Süt', 'Ekstralar']);
    await user.click(screen.getByRole('option', { name: 'Ekstralar' }));
    await user.click(within(dialog).getByLabelText(/^Ürünler/));
    await user.click(await screen.findByRole('option', { name: 'Latte' }));
    await user.keyboard('{Escape}');
    await user.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    expect(await within(dialog).findByText('Cheddar: birim çevrilemedi.')).toBeInTheDocument();
    expect(api.find('POST', '/pos/option-groups/from-stock')[0].body).toMatchObject({ quantity: 0.5, unitId: 'u-g', groupId: G_EKSTRA });
    expect(api.find('POST', '/pos/option-groups/from-stock')[0].body).not.toHaveProperty('priceDelta');
    expect(api.find('POST', '/pos/option-groups/from-stock')[0].body).not.toHaveProperty('groupName');
    expect(api.find('POST', '/pos/option-groups/from-stock')[0].body).not.toHaveProperty('optionName');
  });

  it('stok kartı yoksa ne yapılacağını söyler', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /stock/products/lookup': { items: [], units: [] } }) });
    await user.click(await screen.findByRole('button', { name: 'Stok kartından ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stok kartından seçenek ekle' });
    expect(await within(dialog).findByText(/Henüz stok kartı yok/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Stok kartları' })).toHaveAttribute('href', '/panel/stok/urunler');
  });
});

it('B·P90/12 çok satırlı eklemede boş ve tekrarlı notları atlar, başarısız satırdan devam eder', async () => {
  const user = userEvent.setup();
  let n = 0;
  const { api } = renderApp(PAGE + '?sekme=notlar', { ...signedIn, routes: routes({
    'POST /pos/note-presets': () => ++n === 2 ? reply(400, { message: 'Not eklenemedi.' }) : reply(201, { id: 'not' }),
  }) });
  const input = await screen.findByLabelText('Yeni not');
  await user.type(input, 'Sıcak{Shift>}{Enter}Sıcak{Enter}{Enter}Soğuk{/Shift}{Enter}');
  await waitFor(() => expect(input).toHaveValue('Soğuk'));
  expect(api.find('POST', '/pos/note-presets').map(r => r.body.text)).toEqual(['Sıcak', 'Soğuk']);
});

it('kasada sık yazılan notu hazır nota çevirir, kullanılmayanları topluca arşivler; eski sunucuya sormaz', async () => {
  const user = userEvent.setup();
  const notes = [{ id: 'n1', text: 'Bol buzlu', sortOrder: 0, archived: false }, { id: 'n2', text: 'Ilık', sortOrder: 1, archived: false }];
  const asks = (suggestions: boolean) => renderApp(PAGE + '?sekme=notlar', { ...signedIn, routes: routes({
    'GET /pos/note-presets': { notes, suggestions },
    'GET /pos/note-presets/suggestions': { days: 60, suggestions: [{ text: 'Az pişmiş', uses: 42, days: 18, items: ['Köfte', 'Biftek'] }], unused: [{ id: 'n1', text: 'Bol buzlu' }, { id: 'n2', text: 'Ilık' }] },
    'POST /pos/note-presets': { id: 'n3', text: 'Az pişmiş', sortOrder: 2, archived: false },
    'PATCH /pos/note-presets/n1': {}, 'PATCH /pos/note-presets/n2': {},
  }) });
  const { api, unmount } = asks(true);
  await user.click(await screen.findByRole('button', { name: '"Az pişmiş" notunu hazır nota çevir' }));
  await waitFor(() => expect(api.find('POST', '/pos/note-presets')[0]?.body).toEqual({ businessId: BUSINESS_ID, text: 'Az pişmiş' }));
  expect(screen.getByText(/18 günde 42 kez/)).toHaveTextContent('en çok: Köfte, Biftek');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Hepsini arşivle' })).toBeEnabled());
  await user.click(screen.getByRole('button', { name: 'Hepsini arşivle' }));
  await waitFor(() => expect(['n1', 'n2'].map((id) => api.find('PATCH', `/pos/note-presets/${id}`)[0]?.body)).toEqual([{ archived: true }, { archived: true }]));
  unmount();
  const old = asks(false);
  await screen.findByRole('list', { name: 'Hazır notlar' });
  expect(old.api.find('GET', '/pos/note-presets/suggestions')).toEqual([]);
});
