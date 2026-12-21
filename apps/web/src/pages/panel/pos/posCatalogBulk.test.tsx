/** P3: katalogda toplu seçim (taşı, arşivle, arşivden çıkar), başlık sayacı, ürün ayrıntısında günlük sınır ve rapor grupları. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuCategory, MenuItem as PosMenuItem } from '../../../lib/pos';
import { groupBody, limitSummary, parseLimit, restoreText, selectedText, toggleAll, toggleOne, visibleSelection } from '../../../lib/posCatalogBulk';
import type { ReportGroup } from '../../../lib/salesReports';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const LATTE = '77777777-7777-4777-8777-777777777777';
const FILTRE = '77777777-7777-4777-8777-777777777778';
const OLD = '77777777-7777-4777-8777-777777777779';
const OLD2 = '77777777-7777-4777-8777-77777777777a';
const CAT = '88888888-8888-4888-8888-888888888888';
const SWEET = '88888888-8888-4888-8888-888888888889';
const PATH = '/panel/satis-ekrani/katalog';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT', SALES_VIEW: 'ACCOUNT', SALES_MANAGE: 'ACCOUNT' }, modules: { POS: true, STOCK: true, SALES: true } } as MyAccess;
}

const item = (over: Partial<PosMenuItem> = {}): PosMenuItem => ({
  id: LATTE,
  name: 'Latte',
  code: 'LT',
  barcode: null,
  productKey: 'c:lt',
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

const menu = (): MenuAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }],
  productCategories: [],
  categories: [cat({}), cat({ id: SWEET, name: 'Tatlılar', sortOrder: 1, itemCount: 0 })],
  items: [
    item(),
    item({ id: FILTRE, name: 'Filtre kahve', code: null, productKey: 'n:filtre kahve', price: 4500, sortOrder: 1 }),
    item({ id: OLD, name: 'Eski kek', code: null, productKey: 'n:eski kek', archived: true, sortOrder: 2 }),
    item({ id: OLD2, name: 'Eski kurabiye', code: 'KR', productKey: 'c:kr', archived: true, sortOrder: 3 }),
  ],
} as MenuAdmin);

const group = (over: Partial<ReportGroup> = {}): ReportGroup => ({ id: 'g1', name: 'Sıcak içecekler', reportType: 'PRODUCT', accountingCode: '600.01', description: null, archived: false, updatedAt: '2026-12-01T00:00:00Z', items: [{ key: 'n:çay', name: 'Çay' }], ...over });

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': menu(),
  'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
  'GET /pos/option-groups': { groups: [] },
  'GET /pos/set-slots': { slots: [] },
  'GET /pos/menu/sales': { days: 30, items: [] },
  'GET /pos/menu/price-batches/last': { batch: null },
  [`GET /pos/menu/items/${LATTE}/sales`]: { days: 30, quantity: 0, revenue: 0, receipts: 0, daily: [] },
  [`GET /pos/menu/items/${LATTE}/price-history`]: { changes: [] },
  [`GET /pos/menu/items/${LATTE}/daily-limits`]: { branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', limits: [0, 0, 0, 0, 0, 0, 0], remaining: null, canEdit: true }] },
  'GET /sales-report-groups': { canManage: true, groups: [group(), group({ id: 'g2', name: 'Kahveler grubu', accountingCode: null, items: [{ key: 'c:lt', name: 'Latte' }] })] },
  ...extra,
});

describe('yardımcılar (P3)', () => {
  it('seçim yalnız görünen satırları sayar; tümünü seç ikinci basışta temizler', () => {
    const rows = [{ id: 'a' }, { id: 'b' }];
    expect(visibleSelection(new Set(['a', 'gizli']), rows)).toEqual(['a']);
    const all = toggleAll(new Set(['a']), rows);
    expect([...all].sort()).toEqual(['a', 'b']);
    expect([...toggleAll(all, rows)]).toEqual([]);
    expect([...toggleOne(new Set(['a']), 'a')]).toEqual([]);
    expect(selectedText(1200)).toBe('1.200 ürün seçildi');
    expect(restoreText({ restored: 2, ids: [], skipped: [{ id: 'x', name: 'X', reason: '' }] })).toBe('2 ürün arşivden çıkarıldı, 1 ürün atlandı.');
  });

  it('günlük sınır özeti ve alan doğrulaması', () => {
    expect(limitSummary([0, 0, 0, 0, 0, 0, 0])).toBe('Sınır yok');
    expect(limitSummary([20, 20, 20, 20, 20, 20, 20])).toBe('Her gün 20');
    expect(limitSummary([10, 0, 0, 0, 40, 0, 0])).toBe('Pzt 10 · Cum 40');
    expect(parseLimit('')).toBe(0);
    expect(parseLimit(' 15 ')).toBe(15);
    expect(parseLimit('-1')).toBeNull();
    expect(parseLimit('1,5')).toBeNull();
  });

  it('rapor grubu gövdesi: ürün kodla bağlanır, diğer üyeler korunur, çıkarınca yalnız ürün düşer', () => {
    const g = group({ items: [{ key: 'n:çay', name: 'Çay' }, { key: 'c:sm', name: 'Simit' }] });
    expect(groupBody(g, { name: 'Latte', productKey: 'c:lt' }, true).items).toEqual([{ name: 'Çay' }, { name: 'Simit', code: 'sm' }, { name: 'Latte', code: 'lt' }]);
    expect(groupBody({ ...g, items: [...g.items, { key: 'c:lt', name: 'Latte' }] }, { name: 'Latte', productKey: 'c:lt' }, false).items).toEqual([{ name: 'Çay' }, { name: 'Simit', code: 'sm' }]);
    expect(groupBody(g, { name: 'Filtre', productKey: 'n:filtre' }, true).items.at(-1)).toEqual({ name: 'Filtre' });
  });
});

describe('katalog toplu işlemleri (M42, M47)', () => {
  it('başlıkta satıştaki ürün sayısı görünür', async () => {
    renderApp(PATH, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Satış kataloğu (2)' })).toBeInTheDocument();
  });

  it('seç → tümünü seç → taşı: seçili ürünler hedef kategoriye gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?isletme=${BUSINESS_ID}`, {
      ...signedIn,
      routes: routes({ 'POST /pos/menu/items/bulk-move': (r: FakeRequest) => reply(200, { moved: r.body.ids.length, category: 'Tatlılar' }) }),
    });
    await user.click(await screen.findByRole('button', { name: 'Seç' }));
    const bar = within(screen.getByRole('region', { name: 'Toplu işlemler' }));
    expect(bar.getByRole('status')).toHaveTextContent('Ürün seçin');
    expect(bar.getByRole('button', { name: 'Taşı' })).toBeDisabled();
    const table = screen.getByRole('table', { name: 'Ürünler' });
    await user.click(within(table).getByRole('checkbox', { name: 'Görünen 2 ürünün tümünü seç' }));
    expect(bar.getByRole('status')).toHaveTextContent('2 ürün seçildi');
    await user.click(within(table).getByRole('checkbox', { name: 'Filtre kahve ürününü seç' }));
    expect(bar.getByRole('status')).toHaveTextContent('1 ürün seçildi');
    await user.click(bar.getByRole('button', { name: 'Taşı' }));
    const dialog = within(await screen.findByRole('dialog', { name: '1 ürünü taşı' }));
    expect(dialog.getByRole('button', { name: 'Taşı' })).toBeDisabled();
    await user.click(dialog.getByRole('combobox', { name: 'Hedef kategori' }));
    await user.click(await screen.findByRole('option', { name: 'Tatlılar' }));
    await user.click(dialog.getByRole('button', { name: 'Taşı' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items/bulk-move')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items/bulk-move')[0].body).toEqual({ businessId: BUSINESS_ID, ids: [LATTE], menuCategoryId: SWEET });
    expect(await screen.findByText('1 ürün "Tatlılar" kategorisine taşındı.')).toBeInTheDocument();
  });

  it('toplu arşiv onay ister, sonra "Geri al" aynı ürünleri arşivden çıkarır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?isletme=${BUSINESS_ID}`, {
      ...signedIn,
      routes: routes({
        'POST /pos/menu/items/bulk-archive': (r: FakeRequest) => reply(200, { archived: r.body.ids.length, ids: r.body.ids }),
        'POST /pos/menu/items/bulk-unarchive': (r: FakeRequest) => reply(200, { restored: r.body.ids.length, ids: r.body.ids, skipped: [] }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Seç' }));
    const table = screen.getByRole('table', { name: 'Ürünler' });
    await user.click(within(table).getByRole('checkbox', { name: 'Görünen 2 ürünün tümünü seç' }));
    await user.click(within(screen.getByRole('region', { name: 'Toplu işlemler' })).getByRole('button', { name: 'Arşivle' }));
    const confirm = within(await screen.findByRole('dialog', { name: 'Arşivlensin mi?' }));
    expect(confirm.getByText(/2 seçili ürün/)).toBeInTheDocument();
    await user.click(confirm.getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items/bulk-archive')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items/bulk-archive')[0].body).toEqual({ businessId: BUSINESS_ID, ids: [LATTE, FILTRE] });
    expect(await screen.findByText('2 ürün arşivlendi.')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items/bulk-unarchive')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items/bulk-unarchive')[0].body.ids).toEqual([LATTE, FILTRE]);
  });

  it('arşiv görünümünde "Arşivden çıkar"; atlanan ürünler nedeniyle listelenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?isletme=${BUSINESS_ID}&arsiv=1`, {
      ...signedIn,
      routes: routes({
        'POST /pos/menu/items/bulk-unarchive': () => reply(200, { restored: 1, ids: [OLD], skipped: [{ id: OLD2, name: 'Eski kurabiye', reason: 'KR kısa kodu "Kurabiye" ürününde kullanılıyor.' }] }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Seç' }));
    const bar = within(screen.getByRole('region', { name: 'Toplu işlemler' }));
    expect(bar.queryByRole('button', { name: 'Taşı' })).toBeNull();
    await user.click(within(screen.getByRole('table', { name: 'Ürünler' })).getByRole('checkbox', { name: 'Görünen 2 ürünün tümünü seç' }));
    await user.click(bar.getByRole('button', { name: 'Arşivden çıkar' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items/bulk-unarchive')).toHaveLength(1));
    expect(await screen.findByText(/1 ürün arşivden çıkarıldı, 1 ürün atlandı/)).toBeInTheDocument();
    expect(screen.getByText(/KR kısa kodu "Kurabiye" ürününde kullanılıyor/)).toBeInTheDocument();
  });
});

describe('ürün ayrıntısı: günlük sınır ve rapor grupları (M32, M20)', () => {
  it('günlük sınır şube şube gösterilir ve panelden yazılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}/urun/${LATTE}`, {
      ...signedIn,
      routes: routes({
        [`PUT /pos/menu/items/${LATTE}/daily-limits`]: (r: FakeRequest) => reply(200, { branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', limits: r.body.limits, remaining: 20, canEdit: true }] }),
      }),
    });
    const card = within(await screen.findByRole('region', { name: 'Günlük satış sınırı' }));
    expect(await card.findByText('Sınır yok')).toBeInTheDocument();
    await user.click(card.getByRole('button', { name: 'Kadıköy şubesinin günlük sınırını düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Günlük satış sınırı' }));
    await user.type(dialog.getByLabelText('Pazartesi'), 'x');
    expect(dialog.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await user.clear(dialog.getByLabelText('Pazartesi'));
    await user.type(dialog.getByLabelText('Pazartesi'), '20');
    await user.click(dialog.getByRole('button', { name: 'Pazartesiyi her güne uygula' }));
    await user.clear(dialog.getByLabelText('Pazar'));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/menu/items/${LATTE}/daily-limits`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/menu/items/${LATTE}/daily-limits`)[0].body).toEqual({ branchId: BRANCH_ID, limits: [20, 20, 20, 20, 20, 20, 0] });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Günlük satış sınırı' })).toBeNull());
  });

  it('rapor grupları: üye olunan işaretli; işaretleyince grup diğer üyeleriyle kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}/urun/${LATTE}`, {
      ...signedIn,
      routes: routes({ 'PATCH /sales-report-groups/g1': (r: FakeRequest) => reply(200, group({ items: r.body.items })) }),
    });
    const card = within(await screen.findByRole('region', { name: 'Rapor grupları' }));
    expect(await card.findByRole('checkbox', { name: 'Kahveler grubu' })).toBeChecked();
    const hot = card.getByRole('checkbox', { name: 'Sıcak içecekler (600.01)' });
    expect(hot).not.toBeChecked();
    await user.click(hot);
    await waitFor(() => expect(api.find('PATCH', '/sales-report-groups/g1')).toHaveLength(1));
    expect(api.find('PATCH', '/sales-report-groups/g1')[0].body).toEqual({ reportType: 'PRODUCT', name: 'Sıcak içecekler', accountingCode: '600.01', items: [{ name: 'Çay' }, { name: 'Latte', code: 'lt' }] });
  });

  it('satış raporu yetkisi yoksa rapor grupları kartı görünmez', async () => {
    const a = posAccess();
    const noSales = { ...a, permissions: { ...a.permissions, SALES_VIEW: undefined, SALES_MANAGE: undefined } } as unknown as MyAccess;
    const { api } = renderApp(`${PATH}/urun/${LATTE}`, { ...signedIn, routes: routes(signedInRoutes(noSales)) });
    expect(await screen.findByRole('region', { name: 'Günlük satış sınırı' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Rapor grupları' })).toBeNull();
    expect(api.find('GET', '/sales-report-groups')).toHaveLength(0);
  });
});
