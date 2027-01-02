/** QR menü taslağı (docs/sozlesme/qr-menu-taslagi.md) ve kanala özel içerik (qr-menu-icerigi.md). */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { changeText, newRanks, withLive } from './draftContent';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const CAY = '77777777-7777-4777-8777-777777777771';
const KEK = '77777777-7777-4777-8777-777777777772';
const TOST = '77777777-7777-4777-8777-777777777773';
const ICECEK = '88888888-8888-4888-8888-888888888881';
const YIYECEK = '88888888-8888-4888-8888-888888888882';
const BASE = `/pos/delivery/${BRANCH_ID}`;
const DRAFT = `${BASE}/qr-menu/draft`;
const PAGE = '/panel/satis-ekrani/paket/menu';

function access(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}
const row = (itemId: string, rank: number, over = {}) => ({ itemId, hidden: false, rank, description: '', allergens: '', ...over });
const content = (over = {}) => ({ color: '#167461', theme: 'LIGHT', logo: '', cover: '', slides: [], wifi: '', social: '', reviews: '', showRequestPrice: true, products: [row(CAY, 0), row(TOST, 5)], ...over });
const switches = { published: true, orders: true, calls: false, validateProductRequest: false, gps: false, start: '08:00', end: '23:00' };
const panel = (over = {}) => ({
  acceptsMenuDraft: true, acceptsAppSettings: true, contentChannels: ['QR', 'APP', 'KIOSK'], priceSources: ['QR_ORDER', 'BRANCH', 'DINE_IN', 'TAKEAWAY', 'DELIVERY'],
  labels: {}, branch: {}, qr: { ...switches, ...content() }, receivers: ['Kasa'], staff: [], platforms: [], links: [], targets: [], prices: [],
  items: [{ id: CAY, name: 'Çay' }, { id: KEK, name: 'Kek' }, { id: TOST, name: 'Tost' }], ...over,
});
const item = (id: string, name: string, menuCategoryId: string, sortOrder: number) => ({ id, name, menuCategoryId, sortOrder, price: 2000, taxRateBp: 1000, active: true, archived: false, kind: 'ITEM', optionGroupIds: [], setSlots: [], branchPrices: [], barcodes: [], nameI18n: {}, scheduledPrices: [], productKey: id, saleUnit: 'PIECE' });
const category = (id: string, name: string, sortOrder: number) => ({ id, name, color: null, sortOrder, productCategoryId: null, archived: false, itemCount: 1, parentId: null, showOnPos: true, nameI18n: {} });
const menu = {
  contentLanguages: ['en', 'de'], business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' }, canEditCatalog: true, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [],
  categories: [category(ICECEK, 'İçecekler', 0), category(YIYECEK, 'Yiyecekler', 1)], items: [item(CAY, 'Çay', ICECEK, 0), item(KEK, 'Kek', YIYECEK, 9), item(TOST, 'Tost', YIYECEK, 1)],
};
const overview = {
  baseUrl: 'https://ornek.invalid/menu/', suggestion: 'ornek-kafe', branchUrl: 'https://ornek.invalid/menu#kod',
  slugs: [{ slug: 'eski-ad', viewId: null, url: '', active: false, redirectUntil: '2027-03-01T00:00:00Z' }],
  categories: [{ id: 'c1', name: 'İçecekler', parentId: null }], areas: [{ id: 'a1', name: 'Bahçe' }],
  tables: [{ id: 't1', name: 'M1', areaId: 'a1' }], items: [{ id: 'i1', name: 'Çay', categoryId: 'c1' }],
  views: [{ id: 'v1', name: 'Kahvaltı', active: true, categoryIds: ['c1'], itemIds: [], areaIds: ['a1'], tableIds: [], startTime: '08:00', endTime: '12:00',
    days: [], sortOrder: 0, updatedAt: '2026-12-20T10:00:00Z', updatedByName: 'Örnek Yönetici', hours: '08:00–12:00', slug: null, itemCount: 4, categoryCount: 1 }],
};
const draftOf = (c = content(), over = {}) => ({ revision: 41, content: c, changes: { fields: ['theme'], itemIds: [CAY] }, stale: false, updatedAt: '2027-03-01T10:00:00.000Z', updatedByName: 'Ayşe', ...over });
const state = (over = {}) => ({ live: content(), draft: null, history: [], ...over });
const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(access()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  [`GET ${BASE}`]: panel(),
  [`GET ${DRAFT}`]: state(),
  [`GET ${BASE}/app`]: { pickup: true, hideImages: false, priceSource: null },
  [`GET ${BASE}/qr-menu`]: overview,
  'GET /pos/menu': menu,
  ...extra,
});
const section = async () => within(await screen.findByRole('region', { name: 'Menü içeriği' }));
const confirm = async (user: ReturnType<typeof userEvent.setup>, title: string, button: string) => user.click(within(await screen.findByRole('dialog', { name: title })).getByRole('button', { name: button }));

