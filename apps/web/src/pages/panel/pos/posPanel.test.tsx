import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { contrastRatio, POS_TILE_COLORS } from '../../../design/tokens';
import { moduleBlocking } from '../../../lib/modules';
import { isManager } from '../../../lib/permissions';
import type { MenuAdmin, MenuItem as PosMenuItem, PosPaymentMethodsResponse, PosStaffRow, PosTerminal } from '../../../lib/pos';
import { countdownText, netPrice, pinProblem, POS_TERMINAL_STORAGE_KEY, taxBpOf } from '../../../lib/posPanel';
import { SOURCE_KIND_LABEL } from '../../../lib/receipts';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { navFor } from '../PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH2 = '66666666-6666-4666-8666-666666666666';
const ITEM_ID = '77777777-7777-4777-8777-777777777777';
const CAT_ID = '88888888-8888-4888-8888-888888888888';
const CAT2_ID = '99999999-9999-4999-8999-999999999999';
const TERMINAL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MEMBER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function posAccess(on = true): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...(on ? { POS_MANAGE: 'ACCOUNT', POS_REPORTS_VIEW: 'ACCOUNT', POS_SELL: 'ACCOUNT' } : {}) }, modules: { POS: on } } as MyAccess;
}

const item = (over: Partial<PosMenuItem> = {}): PosMenuItem => ({
  id: ITEM_ID,
  name: 'Latte',
  code: 'LT',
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
  updatedByName: 'Ayşe Yılmaz',
  updatedAt: '2026-12-10T09:00:00.000Z',
  recipe: { id: 'r1', name: 'Latte reçetesi', cost: 2000, incomplete: false },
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

const menu = (over: Partial<MenuAdmin> = {}): MenuAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [
    { id: BRANCH_ID, name: 'Kadıköy', editable: true },
    { id: BRANCH2, name: 'Moda', editable: false },
  ],
  productCategories: [{ id: 'pc1', name: 'Sıcak içecek' }],
  categories: [
    { id: CAT_ID, name: 'Kahveler', color: '#1F5FBF', sortOrder: 0, productCategoryId: null, archived: false, itemCount: 1, parentId: null, showOnPos: true, nameI18n: {} },
    { id: CAT2_ID, name: 'Tatlılar', color: null, sortOrder: 1, productCategoryId: null, archived: false, itemCount: 0, parentId: null, showOnPos: true, nameI18n: {} },
  ],
  items: [item(), item({ id: 'i2', name: 'Filtre kahve', code: null, productKey: 'filtre', recipe: null, marginBp: null })],
  ...over,
});

const linkOptions = {
  recipes: [{ id: 'r9', name: 'Cheesecake', productKey: 'cheesecake', salePrice: 12000, category: 'Tatlı' }],
  soldProducts: [
    { productKey: 'su', name: 'Su', category: 'İçecek', lastPrice: 1500, quantity: 320, lastSoldAt: '2026-12-10T09:00:00.000Z' },
    { productKey: 'simit', name: 'Simit', category: null, lastPrice: 2000, quantity: 90, lastSoldAt: '2026-12-10T09:00:00.000Z' },
  ],
};

const terminal = (over: Partial<PosTerminal> = {}): PosTerminal => ({
  id: TERMINAL_ID,
  name: 'Bar kasası',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  businessId: BUSINESS_ID,
  businessName: 'Yılmaz Kafe',
  status: 'PAIRED',
  tokenPrefix: 'ipt_abc123',
  pairingExpiresAt: null,
  pairedAt: '2026-12-01T09:00:00.000Z',
  lastSeenAt: '2026-12-12T09:00:00.000Z',
  lastStaffName: 'Deniz Kaya',
  createdAt: '2026-12-01T09:00:00.000Z',
  ...over,
});

const staffRow = (over: Partial<PosStaffRow> = {}): PosStaffRow => ({
  membershipId: MEMBER,
  name: 'Deniz Kaya',
  initials: 'DK',
  hasPin: false,
  locked: false,
  lockedUntil: null,
  setByName: null,
  pinSetAt: null,
  lastUsedAt: null,
  ...over,
});

const methods: PosPaymentMethodsResponse = {
  methods: [
    {
      id: 'pm1', kind: 'CASH', kindLabel: 'Nakit', name: 'Nakit', sortOrder: 0, archived: false, closingLine: { id: 'cl1', name: 'Nakit', kind: 'CASH' },
      terminalType: 'CASH', printReceipt: false, openDrawer: true, showChangeCalculator: true, allowCloseWithoutIntegration: true,
    },
    {
      id: 'pm2', kind: 'CARD', kindLabel: 'Kredi/banka kartı', name: 'Kredi kartı', sortOrder: 1, archived: false, closingLine: null,
      terminalType: 'CARD', printReceipt: true, openDrawer: false, showChangeCalculator: false, allowCloseWithoutIntegration: true,
    },
  ],
  closingLines: [
    { id: 'cl1', name: 'Nakit', kind: 'CASH', matchesAll: true },
    { id: 'cl2', name: 'Yemek kartları', kind: 'MEAL_CARD', matchesAll: false },
  ],
};

