/**
 * Seçim grubu "geçici kapalı" ve soru metni çevirileri: detay sayfasında
 * "Geçici kapat / Satışa aç", listede durum rozeti, düzenleme pencerelerinde
 * soru metninin diğer dilleri ve satış ekranında seçili dilde soru.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuItem as PosMenuItem, NotePresetAdmin, OptionGroupAdmin, OptionRecipes, SaleOptionGroup, SaleSlot, SetSlotAdmin } from '../../../lib/pos';
import { localizeGroup, localizeGroups, localizeSlots } from '../../../lib/posOptions';
import { ACCOUNT_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { groupPauseImpact } from './optionShared';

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

describe('dil yardımcıları', () => {
  const g: SaleOptionGroup = { id: 'g', name: 'Süt', prompt: 'Hangi süt olsun?', kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false, options: [], nameI18n: { en: 'Milk' }, promptI18n: { en: 'Which milk?', ru: 'Какое молоко?' } };
  it('seçili dilde ad ve soru; çevirisi olmayan dilde Türkçe', () => {
    expect(localizeGroup(g, 'en')).toMatchObject({ name: 'Milk', prompt: 'Which milk?' });
    expect(localizeGroup(g, 'ru')).toMatchObject({ name: 'Süt', prompt: 'Какое молоко?' });
    expect(localizeGroup(g, 'nl')).toBe(g);
    expect(localizeGroup(g, 'tr')).toBe(g);
    expect(localizeGroups([g], 'en')[0].prompt).toBe('Which milk?');
  });
  it('set menü bölümlerinin adı ve sorusu', () => {
    const s: SaleSlot = { id: 's', name: 'İçecek', prompt: 'İçeceğinizi seçin', minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null, components: [], promptI18n: { en: 'Pick a drink' } };
    const item = { id: 'm', slots: [s] };
    expect(localizeSlots(item, 'en').slots[0]).toMatchObject({ name: 'İçecek', prompt: 'Pick a drink' });
    expect(localizeSlots(item, 'tr')).toBe(item);
    expect(localizeSlots({ id: 'x', slots: [{ ...s, promptI18n: undefined }] }, 'en').slots[0].prompt).toBe('İçeceğinizi seçin');
  });
  it('geçici kapatmanın etkisi grup türüne göre söylenir', () => {
    expect(groupPauseImpact({ kind: 'OPTION', minSelect: 0, items: [{ name: 'Latte' }] })).toBe('İsteğe bağlı grup: Latte satılmaya devam eder, bu soru sorulmaz.');
    expect(groupPauseImpact({ kind: 'OPTION', minSelect: 1, items: [{ name: 'Latte' }] })).toMatch(/^Zorunlu grup: Latte satış ekranından ve QR menüden kalkar/);
    expect(groupPauseImpact({ kind: 'PORTION', minSelect: 1, items: [] })).toBe('Hiçbir üründe kullanılmıyor.');
  });
});

describe('seçim grubu geçici kapalı', () => {
  it('detayda onayla kapatılır; etkisi söylenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}/${G_SUT}`, { ...signedIn, routes: routes({ [`POST /pos/option-groups/${G_SUT}/pause`]: { id: G_SUT, paused: true } }) });
    expect(await screen.findByRole('heading', { name: 'Süt', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Satışta')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Geçici kapat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Grubu geçici kapat' });
    expect(dialog).toHaveTextContent('Zorunlu grup: Latte satış ekranından ve QR menüden kalkar');
    await user.click(within(dialog).getByRole('button', { name: 'Geçici kapat' }));
    await waitFor(() => expect(api.find('POST', `/pos/option-groups/${G_SUT}/pause`)).toHaveLength(1));
    expect(await screen.findByText('Grup geçici kapatıldı; satış ekranında ve QR menüde sorulmaz.')).toBeInTheDocument();
  });

  it('kapalı grup uyarı ve "Satışa aç" ile görünür; açma onaysız gönderilir', async () => {
    const user = userEvent.setup();
    const paused = groups().map((g) => (g.id === G_SUT ? { ...g, paused: true, pausedAt: '2026-12-20T09:00:00.000Z' } : g));
    const { api } = renderApp(`${PAGE}/${G_SUT}`, {
      ...signedIn,
      routes: routes({ 'GET /pos/option-groups': { groups: paused }, [`POST /pos/option-groups/${G_SUT}/resume`]: { id: G_SUT, paused: false } }),
    });
    expect(await screen.findByRole('heading', { name: 'Süt', level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/^Geçici kapalı\. Zorunlu grup/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Satışa aç' }));
    await waitFor(() => expect(api.find('POST', `/pos/option-groups/${G_SUT}/resume`)).toHaveLength(1));
    expect(await screen.findByText('Grup yeniden satışta.')).toBeInTheDocument();
  });

  it('sunucu hatası sayfada gösterilir', async () => {
    const user = userEvent.setup();
    renderApp(`${PAGE}/${G_BOY}`, {
      ...signedIn,
      routes: routes({
        [`GET /pos/option-owner/${G_BOY}`]: { kind: 'group', businessId: BUSINESS_ID },
        [`GET /pos/option-groups/${G_BOY}/recipes`]: { ...recipes(), group: { id: G_BOY, name: 'Boy', kind: 'PORTION' }, options: [] },
        [`POST /pos/option-groups/${G_BOY}/pause`]: reply(400, { message: 'Arşivli grup geçici kapatılamaz; önce arşivden çıkarın.' }),
      }),
    });
    expect(await screen.findByRole('heading', { name: 'Boy', level: 1 })).toBeInTheDocument();
    // Kullanılmayan grup onaysız kapatılır.
    await user.click(screen.getByRole('button', { name: 'Geçici kapat' }));
    expect(await screen.findByText('Arşivli grup geçici kapatılamaz; önce arşivden çıkarın.')).toBeInTheDocument();
  });

  it('listede kapalı grup rozetle görünür', async () => {
    const paused = groups().map((g) => (g.id === G_SUT ? { ...g, paused: true } : g));
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /pos/option-groups': { groups: paused } }) });
    const link = await screen.findByRole('link', { name: 'Süt grubunun ayrıntısı' });
    const row = link.closest('tr')!;
    expect(within(row).getByText('Geçici kapalı')).toBeInTheDocument();
  });
});

describe('soru metni çevirisi', () => {
  it('grup düzenlemede soru metninin diğer dilleri gönderilir; değişmeyen alan gönderilmez', async () => {
    const user = userEvent.setup();
    const withLang = groups().map((g) => (g.id === G_SUT ? { ...g, promptI18n: { ru: 'Какое молоко?' } } : g));
    const { api } = renderApp(`${PAGE}/${G_SUT}`, { ...signedIn, routes: routes({ 'GET /pos/option-groups': { groups: withLang }, [`PATCH /pos/option-groups/${G_SUT}`]: { id: G_SUT } }) });
    expect(await screen.findByRole('heading', { name: 'Süt', level: 1 })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Seçim grubunu düzenle' });
    await user.click(within(dialog).getByRole('button', { name: /Soru metni: diğer diller \(1\)/ }));
    await user.type(within(dialog).getByLabelText('İngilizce soru metni'), 'Which milk?');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/option-groups/${G_SUT}`)).toHaveLength(1));
    const body = api.find('PATCH', `/pos/option-groups/${G_SUT}`)[0].body as Record<string, unknown>;
    expect(body.promptI18n).toEqual({ en: 'Which milk?', ru: 'Какое молоко?' });
    expect(body).not.toHaveProperty('nameI18n');
  });

  it('menü bölümü düzenlemede soru metninin diğer dilleri gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PAGE}/bolum/${S_ANA}`, { ...signedIn, routes: routes({ [`PATCH /pos/set-slots/${S_ANA}`]: { id: S_ANA } }) });
    expect(await screen.findByRole('heading', { name: 'Ana yemek', level: 1 })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Menü bölümünü düzenle' });
    await user.click(within(dialog).getByRole('button', { name: /Soru metni: diğer diller/ }));
    await user.type(within(dialog).getByLabelText('Hollandaca soru metni'), 'Kies uw gerecht');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/set-slots/${S_ANA}`)).toHaveLength(1));
    expect((api.find('PATCH', `/pos/set-slots/${S_ANA}`)[0].body as Record<string, unknown>).promptI18n).toEqual({ nl: 'Kies uw gerecht' });
  });
});