describe('taslak yardımcıları', () => {
  it('yeni sırada yalnız yeri değişen ürün numara alır; aynı numaralar ayrılır', () => {
    const rows = [{ id: 'a', rank: 0 }, { id: 'b', rank: 4 }, { id: 'c', rank: 9 }];
    expect([...newRanks(rows, ['a', 'c', 'b'])]).toEqual([['c', 4], ['b', 9]]);
    expect([...newRanks([{ id: 'a', rank: 0 }, { id: 'b', rank: 0 }, { id: 'c', rank: 1 }], ['b', 'a', 'c'])]).toEqual([['a', 1], ['c', 2]]);
  });
  it('işletim anahtarı kaydı yayındaki içeriği taşır, taslağı değil', () => {
    expect(withLive({ published: false, color: '#000000', priceSource: 'BRANCH' }, content({ color: '#167461' }) as never)).toEqual({ published: false, ...content() });
    expect(changeText({ fields: ['theme', 'color'], itemIds: ['x', 'y'] })).toBe('2 ürün · Tema · Vurgu rengi');
  });
});

describe('QR menü taslağı', () => {
  it('görünürlük, uygulama seçimi ve kanal adı taslağa yazılır; misafire geçmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ [`PUT ${DRAFT}`]: draftOf() }) });
    const box = await section();
    expect(box.getByText('Yayındaki menüyle aynı')).toBeInTheDocument();
    expect(box.getByRole('button', { name: 'Yayımla' })).toBeDisabled();
    await user.click(box.getByRole('checkbox', { name: 'Kek: QR menüde göster' }));
    await user.selectOptions(box.getByRole('combobox', { name: 'Kek: uygulamada' }), 'Uygulama: göster');
    const kek = within(box.getByRole('listitem', { name: 'Kek' }));
    await user.click(kek.getByText('Kek: ayrıntılar'));
    await user.type(kek.getByLabelText('Hazırlama süresi (dakika)'), '7');
    await user.click(kek.getByText('QR menü için ayrı ad ve görsel'));
    await user.type(kek.getByLabelText('Kek, QR menü: Görünen ad'), 'Ev keki');
    await user.type(kek.getByLabelText('Kek, QR menü: İngilizce'), 'Cake');
    await user.selectOptions(box.getByRole('combobox', { name: 'Fiyat kaynağı' }), 'Masa fiyatı');
    await user.click(box.getByRole('button', { name: 'Taslağı kaydet' }));
    expect(await box.findByText('Taslak kaydedildi; misafirler henüz görmüyor.')).toBeInTheDocument();
    expect(api.find('PUT', DRAFT)[0].body).toEqual({
      revision: null,
      content: content({ priceSource: 'DINE_IN', products: [row(CAY, 0), row(TOST, 5), row(KEK, 9, { hidden: true, showOnApp: true, prepMinutes: 7, channels: { QR: { name: 'Ev keki', names: { en: 'Cake' } } } })] }),
    });
    expect(api.find('POST', `${BASE}/menu`)).toHaveLength(0);
  });

  it('döviz karşılığı taslakta açılır; fiyatlar gizliyken seçilemez, sunucu bilmiyorsa çıkmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const NAME = 'Misafir fiyatın döviz karşılığını görebilsin';
    const { api, unmount } = renderApp(PAGE, { ...signedIn, routes: routes({ [`GET ${BASE}`]: panel({ acceptsForeignPrices: true }), [`PUT ${DRAFT}`]: draftOf() }) });
    const box = await section();
    await user.click(box.getByRole('checkbox', { name: NAME }));
    await user.click(box.getByRole('button', { name: 'Taslağı kaydet' }));
    await waitFor(() => expect(api.find('PUT', DRAFT)[0]?.body).toEqual({ revision: null, content: content({ foreignPrices: true }) }));
    await user.click(box.getByRole('checkbox', { name: 'Fiyatları göster' }));
    expect(box.getByRole('checkbox', { name: NAME })).toBeDisabled();
    unmount();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    expect((await section()).queryByRole('checkbox', { name: NAME })).toBeNull();
  });

  it('geniş görsel taslağa yazılır ve kaldırılır; sunucu bilmiyorsa alan çıkmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const wide = '/pos/images/a/b.png';
    Object.assign(URL, { createObjectURL: () => 'blob:g', revokeObjectURL: () => undefined });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), fillRect: vi.fn() } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob(['x'], { type: 'image/jpeg' })));
    const { api, unmount } = renderApp(PAGE, { ...signedIn, routes: routes({
      [`GET ${BASE}`]: panel({ acceptsWideImage: true }), [`POST ${BASE}/image`]: { url: wide },
      [`PUT ${DRAFT}`]: draftOf(),
    }) });
    const box = await section();
    await user.click(await box.findByText('Çay: ayrıntılar'));
    await user.upload(box.getAllByLabelText('Geniş görsel yükle')[0], new File(['x'], 'g.png', { type: 'image/png' }));
    // Yüklemeden önce kırptırılır; vazgeçilirse istek gitmez.
    expect(api.find('POST', `${BASE}/image`)).toHaveLength(0);
    const img = await screen.findByRole('img', { name: 'Kırpılacak görsel' });
    Object.defineProperties(img, { naturalWidth: { value: 1400 }, naturalHeight: { value: 800 } });
    fireEvent.load(img);
    await user.click(screen.getByRole('button', { name: 'Kırp ve yükle' }));
    expect(await box.findByRole('img', { name: 'Geniş görsel' })).toHaveAttribute('src', expect.stringContaining(wide));
    await user.click(box.getByRole('button', { name: 'Taslağı kaydet' }));
    await waitFor(() => expect(api.find('PUT', DRAFT)[0]?.body.content.products.find((x: { itemId: string }) => x.itemId === CAY).wideImageUrl).toBe(wide));
    unmount();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    expect((await section()).queryByLabelText('Geniş görsel yükle')).toBeNull();
  });

  it('klavyeyle sıralanan ürün ve taşınan kategori sıra numarasını değiştirir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ [`PUT ${DRAFT}`]: draftOf() }) });
    const box = await section();
    box.getByRole('button', { name: 'Kek: sırasını değiştir' }).focus();
    await user.keyboard(' {ArrowUp} ');
    await waitFor(() => expect(within(box.getByRole('region', { name: 'Yiyecekler' })).getAllByRole('listitem').map((x) => x.getAttribute('aria-label'))).toEqual(['Kek', 'Tost']));
    await user.click(box.getByRole('button', { name: 'Yiyecekler kategorisini yukarı taşı' }));
    await user.click(box.getByRole('button', { name: 'Taslağı kaydet' }));
    await waitFor(() => expect(api.find('PUT', DRAFT)).toHaveLength(1));
    const { products } = (api.find('PUT', DRAFT)[0].body as { content: { products: { itemId: string; rank: number }[] } }).content;
    expect(Object.fromEntries(products.map((x) => [x.itemId, x.rank]))).toEqual({ [KEK]: 0, [TOST]: 5, [CAY]: 9 });
  });

  it('kategoriler kısa listede sürüklenerek sıralanır, ürünleri birlikte taşınır; aramada liste kapanır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ [`PUT ${DRAFT}`]: draftOf() }) });
    const box = await section();
    await user.click(box.getByText('Kategori sırası'));
    const list = within(box.getByRole('list', { name: 'Kategori sırası' }));
    expect(list.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['İçecekler', 'Yiyecekler']);
    list.getByRole('button', { name: 'Yiyecekler: sırasını değiştir' }).focus();
    await user.keyboard(' {ArrowUp} ');
    await waitFor(() => expect(list.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Yiyecekler', 'İçecekler']));
    await user.click(box.getByRole('button', { name: 'Taslağı kaydet' }));
    await waitFor(() => expect(api.find('PUT', DRAFT)).toHaveLength(1));
    const { products } = (api.find('PUT', DRAFT)[0].body as { content: { products: { itemId: string; rank: number }[] } }).content;
    expect(products.sort((a, b) => a.rank - b.rank).map((x) => x.itemId)).toEqual([TOST, KEK, CAY]);
    await user.type(box.getByLabelText('Ürün ara'), 'kek');
    expect(box.queryByText('Kategori sırası')).toBeNull();
  });

  it('bir menü için ayrı sıra yazılır, ortak sıra değişmez; ortak sıraya dönülür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ [`GET ${BASE}`]: panel({ channelRank: true }), [`PUT ${DRAFT}`]: draftOf() }) });
    const box = await section();
    const order = () => within(box.getByRole('region', { name: 'Yiyecekler' })).getAllByRole('listitem').map((x) => x.getAttribute('aria-label'));
    await user.selectOptions(box.getByLabelText('Sıralanan menü'), 'Uygulama');
    box.getByRole('button', { name: 'Kek: sırasını değiştir' }).focus();
    await user.keyboard(' {ArrowUp} ');
    await waitFor(() => expect(order()).toEqual(['Kek', 'Tost']));
    await user.selectOptions(box.getByLabelText('Sıralanan menü'), 'Bütün menüler');
    expect(order()).toEqual(['Tost', 'Kek']);
    await user.click(box.getByRole('button', { name: 'Taslağı kaydet' }));
    await waitFor(() => expect(api.find('PUT', DRAFT)).toHaveLength(1));
    const { products } = (api.find('PUT', DRAFT)[0].body as { content: { products: { itemId: string; rank: number; channels?: { APP?: { rank?: number } } }[] } }).content;
    expect(Object.fromEntries(products.map((x) => [x.itemId, [x.rank, x.channels?.APP?.rank]]))).toEqual({ [CAY]: [0, 0], [KEK]: [9, 1], [TOST]: [5, 2] });
  });

  it('ayrı sırası olan menü ortak sıraya döner; sunucu bilmiyorsa seçim çıkmaz', async () => {
    const user = userEvent.setup();
    const own = content({ products: [row(CAY, 0), row(TOST, 5, { channels: { KIOSK: { name: 'Kiosk tostu', rank: 9 } } }), row(KEK, 6, { channels: { KIOSK: { rank: 1 } } })] });
    const { api, unmount } = renderApp(PAGE, { ...signedIn, routes: routes({ [`GET ${BASE}`]: panel({ channelRank: true }), [`GET ${DRAFT}`]: state({ live: own }), [`PUT ${DRAFT}`]: draftOf() }) });
    const box = await section();
    expect(box.queryByRole('button', { name: 'Ortak sıraya dön' })).toBeNull();
    await user.selectOptions(box.getByLabelText('Sıralanan menü'), 'Kiosk');
    await user.click(box.getByRole('button', { name: 'Ortak sıraya dön' }));
    await user.click(box.getByRole('button', { name: 'Taslağı kaydet' }));
    await waitFor(() => expect(api.find('PUT', DRAFT)).toHaveLength(1));
    const { products } = (api.find('PUT', DRAFT)[0].body as { content: { products: { itemId: string; channels?: unknown }[] } }).content;
    expect(products.map((x) => x.channels)).toEqual([undefined, { KIOSK: { name: 'Kiosk tostu' } }, { KIOSK: {} }]);
    unmount();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    expect((await section()).queryByLabelText('Sıralanan menü')).toBeNull();
  });

  it('kaydedilmemiş değişiklik önce taslağa yazılır, sonra yayımlanır; menü arada değiştiyse yeniden sorulur', async () => {
    const user = userEvent.setup();
    let published = 0;
    const { api } = renderApp(PAGE, {
      ...signedIn,
      routes: routes({
        [`GET ${DRAFT}`]: () => (api_put() ? state({ draft: draftOf() }) : state()),
        [`PUT ${DRAFT}`]: draftOf(),
        [`POST ${DRAFT}/publish`]: () => (++published === 1 ? reply(409, { code: 'QR_MENU_CHANGED', message: 'Yayındaki menü bu arada değişti.' }) : state({ live: content({ theme: 'SEA' }) })),
      }),
    });
    function api_put() { return api.find('PUT', DRAFT).length > 0; }
    const box = await section();
    await user.selectOptions(box.getByRole('combobox', { name: 'Tema' }), 'Deniz');
    await user.click(box.getByRole('button', { name: 'Yayımla' }));
    await confirm(user, 'Menüyü yayımla', 'Yayımla');
    expect(await screen.findByText(/Yayındaki menü bu arada değişti. Devam ederseniz/)).toBeInTheDocument();
    await confirm(user, 'Menüyü yayımla', 'Yayımla');
    expect(await box.findByText('Menü yayımlandı. Misafirler yeni hâlini görüyor.')).toBeInTheDocument();
    expect(api.find('PUT', DRAFT)).toHaveLength(1);
    expect(api.find('POST', `${DRAFT}/publish`).map((r) => r.body)).toEqual([{ revision: 41 }, { revision: 41, force: true }]);
  });

  it('yayımlama onayına çift dokunulursa tek istek gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { token: 'tok', accountId: ACCOUNT_ID, routes: routes({ [`GET ${DRAFT}`]: state({ draft: draftOf() }), [`POST ${DRAFT}/publish`]: { ok: true } }) });
    await user.click((await section()).getByRole('button', { name: 'Yayımla' }));
    const button = within(await screen.findByRole('dialog', { name: 'Menüyü yayımla' })).getByRole('button', { name: 'Yayımla' });
    act(() => { button.click(); button.click(); });
    expect(await screen.findByText('Menü yayımlandı. Misafirler yeni hâlini görüyor.')).toBeVisible();
    expect(api.find('POST', `${DRAFT}/publish`)).toHaveLength(1);
  });

  it('taslak başka ekranda değiştiyse üstüne yazmaz, son taslağı açtırır', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes({ [`PUT ${DRAFT}`]: reply(409, { code: 'QR_DRAFT_CHANGED', message: 'Taslak başka bir ekranda değişti.' }) }) });
    const box = await section();
    await user.selectOptions(box.getByRole('combobox', { name: 'Tema' }), 'Deniz');
    await user.click(box.getByRole('button', { name: 'Taslağı kaydet' }));
    expect(await box.findByRole('alert')).toHaveTextContent('Taslak başka bir ekranda değişti.');
    expect(box.getByRole('combobox', { name: 'Tema' })).toHaveValue('SEA');
    await user.click(box.getByRole('button', { name: 'Değişikliğimi bırak, son taslağı aç' }));
    await waitFor(() => expect(box.getByRole('combobox', { name: 'Tema' })).toHaveValue('LIGHT'));
  });

  it('son yayın geri alınır, taslak silinir, ön izleme sipariş göndermez', async () => {
    const user = userEvent.setup();
    const history = [{ id: 'v2', status: 'PUBLISHED', publishedAt: '2027-03-01T10:00:00.000Z', publishedByName: 'Ayşe', undoneAt: null, undoneByName: null, canUndo: true }];
    const { api } = renderApp(PAGE, {
      ...signedIn,
      routes: routes({
        [`GET ${DRAFT}`]: state({ draft: draftOf(), history }),
        [`POST ${DRAFT}/undo`]: state(),
        [`DELETE ${DRAFT}`]: { ok: true },
        [`GET ${DRAFT}/preview`]: { name: 'Yılmaz Kafe', open: true, style: { ...switches, ...content() }, items: [{ id: CAY, name: 'Ön izleme çayı', category: 'İçecekler', soldOut: false, price: 2000, discount: 0, groups: [], slots: [] }] },
      }),
    });
    const box = await section();
    expect(box.getByText(/Taslakta değişen: 1 ürün · Tema/)).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Ön izle' }));
    const preview = within(await screen.findByRole('dialog', { name: 'Taslağın ön izlemesi' }));
    expect(preview.getByText('Ön izleme çayı')).toBeInTheDocument();
    await user.click(preview.getByRole('button', { name: 'Kapat' }));
    await user.click(box.getByText('Yayın geçmişi'));
    await user.click(box.getByRole('button', { name: 'Bu yayını geri al' }));
    await confirm(user, 'Yayını geri al', 'Geri al');
    await waitFor(() => expect(api.find('POST', `${DRAFT}/undo`)[0]?.body).toEqual({ id: 'v2' }));
    await user.click(await box.findByRole('button', { name: 'Taslağı sil' }));
    await confirm(user, 'Taslağı sil', 'Taslağı sil');
    await waitFor(() => expect(api.find('DELETE', DRAFT)).toHaveLength(1));
  });

  it('hemen geçen ayarlar taslağı değil yayındaki içeriği gönderir; uygulama ayarı ayrı yazılır', async () => {
    const user = userEvent.setup();
    const live = content({ theme: 'OLIVE' });
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ [`GET ${DRAFT}`]: state({ live, draft: draftOf(content({ theme: 'SEA' })) }), [`POST ${BASE}/menu`]: { ok: true }, [`PUT ${BASE}/app`]: { pickup: false, hideImages: false, priceSource: null } }) });
    await section();
    await user.click(screen.getByRole('checkbox', { name: 'Yayında' }));
    await user.click(screen.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('POST', `${BASE}/menu`)).toHaveLength(1));
    expect(api.find('POST', `${BASE}/menu`)[0].body).toMatchObject({ ...live, published: false, orders: true });
    await user.click(screen.getByRole('checkbox', { name: 'Uygulamadan gel-al siparişi al' }));
    await waitFor(() => expect(api.find('PUT', `${BASE}/app`)[0]?.body).toEqual({ pickup: false }));
    expect(screen.queryByRole('group', { name: 'Uygulamadan gel-al indirimi' })).toBeNull();
  });

  it('uygulama indirimi ürüne ya da kategoriye eklenir, oranı değişir ve kaldırılır; sınır dışı oran gönderilmez', async () => {
    const user = userEvent.setup();
    const app = (discounts: unknown[]) => ({ pickup: true, hideImages: false, priceSource: null, discounts });
    const drinks = { target: 'category:' + ICECEK, percentBp: 1000 };
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ [`GET ${BASE}/app`]: app([drinks]), [`PUT ${BASE}/app`]: app([drinks]) }) });
    const box = within(await screen.findByRole('group', { name: 'Uygulamadan gel-al indirimi' }));
    expect(box.getByText('%10')).toBeInTheDocument();
    await user.selectOptions(box.getByLabelText('Ürün ya da kategori'), 'item:' + CAY);
    const rate = box.getByLabelText('İndirim (%)');
    await user.type(rate, '95');
    expect(box.getByRole('button', { name: 'Ekle' })).toBeDisabled();
    await user.clear(rate);
    await user.type(rate, '12,5');
    await user.click(box.getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('PUT', `${BASE}/app`)[0]?.body).toEqual({ discount: { target: 'item:' + CAY, percentBp: 1250 } }));
    await user.click(box.getByRole('button', { name: 'İçecekler: kaldır' }));
    await waitFor(() => expect(api.find('PUT', `${BASE}/app`)[1]?.body).toEqual({ discount: { target: drinks.target, percentBp: null } }));
  });

  it('sunucu eskiyse bugünkü form kalır', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes({ [`GET ${BASE}`]: panel({ acceptsMenuDraft: undefined, acceptsAppSettings: undefined }) }) });
    expect(await screen.findByRole('button', { name: 'Menüyü kaydet' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Menü içeriği' })).toBeNull();
  });
});
