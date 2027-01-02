import { purchasePriceInput, receiptPrice } from './purchasePrice';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  defaultReceiptLines,
  type MatchCandidates,
  type OrderList,
  permilleText,
  type PurchaseOrder,
  type PurchaseRequest,
  type PurchaseSavings, type PurchaseSummary,
  type PurchasingMeta,
  rateText,
  scheduleText,
  type SuggestionList,
} from '../../../lib/purchasing';
import { BRANCH_ID, BUSINESS_ID, gate, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess, WH_MAIN } from '../stock/fixtures';

const SUP_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SUP_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PATH = '/panel/stok/satin-alma';

const meta = (over: Partial<PurchasingMeta> = {}): PurchasingMeta => ({
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', settings: { approvalLimit: 500000, coverDays: 7, historyDays: 28, priceTolerance: 20 }, canManage: true }],
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID }],
  warehouses: [{ id: WH_MAIN, name: 'Ana depo', branchId: BRANCH_ID, businessId: BUSINESS_ID, isSales: true, branchName: 'Kadıköy' }],
  suppliers: [
    { id: SUP_A, name: 'Anadolu Gıda', businessId: BUSINESS_ID, email: 'siparis@anadolu.test', schedule: { weekdays: [1, 4], leadDays: 1, minOrderAmount: 100000, email: null, note: null } },
    { id: SUP_B, name: 'Bereket Süt', businessId: BUSINESS_ID, email: null, schedule: null },
  ],
  statuses: { request: { SUBMITTED: 'Onay bekliyor', APPROVED: 'Onaylandı', REJECTED: 'Reddedildi', ORDERED: 'Siparişe dönüştü', CANCELLED: 'Geri çekildi' }, order: { DRAFT: 'Taslak', APPROVED: 'Onaylandı', SENT: 'Tedarikçiye gönderildi', PARTIAL: 'Kısmen teslim alındı', RECEIVED: 'Teslim alındı', CLOSED: 'Eksikle kapatıldı', CANCELLED: 'İptal edildi' }, source: { MANUAL: 'Elle' } },
  can: { request: true, manage: true, receive: true, prices: true },
  ...over,
});

const order = (over: Partial<PurchaseOrder> = {}): PurchaseOrder => ({
  id: 'o-1',
  no: 'S-00001',
  number: 1,
  businessId: BUSINESS_ID,
  status: 'APPROVED',
  statusLabel: 'Onaylandı',
  source: 'MANUAL',
  sourceLabel: 'Elle',
  supplier: { id: SUP_B, name: 'Bereket Süt', email: null },
  branch: { id: BRANCH_ID, name: 'Kadıköy' },
  warehouse: { id: WH_MAIN, name: 'Ana depo' },
  orderDate: '2026-12-14',
  expectedDate: '2026-12-16',
  overdue: false,
  note: null,
  totalAmount: 450000,
  receivedAmount: 180000,
  createdByName: 'Ayşe Yılmaz',
  createdAt: '2026-12-14T08:00:00Z',
  approvedByName: 'Ali Kaya',
  approvedAt: '2026-12-14T09:00:00Z',
  sentAt: null,
  sentByName: null,
  closedAt: null,
  closedByName: null,
  closeReason: null,
  lines: [
    { id: 'ol-1', product: { id: 'p-sut', name: 'Süt', code: 'STK-0002', trackLots: false }, unit: { id: 'u-adet', abbreviation: 'adet' }, quantity: 10, receivedQuantity: 4, remaining: 6, over: false, unitPrice: 45000, lineTotal: 450000, note: null },
  ],
  receipts: [],
  matches: [],
  requests: [],
  approvalNeedsSecondPerson: false,
  can: { edit: false, approve: false, send: true, receive: true, close: true, match: true, cancelReceipt: true },
  ...over,
});

const orderList = (items: PurchaseOrder[] = [], counts: Partial<OrderList['counts']> = {}): OrderList => ({ items, counts: { open: 0, overdue: 0, unmatched: 0, drafts: 0, ...counts } });

const summary = (over: Partial<PurchaseSummary> = {}): PurchaseSummary => ({
  range: { from: '2026-09-21', to: '2026-12-20' },
  orderedAmount: 1250000,
  receivedAmount: 900000,
  openOrders: 3,
  overdueOrders: 2,
  unmatchedOrders: 1,
  pendingRequests: 4,
  approvedRequests: 1,
  draftOrders: 2,
  topSuppliers: [{ supplier: { id: SUP_A, name: 'Anadolu Gıda' }, orderedAmount: 1000000, score: 92, grade: 'A' }],
  attention: [{ supplier: { id: SUP_B, name: 'Bereket Süt' }, score: 58, grade: 'D', late: 3, shortOrders: 2 }],
  ...over,
});

const routes = (extra: Record<string, unknown> = {}, m: PurchasingMeta = meta()) => ({
  ...baseRoutes(stockAccess()),
  'GET /purchasing/meta': m,
  'GET /purchasing/summary': summary(),
  'GET /purchasing/savings': savings({ compared: 0, saving: 0, items: [] }),
  'GET /purchasing/orders': orderList([order()], { open: 1 }),
  'GET /purchasing/requests': { items: [], counts: {} },
  ...extra,
});

describe('satın alma yardımcıları', () => {
  it('oran, binde sapma, takvim metni ve teslim varsayılanı', () => {
    expect(rateText(0.935)).toBe('%93,5');
    expect(rateText(null)).toBe('–');
    expect(permilleText(35)).toBe('+%3,5');
    expect(permilleText(-12)).toBe('−%1,2');
    expect(permilleText(0)).toBe('%0');
    expect(scheduleText({ weekdays: [1, 4], leadDays: 1, minOrderAmount: null, email: null, note: null })).toBe('Pzt, Per · 1 gün önceden');
    expect(scheduleText(null)).toBe('Takvim yok');
    expect(defaultReceiptLines(order())).toEqual([{ orderLineId: 'ol-1', quantity: 6, unitPrice: 45000 }]);
  });
});

const savings = (over: Partial<PurchaseSavings> = {}): PurchaseSavings => ({
  range: { from: '2026-09-21', to: '2026-12-20' }, lookbackDays: 30, currency: 'TRY', compared: 50_000, saving: 6_000, rest: { count: 0, saving: 0 }, unknownSupplier: 2,
  items: Array.from({ length: 6 }, (_, i) => ({
    product: { id: `p-${i}`, name: `Ürün ${i}` }, unit: 'kg', lines: i ? 1 : 3, quantity: 10, paid: 12_000, saving: 1_000, // i18n-ignore: test verisi
    example: { supplierName: 'Halk', day: '2026-12-15', cost: 1200, alternative: { supplierId: null, supplierName: 'Metro', cost: 1000, source: i ? ('PURCHASE' as const) : ('OFFER' as const), day: '2026-12-02' } },
  })),
  ...over,
});

describe('daha ucuza alabilirdiniz', () => {
  it('toplam farkı, örnek alışı ve fiyatın nereden geldiğini yazar; beşten sonrası istenince açılır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'GET /purchasing/savings': savings() }) });
    const card = await screen.findByRole('region', { name: 'Daha ucuza alabilirdiniz' });
    expect(within(card).getByText('₺60,00')).toBeInTheDocument();
    expect(within(card).getByText('Halk ₺12,00 / kg (15 Ara 2026) · Metro o gün ₺10,00 / kg veriyordu · 3 alışın toplamı')).toBeInTheDocument();
    expect(within(card).getAllByText('Halk ₺12,00 / kg (15 Ara 2026) · Metro firmasına 2 Ara 2026 günü ₺10,00 / kg ödenmişti')).toHaveLength(4);
    expect(within(card).getByRole('link', { name: 'Ürün 0' })).toHaveAttribute('href', '/panel/stok/urunler/p-0');
    expect(within(card).getByText(/2 alış satırında tedarikçi yazılmadığı/)).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Tümünü göster' }));
    expect(within(card).getAllByRole('link')).toHaveLength(6);
    expect(api.find('GET', '/purchasing/savings')[0].query.get('businessId')).toBe(BUSINESS_ID);
  });

  it('daha ucuzu yoksa bunu söyler; kıyaslanacak fiyat hiç yoksa kart görünmez', async () => {
    const first = renderApp(PATH, { ...signedIn, routes: routes({ 'GET /purchasing/savings': savings({ saving: 0, items: [] }) }) });
    expect(await screen.findByText(/daha ucuz bir seçenek yoktu/)).toBeInTheDocument();
    first.unmount();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'GET /purchasing/savings': savings({ compared: 0, saving: 0, items: [] }) }) });
    await waitFor(() => expect(api.find('GET', '/purchasing/savings')).toHaveLength(1));
    await screen.findByRole('region', { name: 'Dikkat isteyen tedarikçiler' });
    expect(screen.queryByRole('region', { name: 'Daha ucuza alabilirdiniz' })).not.toBeInTheDocument();
  });
});