const routes = (a: MyAccess, extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(a),
  'GET /me/branches': [
    { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
    { id: BRANCH2, name: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
  ],
  'GET /pos/menu': menu(),
  'GET /pos/menu/link-options': linkOptions,
  'GET /pos/payment-methods': methods,
  'GET /pos/terminals': [terminal()],
  'GET /pos/staff': [staffRow(), staffRow({ membershipId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Ece Demir', hasPin: true, locked: true, lockedUntil: '2026-12-13T10:00:00.000Z', pinSetAt: '2026-12-01T09:00:00.000Z' })],
  'GET /pos/me/pin': { hasPin: false, pinSetAt: null, lastUsedAt: null, locked: false },
  'GET /pos/option-groups': { groups: [] },
  'GET /pos/set-slots': { slots: [] },
  ...extra,
});

describe('satış ekranı yardımcıları', () => {
  it('PIN kuralı sunucuyla aynı: tekrar ve ardışık rakam reddedilir', () => {
    expect(pinProblem('2580')).toBeNull();
    expect(pinProblem('139713')).toBeNull();
    expect(pinProblem('123')).toMatch(/4 ile 6/);
    expect(pinProblem('12a4')).toMatch(/4 ile 6/);
    expect(pinProblem('1111')).toMatch(/aynı rakam/);
    expect(pinProblem('1234')).toMatch(/ardışık/);
    expect(pinProblem('9876')).toMatch(/ardışık/);
    expect(pinProblem('7890')).toMatch(/ardışık/);
    expect(pinProblem('210987')).toMatch(/ardışık/);
  });

  it('geri sayım, net fiyat, KDV girişi ve kaynak türü', () => {
    const now = Date.parse('2026-12-13T10:00:00.000Z');
    expect(countdownText('2026-12-13T10:14:05.000Z', now)).toBe('14:05');
    expect(countdownText('2026-12-13T09:00:00.000Z', now)).toBe('0:00');
    expect(netPrice(11000, 1000)).toBe(10000);
    expect(taxBpOf('%8')).toBe(800);
    expect(taxBpOf('2,5')).toBe(250);
    expect(taxBpOf('abc')).toBeNull();
    expect(SOURCE_KIND_LABEL.POS).toBe('Satış ekranı');
    // Palet renkleri beyaz yazıyla okunur.
    for (const c of POS_TILE_COLORS) expect(contrastRatio(c, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  });

  it('menü izne ve modüle göre görünür', () => {
    const group = (a: MyAccess) => navFor(a).groups.find((g) => g.label === 'Satış ekranı');
    expect(group(posAccess())?.items.map((i) => i.label)).toEqual([
      'Satış ekranını aç', 'Kurulum ve test', 'Satış kataloğu', 'Ürün önerileri', 'Seçenekler', 'Ödeme yöntemleri', 'Salon ve masalar', 'Gelir merkezleri',
      'Tükenen ürünler', 'Fiyat listeleri', 'Fiyat versiyonları', 'Ayarlar ve profiller', 'Promosyonlar', 'Ürün paketleri', 'İşlem kuralları', 'Kasa ve gün sonu', 'Nakit sınırı', 'İşlem günlüğü', 'Onay geçmişi', 'Paket siparişler', 'Sipariş karşılaştırma', 'Yemek platformları', 'Teslimat ayarları', 'Teslimat bölgeleri', 'Kurye raporu', 'Kanal fiyatları',
      'QR ve mobil menü', 'Şikâyetler', 'Ödeme raporları', 'Personel ürün puanları', 'Personel indirimleri', "Terminaller ve PIN'ler", "PIN'im",
      'ÖKC ve satış belgeleri',
      'Yazıcılar ve mutfak ekranları', 'Mutfak istasyonları', 'Yazdırma ayarları', 'Fiş şablonları',
      'Yazdırma kuyruğu', 'Numaratör ekranları', 'Müşteri ekranı ve slaytlar', 'Barkod etiketleri',
      'Garson zilleri', 'Mutfak raporu', 'Çekmece kaydı',
    ]);
    // Modül kapalıyken menüde yoktur; hesabı yöneten kilitli modülü görür.
    expect(group(posAccess(false))).toBeUndefined();
    expect(navFor(posAccess(false)).locked.map((n) => n.module)).toContain('POS');
    expect(moduleBlocking(posAccess(false), 'POS_MANAGE')).toBe('POS');
    // Yalnız satış yapan personel panele girmez; yöneten girer.
    const seller = { ...staffAccess(), permissions: { ...staffAccess().permissions, POS_SELL: 'BRANCH' } } as MyAccess;
    expect(group(seller)?.items.map((i) => i.label)).toEqual(['Satış ekranını aç', "PIN'im"]);
    const reader: MyAccess = { ...seller, permissions: { SALES_VIEW: 'BRANCH' }, modules: { POS: true } };
    expect(group(reader)?.items.map(i => i.label)).toEqual(['Ödeme raporları']);
    expect(group({ ...reader, permissions: { POS_MANAGE: 'ACCOUNT' } })?.items.map(i => i.label)).not.toContain('Ödeme raporları');
    const approver: MyAccess = { ...seller, permissions: { ...seller.permissions, POS_APPROVE: 'BRANCH' } };
    expect(group(approver)?.items.map((i) => i.label)).toEqual(['Satış ekranını aç', 'Onay talepleri', "PIN'im"]);
    expect(isManager(seller)).toBe(false);
    expect(isManager({ ...seller, permissions: { ...seller.permissions, POS_MANAGE: 'BRANCH' } } as MyAccess)).toBe(true);
  });
});

it('POS kapalıysa satış izni ödeme raporlarına doğrudan erişim sağlamaz', async () => {
  renderApp('/panel/satis-ekrani/odeme-raporlari', { ...signedIn, routes: routes(posAccess(false), {}) });
  expect(await screen.findByText(/Satış ekranı modülü bu hesapta kapalı/)).toBeInTheDocument();
});

describe('satış kataloğu', () => {
  it('kataloğu yükler; ürün eklerken fiyatı kuruşa çevirip gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes(posAccess(), { 'POST /pos/menu/items': (r: FakeRequest) => reply(201, item({ id: 'new', name: r.body.name })) }),
    });
    const table = await screen.findByRole('table', { name: 'Ürünler' });
    expect(within(table).getByText('Latte')).toBeInTheDocument();
    expect(within(table).getByText('Marj %74')).toBeInTheDocument();
    expect(within(table).getByText('Reçete yok')).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Reçete bağla' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Kategoriler' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ürün ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürün ekle' });
    await user.type(within(dialog).getByLabelText(/Ürün adı/), 'Mocha');
    await user.type(within(dialog).getByLabelText(/Fiyat \(KDV dahil\)/), '95,50');
    await user.click(within(dialog).getByRole('button', { name: '%20' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Mor' }));
    await user.click(within(dialog).getByRole('combobox', { name: /^Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Kahveler' }));
    await user.click(within(dialog).getByRole('button', { name: 'Ürünü ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items')[0].body).toEqual({
      businessId: BUSINESS_ID,
      name: 'Mocha',
      menuCategoryId: CAT_ID,
      code: null,
      barcode: null,
      price: 9550,
      taxRateBp: 2000,
      color: '#6D28D9',
      active: true,
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ürün ekle' })).not.toBeInTheDocument());
  });

  it('açık fiyatlı ürün anahtarı openPrice gönderir; kapatılınca false gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes(posAccess(), {
        'POST /pos/menu/items': (r: FakeRequest) => reply(201, item({ id: 'new', name: r.body.name })),
        'GET /pos/menu': menu({ items: [item({ openPrice: true })] }),
        [`PATCH /pos/menu/items/${ITEM_ID}`]: item(),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Ürün ekle' }));
    let dialog = await screen.findByRole('dialog', { name: 'Ürün ekle' });
    await user.type(within(dialog).getByLabelText(/Ürün adı/), 'Günün balığı');
    await user.type(within(dialog).getByLabelText(/Fiyat \(KDV dahil\)/), '400');
    const sw = within(dialog).getByRole('switch', { name: 'Açık fiyatlı ürün (fiyat satışta sorulur)' });
    expect(sw).toHaveAccessibleDescription(/önerilen fiyat/);
    await user.click(sw);
    await user.click(within(dialog).getByRole('combobox', { name: /^Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Kahveler' }));
    await user.click(within(dialog).getByRole('button', { name: 'Ürünü ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items')[0].body).toMatchObject({ name: 'Günün balığı', price: 40000, openPrice: true });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ürün ekle' })).not.toBeInTheDocument());

    // Düzenlemede değişmezse gönderilmez; kapatılınca false gider.
    await user.click(screen.getByRole('button', { name: 'Latte ürününü düzenle' }));
    dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    const edit = within(dialog).getByRole('switch', { name: 'Açık fiyatlı ürün (fiyat satışta sorulur)' });
    expect(edit).toBeChecked();
    await user.click(edit);
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${ITEM_ID}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/menu/items/${ITEM_ID}`)[0].body).toMatchObject({ openPrice: false });
  });

  it('ürüne satış saati ve günü konur; yarım saat kaydedilmez, kapatınca kısıt kalkar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes(posAccess(), {
        'GET /pos/menu': menu({ items: [item({ saleWindow: { from: '07:00', to: '11:00', days: [1, 2] } })] }),
        [`PATCH /pos/menu/items/${ITEM_ID}`]: item(),
      }),
    });
    const patches = () => api.find('PATCH', `/pos/menu/items/${ITEM_ID}`);
    const open = async () => {
      await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
      return within(await screen.findByRole('dialog', { name: 'Ürünü düzenle' }));
    };
    const save = async (d: Awaited<ReturnType<typeof open>>, n: number) => {
      await user.click(d.getByRole('button', { name: 'Kaydet' }));
      await waitFor(() => expect(patches()).toHaveLength(n));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ürünü düzenle' })).not.toBeInTheDocument());
    };
    let dialog = await open();
    expect(dialog.getByRole('switch', { name: 'Yalnız belirli saat ve günlerde sat' })).toBeChecked();
    expect(dialog.getByLabelText('Satış başlangıcı')).toHaveValue('07:00');
    expect(dialog.getByRole('button', { name: 'Pazartesi' })).toHaveAttribute('aria-pressed', 'true');
    expect(dialog.getByRole('button', { name: 'Çarşamba' })).toHaveAttribute('aria-pressed', 'false');
    // Değişmeyen kısıt gönderilmez.
    await save(dialog, 1);
    expect(patches()[0].body).not.toHaveProperty('saleWindow');

    dialog = await open();
    fireEvent.change(dialog.getByLabelText('Satış bitişi'), { target: { value: '' } });
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(dialog.getByText('Satış başlangıcını ve bitişini birlikte, birbirinden farklı yazın.')).toBeInTheDocument();
    expect(patches()).toHaveLength(1);
    fireEvent.change(dialog.getByLabelText('Satış bitişi'), { target: { value: '02:00' } });
    await user.click(dialog.getByRole('button', { name: 'Çarşamba' }));
    await save(dialog, 2);
    expect(patches()[1].body.saleWindow).toEqual({ from: '07:00', to: '02:00', days: [1, 2, 3] });

    dialog = await open();
    await user.click(dialog.getByRole('switch', { name: 'Yalnız belirli saat ve günlerde sat' }));
    await save(dialog, 3);
    expect(patches()[2].body.saleWindow).toBeNull();
  }, 30_000);

  it('satış saati yalnız günle de konur; açık bırakılıp boş geçilemez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes(posAccess(), { 'GET /pos/menu': menu({ items: [item()] }), [`PATCH /pos/menu/items/${ITEM_ID}`]: item() }),
    });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Ürünü düzenle' }));
    await user.click(dialog.getByRole('switch', { name: 'Yalnız belirli saat ve günlerde sat' }));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(dialog.getByText('Satış saatini ya da en az bir günü seçin.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Pazar' }));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${ITEM_ID}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/menu/items/${ITEM_ID}`)[0].body.saleWindow).toEqual({ days: [7] });
  });

  it('arşivdeki aynı ürün için "Arşivden geri al" sunar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes(posAccess(), {
        'POST /pos/menu/items': reply(400, { statusCode: 400, code: 'POS_ITEM_ARCHIVED_EXISTS', itemId: 'old-item', message: '"Mocha" arşivde duruyor. Yeni ürün açmak yerine arşivden geri alın (satış geçmişi korunur).' }),
        'PATCH /pos/menu/items/old-item': { ok: true },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Ürün ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürün ekle' });
    await user.type(within(dialog).getByLabelText(/Ürün adı/), 'Mocha');
    await user.type(within(dialog).getByLabelText(/Fiyat \(KDV dahil\)/), '90');
    await user.click(within(dialog).getByRole('combobox', { name: /^Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Kahveler' }));
    await user.click(within(dialog).getByRole('button', { name: 'Ürünü ekle' }));
    expect(await within(dialog).findByText(/arşivde duruyor/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Arşivden geri al' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/menu/items/old-item')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/menu/items/old-item')[0].body).toEqual({ archived: false });
  });

  it('fiyat değişince nedeni sorar ve gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: routes(posAccess(), { [`PATCH /pos/menu/items/${ITEM_ID}`]: item() }) });
    await user.click(await screen.findByRole('button', { name: 'Latte ürününü düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü düzenle' });
    expect(within(dialog).getByText(/Maliyet ₺20,00|Maliyet 20,00/)).toBeInTheDocument();
    const price = within(dialog).getByLabelText(/Fiyat \(KDV dahil\)/);
    await user.clear(price);
    await user.type(price, '90');
    await user.type(within(dialog).getByLabelText('Fiyat değişikliğinin nedeni'), 'Süt zammı');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/menu/items/${ITEM_ID}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/menu/items/${ITEM_ID}`)[0].body).toMatchObject({ price: 9000, priceReason: 'Süt zammı', taxRateBp: 1000, productCategoryId: null });
  });

  it('kategorileri sıralar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: routes(posAccess(), { 'PUT /pos/menu/categories/order': { ok: true } }) });
    await user.click(await screen.findByRole('button', { name: 'Tatlılar yukarı taşı' }));
    await waitFor(() => expect(api.find('PUT', '/pos/menu/categories/order')).toHaveLength(1));
    expect(api.find('PUT', '/pos/menu/categories/order')[0].body).toEqual({ businessId: BUSINESS_ID, ids: [CAT2_ID, CAT_ID] });
  });

  it('kategorileri klavyeyle sıralar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: routes(posAccess(), { 'PUT /pos/menu/categories/order': { ok: true } }) });
    // D1-7: tutamakta Boşluk ile alınır, okla taşınır, Boşluk ile bırakılır.
    const handle = await screen.findByRole('button', { name: 'Tatlılar: sırasını değiştir' });
    handle.focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');
    await waitFor(() => expect(api.find('PUT', '/pos/menu/categories/order')).toHaveLength(1));
    expect(api.find('PUT', '/pos/menu/categories/order')[0].body).toEqual({ businessId: BUSINESS_ID, ids: [CAT2_ID, CAT_ID] });
  });

  it('şube fiyatını kaydeder; yetkisiz şube salt okunur', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', {
      ...signedIn,
      routes: routes(posAccess(), { [`PUT /pos/menu/items/${ITEM_ID}/branches/${BRANCH_ID}`]: { branchId: BRANCH_ID, price: 9000, available: true, effectivePrice: 9000 } }),
    });
    // Tabloda "Şube fiyatları" satırın "⋯" menüsündedir (sütun dar kalsın).
    await user.click(await screen.findByRole('button', { name: 'Latte: diğer işlemler' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Latte şube fiyatları' }));
    const dialog = await screen.findByRole('dialog', { name: /Latte: şube fiyatları/ });
    const row = within(dialog).getByRole('form', { name: 'Kadıköy şubesi' });
    await user.type(within(row).getByLabelText('Kendi fiyatı'), '90');
    await user.type(within(row).getByLabelText('Neden'), 'AVM kirası');
    await user.click(within(row).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/menu/items/${ITEM_ID}/branches/${BRANCH_ID}`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/menu/items/${ITEM_ID}/branches/${BRANCH_ID}`)[0].body).toEqual({ price: 9000, available: true, priceReason: 'AVM kirası' });
    const moda = within(dialog).getByRole('form', { name: 'Moda şubesi' });
    expect(within(moda).getByText(/değiştirme yetkiniz yok/)).toBeInTheDocument();
    expect(within(moda).queryByRole('button', { name: 'Kaydet' })).not.toBeInTheDocument();
  });

  it('şubenin KDV oranı ayrı seçilir; sunucu desteklemiyorsa ve menü ürününde sorulmaz', async () => {
    const user = userEvent.setup();
    const base = routes(posAccess());
    const menu = base['GET /pos/menu'] as MenuAdmin;
    const put = `PUT /pos/menu/items/${ITEM_ID}/branches/${BRANCH_ID}`;
    const { api, unmount } = renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: { ...base, 'GET /pos/menu': { ...menu, branchTax: true }, [put]: { branchId: BRANCH_ID, price: null, available: true, taxRateBp: 100, effectivePrice: 8500 } } });
    const open = async () => {
      await user.click(await screen.findByRole('button', { name: 'Latte: diğer işlemler' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Latte şube fiyatları' }));
      return within(within(await screen.findByRole('dialog', { name: /Latte: şube fiyatları/ })).getByRole('form', { name: 'Kadıköy şubesi' }));
    };
    const row = await open();
    await user.click(row.getByRole('combobox', { name: 'KDV' }));
    expect(await screen.findByRole('option', { name: 'Ürünün oranı (%10)' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('option', { name: '%1' }));
    await user.click(row.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/menu/items/${ITEM_ID}/branches/${BRANCH_ID}`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/menu/items/${ITEM_ID}/branches/${BRANCH_ID}`)[0].body).toEqual({ price: null, available: true, priceReason: null, taxRateBp: 100 });
    unmount();
    renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: { ...base, 'GET /pos/menu': { ...menu, branchTax: true, items: menu.items.map((i) => ({ ...i, kind: 'SET' })) } } });
    expect((await open()).queryByRole('combobox', { name: 'KDV' })).toBeNull();
  });

  it('kasadan gelen ürünleri seçilen kategoriye son fiyatla içe alır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: routes(posAccess(), { 'POST /pos/menu/import': { created: 1, skipped: 0 } }) });
    await user.click(await screen.findByRole('button', { name: 'Kasadan gelen ürünleri içe al' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kasadan gelen ürünleri içe al' });
    await user.click(await within(dialog).findByRole('checkbox', { name: /^Su/ }));
    await user.click(within(dialog).getByLabelText('Eklenecek kategori'));
    await user.click(await screen.findByRole('option', { name: 'Kahveler' }));
    await user.click(within(dialog).getByRole('button', { name: '1 ürünü içe al' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/import')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/import')[0].body).toEqual({ businessId: BUSINESS_ID, items: [{ productKey: 'su', name: 'Su', price: 1500, menuCategoryId: CAT_ID }] });
    expect(await within(dialog).findByText(/1 ürün kataloğa eklendi/)).toBeInTheDocument();
  });

  it('katalog yetkisi yoksa yalnız şube fiyatları düzenlenir', async () => {
    renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: routes(posAccess(), { 'GET /pos/menu': menu({ canEditCatalog: false }) }) });
    expect(await screen.findByText(/Kataloğu işletme düzeyinde yetkili kişiler düzenler/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ürün ekle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Latte ürününü düzenle' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Latte şube fiyatları' })).toBeInTheDocument();
  });

  it('modül kapalıyken sayfa modülün kapalı olduğunu söyler', async () => {
    renderApp('/panel/satis-ekrani/katalog', { ...signedIn, routes: signedInRoutes(posAccess(false)) });
    expect(await screen.findByText(/Satış ekranı modülü bu hesapta kapalı/)).toBeInTheDocument();
  });
});

describe('ödeme yöntemleri', () => {
  it('yöntemleri ve kasadaki karşılığı gösterir; yeni yöntemi kapanış kalemiyle ekler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes(posAccess(), { 'POST /pos/payment-methods': reply(201, { id: 'pm3' }) }) });
    const table = await screen.findByRole('table', { name: 'Ödeme yöntemleri' });
    expect(within(table).getByText('Kredi kartı')).toBeInTheDocument();
    expect(within(table).getByText('Bağlı değil')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ödeme yöntemi ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödeme yöntemi ekle' });
    await user.click(within(dialog).getByLabelText('Tür'));
    await user.click(await screen.findByRole('option', { name: 'Yemek kartı' }));
    await user.type(within(dialog).getByLabelText(/^Ad/), 'Multinet');
    await user.click(within(dialog).getByLabelText('Kasa kapanış kalemi'));
    await user.click(await screen.findByRole('option', { name: 'Yemek kartları' }));
    expect(within(dialog).getByText(/"Multinet" adı bu kalemin eşleşen adlarına eklenir/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/payment-methods')).toHaveLength(1));
    expect(api.find('POST', '/pos/payment-methods')[0].body).toEqual({
      businessId: BUSINESS_ID,
      kind: 'MEAL_CARD',
      name: 'Multinet',
      closingLineId: 'cl2',
      terminalType: 'NONE',
      // Varsayılan fiş ayarı değişmediyse genel kural devralınır.
      openDrawer: false,
      showChangeCalculator: false,
      allowCloseWithoutIntegration: true,
      // POS-5
      provider: null,
      fastPayment: false,
      shortcutKey: null,
      loyaltyAllowed: true,
      allowTip: false,
    });
  });

  it('listede bayrak rozetleri; POS ödeme tipi ve anahtarlar kaydedilir; sonraki aşama notu görünür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes(posAccess(), { 'PATCH /pos/payment-methods/pm1': { ok: true } }) });
    const table = await screen.findByRole('table', { name: 'Ödeme yöntemleri' });
    const cash = within(table).getByLabelText('Nakit ayarları');
    expect(within(cash).getByText('POS: Nakit')).toBeInTheDocument();
    expect(within(cash).getByText('Çekmece')).toBeInTheDocument();
    expect(within(cash).getByText('Para üstü')).toBeInTheDocument();
    expect(within(within(table).getByLabelText('Kredi kartı ayarları')).getByText('Fiş')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Nakit yöntemini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödeme yöntemini düzenle' });
    expect(within(dialog).getByText(/Fiş için yazıcı ve kapanış kuralı/)).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText('POS ödeme tipi'));
    const mobile = await screen.findByRole('option', { name: /Mobil/ });
    expect(within(mobile).getByText(/QR ya da cüzdanla/)).toBeInTheDocument();
    await user.click(mobile);
    await user.click(within(dialog).getByRole('switch', { name: 'Para üstü hesaplayıcı' }));
    await user.click(within(dialog).getByRole('switch', { name: 'Fiş çıktısı' }));
    const integ = within(dialog).getByRole('switch', { name: 'Entegrasyon olmadan kapatılabilsin' });
    expect(integ).toHaveAccessibleDescription(/ayrı cihazda onaylanan ödeme elle kaydedilebilir.*cevabı belirsizse ödeme beklemede kalır/);
    await user.click(integ);
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/payment-methods/pm1')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/payment-methods/pm1')[0].body).toEqual({
      kind: 'CASH',
      name: 'Nakit',
      closingLineId: 'cl1',
      terminalType: 'MOBILE',
      printReceipt: true,
      openDrawer: true,
      showChangeCalculator: false,
      allowCloseWithoutIntegration: false,
      // POS-5: eski sunucudan gelmeyen alanlar varsayılanla gider
      provider: null,
      fastPayment: false,
      shortcutKey: null,
      loyaltyAllowed: true,
      allowTip: false,
    });
  });
});

describe('terminaller ve PIN', () => {
  it.each(['şube', 'işletme', 'boş anahtar', 'kaldırılmış cihaz'])('yanlış eşleme yanıtıyla kasa açılmaz · %s', async kind => {
    const user = userEvent.setup();
    const row = terminal(kind === 'şube' ? { branchId: BRANCH2 } : kind === 'işletme' ? { businessId: 'other' } : kind === 'kaldırılmış cihaz' ? { status: 'REVOKED' } : {});
    const { api } = renderApp('/panel/satis-ekrani/terminaller', {
      ...signedIn, routes: routes(posAccess(), {
        'POST /pos/terminals/pair-here': reply(201, { terminal: row, deviceToken: kind === 'boş anahtar' ? '' : 'test-device' }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Bu cihazı terminal yap' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bu cihazı terminal yap' });
    await user.click(within(dialog).getByRole('button', { name: 'Terminal yap ve satış ekranını aç' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(localStorage.getItem(POS_TERMINAL_STORAGE_KEY)).toBeNull();
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/satis-ekrani/terminaller');
    expect(screen.getByText(/Şubeyi yeniden kontrol edin/)).toBeVisible();
    expect(api.find('POST', '/pos/terminals/pair-here')).toHaveLength(1);
  });

  it('izni yalnız şubesinde geçen kişi için ortak ayar istenmez, kimin değiştireceği yazar', async () => {
    const access = posAccess();
    access.permissions = { ...access.permissions, POS_MANAGE: 'BRANCH' };
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes(access) });
    expect(await screen.findByText(/ortak ayarları işletme genelinde satış ekranını yöneten kişi değiştirir/)).toBeInTheDocument();
    expect(api.find('GET', '/pos/settings')).toHaveLength(0);
    expect(screen.queryByText(/ayarlar yüklenemedi/)).toBeNull();
  });

  it('yanlış eşleme kodunu aynı şubenin farklı terminalinde göstermez', async () => {
    const user = userEvent.setup();
    const expires = new Date(Date.now() + 60000).toISOString();
    renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes(posAccess(), {
      'GET /pos/terminals': [terminal({ status: 'NOT_PAIRED' })],
      [`POST /pos/terminals/${TERMINAL_ID}/pairing-code`]: {
        terminal: terminal({ id: 'other', status: 'PAIRING' }), pairingCode: 'ABCD-EFGH', pairingExpiresAt: expires,
      },
    }) });
    await user.click(await screen.findByRole('button', { name: 'Bar kasası için yeni kod' }));
    expect(await screen.findByText(/Şubeyi yeniden kontrol edin/)).toBeVisible();
    expect(screen.queryByText('ABCD-EFGH')).toBeNull();
  });

  it('şube değişince önceki personelin PIN bildirimi taşınmaz', async () => {
    const user = userEvent.setup();
    renderApp('/panel/satis-ekrani/terminaller', {
      ...signedIn, routes: routes(posAccess(), {
        'GET /pos/staff': (req: FakeRequest) => req.query.get('branchId') === BRANCH_ID ? [staffRow()] : [],
        [`PUT /pos/staff/${MEMBER}/pin`]: { ok: true },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Deniz Kaya için PIN belirle' }));
    const dialog = await screen.findByRole('dialog', { name: /Deniz Kaya: PIN belirle/ });
    await user.type(within(dialog).getByLabelText('Yeni PIN'), '2580');
    await user.type(within(dialog).getByLabelText("PIN'i tekrar yazın"), '2580');
    await user.click(within(dialog).getByRole('button', { name: "PIN'i kaydet" }));
    await screen.findByText('Deniz Kaya için PIN kaydedildi.');
    await user.click(await screen.findByRole('combobox', { name: 'Şube' }));
    await user.click(await screen.findByRole('option', { name: 'Moda' }));
    await screen.findByText('Satış yapabilen kişi yok');
    expect(screen.queryByText('Deniz Kaya için PIN kaydedildi.')).toBeNull();
  });

  it('terminal ekleyince büyük eşleme kodunu ve geri sayımı gösterir', async () => {
    const user = userEvent.setup();
    const expires = new Date(Date.now() + 15 * 60_000).toISOString();
    const { api } = renderApp('/panel/satis-ekrani/terminaller', {
      ...signedIn,
      routes: routes(posAccess(), {
        'POST /pos/terminals': (r: FakeRequest) => reply(201, { terminal: terminal({ id: 't2', name: r.body.name, status: 'PAIRING', pairingExpiresAt: expires }), pairingCode: 'ABCD-EFGH', pairingExpiresAt: expires }),
      }),
    });
    const list = await screen.findByRole('list', { name: 'Terminaller' });
    expect(within(list).getByText('Bar kasası')).toBeInTheDocument();
    expect(within(list).getByText(/Son kasiyer: Deniz Kaya/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Terminal ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Terminal ekle' });
    const name = within(dialog).getByLabelText(/Terminal adı/);
    await user.clear(name);
    await user.type(name, 'Bahçe tableti');
    await user.click(within(dialog).getByRole('button', { name: 'Ekle ve kod al' }));
    await waitFor(() => expect(api.find('POST', '/pos/terminals')).toHaveLength(1));
    expect(api.find('POST', '/pos/terminals')[0].body).toEqual({ branchId: BRANCH_ID, name: 'Bahçe tableti' });
    const pairing = await screen.findByRole('dialog', { name: 'Eşleme kodu' });
    expect(within(pairing).getByLabelText('Eşleme kodu')).toHaveTextContent('ABCD-EFGH');
    expect(within(pairing).getByRole('timer')).toHaveTextContent(/Kalan süre 1[45]:\d\d/);
    expect(within(pairing).getByText(/\/satis/)).toBeInTheDocument();
  });

  it.each(['önceden', 'formda', 'yanıtta'])('%s eşlenen başka terminalin anahtarını korur', async (stage) => {
    const user = userEvent.setup();
    const preserve = () => localStorage.setItem(POS_TERMINAL_STORAGE_KEY, 'ipt_previous');
    if (stage === 'önceden') preserve();
    const { api } = renderApp('/panel/satis-ekrani/terminaller', {
      ...signedIn,
      routes: routes(posAccess(), { 'POST /pos/terminals/pair-here': () => {
        preserve();
        return reply(201, { terminal: terminal({ id: 't3' }), deviceToken: 'ipt_new' });
      } }),
    });
    await user.click(await screen.findByRole('button', { name: 'Bu cihazı terminal yap' }));
    if (stage !== 'önceden') {
      const dialog = await screen.findByRole('dialog', { name: 'Bu cihazı terminal yap' });
      if (stage === 'formda') preserve();
      await user.click(within(dialog).getByRole('button', { name: 'Terminal yap ve satış ekranını aç' }));
    }
    expect(await screen.findByText(/ayrı bir tarayıcıda/)).toBeVisible();
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/satis-ekrani/terminaller');
    expect(localStorage.getItem(POS_TERMINAL_STORAGE_KEY)).toBe('ipt_previous');
    expect(api.find('POST', '/pos/terminals/pair-here')).toHaveLength(stage === 'yanıtta' ? 1 : 0);
    expect(document.body).not.toHaveTextContent('ipt_previous');
  });

  it('"Bu cihazı terminal yap" cihaz anahtarını saklar ve satış ekranını açar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/terminaller', {
      ...signedIn,
      routes: routes(posAccess(), { 'POST /pos/terminals/pair-here': reply(201, { terminal: terminal({ id: 't3', name: 'Kasa bilgisayarı' }), deviceToken: 'ipt_secret_token' }) }),
    });
    await user.click(await screen.findByRole('button', { name: 'Bu cihazı terminal yap' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bu cihazı terminal yap' });
    await user.click(within(dialog).getByRole('button', { name: 'Terminal yap ve satış ekranını aç' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/satis'));
    expect(api.find('POST', '/pos/terminals/pair-here')[0].body).toEqual({ branchId: BRANCH_ID, name: 'Kasa bilgisayarı' });
    expect(localStorage.getItem(POS_TERMINAL_STORAGE_KEY)).toBe('ipt_secret_token');
  });

  it('bekleyen ödeme varken eşlemeyi korur, kayıp cihazın erişimini kesmeye izin verir',async()=>{
    const user=userEvent.setup();
    const row=terminal({queue:{pending:3,payments:1,reportedAt:new Date().toISOString(),oldestAt:null}});
    renderApp('/panel/satis-ekrani/terminaller',{...signedIn,routes:routes(posAccess(),{'GET /pos/terminals':[row]})});
    expect(await screen.findByRole('button',{name:'Bar kasası için yeni kod'})).toBeDisabled();
    await user.click(screen.getByRole('button',{name:'Bar kasası terminalini kaldır'}));
    const dialog=await screen.findByRole('dialog',{name:'Terminali kaldır'});
    expect(dialog).toHaveTextContent('3 bekleyen işlem');
    expect(within(dialog).getByRole('button',{name:'Kaldır'})).toBeEnabled();
  });
  it('cihaz değiştirmeden vazgeçilirse kod üretmez',async()=>{
    const user=userEvent.setup();
    const {api}=renderApp('/panel/satis-ekrani/terminaller',{...signedIn,routes:routes(posAccess(),{})});
    await user.click(await screen.findByRole('button',{name:'Bar kasası için yeni kod'}));
    const dialog=await screen.findByRole('dialog',{name:'Eşleşen cihazı değiştir'});
    await user.click(within(dialog).getByRole('button',{name:'Vazgeç'}));
    expect(api.find('POST',`/pos/terminals/${TERMINAL_ID}/pairing-code`)).toHaveLength(0);
  });
  it('terminali onayla kaldırır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes(posAccess(), { [`DELETE /pos/terminals/${TERMINAL_ID}`]: { ok: true } }) });
    await user.click(await screen.findByRole('button', { name: 'Bar kasası terminalini kaldır' }));
    const dialog = await screen.findByRole('dialog', { name: 'Terminali kaldır' });
    await user.click(within(dialog).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(api.find('DELETE', `/pos/terminals/${TERMINAL_ID}`)).toHaveLength(1));
  });

  it('PIN kuralını istemcide uygular, sunucunun zayıf PIN yanıtını gösterir, uygun PIN\'i kaydeder', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const { api } = renderApp('/panel/satis-ekrani/terminaller', {
      ...signedIn,
      routes: routes(posAccess(), {
        [`PUT /pos/staff/${MEMBER}/pin`]: () => (++calls === 1 ? reply(400, { statusCode: 400, code: 'POS_PIN_WEAK', message: 'PIN aynı rakamın tekrarı olamaz.' }) : { ok: true }),
      }),
    });
    const table = await screen.findByRole('table', { name: "Personel PIN'leri" });
    expect(within(table).getByText(/Kilitli/)).toBeInTheDocument();
    expect(within(table).getByText("PIN'i yenileyince kilit açılır.")).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Deniz Kaya için PIN belirle' }));
    const dialog = await screen.findByRole('dialog', { name: /Deniz Kaya: PIN belirle/ });
    await user.type(within(dialog).getByLabelText('Yeni PIN'), '1234');
    await user.type(within(dialog).getByLabelText("PIN'i tekrar yazın"), '1234');
    await user.click(within(dialog).getByRole('button', { name: "PIN'i kaydet" }));
    expect(await within(dialog).findByText(/ardışık rakamlardan oluşamaz/)).toBeInTheDocument();
    expect(api.find('PUT', `/pos/staff/${MEMBER}/pin`)).toHaveLength(0);

    const first = within(dialog).getByLabelText('Yeni PIN');
    const second = within(dialog).getByLabelText("PIN'i tekrar yazın");
    await user.clear(first);
    await user.clear(second);
    await user.type(first, '2580');
    await user.type(second, '2580');
    await user.click(within(dialog).getByRole('button', { name: "PIN'i kaydet" }));
    expect(await within(dialog).findByText('PIN aynı rakamın tekrarı olamaz.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: "PIN'i kaydet" }));
    await waitFor(() => expect(api.find('PUT', `/pos/staff/${MEMBER}/pin`)).toHaveLength(2));
    expect(api.find('PUT', `/pos/staff/${MEMBER}/pin`)[1].body).toEqual({ pin: '2580' });
    expect(await screen.findByText('Deniz Kaya için PIN kaydedildi.')).toBeInTheDocument();
  });
});

describe("PIN'im", () => {
  it('kişi kendi PIN\'ini belirler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/pinim', { ...signedIn, routes: routes(posAccess(), { 'PUT /pos/me/pin': { ok: true } }) });
    expect(await screen.findByText(/Henüz PIN belirlemediniz/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'PIN belirle' }));
    const dialog = await screen.findByRole('dialog', { name: 'PIN belirle' });
    await user.type(within(dialog).getByLabelText('Yeni PIN'), '4071');
    await user.type(within(dialog).getByLabelText("PIN'i tekrar yazın"), '4071');
    await user.click(within(dialog).getByRole('button', { name: "PIN'i kaydet" }));
    await waitFor(() => expect(api.find('PUT', '/pos/me/pin')).toHaveLength(1));
    expect(api.find('PUT', '/pos/me/pin')[0].body).toEqual({ pin: '4071' });
    expect(await screen.findByText(/PIN'iniz kaydedildi/)).toBeInTheDocument();
  });
});

it('yalnız QR zorunluluğu terminal listesinde PIN oluşturmayı engeller', async () => {
  renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes(posAccess(), {
    'GET /pos/staff': [{ ...staffRow(), qrOnly: true }],
  }) });
  expect(await screen.findByRole('button', { name: /PIN kullanımına izin ver · Deniz Kaya/ })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Deniz Kaya için PIN belirle' })).toBeNull();
});

it('yalnız QR kullanıcısı PIN’im sayfasında PIN oluşturamaz', async () => {
  renderApp('/panel/satis-ekrani/pinim', { ...signedIn, routes: routes(posAccess(), {
    'GET /pos/me/pin': { qrOnly: true, hasPin: false, locked: false },
  }) });
  expect(await screen.findByText(/telefonunuzdan QR kodu okutun/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'PIN belirle' })).toBeNull();
});

it('PIN yönetimi yasak kişide terminal listesinden QR ve PIN değiştirilemez', async () => {
  renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes(posAccess(), {
    'GET /pos/staff': [{ ...staffRow(), qrOnly: false, canManage: false }],
  }) });
  await screen.findByText('Deniz Kaya');
  expect(screen.queryByRole('button', { name: /Yalnız QR ile giriş · Deniz Kaya|Deniz Kaya için PIN/ })).toBeNull();
});
