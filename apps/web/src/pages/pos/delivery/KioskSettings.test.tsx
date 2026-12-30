/** Panelde kiosk ayarları (docs/sozlesme/oneri-ve-kiosk.md) ve "bugün satılan" sayacı (satis-sayaci.md). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const CAY = '77777777-7777-4777-8777-777777777771';
const TOST = '77777777-7777-4777-8777-777777777773';
const ICECEK = '88888888-8888-4888-8888-888888888881';
const YIYECEK = '88888888-8888-4888-8888-888888888882';
const BASE = `/pos/delivery/${BRANCH_ID}`;
const PAGE = '/panel/satis-ekrani/paket/menu';
const kiosk = (over = {}) => ({
  outOfService: false, idleSeconds: null, callNumber: 'OFF', callNumberKind: 'MARKER', askPlace: false, memberLogin: 'OFF', memberSpend: true, suggestions: true, priceSource: null, theme: null, color: null,
  receiptFooter: null, categoryIds: [YIYECEK], home: [{ kind: 'CATEGORY', id: YIYECEK }], ...over,
});
const counter = (over = {}) => ({ surfaces: [], categoryIds: [], minimum: 10, ...over });
const item = (id: string, name: string, menuCategoryId: string) => ({ id, name, menuCategoryId, sortOrder: 0, price: 2000, taxRateBp: 1000, active: true, archived: false, kind: 'ITEM', optionGroupIds: [], setSlots: [], branchPrices: [], barcodes: [], nameI18n: {}, scheduledPrices: [], productKey: id, saleUnit: 'PIECE' });
const category = (id: string, name: string) => ({ id, name, color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 1, parentId: null, showOnPos: true, nameI18n: {} });
const menu = { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' }, canEditCatalog: true, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [], categories: [category(ICECEK, 'İçecekler'), category(YIYECEK, 'Yiyecekler')], items: [item(CAY, 'Çay', ICECEK), item(TOST, 'Tost', YIYECEK)] };
const style = { published: true, orders: true, calls: false, validateProductRequest: false, gps: false, start: '08:00', end: '23:00', color: '#167461', theme: 'LIGHT', logo: '', cover: '', slides: [], wifi: '', social: '', reviews: '', showRequestPrice: true, products: [] };
const panel = (over = {}) => ({ acceptsKioskSettings: true, acceptsSalesCounter: true, priceSources: ['QR_ORDER', 'BRANCH'], labels: {}, branch: {}, qr: style, receivers: [], staff: [], platforms: [], links: [], targets: [], prices: [], items: [], ...over });

function open(extra: Record<string, unknown> = {}) {
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
  let saved: object = kiosk();
  return renderApp(PAGE, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
      [`GET ${BASE}`]: panel(), [`GET ${BASE}/kiosk`]: () => saved, [`PUT ${BASE}/kiosk`]: (r: FakeRequest) => (saved = { ...saved, ...(r.body as object) }),
      [`GET ${BASE}/sales-counter`]: counter(), [`PUT ${BASE}/sales-counter`]: (r: FakeRequest) => counter(r.body as object),
      'GET /pos/menu': menu, ...extra,
    },
  });
}
const region = async (name: string) => within(await screen.findByRole('region', { name }));
const KIOSK = 'Kiosk ayarları';

it('tek düğmeyle hizmet dışına alınır ve geri açılır; kaydedilmemiş alan gitmez', async () => {
  const user = userEvent.setup();
  const { api } = open();
  const box = await region(KIOSK);
  await user.type(box.getByLabelText(/Boşta bekleme/), '45');
  await user.click(box.getByRole('button', { name: 'Hizmet dışına al' }));
  expect(await box.findByText('Kiosk hizmet dışı; sipariş almıyor.')).toBeVisible();
  expect(api.find('PUT', `${BASE}/kiosk`)[0].body).toEqual({ outOfService: true });
  expect(box.getByLabelText(/Boşta bekleme/)).toHaveValue('45');
  await user.click(box.getByRole('button', { name: 'Yeniden aç' }));
  await waitFor(() => expect(api.find('PUT', `${BASE}/kiosk`)[1].body).toEqual({ outOfService: false }));
});

it('yalnız değişen alanlar kaydedilir; süre sınırı denetlenir, boş alan varsayılana döner', async () => {
  const user = userEvent.setup();
  const { api } = open({ [`GET ${BASE}/kiosk`]: kiosk({ receiptFooter: 'Afiyet olsun', theme: 'SEA' }) });
  const box = await region(KIOSK);
  const save = box.getByRole('button', { name: 'Kiosk ayarlarını kaydet' });
  expect(save).toBeDisabled();
  expect(box.queryByLabelText('Numara türü')).toBeNull();
  await user.selectOptions(box.getByLabelText('Müşteriden numara'), 'REQUIRED');
  await user.selectOptions(box.getByLabelText('Numara türü'), 'TABLE');
  await user.click(box.getByRole('checkbox', { name: /Burada mı, paket mi/ }));
  await user.clear(box.getByLabelText(/Fişin altındaki yazı/));
  await user.selectOptions(box.getByLabelText('Kiosktaki fiyat'), 'BRANCH');
  await user.selectOptions(box.getByLabelText('Kiosk teması'), '');
  await user.type(box.getByLabelText(/Boşta bekleme/), '10');
  expect(box.getByRole('alert')).toHaveTextContent('15 ile 600');
  expect(save).toBeDisabled();
  await user.type(box.getByLabelText(/Boşta bekleme/), '0');
  await user.click(save);
  await waitFor(() => expect(api.find('PUT', `${BASE}/kiosk`)[0]?.body).toEqual({ callNumber: 'REQUIRED', callNumberKind: 'TABLE', askPlace: true, receiptFooter: null, priceSource: 'BRANCH', theme: null, idleSeconds: 100 }));
  expect(await box.findByText('Kiosk ayarları kaydedildi.')).toBeVisible();
});

it('üye girişi yalnız sunucu destekliyorsa ayarlanır; harcama SMS yoluna bağlıdır', async () => {
  const user = userEvent.setup();
  const first = open();
  expect((await region(KIOSK)).queryByLabelText(/Üye girişi/)).toBeNull();
  first.unmount();
  const { api } = open({ [`GET ${BASE}`]: panel({ acceptsKioskMembers: true }) });
  const box = await region(KIOSK);
  const spend = () => box.queryByRole('checkbox', { name: /puanını kioskta kullanabilir/ });
  expect(spend()).toBeNull();
  await user.selectOptions(box.getByLabelText(/Üye girişi/), 'CARD');
  expect(spend()).toBeNull();
  await user.selectOptions(box.getByLabelText(/Üye girişi/), 'BOTH');
  expect(spend()).toBeChecked();
  await user.click(spend()!);
  await user.click(box.getByRole('button', { name: 'Kiosk ayarlarını kaydet' }));
  await waitFor(() => expect(api.find('PUT', `${BASE}/kiosk`)[0]?.body).toEqual({ memberLogin: 'BOTH', memberSpend: false }));
});

it('ana sayfaya kategori ve ürün, sıraya kategori eklenir ve çıkarılır', async () => {
  const user = userEvent.setup();
  const { api } = open();
  const box = await region(KIOSK);
  const home = within(await box.findByRole('group', { name: /Ana sayfa/ }));
  await user.selectOptions(home.getByLabelText('Ana sayfaya ekle'), 'Tost');
  await user.selectOptions(home.getByLabelText('Ana sayfaya ekle'), 'İçecekler');
  await user.click(home.getByRole('button', { name: 'Yiyecekler: kaldır' }));
  const order = within(box.getByRole('group', { name: /Kategori sırası/ }));
  await user.click(order.getByRole('button', { name: 'Yiyecekler: kaldır' }));
  await user.click(box.getByRole('button', { name: 'Kiosk ayarlarını kaydet' }));
  await waitFor(() => expect(api.find('PUT', `${BASE}/kiosk`)[0]?.body).toEqual({ home: [{ kind: 'ITEM', id: TOST }, { kind: 'CATEGORY', id: ICECEK }], categoryIds: [] }));
});

it('sunucunun reddi yazılır, girilenler durur; eski sunucuda bölüm yoktur', async () => {
  const user = userEvent.setup();
  const first = open({ [`PUT ${BASE}/kiosk`]: reply(400, { message: 'Seçilen kategori ya da ürün bu işletmede yok.', code: 'POS_KIOSK_REFERENCE' }) });
  const box = await region(KIOSK);
  await user.selectOptions(box.getByLabelText('Müşteriden numara'), 'OPTIONAL');
  await user.click(box.getByRole('button', { name: 'Kiosk ayarlarını kaydet' }));
  expect(await box.findByText('Seçilen kategori ya da ürün bu işletmede yok.')).toBeVisible();
  expect(box.getByLabelText('Müşteriden numara')).toHaveValue('OPTIONAL');
  first.unmount();
  const { api } = open({ [`GET ${BASE}`]: panel({ acceptsKioskSettings: undefined, acceptsSalesCounter: undefined }) });
  await screen.findByRole('heading', { name: 'QR ve mobil menü' });
  expect(screen.queryByRole('region', { name: KIOSK })).toBeNull();
  expect(api.find('GET', `${BASE}/kiosk`)).toHaveLength(0);
});

it('bugün satılan sayacı menüye göre açılır; en az adet denetlenir', async () => {
  const user = userEvent.setup();
  const { api } = open();
  const box = await region('Bugün satılan sayacı');
  await user.click(box.getByRole('checkbox', { name: 'QR menü' }));
  await user.click(box.getByRole('checkbox', { name: 'Kiosk' }));
  const least = box.getByLabelText(/En az adet/);
  await user.clear(least);
  expect(box.getByRole('button', { name: 'Sayacı kaydet' })).toBeDisabled();
  await user.type(least, '25');
  await user.selectOptions(box.getByLabelText('Kategori ekle'), 'İçecekler');
  await user.click(box.getByRole('button', { name: 'Sayacı kaydet' }));
  await waitFor(() => expect(api.find('PUT', `${BASE}/sales-counter`)[0]?.body).toEqual({ surfaces: ['QR', 'KIOSK'], minimum: 25, categoryIds: [ICECEK] }));
});

it('kioska özel menü seçilir; personel siparişi yalnız yer sorusu açıkken bir türe bağlanır', async () => {
  const user = userEvent.setup();
  const { api } = open({ [`GET ${BASE}/kiosk`]: kiosk({ menuIds: [], staffOrderType: null }), [`GET ${BASE}/kiosk/choices`]: { menus: [{ id: ICECEK, name: 'Kahvaltı' }], orderTypes: ['Personel'] } });
  const box = await region(KIOSK);
  expect(box.queryByLabelText(/^Personel siparişi/)).toBeNull();
  await user.click(box.getByLabelText('"Burada mı, paket mi" diye sor'));
  await user.selectOptions(box.getByLabelText(/^Personel siparişi/), 'Personel');
  await user.selectOptions(box.getByLabelText('Menü ekle'), 'Kahvaltı');
  await user.click(box.getByRole('button', { name: 'Kiosk ayarlarını kaydet' }));
  await waitFor(() => expect(api.find('PUT', `${BASE}/kiosk`)[0]?.body).toEqual({ askPlace: true, staffOrderType: 'Personel', menuIds: [ICECEK] }));
});

it('eski sunucuda kioska özel menü ve personel siparişi görünmez', async () => {
  open();
  const box = await region(KIOSK);
  expect(box.queryByLabelText('Menü ekle')).toBeNull();
  expect(box.queryByText('Kiosk menüsü · 0')).toBeNull();
});

it('salon planı yalnız masa numarasında sorulur; sunucu bilmiyorsa seçenek yoktur', async () => {
  const user = userEvent.setup();
  const old = open({ [`GET ${BASE}/kiosk`]: kiosk({ callNumber: 'REQUIRED', callNumberKind: 'TABLE' }) });
  expect((await region(KIOSK)).queryByLabelText(/salon planı/)).toBeNull();
  old.unmount();
  const { api } = open({ [`GET ${BASE}/kiosk`]: kiosk({ callNumber: 'REQUIRED', tablePlan: false }) });
  const box = await region(KIOSK);
  expect(box.queryByLabelText(/salon planı/)).toBeNull();
  await user.selectOptions(box.getByLabelText('Numara türü'), 'TABLE');
  await user.click(box.getByLabelText('Müşteriye salon planını göster'));
  await user.click(box.getByRole('button', { name: /Kaydet|Kiosk ayarlarını kaydet/ }));
  await waitFor(() => expect(api.find('PUT', `${BASE}/kiosk`)[0].body).toEqual({ callNumberKind: 'TABLE', tablePlan: true }));
});