describe('satın alma ekranı', () => {
  it('sekmeleri gösterir; özet kutucuğu ilgili süzgeçle siparişlere götürür', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(PATH, { ...signedIn, routes: routes() });
    const tabs = await screen.findByRole('tablist', { name: 'Satın alma bölümleri' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Özet', 'Teslim alınacaklar', 'Talepler', 'Siparişler', 'Sipariş önerisi', 'Tedarikçiler', 'Ayarlar']);
    expect(within(tabs).getByRole('tab', { name: 'Özet' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('region', { name: 'Dikkat isteyen tedarikçiler' })).toHaveTextContent('Bereket Süt');

    await user.click(screen.getByRole('button', { name: 'Geciken siparişler: 2' }));
    await waitFor(() => expect(within(tabs).getByRole('tab', { name: 'Siparişler' })).toHaveAttribute('aria-selected', 'true'));
    await waitFor(() => expect(api.find('GET', '/purchasing/orders').some((c) => c.query.get('status') === 'OVERDUE')).toBe(true));
    expect(screen.getByTestId('location').getAttribute('data-search')).toBe('?sekme=siparisler&durum=OVERDUE');
    expect(await screen.findByRole('table', { name: 'Satın alma siparişleri' })).toHaveTextContent('Bereket Süt');
  });

  it('fiyat görme izni olmayan kişide özet, öneri ve karne sekmeleri yoktur; teslim alan kişi teslim listesini görür', async () => {
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({}, meta({ can: { request: true, manage: false, receive: true, prices: false }, businesses: [{ ...meta().businesses[0], canManage: false }] })) });
    const tabs = await screen.findByRole('tablist', { name: 'Satın alma bölümleri' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Teslim alınacaklar', 'Talepler', 'Siparişler']);
    expect(within(tabs).getByRole('tab', { name: 'Teslim alınacaklar' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(api.find('GET', '/purchasing/orders').some((c) => c.query.get('status') === 'TO_RECEIVE')).toBe(true));
    const table = await screen.findByRole('table', { name: 'Teslim alınacak siparişler' });
    expect(table).toHaveTextContent('Bereket Süt');
    expect(table).not.toHaveTextContent('₺');
  });

  it('yalnız talep izni olan (teslim almayan) kişide teslim sekmesi yoktur', async () => {
    renderApp(PATH, { ...signedIn, routes: routes({}, meta({ can: { request: true, manage: false, receive: false, prices: false }, businesses: [{ ...meta().businesses[0], canManage: false }] })) });
    const tabs = await screen.findByRole('tablist', { name: 'Satın alma bölümleri' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Talepler', 'Siparişler']);
  });

  it('sipariş yoksa boş durumu ve ilk adımı gösterir', async () => {
    renderApp(`${PATH}?sekme=siparisler`, { ...signedIn, routes: routes({ 'GET /purchasing/orders': orderList([]) }) });
    expect(await screen.findByText('Henüz satın alma siparişi yok')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Yeni sipariş' })).toHaveLength(2);
  });
});

describe('sipariş önerisi', () => {
  const list = (): SuggestionList => ({
    warehouse: { id: WH_MAIN, name: 'Ana depo' },
    branch: { id: BRANCH_ID, name: 'Kadıköy' },
    today: '2026-12-21',
    historyDays: 28,
    coverDays: 7,
    canOrder: true,
    items: [
      {
        product: { id: 'p-sut', name: 'Süt', code: 'STK-0002' },
        unit: { id: 'u-adet', abbreviation: 'adet' },
        supplier: { id: SUP_A, name: 'Anadolu Gıda' },
        stock: 4,
        incoming: 0,
        critical: 10,
        max: null,
        dailyUse: 3,
        deliveryDate: '2026-12-24',
        quantity: 25,
        urgency: 'CRITICAL',
        projected: -5,
        target: 20,
        daysUntilDelivery: 3,
        coverDays: 4,
        why: ['Şubede şu an 4 adet var; kritik seviye 10 adet.', 'Son 28 günde günlük ortalama 3 adet tüketildi.'],
        deviations: ['Son 7 günde tüketim ortalamanın %40 üstünde; miktarı gözden geçirin.'],
        unitCost: 4500,
        estimatedAmount: 112500,
      },
    ],
    suppliers: [{ supplier: { id: SUP_A, name: 'Anadolu Gıda' }, count: 1, amount: 112500, minOrderAmount: 200000, deliveryDate: '2026-12-24', belowMinimum: true }],
  });

  it('"Neden?" gerekçeyi açar; grup siparişi düzenlenen miktarla gider', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=oneri&depo=${WH_MAIN}`, {
      ...signedIn,
      routes: routes({ 'GET /purchasing/suggestions': list(), 'POST /purchasing/suggestions/order': { orders: [order({ id: 'o-9', no: 'S-00009', status: 'DRAFT', supplier: { id: SUP_A, name: 'Anadolu Gıda', email: null } })] } }),
    });
    const group = await screen.findByRole('region', { name: 'Anadolu Gıda' });
    expect(api.find('GET', '/purchasing/suggestions')[0].query.get('warehouseId')).toBe(WH_MAIN);
    expect(within(group).getByText('Kritik')).toBeInTheDocument();
    expect(within(group).getByText(/en az sipariş tutarının altında/)).toBeInTheDocument();
    expect(within(group).getByText(/ortalamanın %40 üstünde/)).toBeInTheDocument();
    expect(within(group).queryByText(/kritik seviye 10 adet/)).toBeNull();

    const why = within(group).getByRole('button', { name: 'Neden?' });
    expect(why).toHaveAttribute('aria-expanded', 'false');
    await user.click(why);
    const reasons = await within(group).findByRole('list', { name: 'Süt öneri gerekçesi' });
    expect(reasons).toHaveTextContent('Şubede şu an 4 adet var; kritik seviye 10 adet.');
    expect(within(group).getByRole('button', { name: 'Gerekçeyi gizle' })).toHaveAttribute('aria-expanded', 'true');

    const qty = within(group).getByLabelText('Süt önerilen miktar');
    expect(qty).toHaveValue('25');
    await user.clear(qty);
    await user.type(qty, '30');
    await user.click(within(group).getByRole('button', { name: 'Anadolu Gıda için sipariş oluştur' }));
    await waitFor(() => expect(api.find('POST', '/purchasing/suggestions/order')).toHaveLength(1));
    expect(api.find('POST', '/purchasing/suggestions/order')[0].body).toEqual({ clientRequestId: expect.any(String), warehouseId: WH_MAIN, lines: [{ productId: 'p-sut', supplierId: SUP_A, quantity: 30 }] });
    expect(await screen.findByText(/1 taslak sipariş oluşturuldu/)).toBeInTheDocument();
  });
});

describe('mal gelmeden bitecek ürün', () => {
  const base = { product: { id: 'p-sut', name: 'Süt', code: 'STK-0002' }, unit: { id: 'u-adet', abbreviation: 'adet' }, supplier: { id: SUP_A, name: 'Anadolu Gıda' }, stock: 4, incoming: 6, critical: 10, max: null, dailyUse: 3, deliveryDate: '2026-12-22', quantity: 25, urgency: 'CRITICAL' as const, projected: -5, target: 20, daysUntilDelivery: 4, coverDays: 1, why: [], deviations: [], unitCost: 4500, estimatedAmount: 112500, priceSource: 'LAST_COST' as const };
  const risk = {
    day: '2026-12-23', gapDays: 2, quantity: 6,
    uncounted: [{ id: 'o-1', no: 'S-00001', quantity: 6, expectedDate: '2026-12-18' }],
    faster: { supplier: { id: SUP_B, name: 'Ege Süt' }, arrival: '2026-12-22', unitPrice: 5000 },
    warehouse: { id: 'w-moda', name: 'Ana Depo', branchId: 'b-moda', branchName: 'Moda', quantity: 6 },
    transfer: null,
  };
  const page = (item: object) => renderApp(`${PATH}?sekme=oneri&depo=${WH_MAIN}`, {
    ...signedIn,
    routes: routes({
      'GET /purchasing/suggestions': { warehouse: { id: WH_MAIN, name: 'Ana depo' }, branch: { id: BRANCH_ID, name: 'Kadıköy' }, today: '2026-12-21', historyDays: 28, coverDays: 7, canOrder: true, items: [{ ...base, ...item }], suppliers: [{ supplier: base.supplier, count: 1, amount: 112500, minOrderAmount: null, deliveryDate: '2026-12-22', belowMinimum: false }] },
      'POST /purchasing/suggestions/order': { orders: [] },
    }),
  });

  it('biteceği günü, gecikmeyi ve seçenekleri yazar; seçilen tedarikçiyle sipariş açılır, geri alınır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = page({ habit: { timed: 5, late: 3, delayDays: 3, leadDays: 4 }, expectedArrival: '2026-12-25', risk });
    const row = await screen.findByRole('group', { name: 'Süt' });
    expect(row).toHaveTextContent('23 Ara 2026 günü bitebilir; mal 25 Ara 2026 günü beklenir.');
    expect(row).toHaveTextContent('Anadolu Gıda son 5 teslimin 3 tanesinde gecikti, genelde 3 gün.');
    expect(row).toHaveTextContent('S-00001 siparişinin günü geçti (6 adet)');
    expect(within(row).getByRole('link', { name: 'Transferi hazırla' })).toHaveAttribute('href', '/panel/stok/transfer');
    await user.click(within(row).getByRole('button', { name: 'Ege Süt firmasından al' }));
    expect(row).toHaveTextContent('Sipariş Ege Süt için açılacak; mal 22 Ara 2026 günü beklenir.');
    expect(row).toHaveTextContent('₺1.250,00');
    await user.click(screen.getByRole('button', { name: 'Anadolu Gıda için sipariş oluştur' }));
    await waitFor(() => expect(api.find('POST', '/purchasing/suggestions/order')[0]?.body).toEqual({ clientRequestId: expect.any(String), warehouseId: WH_MAIN, lines: [{ productId: 'p-sut', supplierId: SUP_B, quantity: 25 }] }));
  });

  it('seçim geri alınınca ilk tedarikçi kalır; seçenek yoksa bunu söyler, eski sunucuda uyarı çıkmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const first = page({ habit: null, expectedArrival: '2026-12-25', risk: { ...risk, uncounted: [], warehouse: null } });
    const row = await screen.findByRole('group', { name: 'Süt' });
    await user.click(within(row).getByRole('button', { name: 'Ege Süt firmasından al' }));
    await user.click(within(row).getByRole('button', { name: 'Anadolu Gıda olarak bırak' }));
    await user.click(screen.getByRole('button', { name: 'Anadolu Gıda için sipariş oluştur' }));
    await waitFor(() => expect(first.api.find('POST', '/purchasing/suggestions/order')[0]?.body).toMatchObject({ lines: [{ supplierId: SUP_A }] }));
    first.unmount();
    const second = page({ habit: null, expectedArrival: '2026-12-25', risk: { ...risk, uncounted: [], faster: null, warehouse: null } });
    expect(await screen.findByText(/Daha erken getiren tedarikçi ya da fazlası olan başka şube bulunamadı/)).toBeInTheDocument();
    second.unmount();
    const third = page({ habit: null, expectedArrival: '2026-12-25', risk: { ...risk, uncounted: [], faster: null, warehouse: null, requested: { quantity: 8, nos: ['TLP-0004'] } } });
    expect(await screen.findByText('Öteki şubeden onaylanmış talebiniz var (TLP-0004): 8 adet gönderilecek, günü belli değil.')).toBeInTheDocument();
    expect(screen.queryByText(/Daha erken getiren tedarikçi ya da/)).toBeNull();
    third.unmount();
    page({});
    await screen.findByRole('group', { name: 'Süt' });
    expect(screen.queryByText(/günü bitebilir/)).toBeNull();
  });

  it('risk kalkınca satır da sipariş de kendi tedarikçisine döner; çevrilen ürün grubun tutarından çıkar', async () => {
    const user = userEvent.setup({ delay: null });
    const milk = { ...base, habit: null, expectedArrival: '2026-12-25', risk: { ...risk, uncounted: [], warehouse: null } };
    const bread = { ...base, product: { id: 'p-un', name: 'Un', code: 'STK-0001' }, estimatedAmount: 50_000, habit: null, expectedArrival: null, risk: null };
    let items: object[] = [milk, bread];
    const { api, queryClient } = renderApp(`${PATH}?sekme=oneri&depo=${WH_MAIN}`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/suggestions': () => ({ warehouse: { id: WH_MAIN, name: 'Ana depo' }, branch: { id: BRANCH_ID, name: 'Kadıköy' }, today: '2026-12-21', historyDays: 28, coverDays: 7, canOrder: true, items, suppliers: [{ supplier: base.supplier, count: 2, amount: 162_500, minOrderAmount: 100_000, deliveryDate: '2026-12-22', belowMinimum: false }] }),
        'POST /purchasing/suggestions/order': { orders: [] },
      }),
    });
    const group = await screen.findByRole('region', { name: 'Anadolu Gıda' });
    expect(group).toHaveTextContent('₺1.625,00');
    await user.click(within(group).getByRole('button', { name: 'Ege Süt firmasından al' }));
    expect(group).toHaveTextContent('tahmini ₺500,00');
    expect(group).toHaveTextContent('en az sipariş tutarının altında');
    items = [{ ...milk, risk: null }, bread];
    await queryClient.invalidateQueries();
    await waitFor(() => expect(group).toHaveTextContent('₺1.625,00'));
    await user.click(within(group).getByRole('button', { name: 'Anadolu Gıda için sipariş oluştur' }));
    await waitFor(() => expect(api.find('POST', '/purchasing/suggestions/order')[0]?.body).toMatchObject({ lines: [{ productId: 'p-sut', supplierId: SUP_A }, { productId: 'p-un', supplierId: SUP_A }] }));
  });
});

describe('geciken sipariş yüzünden önerilmeyen ürün', () => {
  const late = { id: 'o-1', no: 'S-00001', supplier: { id: SUP_A, name: 'Anadolu Gıda' }, orderDate: '2026-12-10', expectedDate: '2026-12-18', days: 3, sent: false, delayDays: 3, items: [{ product: { id: 'p-sut', name: 'Süt' }, unit: 'adet', quantity: 40, runsOut: '2026-12-23', needed: 25, suggested: 0 }] };
  const milk = { product: { id: 'p-sut', name: 'Süt', code: 'STK-0002' }, unit: { id: 'u-adet', abbreviation: 'adet' }, supplier: { id: SUP_A, name: 'Anadolu Gıda' }, stock: 4, incoming: 0, critical: 10, max: null, dailyUse: 3, deliveryDate: '2026-12-22', quantity: 25, urgency: 'CRITICAL', projected: -5, target: 20, daysUntilDelivery: 4, coverDays: 1, why: [], deviations: [], unitCost: 4500, estimatedAmount: 112500, priceSource: 'LAST_COST', risk: null,
    withoutOrders: [{ id: 'o-1', no: 'S-00001', quantity: 40 }], alternative: { supplier: { id: SUP_B, name: 'Ege Süt' }, arrival: null, unitPrice: 5000 } };
  const list = (ignored: boolean, more: object = {}) => ({ warehouse: { id: WH_MAIN, name: 'Ana depo' }, branch: { id: BRANCH_ID, name: 'Kadıköy' }, today: '2026-12-21', historyDays: 28, coverDays: 7, canOrder: true, overdue: [{ ...late, ignored }], items: ignored ? [milk] : [], suppliers: ignored ? [{ supplier: milk.supplier, count: 1, amount: 112500, minOrderAmount: null, deliveryDate: '2026-12-22', belowMinimum: false }] : [], ...more });
  const url = `${PATH}?sekme=oneri&depo=${WH_MAIN}`;

  it('sonucu yazar; gelmeyecek sayılınca ürün önerilir ve başka tedarikçiden alınır, geri alınır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(url, { ...signedIn, routes: routes({ 'GET /purchasing/suggestions': (r: { query: URLSearchParams }) => list(r.query.get('withoutOrders') === 'o-1'), 'POST /purchasing/suggestions/order': { orders: [] } }) });
    const box = await screen.findByRole('region', { name: 'Geciken siparişler' });
    for (const text of ['18 Ara 2026 günü gelecekti, 3 gün gecikti.', 'Bu tedarikçi genelde 3 gün geciktirir.', 'Tedarikçiye gönderildiği işaretlenmemiş.', 'Süt: 40 adet bekleniyor. Gelmezse 23 Ara 2026 günü biter. Yeniden 25 adet sipariş gerekir.']) expect(box).toHaveTextContent(text);
    expect(screen.getByText('Yukarıdaki siparişler gelirse yeni siparişe gerek yok.')).toBeInTheDocument();

    await user.click(within(box).getByRole('button', { name: 'S-00001 siparişini gelmeyecek say' }));
    const row = await screen.findByRole('group', { name: 'Süt' });
    expect(row).toHaveTextContent('S-00001 gelmeyecek sayıldı. O da gelirse 40 adet fazla olur.');
    await user.click(within(row).getByRole('button', { name: 'Ege Süt firmasından al' }));
    expect(row).toHaveTextContent('Sipariş Ege Süt için açılacak.');
    await user.click(screen.getByRole('button', { name: 'Anadolu Gıda için sipariş oluştur' }));
    await waitFor(() => expect(api.find('POST', '/purchasing/suggestions/order')[0]?.body).toEqual({ clientRequestId: expect.any(String), warehouseId: WH_MAIN, lines: [{ productId: 'p-sut', supplierId: SUP_B, quantity: 25 }] }));

    await user.click(screen.getByRole('button', { name: 'S-00001 siparişini hesaba kat' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Süt' })).toBeNull());
  });

  it('bir tedarikçinin yanıtı kaybolunca ötekinin siparişi kendi isteğiyle gider', async () => {
    const user = userEvent.setup({ delay: null });
    const flour = { ...milk, product: { id: 'p-un', name: 'Un', code: 'STK-0001' }, supplier: { id: SUP_B, name: 'Ege Süt' }, withoutOrders: [], alternative: null };
    const group = list(true).suppliers[0];
    const two = list(true, { items: [milk, flour], suppliers: [group, { ...group, supplier: flour.supplier }] });
    const { api } = renderApp(`${url}&gelmez=o-1`, { ...signedIn, routes: routes({ 'GET /purchasing/suggestions': two, 'POST /purchasing/suggestions/order': reply(503, { message: 'Yanıt yok' }) }) });
    const press = async (name: string, n: number) => {
      const button = await screen.findByRole('button', { name: `${name} için sipariş oluştur` });
      await waitFor(() => expect(button).toBeEnabled());
      await user.click(button);
      await waitFor(() => expect(api.find('POST', '/purchasing/suggestions/order')).toHaveLength(n));
    };
    await press('Anadolu Gıda', 1);
    await press('Ege Süt', 2);
    await press('Anadolu Gıda', 3);
    const ids = api.find('POST', '/purchasing/suggestions/order').map((c) => (c.body as { clientRequestId: string }).clientRequestId);
    expect(ids[1]).not.toBe(ids[0]);
    expect(ids[2]).toBe(ids[0]);
  });

  it('yanıtı kaybolan sipariş yeniden denenince aynı istek olarak gider', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${url}&gelmez=o-1`, { ...signedIn, routes: routes({ 'GET /purchasing/suggestions': list(true), 'POST /purchasing/suggestions/order': reply(503, { message: 'Yanıt yok' }) }) });
    const row = await screen.findByRole('group', { name: 'Süt' });
    await user.click(within(row).getByRole('button', { name: 'Ege Süt firmasından al' }));
    const button = screen.getByRole('button', { name: 'Anadolu Gıda için sipariş oluştur' });
    for (const n of [1, 2]) {
      await user.click(button);
      await waitFor(() => expect(api.find('POST', '/purchasing/suggestions/order')).toHaveLength(n));
      await screen.findByText(/ikinci kayıt açılmaz/);
      await waitFor(() => expect(button).toBeEnabled());
    }
    const [first, second] = api.find('POST', '/purchasing/suggestions/order').map((c) => c.body as { clientRequestId: string });
    expect(second).toEqual(first);
  });

  it('aynı ürünü iki geciken sipariş getirecekse ihtiyacı bir kez söyler; sayılmayınca listede olmayan ürünü adıyla yazar', async () => {
    const item = { ...late.items[0], alsoLate: ['S-00002'], listed: false };
    const first = renderApp(url, { ...signedIn, routes: routes({ 'GET /purchasing/suggestions': list(false, { overdue: [{ ...late, ignored: false, items: [item] }] }) }) });
    expect(await screen.findByRole('region', { name: 'Geciken siparişler' })).toHaveTextContent('Süt: 40 adet bekleniyor. S-00002 ile birlikte gelmezse 23 Ara 2026 günü biter. S-00002 ile birlikte gelmezse toplam 25 adet sipariş gerekir.');
    first.unmount();
    renderApp(url, { ...signedIn, routes: routes({ 'GET /purchasing/suggestions': list(false, { overdue: [{ ...late, ignored: true, items: [item] }] }) }) });
    const box = await screen.findByRole('region', { name: 'Geciken siparişler' });
    expect(box).toHaveTextContent('Başka siparişle geleceği sayılan ürünler yine önerilmiyor: Süt.');
    expect(box).not.toHaveTextContent('aşağıda öneriliyor');
  });

  it('öneri azsa kaç olması gerektiğini, günü yazılmamışsa verildiği günü yazar; eski sunucuda bölüm çıkmaz', async () => {
    const first = renderApp(url, { ...signedIn, routes: routes({ 'GET /purchasing/suggestions': list(false, { overdue: [{ ...late, ignored: false, sent: true, expectedDate: null, items: [{ ...late.items[0], runsOut: null, suggested: 5 }] }] }) }) });
    const box = await screen.findByRole('region', { name: 'Geciken siparişler' });
    expect(box).toHaveTextContent('10 Ara 2026 günü verildi, teslim günü yazılmamış.');
    expect(box).toHaveTextContent('Süt: 40 adet bekleniyor. Öneri 5 adet yerine 25 adet olmalı.');
    expect(box).not.toHaveTextContent('işaretlenmemiş');
    first.unmount();
    renderApp(url, { ...signedIn, routes: routes({ 'GET /purchasing/suggestions': list(false, { overdue: undefined }) }) });
    expect(await screen.findByText('Şu an sipariş önerisi yok')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Geciken siparişler' })).toBeNull();
  });
});

describe('sipariş ayrıntısı', () => {
  it('dış programın bildirdiği durum listede ve ayrıntıda görünür; reddedilince uyarır, bildirim yoksa çıkmaz', async () => {
    const external = { status: 'SHIPPED', statusLabel: 'Yola çıktı', reference: 'LG-778', note: 'Plaka 34 ABC 12', source: 'Muhasebe', at: '2026-12-15T05:00:00.000Z' };
    const shipped = order({ external });
    const first = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, { ...signedIn, routes: routes({ 'GET /purchasing/orders': orderList([shipped, order({ id: 'o-2', no: 'S-00002', external: null })]), 'GET /purchasing/orders/o-1': shipped }) });
    const box = await screen.findByRole('region', { name: 'Dış programın bildirdiği durum' });
    for (const text of ['Dış program: Yola çıktı', 'Dış programdaki numarası: LG-778', 'Plaka 34 ABC 12', 'Muhasebe · ', 'Bu bilgi stoğu değiştirmez']) expect(box).toHaveTextContent(text);
    // Ayrıntıda bir, listede yalnız bildirimi olan siparişte bir kez.
    await waitFor(() => expect(screen.getAllByText('Dış program: Yola çıktı')).toHaveLength(2));
    first.unmount();

    const rejected = order({ external: { ...external, status: 'REJECTED', reference: null, note: null } });
    const second = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, { ...signedIn, routes: routes({ 'GET /purchasing/orders/o-1': rejected }) });
    expect(await screen.findByRole('region', { name: 'Dış programın bildirdiği durum' })).toHaveTextContent('Tedarikçi siparişi kabul etmedi ama sipariş açık duruyor.');
    second.unmount();

    renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, { ...signedIn, routes: routes({ 'GET /purchasing/orders/o-1': order({ status: 'CLOSED', external: null }) }) });
    await screen.findByRole('table', { name: 'Sipariş satırları' });
    expect(screen.queryByRole('region', { name: 'Dış programın bildirdiği durum' })).toBeNull();
  });

  it('teslim listesinden açılan siparişte teslim formu kendiliğinden gelir; alınamayan siparişte gelmez', async () => {
    const user = userEvent.setup({ delay: null });
    const open = async (o: PurchaseOrder) => {
      const view = renderApp(`${PATH}?sekme=teslim`, { ...signedIn, routes: routes({ 'GET /purchasing/orders/o-1': o }) });
      const table = await screen.findByRole('table', { name: 'Teslim alınacak siparişler' });
      await user.click(within(table).getAllByRole('button')[0]);
      await screen.findByRole('table', { name: 'Sipariş satırları' });
      return view;
    };
    const first = await open(order());
    expect(await screen.findByRole('dialog', { name: 'Teslim al: S-00001' })).toBeInTheDocument();
    first.unmount();
    await open(order({ can: { ...order().can, receive: false } }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog', { name: 'Teslim al: S-00001' })).toBeNull();
  });

  it('teslim kaydedilirken vazgeçilemez; aynı mal ikinci kez teslim alınmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const path = '/purchasing/orders/o-1/receipts';
    const wait = gate({ ...order(), receipt: { id: 'r-1', stockEntryId: 'e-1', stockSkipped: false } });
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, { ...signedIn, routes: routes({ 'GET /purchasing/orders/o-1': order(), ['POST ' + path]: wait.route }) });
    const dialog = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    await user.click(await within(dialog).findByRole('button', { name: 'Teslim al' }));
    const recv = await screen.findByRole('dialog', { name: 'Teslim al: S-00001' });
    await user.click(within(recv).getByRole('button', { name: 'Teslimi kaydet' }));
    await waitFor(() => expect(within(recv).getByRole('button', { name: 'Vazgeç' })).toBeDisabled());
    await user.keyboard('{Escape}');
    expect(recv).toBeInTheDocument();
    wait.open();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Teslim al: S-00001' })).toBeNull());
    expect(api.find('POST', path)).toHaveLength(1);
  });

  it('kuruşun altında sipariş fiyatını tam gösterir, değişmeyen fiyatı ezmez', async () => {
    const user = userEvent.setup({ delay: null });
    const precise = order({ lines: [{ ...order().lines[0], unitPrice: 0.000001 }] });
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({ 'GET /purchasing/orders/o-1': precise, 'POST /purchasing/orders/o-1/receipts': { ...precise, receipt: { id: 'r-1', stockEntryId: 'e-1', stockSkipped: false } } }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    expect(await within(dialog).findByRole('table', { name: 'Sipariş satırları' })).toHaveTextContent('0,00000001');
    await user.click(within(dialog).getByRole('button', { name: 'Teslim al' }));
    const recv = await screen.findByRole('dialog', { name: 'Teslim al: S-00001' });
    expect(within(recv).getByLabelText('Süt birim fiyat')).toHaveValue('0,00000001');
    await user.click(within(recv).getByRole('button', { name: 'Teslimi kaydet' }));
    await waitFor(() => expect(api.find('POST', '/purchasing/orders/o-1/receipts')).toHaveLength(1));
    expect(api.find('POST', '/purchasing/orders/o-1/receipts')[0].body).toMatchObject({ lines: [{ unitPrice: null }] });
  });

  it.each([
    [0.4, '0,00', 0], [0.4, '', null], [1.2, '0.012', null], [1.2, '0,0120', null],
    [1.2, '0,013', undefined], [1.2, '1.500', undefined], [1.2, '1 2', undefined],
  ] as const)('teslimde %s kuruş için "%s" girilince birim fiyat %s', async (original, text, expected) => {
    const user = userEvent.setup({ delay: null });
    const precise = order({ lines: [{ ...order().lines[0], unitPrice: original }] });
    const path = '/purchasing/orders/o-1/receipts';
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({ 'GET /purchasing/orders/o-1': precise, ['POST ' + path]: { ...precise, receipt: { id: 'r-1', stockEntryId: 'e-1', stockSkipped: false } } }),
    });
    const detail = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    await user.click(await within(detail).findByRole('button', { name: 'Teslim al' }));
    const recv = within(await screen.findByRole('dialog', { name: 'Teslim al: S-00001' }));
    const price = recv.getByLabelText('Süt birim fiyat');
    await user.clear(price);
    if (text) await user.type(price, text);
    await user.click(recv.getByRole('button', { name: 'Teslimi kaydet' }));
    if (expected === undefined) {
      expect(recv.getByText('TL fiyatını en fazla iki ondalık hane ile girin.')).toBeVisible();
      expect(await recv.findByText(/fiyat geçersiz/)).toBeVisible();
      expect(api.find('POST', path)).toHaveLength(0);
    } else {
      await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
      expect(api.find('POST', path)[0].body).toMatchObject({ lines: [{ unitPrice: expected }] });
    }
  });

  it('özellikle sıfır girilirse küsuratı korumaz, desteklenmeyen fiyatı yuvarlamaz', () => {
    expect(purchasePriceInput(1.2)).toBe('0,012');
    expect(receiptPrice(0.4, '0,00')).toBe(0);
    expect(receiptPrice(1.2, '0,01')).toBe(1);
    expect(receiptPrice(1.2, '0,013')).toBeUndefined();
    expect(receiptPrice(1.2, '0,012')).toBeNull();
    expect(receiptPrice(null, '0,00')).toBeNull();
    expect(receiptPrice(0.4, '1.250,40')).toBe(125040);
    expect(receiptPrice(0.4, '1\n2')).toBeUndefined();
    expect(receiptPrice(0.4, '0.125,50')).toBeUndefined();
    expect(receiptPrice(0.4, '999999999999999.99')).toBeUndefined();
  });

  it('teslim al penceresi her satırda kalan miktarla açılır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({ 'GET /purchasing/orders/o-1': order(), 'POST /purchasing/orders/o-1/receipts': { ...order({ status: 'RECEIVED' }), receipt: { id: 'r-1', stockEntryId: 'e-1', stockSkipped: false } } }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    expect(await within(dialog).findByRole('table', { name: 'Sipariş satırları' })).toHaveTextContent('6 adet');
    await user.click(within(dialog).getByRole('button', { name: 'Teslim al' }));
    const recv = await screen.findByRole('dialog', { name: 'Teslim al: S-00001' });
    expect(within(recv).getByLabelText('Süt alınan miktar')).toHaveValue('6');
    expect(within(recv).getByLabelText('Süt birim fiyat')).toHaveValue('450,00');
    expect(within(recv).queryByLabelText('Süt parti no')).toBeNull();
    await user.click(within(recv).getByRole('button', { name: 'Teslimi kaydet' }));
    await waitFor(() => expect(api.find('POST', '/purchasing/orders/o-1/receipts')).toHaveLength(1));
    const body = api.find('POST', '/purchasing/orders/o-1/receipts')[0].body as { lines: unknown[]; receiptDate: string };
    expect(body.lines).toEqual([{ orderLineId: 'ol-1', receivedBefore: 4, quantity: 6, unitPrice: null, lotNo: null, expiryDate: null }]);
    expect(body.receiptDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await screen.findByText(/depoya stok girişi yazıldı/)).toBeInTheDocument();
  });

  it('belge bu arada değiştiyse teslim yeniden gönderilmez, sipariş yenilenir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/orders/o-1': order(),
        'POST /purchasing/orders/o-1/receipts': reply(409, { message: 'Belge bu arada değişti; sayfayı yenileyip yeniden deneyin.' }),
      }),
    });
    await user.click(within(await screen.findByRole('dialog', { name: 'Sipariş S-00001' })).getByRole('button', { name: 'Teslim al' }));
    const recv = await screen.findByRole('dialog', { name: 'Teslim al: S-00001' });
    const before = api.find('GET', '/purchasing/orders/o-1').length;
    await user.click(within(recv).getByRole('button', { name: 'Teslimi kaydet' }));
    expect(await within(recv).findByText(/Belge bu arada değişti/)).toBeInTheDocument();
    await waitFor(() => expect(api.find('GET', '/purchasing/orders/o-1').length).toBeGreaterThan(before));
    expect(within(recv).getByRole('button', { name: 'Teslimi kaydet' })).toBeDisabled();
    expect(api.find('POST', '/purchasing/orders/o-1/receipts')).toHaveLength(1);
  });

  it.each([
    { code: 'PRICE_DEVIATION', name: 'Fiyat sapması', field: 'Süt birim fiyat', input: '123,45', expected: { unitPrice: 12345 } },
    { code: 'QUANTITY_DEVIATION', name: 'Fazla teslim', field: 'Süt alınan miktar', input: '8', expected: { quantity: 8 } },
  ])('bekleyen ilk teslimin $name uyarısı sonradan yazılan değeri onaylatmaz', async ({ code, name, field, input, expected }) => {
    const user = userEvent.setup({ delay: null });
    let answer!: () => void;
    const delayed = new Promise<void>(resolve => { answer = resolve; });
    const path = '/purchasing/orders/o-1/receipts';
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/orders/o-1': order(),
        ['POST ' + path]: async () => {
          await delayed;
          return reply(409, { code, message: name, deviations: [] });
        },
      }),
    });
    const detail = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    await user.click(await within(detail).findByRole('button', { name: 'Teslim al' }));
    const recv = within(await screen.findByRole('dialog', { name: 'Teslim al: S-00001' }));
    const save = recv.getByRole('button', { name: 'Teslimi kaydet' });
    const edit = recv.getByLabelText(field);
    if (code === 'QUANTITY_DEVIATION') {
      await user.clear(edit);
      await user.type(edit, '7');
    }
    await user.click(save);
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
    await user.clear(edit);
    await user.type(edit, input);
    answer();
    await waitFor(() => expect(save).toBeEnabled());
    expect(recv.queryByRole('group', { name })).toBeNull();
    await user.click(save);
    await recv.findByRole('group', { name });
    const second = api.find('POST', path)[1].body;
    expect(second).toMatchObject({ lines: [expected] });
    expect(second).not.toHaveProperty('confirmPriceDeviation');
    expect(second).not.toHaveProperty('confirmQuantityDeviation');
  });

  it('teslimde yazılan fiyatın kâra etkisi kaydetmeden görünür; gelmeyen satır sorulmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/orders/o-1': order(),
        'POST /stock/costs/price-effect': { soldDays: 30, materials: [{ productId: 'p-sut', name: 'Süt', unit: 'adet', before: 40000, after: 45000, pct: 12.5, products: 0, older: true, agreed: null, cheaper: null }], items: [], count: 0, monthly: 0, losing: 0, unknown: 0 },
      }),
    });
    await user.click(within(await screen.findByRole('dialog', { name: 'Sipariş S-00001' })).getByRole('button', { name: 'Teslim al' }));
    const recv = within(await screen.findByRole('dialog', { name: 'Teslim al: S-00001' }));
    await user.click(recv.getByRole('button', { name: 'Bu fiyatlar kârı nasıl değiştirir?' }));
    expect(await recv.findByText('Bu fiyatlar menü ürünlerinin kârını değiştirmez.')).toBeInTheDocument();
    expect(recv.getByText('Süt: daha yeni tarihli bir alış var, bu giriş ürünün maliyetini değiştirmez.')).toBeInTheDocument();
    const [ask] = api.find('POST', '/stock/costs/price-effect');
    expect(ask.body).toMatchObject({ businessId: BUSINESS_ID, supplierId: SUP_B, lines: [{ productId: 'p-sut', unitId: 'u-adet', unitPrice: 45000 }] });
    await user.clear(recv.getByLabelText('Süt alınan miktar'));
    expect(recv.queryByRole('button', { name: 'Bu fiyatlar kârı nasıl değiştirir?' })).toBeNull();
    expect(api.find('POST', '/purchasing/orders/o-1/receipts')).toHaveLength(0);
  });

  it('fazla teslim ve fiyat farkı ayrı onaylanır, miktar değişince ikisi de sıfırlanır', async () => {
    const user = userEvent.setup({ delay: null });
    const path = '/purchasing/orders/o-1/receipts';
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/orders/o-1': order(),
        ['POST ' + path]: ({ body }: { body: { confirmPriceDeviation?: boolean; confirmQuantityDeviation?: boolean; lines: { quantity: number }[] } }) => {
          const received = 4 + body.lines[0].quantity;
          if (!body.confirmQuantityDeviation) return reply(409, {
            code: 'QUANTITY_DEVIATION', message: 'Teslim sınırı aşıldı.',
            deviations: [{ orderLineId: 'ol-1', name: 'Süt', unit: 'adet', ordered: 10, received, excess: received - 10, changePct: (received - 10) * 10, threshold: 5 }],
          });
          if (!body.confirmPriceDeviation) return reply(409, { code: 'PRICE_DEVIATION', message: 'Fiyat sapması var.', deviations: [] });
          return { ...order({ status: 'RECEIVED' }), receipt: { stockSkipped: false } };
        },
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    await user.click(await within(dialog).findByRole('button', { name: 'Teslim al' }));
    const recv = within(await screen.findByRole('dialog', { name: 'Teslim al: S-00001' }));
    const save = recv.getByRole('button', { name: 'Teslimi kaydet' });
    const qty = recv.getByLabelText('Süt alınan miktar');
    for (const amount of ['7', '8']) {
      await user.clear(qty);
      await user.type(qty, amount);
      expect(recv.queryByRole('group', { name: 'Fazla teslim' })).toBeNull();
      expect(recv.queryByRole('group', { name: 'Fiyat sapması' })).toBeNull();
      await user.click(save);
      const box = await recv.findByRole('group', { name: 'Fazla teslim' });
      expect(box).toHaveTextContent('Süt');
      expect(box).toHaveTextContent(amount === '7' ? '11 adet' : '12 adet');
      expect(box).toHaveTextContent('%5');
      expect(save).toBeDisabled();
      const request = () => api.find('POST', path).at(-1)!.body;
      expect(request()).not.toHaveProperty('confirmPriceDeviation');
      expect(request()).not.toHaveProperty('confirmQuantityDeviation');
      await user.click(within(box).getByRole('checkbox'));
      await user.click(save);
      const price = await recv.findByRole('group', { name: 'Fiyat sapması' });
      expect(request()).toMatchObject({ confirmQuantityDeviation: true });
      expect(request()).not.toHaveProperty('confirmPriceDeviation');
      expect(save).toBeDisabled();
      await user.click(within(price).getByRole('checkbox'));
    }
    await user.click(save);
    expect(await screen.findByText(/depoya stok girişi yazıldı/)).toBeInTheDocument();
    expect(api.find('POST', path).at(-1)!.body).toMatchObject({ confirmQuantityDeviation: true, confirmPriceDeviation: true, lines: [{ quantity: 8, receivedBefore: 4 }] });
  });

  it('k4-muhasebe C6: teslimde fiyat son alıştan saparsa satırlar gösterilir, onay kutusuyla yeniden kaydedilir', async () => {
    const user = userEvent.setup({ delay: null });
    const message = '1 satırda fiyat son alış fiyatından %20 ya da daha fazla sapıyor; kontrol edip onaylayın.';
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/orders/o-1': order(),
        'POST /purchasing/orders/o-1/receipts': (req: { body: { confirmPriceDeviation?: boolean } }) =>
          req.body.confirmPriceDeviation
            ? { ...order({ status: 'RECEIVED' }), receipt: { id: 'r-1', stockEntryId: 'e-1', stockSkipped: false } }
            : reply(409, { statusCode: 409, code: 'PRICE_DEVIATION', message, deviations: [{ line: 0, productId: 'p-sut', name: 'Süt', unit: 'adet', lastCost: 300, newCost: 450, pct: 50 }] }),
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    await user.click(await within(dialog).findByRole('button', { name: 'Teslim al' }));
    const recv = await screen.findByRole('dialog', { name: 'Teslim al: S-00001' });
    await user.click(within(recv).getByRole('button', { name: 'Teslimi kaydet' }));
    const box = await within(recv).findByRole('group', { name: 'Fiyat sapması' });
    expect(box).toHaveTextContent(message);
    expect(within(box).getByRole('list', { name: 'Sapan satırlar' })).toHaveTextContent('Süt');
    const save = within(recv).getByRole('button', { name: 'Teslimi kaydet' });
    expect(save).toBeDisabled();
    await user.click(within(box).getByRole('checkbox', { name: 'Fiyatlar doğru; sapmayı gördüm, teslimi kaydet' }));
    const price = within(recv).getByLabelText('Süt birim fiyat');
    await user.clear(price);
    await user.type(price, '450,20');
    expect(within(recv).queryByRole('group', { name: 'Fiyat sapması' })).toBeNull();
    await user.click(save);
    const next = await within(recv).findByRole('checkbox', { name: 'Fiyatlar doğru; sapmayı gördüm, teslimi kaydet' });
    expect(next).not.toBeChecked();
    expect(save).toBeDisabled();
    expect(api.find('POST', '/purchasing/orders/o-1/receipts')[1].body).not.toHaveProperty('confirmPriceDeviation');
    await user.click(next);
    await user.click(save);
    await waitFor(() => expect(api.find('POST', '/purchasing/orders/o-1/receipts')).toHaveLength(3));
    expect(api.find('POST', '/purchasing/orders/o-1/receipts')[0].body).not.toHaveProperty('confirmPriceDeviation');
    expect(api.find('POST', '/purchasing/orders/o-1/receipts')[2].body).toMatchObject({ confirmPriceDeviation: true });
    expect(await screen.findByText(/depoya stok girişi yazıldı/)).toBeInTheDocument();
  });

  it('maliyeti göremeyen kişinin tesliminde fiyat boş gider; sapma uyarısı son alış fiyatını uydurmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const hidden = order({ totalAmount: null, receivedAmount: null, lines: [{ ...order().lines[0], unitPrice: null, lineTotal: null }] });
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/orders': orderList([hidden], { open: 1 }),
        'GET /purchasing/orders/o-1': hidden,
        'POST /purchasing/orders/o-1/receipts': reply(409, { statusCode: 409, code: 'PRICE_DEVIATION', message: '1 satırda fiyat sapıyor.', deviations: [{ line: 0, productId: 'p-sut', name: 'Süt', unit: 'adet', lastCost: null, newCost: 45000, pct: null }] }),
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    const table = await within(dialog).findByRole('table', { name: 'Sipariş satırları' });
    expect(within(table).queryByText('Birim fiyat')).toBeNull();
    expect(dialog).not.toHaveTextContent(/₺/);
    await user.click(within(dialog).getByRole('button', { name: 'Teslim al' }));
    const recv = await screen.findByRole('dialog', { name: 'Teslim al: S-00001' });
    expect(within(recv).queryByLabelText('Süt birim fiyat')).toBeNull();
    await user.click(within(recv).getByRole('button', { name: 'Teslimi kaydet' }));
    const rows = await within(recv).findByRole('list', { name: 'Sapan satırlar' });
    expect(rows).toHaveTextContent(/^Süt · .*450,00 \/ adet$/);
    expect(rows).not.toHaveTextContent(/son alış|%|–/);
    expect(api.find('POST', '/purchasing/orders/o-1/receipts')[0].body).toMatchObject({ lines: [{ orderLineId: 'ol-1', quantity: 6, unitPrice: null }] });
  });

  it('dört göz: sınır üstü sipariş önceden uyarır, sunucu reddederse nedenini gösterir', async () => {
    const user = userEvent.setup({ delay: null });
    const message = 'Tutar onay sınırının üstünde; siparişi açan kişi onaylayamaz. Başka bir yetkili onaylamalı.';
    renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/orders/o-1': order({ status: 'DRAFT', statusLabel: 'Taslak', approvalNeedsSecondPerson: true, can: { edit: true, approve: true, send: false, receive: false, close: true, match: false, cancelReceipt: false } }),
        'POST /purchasing/orders/o-1/approve': reply(403, { statusCode: 403, code: 'FOUR_EYES', message }),
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    expect(await within(dialog).findByText(/Tutar onay sınırının üstünde: siparişi açan kişi onaylayamaz/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
  });

  it('fatura eşlemede fark varsa not zorunludur; mükerrer stok girişi iptalini bildirir', async () => {
    const user = userEvent.setup({ delay: null });
    const candidates: MatchCandidates = {
      order: { id: 'o-1', no: 'S-00001', totalAmount: 450000 },
      tolerance: 20,
      items: [
        {
          invoiceId: 'inv-1',
          documentNo: 'F-1',
          documentDate: '2026-12-16',
          status: 'APPROVED',
          total: 495000,
          sameBranch: true,
          score: 86,
          coverage: 1,
          quantityDiff: true,
          priceDiff: true,
          rows: [{ productId: 'p-sut', name: 'Süt', unit: 'adet', ordered: 10, received: 4, invoiced: 10, orderPrice: 45000, invoicePrice: 49500, quantityDiff: 6, priceDiffPermille: 100, flags: ['QTY', 'PRICE'] }],
        },
      ],
    };
    const matched = { ...order({ status: 'PARTIAL' }), match: { id: 'm-1', comparison: candidates.items[0], stockEntryCancelled: true } };
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({ 'GET /purchasing/orders/o-1': order({ status: 'PARTIAL' }), 'GET /purchasing/orders/o-1/match-candidates': candidates, 'POST /purchasing/orders/o-1/matches': matched }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    await user.click(await within(dialog).findByRole('button', { name: 'Fatura eşle' }));
    const card = await within(dialog).findByRole('region', { name: 'Fatura F-1' });
    expect(within(card).getByText('Uyum puanı 86')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Satır karşılaştırması' }));
    const table = within(card).getByRole('table', { name: 'F-1 karşılaştırması' });
    expect(within(table).getByText('Miktar farkı')).toBeInTheDocument();
    expect(within(table).getByText('Fiyat farkı')).toBeInTheDocument();
    expect(within(table).getByText('+%10')).toBeInTheDocument();

    const match = within(card).getByRole('button', { name: 'F-1 faturasını eşle' });
    expect(match).toBeDisabled();
    await user.type(within(card).getByLabelText(/F-1 eşleme notu/), 'Eksik teslim, kalan gelecek hafta');
    expect(match).toBeEnabled();
    await user.click(match);
    await waitFor(() => expect(api.find('POST', '/purchasing/orders/o-1/matches')).toHaveLength(1));
    expect(api.find('POST', '/purchasing/orders/o-1/matches')[0].body).toEqual({ invoiceId: 'inv-1', note: 'Eksik teslim, kalan gelecek hafta' });
    expect(await within(dialog).findByText(/mükerrer stok girişi iptal edildi/)).toBeInTheDocument();
  });

  it('tedarikçiye gönderimde metni gösterir, e-posta gönderilmediğini söyler ve gönderildi işaretler', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/orders/o-1': order(),
        'GET /purchasing/orders/o-1/message': { to: null, subject: 'Sipariş S-00001 · Yılmaz Kafe', body: 'Merhaba,\n\n1. Süt: 10 adet', sent: false, note: '' },
        'POST /purchasing/orders/o-1/send': order({ status: 'SENT', statusLabel: 'Tedarikçiye gönderildi' }),
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Sipariş S-00001' });
    await user.click(await within(dialog).findByRole('button', { name: 'Tedarikçiye gönder' }));
    const send = await screen.findByRole('dialog', { name: 'Tedarikçiye gönder: S-00001' });
    expect(await within(send).findByText(/Sistem e-posta göndermez/)).toBeInTheDocument();
    expect(within(send).getByLabelText('Konu')).toHaveValue('Sipariş S-00001 · Yılmaz Kafe');
    // Telefonu olmayan tedarikçide WhatsApp metinle açılır, kişiyi kullanıcı seçer.
    const wa = within(send).getByRole('link', { name: "WhatsApp'ta aç" });
    expect(new URL(wa.getAttribute('href')!).pathname).toBe('/');
    expect(new URL(wa.getAttribute('href')!).searchParams.get('text')).toBe('Sipariş S-00001 · Yılmaz Kafe\n\nMerhaba,\n\n1. Süt: 10 adet');
    expect(within(send).getByText(/geçerli bir telefonu kayıtlı değil/)).toBeInTheDocument();
    await user.click(within(send).getByRole('button', { name: 'Gönderildi olarak işaretle' }));
    await waitFor(() => expect(api.find('POST', '/purchasing/orders/o-1/send')).toHaveLength(1));
  });
});

describe('talepler', () => {
  const request = (over: Partial<PurchaseRequest> = {}): PurchaseRequest => ({
    id: 'r-1',
    no: 'T-00001',
    businessId: BUSINESS_ID,
    status: 'APPROVED',
    statusLabel: 'Onaylandı',
    branch: { id: BRANCH_ID, name: 'Kadıköy' },
    warehouse: { id: WH_MAIN, name: 'Ana depo' },
    neededBy: null,
    note: null,
    requestedByName: 'Ali Kaya',
    createdAt: '2026-12-20T08:00:00Z',
    decidedByName: 'Ayşe Yılmaz',
    decidedAt: '2026-12-20T09:00:00Z',
    decisionNote: null,
    lines: [{ id: 'rl-1', product: { id: 'p-un', name: 'Un', code: 'STK-0001' }, unit: { id: 'u-kg', abbreviation: 'kg' }, quantity: 5, note: null, order: null }],
    can: { decide: false, cancel: false, order: true },
    ...over,
  });

  it('tedarikçisi bilinmeyen satırda tedarikçi seçtirip yeniden gönderir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=talepler`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/requests': { items: [request()], counts: { APPROVED: 1 } },
        'POST /purchasing/requests/to-orders': (req: { body: { suppliers?: unknown[] } }) =>
          req.body.suppliers
            ? { orders: [order({ id: 'o-5', no: 'S-00005', status: 'DRAFT', supplier: { id: SUP_A, name: 'Anadolu Gıda', email: null } })] }
            : reply(400, { statusCode: 400, code: 'SUPPLIER_REQUIRED', message: 'Tedarikçisi seçilmemiş ürünler: Un.', lineIds: ['rl-1'] }),
      }),
    });
    const table = await screen.findByRole('table', { name: 'Satın alma talepleri' });
    await user.click(within(table).getByRole('checkbox', { name: 'T-00001 talebini seç' }));
    await user.click(screen.getByRole('button', { name: 'Siparişe dönüştür (1)' }));
    const step = await screen.findByRole('dialog', { name: 'Tedarikçi seçin' });
    await user.click(within(step).getByLabelText(/Un tedarikçisi/));
    await user.click(await screen.findByRole('option', { name: 'Anadolu Gıda' }));
    await user.click(within(step).getByRole('button', { name: 'Siparişleri oluştur' }));
    await waitFor(() => expect(api.find('POST', '/purchasing/requests/to-orders')).toHaveLength(2));
    expect(api.find('POST', '/purchasing/requests/to-orders')[1].body).toEqual({ requestIds: ['r-1'], suppliers: [{ requestLineId: 'rl-1', supplierId: SUP_A }] });
    expect(await screen.findByText(/1 taslak sipariş oluşturuldu/)).toBeInTheDocument();
  });

  it('ret gerekçesi olmadan reddedilemez', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=talepler`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/requests': { items: [request({ status: 'SUBMITTED', statusLabel: 'Onay bekliyor', decidedByName: null, can: { decide: true, cancel: true, order: false } })], counts: { SUBMITTED: 1 } },
        'POST /purchasing/requests/r-1/reject': request({ status: 'REJECTED', statusLabel: 'Reddedildi' }),
      }),
    });
    const table = await screen.findByRole('table', { name: 'Satın alma talepleri' });
    await user.click(within(table).getByRole('button', { name: 'T-00001 talebini reddet' }));
    const dialog = await screen.findByRole('dialog', { name: 'T-00001 talebini reddet' });
    const confirm = within(dialog).getByRole('button', { name: 'Reddet' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Gerekçe/), 'Stok yeterli');
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/purchasing/requests/r-1/reject')[0]?.body).toEqual({ note: 'Stok yeterli' }));
  });
});

describe('tedarikçi karnesinin ayrıntısı', () => {
  const row = { supplier: { id: SUP_A, name: 'Anadolu Gıda' }, orderedAmount: 1_000_000, receivedAmount: 900_000, openOrders: 0, overdueOrders: 1, unmatchedOrders: 0, diffMatches: 0, orders: 4, receivedOrders: 4, onTime: 3, late: 1, onTimeRate: 0.75, fillRate: 0.9, shortOrders: 1, avgPriceDeviationPermille: 0, avgLeadDays: 2, score: 78, grade: 'B' as const, rejectRate: 0.05, rejectedLines: 2, rejectedAmount: 4000 };
  const range = { from: '2026-09-15', to: '2026-12-14' };
  const card = {
    range,
    supplier: row.supplier,
    scoreAlert: 70,
    card: row,
    rejectReasons: [{ reason: 'DAMAGED', lines: 2, amount: 4000 }],
    deliveries: [
      { id: 'd1', receiptDate: '2026-12-10', order: { id: 'o-1', no: 'S-00001', orderDate: '2026-12-07', expectedDate: '2026-12-09' }, branch: { id: BRANCH_ID, name: 'Kadıköy' }, receivedByName: 'Ali Kaya', late: true, acceptedLines: 4, acceptedAmount: 182_000, rejectedAmount: 4000, rejected: [{ product: { id: 'p', name: 'Domates' }, quantity: 2, unit: 'kg', reason: 'DAMAGED' }] },
      { id: 'd2', receiptDate: '2026-12-01', order: { id: 'o-2', no: 'S-00002', orderDate: '2026-11-30', expectedDate: null }, branch: { id: BRANCH_ID, name: 'Kadıköy' }, receivedByName: null, late: null, acceptedLines: 1, acceptedAmount: null, rejectedAmount: null, rejected: [] },
    ],
  };

  it('karneden açılır; geri çevrilen mal, neden ve teslimat görünür, siparişe gidilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?sekme=tedarikciler&bas=2026-10-01`, { ...signedIn, routes: routes({ 'GET /purchasing/scorecard': { range, rows: [row], scoreAlert: 70 }, [`GET /purchasing/scorecard/${SUP_A}`]: card, 'GET /purchasing/orders/o-1': reply(404, { statusCode: 404, message: 'Yok' }) }, meta({ acceptsRejected: true })) });
    expect(await screen.findByText('%5 (₺40,00)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Anadolu Gıda karnesini aç' }));
    const box = await screen.findByRole('dialog', { name: 'Anadolu Gıda karnesi' });
    expect(await within(box).findByText('Geri çevrilen: Domates 2 kg (Hasarlı)')).toBeInTheDocument();
    expect(within(box).getByText('Hasarlı · 2 satır')).toBeInTheDocument();
    expect(within(box).getByText('Geç geldi')).toBeInTheDocument();
    expect(within(box).queryByText('Zamanında geldi')).not.toBeInTheDocument();
    expect(api.find('GET', `/purchasing/scorecard/${SUP_A}`)[0].query.get('from')).toBe('2026-10-01');
    await user.click(within(box).getByRole('button', { name: 'Sipariş S-00001' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Anadolu Gıda karnesi' })).not.toBeInTheDocument());
    await waitFor(() => expect(api.find('GET', '/purchasing/orders/o-1')).not.toHaveLength(0));
  });

  const why = {
    change: { previous: { from: '2026-07-01', to: '2026-09-30' }, compared: 4, items: [{ measure: 'ON_TIME', before: 1, now: 0.25, worse: true }, { measure: 'LEAD', before: 4, now: 2.5, worse: false }, { measure: 'YENI', before: 1, now: 2, worse: true }] },
    problems: { total: 7, items: [{
      product: { id: 'p-sut', name: 'Süt' }, orders: 6, bad: 3, counts: { LATE: 2, WAITING: 0, SHORT: 1, REJECTED: 0, DEARER: 1 }, extraPaid: 1600,
      cases: [{ orderId: 'o-1', no: 'S-00001', orderDate: '2026-12-07', problems: ['LATE', 'SHORT'], daysLate: 3 }, { orderId: 'o-9', no: 'S-00009', orderDate: '2026-12-01', problems: ['DEARER'], daysLate: 0 }],
      alternative: { supplier: { id: SUP_B, name: 'Ege Süt' }, orders: 4, pricePct: -3.5 },
    }] },
  };
  const openCard = (data: object) => renderApp(`${PATH}?sekme=tedarikciler&karne=${SUP_A}`, { ...signedIn, routes: routes({ 'GET /purchasing/scorecard': { range, rows: [row] }, [`GET /purchasing/scorecard/${SUP_A}`]: data, [`GET /purchasing/scorecard/${SUP_B}`]: { ...card, supplier: { id: SUP_B, name: 'Ege Süt' } }, 'GET /purchasing/orders/o-9': reply(404, { statusCode: 404, message: 'Yok' }) }, meta({ acceptsRejected: true })) });

  it('neyin kötüleştiği, sorunun hangi üründen geldiği görünür; siparişler yerinde açılır, öteki tedarikçinin karnesine geçilir', async () => {
    const user = userEvent.setup();
    const { api } = openCard({ ...card, ...why });
    const box = await screen.findByRole('dialog', { name: 'Anadolu Gıda karnesi' });
    const change = await within(box).findByRole('region', { name: 'Önceki döneme göre' });
    expect(within(change).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Zamanında teslim: önceden %100, şimdi %25Kötüleşti', 'Ortalama teslim süresi: önceden 4 gün, şimdi 2,5 günİyileşti']);
    const part = within(box).getByRole('region', { name: 'Sorunun geldiği ürünler' });
    expect(part).toHaveTextContent('6 siparişin 3 tanesinde sorun var: 2 kez geç geldi, 1 kez eksik geldi, 1 kez siparişten pahalı yazıldı (₺16,00 fazla).');
    expect(part).toHaveTextContent('Ege Süt aynı ürünü bu dönemde 4 siparişte sorunsuz getirdi. Son fiyatı %3,5 daha düşük.');
    expect(part).toHaveTextContent('Sorunu tekrar eden 6 ürün daha var');
    const toggle = within(part).getByRole('button', { name: 'Sorunlu siparişler: Süt' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(within(part).getByText('7 Ara 2026 · 3 gün geç geldi · Eksik geldi')).toBeInTheDocument();
    expect(within(part).getByText('En yeni 2 sipariş gösteriliyor.')).toBeInTheDocument();
    await user.click(within(part).getByRole('button', { name: 'Ege Süt karnesini aç' }));
    expect(await screen.findByRole('dialog', { name: 'Ege Süt karnesi' })).toBeInTheDocument();
    expect(api.find('GET', `/purchasing/scorecard/${SUP_B}`)).toHaveLength(1);
  });

  it('sorunlu sipariş satırından siparişe gidilir', async () => {
    const user = userEvent.setup();
    const { api } = openCard({ ...card, ...why });
    await user.click(await screen.findByRole('button', { name: 'Sorunlu siparişler: Süt' }));
    await user.click(screen.getByRole('button', { name: 'Sipariş S-00009' }));
    await waitFor(() => expect(api.find('GET', '/purchasing/orders/o-9')).not.toHaveLength(0));
  });

  it('az siparişte kıyas yapılmadığını, değişiklik yoksa onu söyler; eski sunucuda iki bölüm de çıkmaz', async () => {
    const few = openCard({ ...card, change: { ...why.change, compared: 0, items: [] }, problems: { total: 0, items: [] } });
    expect(await screen.findByText('Kıyaslamak için bu dönemde de önceki dönemde de en az üç sipariş gerekir.')).toBeInTheDocument();
    expect(screen.queryByText('Sorunun geldiği ürünler')).toBeNull();
    few.unmount();
    let same = openCard({ ...card, change: { ...why.change, items: [] } });
    expect(await screen.findByText(/Belirgin bir değişiklik yok/)).toBeInTheDocument();
    same.unmount();
    // Günü geçmiş sipariş varken düz "değişiklik yok" denmez.
    same = openCard({ ...card, change: { ...why.change, overdue: 2, items: [] } });
    expect(await screen.findByText(/Gelen siparişlerde belirgin bir değişiklik yok\. Günü geçmiş 2 sipariş tamamlanmadı/)).toBeInTheDocument();
    same.unmount();
    openCard(card);
    await screen.findByText('Hasarlı · 2 satır');
    expect(screen.queryByText('Önceki döneme göre')).toBeNull();
  });

  it('eski sunucuda ayrıntı ve geri çevrilen sütunu yoktur', async () => {
    renderApp(`${PATH}?sekme=tedarikciler&karne=${SUP_A}`, { ...signedIn, routes: routes({ 'GET /purchasing/scorecard': { range, rows: [row] } }) });
    await screen.findByRole('table', { name: 'Tedarikçi karnesi' });
    expect(screen.queryByText('Geri çevrilen')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
