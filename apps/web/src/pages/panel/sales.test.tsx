import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SaleDetail, SalesBreakdown, SalesProductDetail, SalesSource, SalesSummary } from '../../api/types';
import { saveBlob } from '../../lib/download';
import { fmtChange, fmtMoney } from '../../lib/format';
import { branch, ACCOUNT_ID, BRANCH_ID, business, BUSINESS_ID, type FakeRequest, gate, mixedCurrency, ownerAccess, reply, type Route, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { heatHours, peakCells } from './SalesInsights';
import { defaultSalesFilters, discountRate, filterProducts, salesQuery, salesRangeError } from './SalesPage';
import { initialMapping, missingFields, pushEndpoint } from './SalesSourcesPage';

vi.mock('../../lib/download', () => ({ saveBlob: vi.fn() }));

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const totals = (net: number, receipts: number) => ({ gross: net, returns: 0, net, receipts, avgBasket: receipts ? Math.round(net / receipts) : 0, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 });

function summary(): SalesSummary {
  return {
    period: { from: '2026-11-12', to: '2026-12-11', timeZone: 'Europe/Istanbul' },
    totals: { ...totals(1_250_000, 100), returns: 5_000, gross: 1_255_000, cancelledCount: 2, cancelledTotal: 9_000 },
    compare: { kind: 'previous', from: '2026-10-13', to: '2026-11-11', totals: totals(1_000_000, 90), change: { net: 25, gross: 25.5, receipts: 11.1, avgBasket: 12.5 } },
    branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', ...totals(1_250_000, 100), previousNet: 1_000_000, change: 25 }],
    businesses: [{ businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', ...totals(1_250_000, 100), previousNet: 1_000_000, change: 25 }],
    days: [{ day: '2026-12-10', net: 30_000, receipts: 3 }, { day: '2026-12-11', net: 50_000, receipts: 4 }],
    hours: Array.from({ length: 24 }, (_, hour) => ({ hour, net: hour === 9 ? 30_000 : 0, receipts: hour === 9 ? 3 : 0 })),
    payments: [{ method: 'CARD', label: 'Kart', amount: 1_000_000, count: 80, share: 80 }],
    products: [{ name: 'Latte', code: null, category: 'Kahve', quantity: 120, revenue: 900_000, receipts: 90 }],
    categories: [{ category: 'Kahve', quantity: 120, revenue: 900_000 }],
  };
}

function breakdown(): SalesBreakdown {
  const labels = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
  return {
    period: { from: '2026-11-12', to: '2026-12-11', timeZone: 'Europe/Istanbul' },
    heatmap: [
      { weekday: 5, hour: 9, net: 120_000, receipts: 12, avgNet: 30_000, avgReceipts: 3 },
      { weekday: 6, hour: 13, net: 200_000, receipts: 20, avgNet: 50_000, avgReceipts: 5 },
    ],
    weekdays: labels.map((label, i) => ({ weekday: i + 1, label, days: 4, net: i === 5 ? 200_000 : i === 4 ? 120_000 : 0, receipts: 0, avgNet: i === 5 ? 50_000 : i === 4 ? 30_000 : 0, avgReceipts: 0 })),
    staff: [
      { membershipId: 'm1', name: 'Ali Yılmaz', mapped: true, net: 200_000, receipts: 40, avgBasket: 5_000, itemsPerReceipt: 2.4, discount: 1_000, share: 62.5, treatQty: 3, treatValue: 4_500, removedQty: 2, removedValue: 3_000, wasteValue: 1_200 },
      { membershipId: null, name: 'GARSON 7', mapped: false, net: 80_000, receipts: 16, avgBasket: 5_000, itemsPerReceipt: 1.8, discount: 0, share: 25, treatQty: 0, treatValue: 0, removedQty: 0, removedValue: 0, wasteValue: 0 },
      { membershipId: null, name: 'Garson bilgisi yok', mapped: false, net: 40_000, receipts: 8, avgBasket: 5_000, itemsPerReceipt: 1, discount: 0, share: 12.5, treatQty: 0, treatValue: 0, removedQty: 0, removedValue: 0, wasteValue: 0 },
    ],
    tax: [
      { rateBp: 1000, label: '%10', gross: 220_000, base: 200_000, tax: 20_000 },
      { rateBp: null, label: 'Oranı bilinmiyor', gross: 10_000, base: null, tax: null },
    ],
    taxTotals: { gross: 230_000, base: 200_000, tax: 20_000, unknownGross: 10_000 },
    discount: { total: 1_000, receipts: 2, rate: 0.3 },
  };
}

function productDetail(): SalesProductDetail {
  return {
    period: { from: '2026-11-12', to: '2026-12-11', timeZone: 'Europe/Istanbul' },
    previousPeriod: { from: '2026-10-13', to: '2026-11-11' },
    name: 'Latte', code: 'L1', category: 'Kahve', quantity: 120, revenue: 900_000, receipts: 90, avgPrice: 7_500,
    previous: { quantity: 100, revenue: 700_000 }, change: { quantity: 20, revenue: 28.6 }, revenueShare: 72, receiptShare: 90,
    days: [{ day: '2026-12-10', quantity: 50, revenue: 375_000 }, { day: '2026-12-11', quantity: 70, revenue: 525_000 }],
    hours: Array.from({ length: 24 }, (_, hour) => ({ hour, quantity: hour === 9 ? 80 : hour === 15 ? 40 : 0 })),
    branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', quantity: 80, revenue: 600_000 }, { branchId: 'b2', branchName: 'Moda', quantity: 40, revenue: 300_000 }],
    staff: [{ membershipId: 'm1', name: 'Ali Yılmaz', mapped: true, quantity: 60, revenue: 450_000 }],
  };
}

const saleDetail: SaleDetail = {
  id: 's1', externalId: 'A-9', receiptNo: '9', branchId: BRANCH_ID, branchName: 'Kadıköy', sourceName: 'Ön kasa', sourceKind: 'API',
  soldAt: '2026-12-11T10:00:00Z', receivedAt: '2026-12-11T10:00:05Z', type: 'SALE', status: 'COMPLETED',
  total: 22_000, discountTotal: 2_000, discountPct: 8.3, taxTotal: 2_000, paidTotal: 22_000, cancelledAt: null, cancelledAfterClose: false,
  staffName: 'Ali Yılmaz', staffMapped: true, flags: [], canReview: false, review: null,
  items: [{ name: 'Latte', category: 'Kahve', productCode: null, quantity: 2, unitPrice: 6_000, total: 11_000, taxLabel: null, taxRateBp: 1000, staffName: 'Ali Yılmaz' }],
  payments: [{ method: 'CARD', label: 'Kart', amount: 22_000 }],
};

const source = (over: Partial<SalesSource> = {}): SalesSource => ({
  id: 'src-1', name: 'Kasa raporu', kind: 'FILE', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', branchId: BRANCH_ID, branchName: 'Kadıköy',
  mapping: null, salesCount: 0, lastImport: null, apiKeys: [], createdAt: '2026-12-01T00:00:00Z', ...over,
});

describe('satış yardımcıları', () => {
  it('sorgu, tarih aralığı ve biçimler', () => {
    const f = { ...defaultSalesFilters(new Date(2026, 11, 11)), businessId: 'b1', branchId: 's1' };
    expect(f.from).toBe('2026-11-12');
    expect(salesQuery(f, { table: 'days' })).toBe('from=2026-11-12&to=2026-12-11&branchId=s1&table=days');
    expect(salesQuery({ ...f, branchId: '' })).toBe('from=2026-11-12&to=2026-12-11&businessId=b1');
    expect(salesRangeError({ ...f, from: '2026-12-12' })).toMatch(/sonra olamaz/);
    expect(fmtMoney(123456)).toMatch(/1\.234,56/);
    expect(fmtChange(12.5)).toBe('+%12,5');
    expect(fmtChange(-3)).toBe('-%3');
    expect(fmtChange(null)).toBe('–');
    expect(discountRate({ gross: 9_000, discount: 1_000 })).toBe(10);
    expect(discountRate({ gross: 0, discount: 0 })).toBe(0);
  });

  it('ürün süzgeci, yoğunluk saatleri ve en yoğun hücreler', () => {
    const products = [
      { name: 'Latte', code: 'L1', category: 'Kahve', quantity: 10, revenue: 500, receipts: 9 },
      { name: 'Su', code: null, category: null, quantity: 40, revenue: 200, receipts: 30 },
      { name: 'İrmik', code: 'T2', category: 'Tatlı', quantity: 5, revenue: 900, receipts: 5 },
    ];
    expect(filterProducts(products, '', '', 'revenue').map((p) => p.name)).toEqual(['İrmik', 'Latte', 'Su']);
    expect(filterProducts(products, '', '', 'quantity').map((p) => p.name)).toEqual(['Su', 'Latte', 'İrmik']);
    expect(filterProducts(products, 'irm', '', 'revenue').map((p) => p.name)).toEqual(['İrmik']);
    expect(filterProducts(products, 'l1', '', 'revenue').map((p) => p.name)).toEqual(['Latte']);
    expect(filterProducts(products, '', 'Kategorisiz', 'revenue').map((p) => p.name)).toEqual(['Su']);
    const cell = (weekday: number, hour: number, avgNet: number) => ({ weekday, hour, net: avgNet * 4, receipts: 4, avgNet, avgReceipts: 1 });
    expect(heatHours([])).toEqual([]);
    expect(heatHours([cell(1, 9, 10), cell(2, 11, 5)])).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    expect(heatHours([cell(1, 22, 10)])).toEqual([16, 17, 18, 19, 20, 21, 22, 23]);
    expect(heatHours([cell(1, 7, 10), cell(1, 23, 5)])).toHaveLength(17);
    expect(peakCells([cell(1, 9, 10), cell(2, 11, 50), cell(3, 12, 0), cell(4, 8, 30)], 2).map((c) => c.hour)).toEqual([11, 8]);
  });

  it('eşleme: kayıtlı eşleme dosyaya uyuyorsa o, uymuyorsa tahmin', () => {
    const table = [['Fiş No', 'Tarih', 'Toplam'], ['1', '11.12.2026', '12.50']];
    const saved = { rowMode: 'RECEIPT' as const, columns: { externalId: 'Fiş No', date: 'Tarih', total: 'Toplam' }, dateOrder: 'DMY' as const, decimalSeparator: ',' as const };
    expect(initialMapping(saved, table)).toEqual(saved);
    const guessed = initialMapping({ ...saved, columns: { externalId: 'Adisyon' } }, table);
    expect(guessed.columns).toEqual({ externalId: 'Fiş No', date: 'Tarih', total: 'Toplam' });
    expect(guessed.decimalSeparator).toBe('.');
    expect(missingFields(guessed, true)).toEqual([]);
    expect(missingFields(guessed, false)).toEqual(['Şube']);
    expect(missingFields({ ...guessed, rowMode: 'ITEM' }, true)).toEqual(['Ürün adı', 'Satır tutarı ya da Birim fiyat']);
    expect(pushEndpoint('https://panel.ornek.com')).toBe('https://panel.ornek.com/api/integrations/sales');
  });
});

describe('satışlar sayfası', () => {
  it('yetkisi olmayan panele döner, menüde görmez', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.SALES_VIEW;
    delete access.permissions.SALES_MANAGE;
    renderApp('/panel/satislar', { ...signedIn, routes: signedInRoutes(access) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
    expect(screen.queryByRole('link', { name: /Satışlar/ })).not.toBeInTheDocument();
  });

  it('özet, şube tablosu, sekmeler ve CSV', async () => {
    const { api } = renderApp('/panel/satislar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales/summary': summary(),
        'GET /sales': { total: 1, rows: [{ id: 's1', externalId: 'A-9', receiptNo: '9', branchId: BRANCH_ID, branchName: 'Kadıköy', soldAt: '2026-12-11T10:00:00Z', type: 'SALE', status: 'CANCELLED', total: 4500, discountTotal: 0, cancelledAt: null, itemCount: 0, staffName: null, payments: [] }] },
        'GET /sales/breakdown': breakdown(),
        'GET /sales/export': 'x',
      },
    });
    expect(await screen.findByText('Net ciro')).toBeInTheDocument();
    expect(screen.getAllByText(/12\.500,00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('+%25').length).toBeGreaterThan(0);
    expect(screen.getByRole('region', { name: 'Net ciro' })).toHaveTextContent('önceki döneme göre');
    expect(screen.getByText('Günlere göre net ciro')).toBeInTheDocument();
    await userEvent.hover(screen.getByTestId('bar-2026-12-11'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('₺500,00 · 4 fiş');
    expect(screen.getByRole('cell', { name: 'Kadıköy' })).toBeInTheDocument();
    expect(api.find('GET', '/sales/summary')[0].query.get('compare')).toBe('previous');

    await userEvent.click(screen.getByRole('tab', { name: 'Ürünler' }));
    expect(screen.getByRole('cell', { name: 'Latte' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Saatler ve yoğunluk' }));
    expect(await screen.findByRole('cell', { name: '09:00–10:00' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'CSV indir' }));
    await waitFor(() => expect(api.find('GET', '/sales/export')[0].query.get('table')).toBe('hours'));

    await userEvent.click(screen.getByRole('tab', { name: 'Fişler' }));
    expect(await screen.findByRole('button', { name: '9' })).toBeInTheDocument();
    expect(api.find('GET', '/sales')[0].query.get('kind')).toBe('ALL');
    await userEvent.click(screen.getByText('İptaller'));
    await waitFor(() => expect(api.find('GET', '/sales').at(-1)!.query.get('kind')).toBe('CANCELLED'));
    expect(screen.getByRole('button', { name: 'CSV indir' })).toBeDisabled();
  });

  it('yoğunluk haritası, personel ve KDV sekmeleri', async () => {
    const { api } = renderApp('/panel/satislar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales/summary': summary(), 'GET /sales/breakdown': breakdown(), 'GET /sales/export': 'x' },
    });
    await userEvent.click(await screen.findByRole('tab', { name: 'Saatler ve yoğunluk' }));
    const heat = await screen.findByRole('region', { name: 'Yoğunluk haritası' });
    expect(within(heat).getByRole('gridcell', { name: /Cumartesi 13:00 ₺500,00/ })).toBeInTheDocument();
    expect(screen.getByText(/En yoğun saatler/)).toHaveTextContent('Cumartesi 13:00 (₺500,00), Cuma 09:00 (₺300,00)');
    expect(screen.getByText(/en iyi gün/)).toHaveTextContent('Cumartesi');
    expect(screen.getByRole('table', { name: 'Haftanın günleri' })).toHaveTextContent('Cumartesi (4 gün)');
    expect(api.find('GET', '/sales/breakdown')[0].query.get('from')).toBe(defaultSalesFilters().from);

    await userEvent.click(screen.getByRole('tab', { name: 'Personel' }));
    const staff = screen.getByRole('table', { name: 'Personele göre satış' });
    expect(within(staff).getByRole('row', { name: /Ali Yılmaz/ })).toHaveTextContent('%62,5');
    // Ortalama adisyon, ikram, silinen ve atık sütunları
    expect(within(staff).getByRole('columnheader', { name: 'Ort. adisyon' })).toBeInTheDocument();
    expect(within(staff).getByRole('row', { name: /Ali Yılmaz/ })).toHaveTextContent('3 adet');
    expect(within(staff).getByRole('columnheader', { name: 'Atık' })).toBeInTheDocument();
    expect(within(staff).getByRole('row', { name: /GARSON 7/ })).toHaveTextContent('Eşlenmedi');
    expect(screen.getByText(/1 ad bir kişiye eşlenmemiş/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kasa bağlantı merkezinden eşleyin' })).toHaveAttribute('href', '/panel/kasa-merkezi');
    await userEvent.click(screen.getByRole('button', { name: 'CSV indir' }));
    await waitFor(() => expect(api.find('GET', '/sales/export')[0].query.get('table')).toBe('staff'));

    await userEvent.click(screen.getByRole('tab', { name: 'KDV' }));
    const tax = screen.getByRole('table', { name: 'KDV dökümü' });
    expect(within(tax).getByRole('row', { name: /%10/ })).toHaveTextContent('₺2.000,00');
    expect(within(tax).getByRole('row', { name: /Toplam/ })).toHaveTextContent('₺200,00');
    expect(screen.getByText(/KDV oranı gelmedi/)).toBeInTheDocument();
  });

  it('yalnız satıra dağılmayan tutar varsa KDV eşlemesi istenmez', async () => {
    const b = breakdown();
    renderApp('/panel/satislar', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /sales/summary': summary(), 'GET /sales/breakdown': { ...b, taxTotals: { ...b.taxTotals, unknownLines: 0 } } } });
    await userEvent.click(await screen.findByRole('tab', { name: 'KDV' }));
    expect(await screen.findByRole('table', { name: 'KDV dökümü' })).toBeInTheDocument();
    expect(screen.queryByText(/KDV oranı gelmedi/)).not.toBeInTheDocument();
  });

  it('ürün arama, kategoriden ürüne geçiş ve ürün ayrıntısı', async () => {
    const data = summary();
    data.products.push({ name: 'Cheesecake', code: 'C9', category: 'Tatlı', quantity: 30, revenue: 300_000, receipts: 28 });
    data.categories.push({ category: 'Tatlı', quantity: 30, revenue: 300_000 });
    const { api } = renderApp('/panel/satislar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales/summary': data, 'GET /sales/product': productDetail() },
    });
    await userEvent.click(await screen.findByRole('tab', { name: 'Kategoriler' }));
    expect(screen.getByRole('row', { name: /Tatlı/ })).toHaveTextContent('%25');
    await userEvent.click(screen.getByRole('cell', { name: 'Tatlı' }));
    expect(screen.getByRole('tab', { name: 'Ürünler' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('cell', { name: 'Cheesecake' })).toBeInTheDocument();
    expect(screen.queryByRole('cell', { name: 'Latte' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('combobox', { name: 'Kategori' }));
    await userEvent.click(screen.getByRole('option', { name: 'Bütün kategoriler' }));
    await userEvent.type(screen.getByLabelText('Ürün ara'), 'lat');
    expect(screen.getByRole('cell', { name: 'Latte' })).toBeInTheDocument();
    expect(screen.queryByRole('cell', { name: 'Cheesecake' })).not.toBeInTheDocument();
    expect(api.find('GET', '/sales/summary')[0].query.get('top')).toBe('200');

    await userEvent.click(screen.getByRole('button', { name: 'Latte' }));
    const drawer = await screen.findByRole('dialog', { name: 'Ürün ayrıntısı' });
    expect(await within(drawer).findByRole('region', { name: 'Satılan adet' })).toHaveTextContent('+%20');
    expect(within(drawer).getByRole('region', { name: 'Ciro' })).toHaveTextContent('net cironun %72');
    expect(within(drawer).getByRole('region', { name: 'Fişlerde geçme' })).toHaveTextContent('%90');
    expect(within(drawer).getByText(/En çok satıldığı saatler: 09:00 \(80\), 15:00 \(40\)/)).toBeInTheDocument();
    expect(within(drawer).getByText('Moda')).toBeInTheDocument();
    expect(api.find('GET', '/sales/product')[0].query.get('name')).toBe('Latte');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Kapat' }));
  });

  it('fişler: arama, sayfalama ve fiş ayrıntısı', async () => {
    const row = { id: 's1', externalId: 'A-9', receiptNo: '9', branchId: BRANCH_ID, branchName: 'Kadıköy', soldAt: '2026-12-11T10:00:00Z', type: 'SALE', status: 'COMPLETED', total: 22_000, discountTotal: 2_000, cancelledAt: null, itemCount: 1, staffName: 'Ali Yılmaz', payments: [{ method: 'CARD', label: 'Kart', amount: 22_000 }] };
    const { api } = renderApp('/panel/satislar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales/summary': summary(), 'GET /sales': { total: 120, rows: [row] }, 'GET /sales/s1': saleDetail },
    });
    await userEvent.click(await screen.findByRole('tab', { name: 'Fişler' }));
    expect(await screen.findByText('120 fişten 1–50')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Ali Yılmaz/ })).toHaveTextContent('İndirimli');
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki' }));
    await waitFor(() => expect(api.find('GET', '/sales').at(-1)!.query.get('offset')).toBe('50'));
    await userEvent.type(screen.getByLabelText('Fiş no ara'), '9');
    await waitFor(() => expect(api.find('GET', '/sales').at(-1)!.query.get('q')).toBe('9'));
    expect(api.find('GET', '/sales').at(-1)!.query.get('offset')).toBe('0');

    await userEvent.click(await screen.findByRole('button', { name: '9' }));
    const drawer = await screen.findByRole('dialog', { name: 'Fiş ayrıntısı' });
    expect(await within(drawer).findByText('Ali Yılmaz')).toBeInTheDocument();
    expect(within(drawer).getByRole('table', { name: 'Fişteki ürünler' })).toHaveTextContent('%10');
    expect(within(drawer).getByText('İndirim')).toBeInTheDocument();
    expect(within(drawer).getByText('Kart')).toBeInTheDocument();
  });

  it('satış yoksa kaynak sayfasına yönlendirir', async () => {
    const empty = { ...summary(), totals: totals(0, 0), compare: null, branches: [], businesses: [], payments: [], products: [], categories: [] };
    renderApp('/panel/satislar', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /sales/summary': empty } });
    expect(await screen.findByRole('link', { name: 'Satış kaynakları' })).toHaveAttribute('href', '/panel/satis-kaynaklari');
  });
});

describe('satışlarda kayıtlı para birimi', () => {
  const EURO_CAFE = '77777777-7777-4777-8777-777777777777';
  const NOTICE = /Birden çok para birimi\. Toplam hesaplanmadı\./;
  const inCurrency = <T extends object>(body: T, currency: string) => ({ ...body, currency, currencies: [currency] });
  const page = () => screen.getByRole('main');
  const tile = (name: string) => screen.getByRole('region', { name });
  const csv = () => screen.getByRole('button', { name: 'CSV indir' });

  /** İşletme ayarı lira; satışların birimi yanıttan gelir. */
  const open = (extra: Record<string, Route>) =>
    renderApp('/panel/satislar', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /sales/export': 'dosya', ...extra } });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T12:00:00Z') });
    vi.mocked(saveBlob).mockClear();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('ayar lira olsa da avro satışlar her sekmede ve ürün ayrıntısında avro kalır', async () => {
    open({
      'GET /sales/summary': inCurrency(summary(), 'EUR'),
      'GET /sales/breakdown': inCurrency(breakdown(), 'EUR'),
      'GET /sales': { total: 1, rows: [{ id: 's1', externalId: 'A-9', receiptNo: '9', branchId: BRANCH_ID, branchName: 'Kadıköy', soldAt: '2026-12-11T10:00:00Z', type: 'SALE', status: 'COMPLETED', total: 22_000, discountTotal: 0, cancelledAt: null, itemCount: 1, staffName: null, payments: [], currency: 'EUR' }] },
      'GET /sales/product': { ...inCurrency(productDetail(), 'EUR'), previous: { quantity: 100, revenue: null }, change: { quantity: 20, revenue: null } },
    });
    expect(await screen.findByRole('region', { name: 'Net ciro' })).toHaveTextContent('€12.500,00');
    expect(tile('Net ciro')).toHaveTextContent('iadeler €50,00');
    expect(tile('Ortalama sepet')).toHaveTextContent('€125,00');
    await userEvent.hover(screen.getByTestId('bar-2026-12-11'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('€500,00 · 4 fiş');
    expect(screen.getByRole('row', { name: /^Kadıköy/ })).toHaveTextContent('€10.000,00');

    const cells: [string, string][] = [
      ['İşletmeler', '€10.000,00'], ['Günler', '€300,00'], ['Saatler ve yoğunluk', '€300,00'], ['Ödeme tipleri', '€10.000,00'],
      ['Kategoriler', '€9.000,00'], ['Personel', '€2.000,00'], ['KDV', '€2.200,00'], ['Fişler', '€220,00'], ['Ürünler', '€9.000,00'],
    ];
    for (const [tab, name] of cells) {
      await userEvent.click(screen.getByRole('tab', { name: tab }));
      expect((await screen.findAllByRole('cell', { name })).length).toBeGreaterThan(0);
      // Kutular, grafik ekseni ve tablo dahil sayfada lira kalmaz.
      expect(page()).not.toHaveTextContent('₺');
    }

    await userEvent.click(screen.getByRole('button', { name: 'Latte' }));
    const drawer = await screen.findByRole('dialog', { name: 'Ürün ayrıntısı' });
    // Önceki dönem başka birimdeyse tutarı ve değişimi yazılmaz.
    expect(await within(drawer).findByRole('region', { name: 'Ciro' })).toHaveTextContent('€9.000,00');
    expect(within(drawer).getByRole('region', { name: 'Ciro' })).toHaveTextContent('önceki dönem –');
    expect(drawer).toHaveTextContent('80 adet · €6.000,00');
    expect(drawer).not.toHaveTextContent('₺');
  });

  it('önceki dönem başka birimdeyse karşılaştırma yapılmadığı söylenir, fark yazılmaz', async () => {
    const data = inCurrency(summary(), 'EUR');
    open({ 'GET /sales/summary': { ...data, compare: null, branches: data.branches.map((b) => ({ ...b, previousNet: null, change: null })) } });
    expect(await screen.findByText('Para birimleri farklı olduğu için dönemler karşılaştırılmadı.')).toBeInTheDocument();
    expect(tile('Net ciro')).toHaveTextContent('€12.500,00');
    expect(screen.queryByText('önceki döneme göre')).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Önceki net' })).not.toBeInTheDocument();
  });

  it('avro işletmeden lira işletmeye geçince eski tutar beklerken kalkar; karma kapsamda önceki tutar ve dosya kapanır', async () => {
    const lira = gate(inCurrency(summary(), 'TRY'));
    const { api } = open({
      'GET /businesses': [business, { ...business, id: EURO_CAFE, name: 'Berlin Kafe', currency: 'EUR' }],
      'GET /sales/summary': (req: FakeRequest) => {
        const id = req.query.get('businessId');
        return id === EURO_CAFE ? inCurrency(summary(), 'EUR') : id === BUSINESS_ID ? lira.route() : mixedCurrency('EUR', 'TRY');
      },
    });
    const pickBusiness = async (name: string) => {
      await userEvent.click(screen.getByRole('combobox', { name: 'İşletme' }));
      await userEvent.click(await screen.findByRole('option', { name }));
    };
    // Bütün işletmeler: karma. Süzgeçler durur, tekrar deneme düğmesi yoktur.
    expect(await screen.findByText(NOTICE)).toHaveTextContent('(EUR, TRY)');
    expect(csv()).toBeDisabled();
    expect(screen.queryByRole('region', { name: 'Net ciro' })).not.toBeInTheDocument();

    await pickBusiness('Berlin Kafe');
    expect(await screen.findByRole('region', { name: 'Net ciro' })).toHaveTextContent('€12.500,00');
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(csv()).toBeEnabled();

    await pickBusiness('Yılmaz Kafe');
    await waitFor(() => expect(api.find('GET', '/sales/summary').at(-1)!.query.get('businessId')).toBe(BUSINESS_ID));
    expect(screen.queryByRole('region', { name: 'Net ciro' })).not.toBeInTheDocument();
    expect(csv()).toBeDisabled();
    lira.open();
    expect(await screen.findByRole('region', { name: 'Net ciro' })).toHaveTextContent('₺12.500,00');
    expect(page()).not.toHaveTextContent('€');

    await pickBusiness('Bütün işletmeler');
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(page()).not.toHaveTextContent('12.500,00');
    expect(csv()).toBeDisabled();
  });

  it('karma kapsamda her birim ayrı gösterilir, toplanmaz; dosya ve tek birim isteyen sekmeler kapalıdır', async () => {
    const { period, currencies: _, ...euro } = inCurrency(summary(), 'EUR');
    const lira = { ...inCurrency(summary(), 'TRY'), totals: { ...summary().totals, net: 9_900_000 } };
    const { api } = open({
      'GET /sales/summary': (req: FakeRequest) => (req.query.get('byCurrency') === '1' ? { period, currency: null, currencies: ['EUR', 'TRY'], byCurrency: [euro, lira] } : mixedCurrency('EUR', 'TRY')),
    });
    expect(await screen.findByRole('region', { name: 'Net ciro' })).toHaveTextContent('€12.500,00');
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(csv()).toBeDisabled();
    for (const name of ['Personel', 'KDV', 'Saatler ve yoğunluk', 'Fişler']) expect(screen.queryByRole('tab', { name })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Ürünler' }));
    expect(await screen.findByRole('cell', { name: 'Latte' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Latte' })).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('group', { name: 'Para birimi' })).getByRole('button', { name: /TRY/ }));
    expect(screen.getByRole('region', { name: 'Net ciro' })).toHaveTextContent('₺99.000,00');
    expect(api.find('GET', '/sales/breakdown')).toHaveLength(0);
  });

  it('tek para biriminde CSV kaydedilir; dosya alınırken ikinci birim gelirse kaydedilmez ve tutarlar kalkar', async () => {
    let answer: unknown = 'dosya';
    open({ 'GET /sales/summary': inCurrency(summary(), 'EUR'), 'GET /sales/export': () => answer });
    await screen.findByRole('region', { name: 'Net ciro' });
    await userEvent.click(csv());
    await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveBlob).mock.calls[0][1]).toBe('satis_branches_2026-11-12_2026-12-11.csv');

    answer = mixedCurrency('EUR', 'TRY');
    await waitFor(() => expect(csv()).toBeEnabled());
    await userEvent.click(csv());
    expect(await screen.findByText(NOTICE)).toHaveTextContent('(EUR, TRY)');
    expect(saveBlob).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('region', { name: 'Net ciro' })).not.toBeInTheDocument();
    expect(csv()).toBeDisabled();
    expect(screen.getAllByText(NOTICE)).toHaveLength(1);
  });

  it('dosya yoldayken ekran karma olursa geç gelen dosya kaydedilmez', async () => {
    const file = gate('dosya');
    const { api } = open({ 'GET /sales/summary': inCurrency(summary(), 'EUR'), 'GET /sales/breakdown': mixedCurrency('EUR', 'TRY'), 'GET /sales/export': file.route });
    await screen.findByRole('region', { name: 'Net ciro' });
    await userEvent.click(csv());
    await waitFor(() => expect(api.find('GET', '/sales/export')).toHaveLength(1));
    // Bu arada başka bir sekme ikinci para birimini bildirir.
    await userEvent.click(screen.getByRole('tab', { name: 'KDV' }));
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(page()).not.toHaveTextContent('12.500,00');
    await act(async () => {
      file.open();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(saveBlob).not.toHaveBeenCalled();
    expect(csv()).toBeDisabled();
  });
});

describe('satış kaynakları', () => {
  it('dosya yükler: eşleme, ön izleme ve kayıt', async () => {
    const csv = 'Fiş No;Tarih;Saat;Toplam;Ödeme\n1001;11.12.2026;09:15;150,50;Kart\n1002;11.12.2026;10:00;80;Nakit\n';
    const file = new File([csv], 'kasa.csv', { type: 'text/csv' });
    const preview = {
      mapping: {}, rowCount: 2, receiptCount: 2, newCount: 2, duplicateCount: 0, errorCount: 0, errors: [], firstSoldAt: '2026-12-11T06:15:00Z', lastSoldAt: '2026-12-11T07:00:00Z',
      netTotal: 23050, cancelledCount: 0, returnCount: 0,
      sample: [{ row: 2, externalId: '1001', branchName: 'Kadıköy', soldAt: '2026-12-11T06:15:00Z', type: 'SALE', status: 'COMPLETED', total: 15050, itemCount: 0, payment: 'Kart', paymentMethod: 'CARD', duplicate: false }],
    };
    const { api } = renderApp('/panel/satis-kaynaklari', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales-sources': [source()],
        'POST /sales-sources/src-1/preview': preview,
        'POST /sales-sources/src-1/imports': { ...preview, importId: 'imp-1', createdCount: 2 },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Dosya yükle' }));
    await userEvent.upload(screen.getByTestId('file-input'), file);
    expect(await screen.findByText(/kasa\.csv: 2 satır/)).toBeInTheDocument();
    expect(screen.getByLabelText('Fiş / adisyon no')).toHaveTextContent('Fiş No');

    await userEvent.click(screen.getByRole('button', { name: 'Ön izle' }));
    const sent = api.find('POST', '/sales-sources/src-1/preview')[0].body;
    expect(sent.fileName).toBe('kasa.csv');
    expect(sent.rows[1]).toEqual(['1001', '11.12.2026', '09:15', '150,50', 'Kart']);
    expect(sent.mapping.columns).toMatchObject({ externalId: 'Fiş No', date: 'Tarih', time: 'Saat', total: 'Toplam', payment: 'Ödeme' });
    expect(sent.mapping.decimalSeparator).toBe(',');

    expect(await screen.findByText('Yeni fiş')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '2 fişi kaydet' }));
    expect(await screen.findByText(/2 yeni fiş kaydedildi/)).toBeInTheDocument();
    expect(api.find('POST', '/sales-sources/src-1/imports')).toHaveLength(1);
  });

  it('eşleme hatasını gösterir, eksik alanda ön izlemeye izin vermez', async () => {
    renderApp('/panel/satis-kaynaklari', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales-sources': [source({ branchId: null, branchName: null })] },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Dosya yükle' }));
    await userEvent.upload(screen.getByTestId('file-input'), new File(['Kod;Tarih;Toplam\n1;11.12.2026;5\n'], 'a.csv'));
    expect(await screen.findByText(/Seçilmesi gereken: Fiş \/ adisyon no, Şube/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ön izle' })).toBeDisabled();
  });

  it('boş dosyayı reddeder', async () => {
    renderApp('/panel/satis-kaynaklari', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /sales-sources': [source()] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Dosya yükle' }));
    await userEvent.upload(screen.getByTestId('file-input'), new File(['Fiş No;Tarih\n'], 'bos.csv'));
    expect(await screen.findByText(/veri yok/)).toBeInTheDocument();
  });

  it('yeni dosya kaynağı ekler', async () => {
    const { api } = renderApp('/panel/satis-kaynaklari', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales-sources': [], 'POST /sales-sources': (r: { body: unknown }) => reply(201, { id: 'n', ...(r.body as object) }) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'İlk kaynağı ekle' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Ad/), 'Merkez kasa');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/sales-sources')).toHaveLength(1));
    expect(api.find('POST', '/sales-sources')[0].body).toEqual({ businessId: BUSINESS_ID, name: 'Merkez kasa', kind: 'FILE' });
  });

  it('satış aktarımında birden fazla şube varsa yanlış şubeye anahtar üretmez',async()=>{
    renderApp('/panel/satis-kaynaklari',{...signedIn,routes:{
      ...signedInRoutes(ownerAccess()),'GET /branches':[branch,{...branch,id:'other',name:'Alsancak'}],
      'GET /sales-sources':[source({kind:'API',branchId:null,branchName:null,apiKeys:[]})],
    }});
    await userEvent.click(await screen.findByRole('button',{name:'Anahtar oluştur'}));
    const dialog=within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button',{name:'Oluştur'})).toBeDisabled();
    await userEvent.click(dialog.getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option',{name:'Alsancak'}));
    expect(dialog.getByRole('button',{name:'Oluştur'})).toBeEnabled();
  });

  it('kasa anahtarı bir kez gösterilir, anahtar iptal edilir', async () => {
    const apiSource = source({ id: 'src-2', kind: 'API', branchId: null, branchName: null, apiKeys: [{ id: 'k1', name: 'Kasa 1', prefix: 'ikp_AbCdEf', branchId: BRANCH_ID, branchName: 'Kadıköy', lastUsedAt: null, createdAt: '2026-12-01T00:00:00Z' }] });
    const { api } = renderApp('/panel/satis-kaynaklari', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales-sources': [apiSource],
        'POST /sales-sources/src-2/keys': reply(201, { id: 'k2', name: 'Kadıköy kasa 2', prefix: 'ikp_Zz', branchId: BRANCH_ID, createdAt: '2026-12-11T00:00:00Z', key: 'ikp_GIZLI_ANAHTAR' }),
        'DELETE /sales-sources/src-2/keys/k1': { ok: true },
      },
    });
    expect(await screen.findByText('Kasa 1 · Kadıköy')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Anahtar oluştur' }));
    await userEvent.type(screen.getByLabelText('Anahtarın adı'), 'Kadıköy kasa 2');
    await userEvent.click(screen.getByRole('button', { name: 'Oluştur' }));
    expect(await screen.findByTestId('api-key')).toHaveValue('ikp_GIZLI_ANAHTAR');
    expect(api.find('POST', '/sales-sources/src-2/keys')[0].body).toEqual({ branchId: BRANCH_ID, name: 'Kadıköy kasa 2' });
    expect(screen.getByText(/integrations\/sales/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kopyaladım, kapat' }));

    await userEvent.click(screen.getByRole('button', { name: 'İptal et' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(api.find('DELETE', '/sales-sources/src-2/keys/k1')).toHaveLength(1));
  });
});
