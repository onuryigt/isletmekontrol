import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DiscountReport, MyAccess, SaleAlertCounts, SaleAlertRow, SaleAlertSettings, SaleAlertSummary, SaleDetail, SaleListRow, SalesList } from '../../api/types';
import {
  alertExportPath,
  alertsPath,
  alertSummaryPath,
  defaultReceiptRange,
  discountsPath,
  parseReceiptFilters,
  rangePresets,
  receiptBadges,
  receiptSearch,
  rulesFormToBody,
  rulesToForm,
  salesListPath,
} from '../../lib/receipts';
import { saveBlob } from '../../lib/download';
import { ACCOUNT_ID, branch, BRANCH_ID, business, BUSINESS_ID, type FakeRequest, gate, mixedCurrency, ownerAccess, reply, type Route, signedInRoutes } from '../../test/fakeApi';
import { fmtDateTime } from '../../lib/format';
import { renderApp } from '../../test/render';
import { telefonGenisligi } from '../../test/telefon';
import { navFor } from './PanelLayout';

vi.mock('../../lib/download', () => ({ saveBlob: vi.fn() }));

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const SALE_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const SALE_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const SALE_3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const STAFF_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const period = { from: '2026-12-07', to: '2026-12-13', timeZone: 'Europe/Istanbul' };

const row = (over: Partial<SaleListRow> = {}): SaleListRow => ({
  id: SALE_1, externalId: 'K-1042', receiptNo: '1042', branchId: BRANCH_ID, branchName: 'Kadıköy', soldAt: '2026-12-12T10:15:00Z', type: 'SALE', status: 'COMPLETED',
  total: 45_000, discountTotal: 0, paidTotal: 45_000, cancelledAt: null, cancelledAfterClose: false, staffName: 'Can Demir', itemCount: 3, flags: [], reviewStatus: null,
  payments: [{ method: 'CARD', label: 'Kredi/banka kartı', amount: 45_000 }], ...over,
});

const salesList = (rows: SaleListRow[] = [
  row(),
  row({ id: SALE_2, externalId: 'K-1043', receiptNo: '1043', status: 'CANCELLED', cancelledAfterClose: true, cancelledAt: '2026-12-12T11:00:00Z', total: 12_000, paidTotal: null, flags: ['CANCELLED_AFTER_CLOSE'], payments: [] }),
  row({ id: SALE_3, externalId: 'K-1044', receiptNo: null, total: 30_000, discountTotal: 10_000, paidTotal: 30_000, flags: ['HIGH_DISCOUNT'], reviewStatus: 'OK' }),
], total = rows.length): SalesList => ({ period, total, sums: { total: 87_000, discountTotal: 10_000 }, rows });

const counts = (over: Partial<SaleAlertCounts> = {}): SaleAlertCounts => ({
  total: 3, cancelledCount: 1, cancelledTotal: 12_000, lateCancelledCount: 1, lateCancelledTotal: 12_000, returnCount: 1, returnTotal: 8_000, discountCount: 1, discountTotal: 10_000, pending: 2, ok: 1, issue: 0, ...over,
});

const summary = (): SaleAlertSummary => ({
  period,
  totals: counts(),
  branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', ...counts() }],
  staff: [
    { membershipId: STAFF_1, name: 'Can Demir', ...counts({ total: 2, returnCount: 0, returnTotal: 0, pending: 1 }) },
    { membershipId: null, name: null, ...counts({ total: 1, cancelledCount: 0, lateCancelledCount: 0, discountCount: 0, pending: 1, ok: 0 }) },
  ],
});

const alertRow = (over: Partial<SaleAlertRow> = {}): SaleAlertRow => ({
  id: SALE_2, externalId: 'K-1043', receiptNo: '1043', branchId: BRANCH_ID, branchName: 'Kadıköy', soldAt: '2026-12-12T10:15:00Z', type: 'SALE', status: 'CANCELLED',
  kind: 'CANCELLED_AFTER_CLOSE', kindLabel: 'Kapandıktan sonra iptal', total: 12_000, discountTotal: 0, discountPct: 0, cancelledAt: '2026-12-12T11:00:00Z',
  staffMembershipId: STAFF_1, staffName: 'Can Demir', review: null, ...over,
});

const alerts = (rows: SaleAlertRow[] = [
  alertRow(),
  alertRow({ id: SALE_3, externalId: 'K-1044', receiptNo: null, status: 'COMPLETED', kind: 'HIGH_DISCOUNT', kindLabel: 'Yüksek indirim', total: 30_000, discountTotal: 10_000, discountPct: 25, cancelledAt: null,
    staffMembershipId: null, staffName: 'Kasiyer 2', review: { status: 'OK', note: 'Personel indirimi', reviewerName: 'Ayşe Yılmaz', reviewedAt: '2026-12-12T12:00:00Z' } }),
]) => ({ period, total: rows.length, rows });

const detail = (over: Partial<SaleDetail> = {}): SaleDetail => ({
  id: SALE_2, externalId: 'K-1043', receiptNo: '1043', branchId: BRANCH_ID, branchName: 'Kadıköy', sourceName: 'Ön kasa', sourceKind: 'API', soldAt: '2026-12-12T10:15:00Z', receivedAt: '2026-12-12T10:16:00Z',
  type: 'SALE', status: 'CANCELLED', total: 12_000, discountTotal: 0, discountPct: 0, taxTotal: 1_091, paidTotal: null, cancelledAt: '2026-12-12T11:00:00Z', cancelledAfterClose: true, staffName: 'Can Demir', staffMapped: true,
  flags: ['CANCELLED_AFTER_CLOSE'], canReview: true, review: null,
  items: [
    { name: 'Latte', category: 'Kahve', productCode: 'LT', quantity: 2, unitPrice: 4_500, total: 9_000, taxLabel: 'KDV10', taxRateBp: 1000, staffName: 'Can Demir' },
    { name: 'Kurabiye', category: null, productCode: null, quantity: 1, unitPrice: 3_000, total: 3_000, taxLabel: null, taxRateBp: null, staffName: null },
  ],
  payments: [], ...over,
});

const rules = { notifyEnabled: true, cancelEnabled: true, cancelMinTotal: 0, returnEnabled: true, returnMinTotal: 0, discountEnabled: true, discountMinPct: 20, discountMinTotal: 0 };
const settings = (over: Partial<SaleAlertSettings['branches'][number]> = {}): SaleAlertSettings => ({
  defaults: rules,
  branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', custom: false, canManage: true, rules, updatedAt: null, ...over }],
});

const discounts = (): DiscountReport => ({
  period,
  totals: { receipts: 40, gross: 900_000, discountedReceipts: 6, discountTotal: 60_000, discountRate: 6.3, avgDiscountPct: 18.5, discountedShare: 15, highCount: 2 },
  bands: [
    { label: '%10 altı', receipts: 2, discountTotal: 5_000, share: 8.3 },
    { label: '%10 – %20', receipts: 2, discountTotal: 15_000, share: 25 },
    { label: '%20 – %50', receipts: 2, discountTotal: 40_000, share: 66.7 },
    { label: '%50 ve üzeri', receipts: 0, discountTotal: 0, share: 0 },
  ],
  staff: [{ membershipId: STAFF_1, name: 'Can Demir', receipts: 4, discountTotal: 45_000, avgPct: 22, share: 75 }, { membershipId: null, name: null, receipts: 2, discountTotal: 15_000, avgPct: 9, share: 25 }],
  branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', receipts: 6, discountTotal: 60_000, avgPct: 18.5, share: 100 }],
  days: [{ day: '2026-12-11', receipts: 0, discountTotal: 0 }, { day: '2026-12-12', receipts: 6, discountTotal: 60_000 }],
});

function routes(access: MyAccess = ownerAccess(), extra: Record<string, Route> = {}): Record<string, Route> {
  return {
    ...signedInRoutes(access),
    'GET /sales': salesList(),
    'GET /sales-alerts': alerts(),
    'GET /sales-alerts/summary': summary(),
    'GET /sales-alerts/discounts': discounts(),
    'GET /sales-alerts/settings': settings(),
    'GET /sales-alerts/export': 'x',
    ...extra,
  };
}

const lastQuery = (api: { find(m: string, p: string): FakeRequest[] }, path: string) => api.find('GET', path).at(-1)!.query;
const searchOf = () => new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '');

async function pick(label: string, option: string) {
  await userEvent.click(screen.getByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

describe('fiş süzgeçleri (adres çubuğu ve sunucu yolu)', () => {
  const now = new Date(2026, 11, 13, 12);

  it('varsayılan: Fişler sekmesi, son 7 gün; bozuk değerler yok sayılır', () => {
    const f = parseReceiptFilters(new URLSearchParams('sekme=yok&bas=dun&sube=1&sayfa=-3&fis=x&tur=bilinmeyen'), now);
    expect(f).toMatchObject({ tab: 'fisler', from: '2026-12-07', to: '2026-12-13', branchId: '', page: 0, saleId: '', kind: 'ALL' });
    expect(receiptSearch(f, now).toString()).toBe('');
    expect(defaultReceiptRange(now)).toEqual({ from: '2026-12-07', to: '2026-12-13' });
  });

  it('bildirim bağlantısını okur ve aynen geri yazar', () => {
    const link = `sekme=supheli&sube=${BRANCH_ID}&fis=${SALE_1}`;
    const f = parseReceiptFilters(new URLSearchParams(link), now);
    expect(f).toMatchObject({ tab: 'supheli', branchId: BRANCH_ID, saleId: SALE_1 });
    expect(receiptSearch(f, now).toString()).toBe(link);
  });

  it('süzgeçler adrese Türkçe yazılır; sunucuya kendi adlarıyla gider', () => {
    const f = parseReceiptFilters(new URLSearchParams(`bas=2026-11-01&bit=2026-11-30&sube=${BRANCH_ID}&personel=${STAFF_1}&tur=indirimli&odeme=yemek-karti&ara=10%2042&sayfa=3`), now);
    expect(f).toMatchObject({ kind: 'DISCOUNTED', method: 'MEAL_CARD', q: '10 42', page: 2, staffId: STAFF_1 });
    expect(salesListPath(f)).toBe(`/sales?from=2026-11-01&to=2026-11-30&branchId=${BRANCH_ID}&staffId=${STAFF_1}&kind=DISCOUNTED&method=MEAL_CARD&q=10+42&limit=50&offset=100`);
    expect(receiptSearch(f, now).get('sayfa')).toBe('3');
    // Sekme değişince öbür sekmenin süzgeçleri adresten düşer; ortak olanlar kalır.
    const other = receiptSearch({ ...f, tab: 'supheli', page: 0, alertKind: 'CANCELLED_AFTER_CLOSE', review: 'PENDING' }, now);
    expect(other.toString()).toBe(`sekme=supheli&bas=2026-11-01&bit=2026-11-30&sube=${BRANCH_ID}&personel=${STAFF_1}&islem=sonradan-iptal&inceleme=bekleyen`);
    const s = parseReceiptFilters(other, now);
    expect(alertsPath(s)).toBe(`/sales-alerts?from=2026-11-01&to=2026-11-30&branchId=${BRANCH_ID}&staffId=${STAFF_1}&kind=CANCELLED_AFTER_CLOSE&review=PENDING&limit=50`);
    expect(alertSummaryPath(s)).toBe(`/sales-alerts/summary?from=2026-11-01&to=2026-11-30&branchId=${BRANCH_ID}&staffId=${STAFF_1}`);
    expect(discountsPath(s)).toBe(`/sales-alerts/discounts?from=2026-11-01&to=2026-11-30&branchId=${BRANCH_ID}&staffId=${STAFF_1}`);
    expect(alertExportPath(s, 'suspicious')).toContain('kind=CANCELLED_AFTER_CLOSE&review=PENDING&table=suspicious');
    expect(alertExportPath(s, 'discount-days')).toBe(`/sales-alerts/export?from=2026-11-01&to=2026-11-30&branchId=${BRANCH_ID}&staffId=${STAFF_1}&table=discount-days`);
  });

  it('şube seçiliyse işletme gönderilmez; hazır aralıklar', () => {
    const f = { ...parseReceiptFilters(new URLSearchParams(), now), businessId: BUSINESS_ID };
    expect(salesListPath(f)).toBe(`/sales?from=2026-12-07&to=2026-12-13&businessId=${BUSINESS_ID}&limit=50`);
    expect(salesListPath({ ...f, branchId: BRANCH_ID })).toContain(`branchId=${BRANCH_ID}`);
    expect(salesListPath({ ...f, branchId: BRANCH_ID })).not.toContain('businessId');
    expect(rangePresets(now).map((p) => [p.label, p.from, p.to])).toEqual([
      ['Bugün', '2026-12-13', '2026-12-13'],
      ['Dün', '2026-12-12', '2026-12-12'],
      ['Son 7 gün', '2026-12-07', '2026-12-13'],
      ['Son 30 gün', '2026-11-14', '2026-12-13'],
      ['Bu ay', '2026-12-01', '2026-12-13'],
      ['Geçen ay', '2026-11-01', '2026-11-30'],
    ]);
  });

  it('rozetler: iptal ve iade her zaman, inceleme yalnızca şüpheli fişte', () => {
    const base = { type: 'SALE' as const, status: 'COMPLETED' as const, cancelledAfterClose: false, flags: [], reviewStatus: null };
    expect(receiptBadges(base)).toEqual([]);
    expect(receiptBadges({ ...base, status: 'CANCELLED' }).map((b) => b.label)).toEqual(['İptal']);
    expect(receiptBadges({ ...base, status: 'CANCELLED', cancelledAfterClose: true, flags: ['CANCELLED_AFTER_CLOSE'] }).map((b) => [b.label, b.status])).toEqual([
      ['Kapandıktan sonra iptal', 'critical'],
      ['İnceleme bekliyor', 'info'],
    ]);
    expect(receiptBadges({ ...base, type: 'RETURN', flags: ['RETURN'], reviewStatus: 'ISSUE' }).map((b) => b.label)).toEqual(['İade', 'Sorunlu']);
    expect(receiptBadges({ ...base, flags: ['HIGH_DISCOUNT'], reviewStatus: 'OK' }).map((b) => b.label)).toEqual(['Yüksek indirim', 'Sorun yok']);
  });

  it('kural formu: tutarlar kuruştan TL yazımına, gövdede TL', () => {
    const form = rulesToForm({ ...rules, cancelMinTotal: 25_050, discountMinPct: 35 });
    expect(form).toMatchObject({ cancelMinTotal: '250,5', returnMinTotal: '', discountMinPct: '35' });
    expect(rulesFormToBody({ ...form, returnMinTotal: '1.250' }).body).toEqual({ ...rules, cancelMinTotal: 250.5, returnMinTotal: 1250, discountMinPct: 35 });
    expect(rulesFormToBody({ ...form, discountMinPct: '0' }).errors.discountMinPct).toMatch(/1 ile 100/);
    expect(rulesFormToBody({ ...form, discountMinPct: '12,5' }).body).toBeNull();
    expect(rulesFormToBody({ ...form, cancelMinTotal: 'abc' }).errors.cancelMinTotal).toMatch(/Geçerli bir tutar/);
  });
});

describe('fişler sayfası: yetki ve menü', () => {
  it('satış görme yetkisi olmayan panele döner; menüde Fişler satış grubunda', async () => {
    const group = navFor(ownerAccess()).groups.find((g) => g.label === 'Satış ve kasa')!;
    expect(group.items.map((i) => i.to).slice(0, 2)).toEqual(['/panel/satislar', '/panel/fisler']);
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.SALES_VIEW;
    delete access.permissions.SALES_MANAGE;
    expect(navFor(access).groups.flatMap((g) => g.items).some((i) => i.to === '/panel/fisler')).toBe(false);
    renderApp('/panel/fisler', { ...signedIn, routes: signedInRoutes(access) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
  });

  it('satış modülü kapalıysa sayfa yerine modül uyarısı çıkar', async () => {
    const access = ownerAccess();
    delete access.permissions.SALES_VIEW;
    delete access.permissions.SALES_MANAGE;
    access.modules = { SALES: false };
    const { api } = renderApp('/panel/fisler', { ...signedIn, routes: signedInRoutes(access) });
    expect(await screen.findByText(/Satış ve kasa modülü bu hesapta kapalı/)).toBeInTheDocument();
    expect(api.find('GET', '/sales')).toHaveLength(0);
  });
});

describe('fişler sekmesi', () => {
  it('liste, rozetler, toplam satırı ve varsayılan sorgu', async () => {
    const { api } = renderApp('/panel/fisler', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Fişler' });
    const range = defaultReceiptRange();
    const q = lastQuery(api, '/sales');
    expect([q.get('from'), q.get('to'), q.get('limit'), q.get('kind'), q.get('offset')]).toEqual([range.from, range.to, '50', null, null]);

    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(5); // başlık + 3 fiş + toplam
    expect(rows[1]).toHaveTextContent('1042');
    expect(rows[1]).toHaveTextContent('Can Demir');
    expect(rows[1]).toHaveTextContent('₺450,00');
    expect(within(rows[1]).getByText('Satış')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Kapandıktan sonra iptal')).toBeInTheDocument();
    expect(within(rows[2]).getByText('İnceleme bekliyor')).toBeInTheDocument();
    // Fiş numarası gelmemişse kasadaki kimlik; indirim tutarı ve oranı.
    expect(rows[3]).toHaveTextContent('K-1044');
    expect(rows[3]).toHaveTextContent('₺100,00 (%25)');
    expect(within(rows[3]).getByText('Yüksek indirim')).toBeInTheDocument();
    expect(within(rows[3]).getByText('Sorun yok')).toBeInTheDocument();
    expect(rows[4]).toHaveTextContent('Toplam (3 fiş)');
    expect(rows[4]).toHaveTextContent('₺870,00');
    expect(screen.getByText(/Toplam, iptal ve iade fişlerinin tutarını da içerir/)).toBeInTheDocument();
    // İnceleme bekleyen sayısı sekme başlığında.
    expect(await screen.findByRole('tab', { name: 'Şüpheli işlemler (2)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Son 7 gün' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('süzgeçler doğru sorguyu atar ve adres çubuğuna yazılır', async () => {
    const { api } = renderApp('/panel/fisler', { ...signedIn, routes: routes() });
    await screen.findByRole('table', { name: 'Fişler' });

    await pick('Fiş türü', 'İptaller');
    await waitFor(() => expect(lastQuery(api, '/sales').get('kind')).toBe('CANCELLED'));
    expect(searchOf().get('tur')).toBe('iptal');

    await pick('Ödeme tipi', 'Nakit');
    await waitFor(() => expect(lastQuery(api, '/sales').get('method')).toBe('CASH'));

    await pick('Şube', 'Kadıköy');
    await waitFor(() => expect(lastQuery(api, '/sales').get('branchId')).toBe(BRANCH_ID));
    // Özet de aynı kapsamla yenilenir.
    await waitFor(() => expect(lastQuery(api, '/sales-alerts/summary').get('branchId')).toBe(BRANCH_ID));

    await pick('Personel', 'Can Demir');
    await waitFor(() => expect(lastQuery(api, '/sales').get('staffId')).toBe(STAFF_1));

    await userEvent.type(screen.getByRole('textbox', { name: 'Fiş no ara' }), '1043');
    await waitFor(() => expect(lastQuery(api, '/sales').get('q')).toBe('1043'));
    const q = lastQuery(api, '/sales');
    expect([q.get('kind'), q.get('method'), q.get('branchId'), q.get('staffId')]).toEqual(['CANCELLED', 'CASH', BRANCH_ID, STAFF_1]);
    expect(searchOf().toString()).toBe(`sube=${BRANCH_ID}&personel=${STAFF_1}&tur=iptal&odeme=nakit&ara=1043`);

    await userEvent.click(screen.getByRole('button', { name: 'Dün' }));
    const yesterday = rangePresets().find((p) => p.key === 'yesterday')!;
    await waitFor(() => expect(lastQuery(api, '/sales').get('from')).toBe(yesterday.from));
    expect(lastQuery(api, '/sales').get('to')).toBe(yesterday.to);

    await userEvent.click(screen.getByRole('button', { name: 'Süzgeçleri temizle' }));
    await waitFor(() => expect(lastQuery(api, '/sales').get('kind')).toBeNull());
    expect(lastQuery(api, '/sales').get('q')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Fiş no ara' })).toHaveValue('');
    // Tarih aralığı süzgeç temizlenince değişmez.
    expect(lastQuery(api, '/sales').get('from')).toBe(yesterday.from);
  });

  it('fiş no yönü ikinci dokunuşta sunucuya azalan gider', async () => {
    const { api } = renderApp('/panel/fisler', { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales': salesList([row()]) }) });
    const header = await screen.findByRole('button', { name: 'Fiş no' });
    await userEvent.click(header);
    await waitFor(() => expect(lastQuery(api, '/sales').get('dir')).toBe('asc'));
    await userEvent.click(header);
    await waitFor(() => expect(lastQuery(api, '/sales').get('dir')).toBe('desc'));
  });

  it('D·S1/09–15 açık ve kapalı adisyonlar aynı tarih aralığından seçilir', async () => {
    const { api } = renderApp('/panel/fisler?bas=2026-02-01&bit=2026-02-03', { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales': salesList([row({openedAt:'2026-02-02T09:00:00Z',closedAt:'2026-02-02T10:00:00Z',openMinutes:60})]) }) });
    expect(await screen.findByRole('table', {name:'Fişler'})).toHaveTextContent('Açılış – kapanış');
    for (const [label, kind] of [['Açık','OPEN'],['Kapalı','SALE'],['Tümü',null]] as const) {
      await userEvent.click(screen.getByRole('button',{name: label}));
      await waitFor(() => expect(lastQuery(api,'/sales').get('kind')).toBe(kind));
      expect(lastQuery(api,'/sales').get('from')).toBe('2026-02-01');
    }
  });

  it('masa, kişi ve açılış-kapanış sütunları; başlığa basınca sıralanır, adres ve dışa aktarma sıralamayı taşır (57. aşama)', async () => {
    const rows = [
      row({ tableName: 'B4', tableSection: 'Bahçe', guestCount: 3, openedAt: '2026-12-12T08:40:00Z', closedAt: '2026-12-12T10:15:00Z', openMinutes: 95 }),
      row({ id: SALE_2, externalId: 'K-1043', receiptNo: '1043', tableName: null, orderType: 'TAKEAWAY', guestCount: null, openedAt: null, closedAt: '2026-12-12T11:00:00Z', openMinutes: null }),
    ];
    const list = { ...salesList(rows), sums: { total: 90_000, discountTotal: 0, guests: 3 } };
    const { api } = renderApp('/panel/fisler', { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales': list, 'GET /sales/receipts/export': 'x' }) });
    const table = await screen.findByRole('table', { name: 'Fişler' });
    const body = within(table).getAllByRole('row');
    expect(body[1]).toHaveTextContent('Bahçe / B4');
    expect(body[1]).toHaveTextContent('1 sa 35 dk');
    expect(body[2]).toHaveTextContent('Gel-al');
    expect(screen.getByText(/yeniden eskiye/)).toBeInTheDocument();

    await userEvent.click(within(table).getByRole('button', { name: 'Kişi' }));
    await waitFor(() => expect(lastQuery(api, '/sales').get('sort')).toBe('guests'));
    expect(lastQuery(api, '/sales').get('dir')).toBeNull();
    expect(searchOf().get('sirala')).toBe('kisi');
    await userEvent.click(within(table).getByRole('button', { name: 'Kişi' }));
    await waitFor(() => expect(lastQuery(api, '/sales').get('dir')).toBe('asc'));
    expect(searchOf().get('yon')).toBe('artan');
    await userEvent.click(within(table).getByRole('button', { name: 'Kapanış' }));
    await waitFor(() => expect(lastQuery(api, '/sales').get('sort')).toBe('closedAt'));
    expect(searchOf().get('sirala')).toBe('kapanis');
    // Masa sütunu ilk basışta A'dan Z'ye sıralar.
    await userEvent.click(within(table).getByRole('button', { name: 'Masa' }));
    await waitFor(() => expect(lastQuery(api, '/sales').get('sort')).toBe('table'));
    expect(lastQuery(api, '/sales').get('dir')).toBe('asc');

    await userEvent.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(api.find('GET', '/sales/receipts/export')).toHaveLength(1));
    const q = api.find('GET', '/sales/receipts/export')[0].query;
    expect([q.get('sort'), q.get('dir'), q.get('format'), q.get('limit')]).toEqual(['table', 'asc', 'xlsx', null]);
  });

  describe('telefonda', () => {
    telefonGenisligi();

    it('bir kısmı ödenmiş açık adisyonda ödenen tutar görünür', async () => {
      renderApp('/panel/fisler', { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales': salesList([row({ status: 'OPEN', total: 45_000, paidTotal: 20_000 })]) }) });
      const list = await screen.findByRole('list', { name: 'Fişler' });
      expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('Ödenen₺200,00');
    });

    it('fişler kart olur; dosya düğmeleri istenince çıkar ve seçim kutularını açar', async () => {
      renderApp('/panel/fisler', { ...signedIn, routes: routes() });
      const list = await screen.findByRole('list', { name: 'Fişler' });
      const card = within(list).getByRole('listitem', { name: 'Fiş K-1044' });
      expect(card).toHaveTextContent('₺100,00 (%25)');
      expect(within(card).getByText('Yüksek indirim')).toBeInTheDocument();
      expect(screen.getByText('Toplam (3 fiş)').parentElement).toHaveTextContent('₺870,00');
      expect(screen.getByText('Toplam (3 fiş)').parentElement!.parentElement).toHaveTextContent('İndirim₺100,00');
      expect(screen.queryByRole('button', { name: /e-Adisyon XML/ })).toBeNull();
      expect(within(list).queryByRole('checkbox')).toBeNull();

      await userEvent.click(screen.getByRole('button', { name: 'Dosya olarak indir' }));
      await userEvent.click(within(list).getByRole('checkbox', { name: 'Fiş 1042 seç' }));
      expect(within(list).queryByRole('checkbox', { name: 'Fiş 1043 seç' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Seçilenleri e-Adisyon XML olarak indir (1)' })).toBeEnabled();
      await userEvent.click(screen.getByRole('button', { name: 'Dosya seçeneklerini kapat' }));
      expect(within(list).queryByRole('checkbox')).toBeNull();

      await userEvent.click(within(list).getByRole('button', { name: 'Fiş 1042: ayrıntıyı aç' }));
      await waitFor(() => expect(searchOf().get('fis')).not.toBeNull());
    });
  });

  it('k4-muhasebe A1: kapalı adisyon satırı seçilir, seçilenler e-Adisyon olarak istenir; sayfadakilerin hepsi seçeneği durur', async () => {
    const { api } = renderApp('/panel/fisler', { ...signedIn, routes: routes(ownerAccess(), { 'POST /sales/receipts/e-adisyon': 'zip' }) });
    const table = await screen.findByRole('table', { name: 'Fişler' });
    // İptal edilen fiş (1043) seçilemez; iki kapalı adisyon seçilebilir.
    expect(within(table).queryByRole('checkbox', { name: 'Fiş 1043 seç' })).toBeNull();
    const pickButton = screen.getByRole('button', { name: 'Seçilenleri e-Adisyon XML olarak indir (0)' });
    expect(pickButton).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sayfadaki kapalı adisyonların hepsi (2)' })).toBeEnabled();

    await userEvent.click(within(table).getByRole('checkbox', { name: 'Fiş 1042 seç' }));
    // Kutuya basmak fiş ayrıntısını açmaz.
    expect(searchOf().get('fis')).toBeNull();
    const ready = screen.getByRole('button', { name: 'Seçilenleri e-Adisyon XML olarak indir (1)' });
    await userEvent.click(ready);
    await waitFor(() => expect(api.find('POST', '/sales/receipts/e-adisyon')).toHaveLength(1));
    expect(api.find('POST', '/sales/receipts/e-adisyon')[0].body).toEqual({ ids: [SALE_1] });
    expect(await screen.findByText('1 adisyon XML olarak indi.')).toBeInTheDocument();
    // İndirmeden sonra seçim temizlenir.
    expect(screen.getByRole('button', { name: 'Seçilenleri e-Adisyon XML olarak indir (0)' })).toBeDisabled();

    await userEvent.click(within(table).getByRole('checkbox', { name: 'Sayfadaki kapalı adisyonların hepsini seç' }));
    expect(screen.getByRole('button', { name: 'Seçilenleri e-Adisyon XML olarak indir (2)' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Sayfadaki kapalı adisyonların hepsi (2)' }));
    await waitFor(() => expect(api.find('POST', '/sales/receipts/e-adisyon')).toHaveLength(2));
    expect(api.find('POST', '/sales/receipts/e-adisyon')[1].body).toEqual({ ids: [SALE_1, SALE_3] });
  });

  it('k5-kapanis 6: seçilen kapalı adisyonlar PDF (birleşik ya da zip) ve SAP Excel olarak istenir', async () => {
    const { api } = renderApp('/panel/fisler', {
      ...signedIn,
      routes: routes({ ...ownerAccess(), permissions: { ...ownerAccess().permissions, FINANCE_VIEW: 'ACCOUNT' } }, { 'POST /sales/receipts/e-adisyon/pdf': 'pdf', 'POST /sales/receipts/e-adisyon/sap': 'xlsx' }),
    });
    const table = await screen.findByRole('table', { name: 'Fişler' });
    expect(screen.getByRole('button', { name: 'Seçilenleri PDF olarak indir (0)' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Seçilenleri SAP Excel olarak indir (0)' })).toBeDisabled();

    // Tek adisyon: biçim seçimi yok, gövdede yalnız ids.
    await userEvent.click(within(table).getByRole('checkbox', { name: 'Fiş 1042 seç' }));
    expect(screen.queryByRole('combobox', { name: 'PDF biçimi' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Seçilenleri PDF olarak indir (1)' }));
    await waitFor(() => expect(api.find('POST', '/sales/receipts/e-adisyon/pdf')).toHaveLength(1));
    expect(api.find('POST', '/sales/receipts/e-adisyon/pdf')[0].body).toEqual({ ids: [SALE_1] });
    expect(await screen.findByText('1 adisyon PDF olarak indi.')).toBeInTheDocument();

    // İki adisyon: birleşik PDF varsayılan, zip seçilebilir.
    await userEvent.click(within(table).getByRole('checkbox', { name: 'Sayfadaki kapalı adisyonların hepsini seç' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'PDF biçimi' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Her adisyon ayrı PDF (zip)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Seçilenleri PDF olarak indir (2)' }));
    await waitFor(() => expect(api.find('POST', '/sales/receipts/e-adisyon/pdf')).toHaveLength(2));
    expect(api.find('POST', '/sales/receipts/e-adisyon/pdf')[1].body).toEqual({ ids: [SALE_1, SALE_3], mode: 'zip' });

    // SAP: geçersiz şirket kodu düğmeyi kapatır; geçerli kod gövdeye girer.
    await userEvent.click(within(table).getByRole('checkbox', { name: 'Sayfadaki kapalı adisyonların hepsini seç' }));
    const code = screen.getByRole('textbox', { name: 'SAP şirket kodu' });
    await userEvent.type(code, 'T-1');
    expect(screen.getByText('En çok 4 harf ya da rakam.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Seçilenleri SAP Excel olarak indir (2)' })).toBeDisabled();
    await userEvent.clear(code);
    await userEvent.type(code, 'TR01');
    await userEvent.click(screen.getByRole('button', { name: 'Seçilenleri SAP Excel olarak indir (2)' }));
    await waitFor(() => expect(api.find('POST', '/sales/receipts/e-adisyon/sap')).toHaveLength(1));
    expect(api.find('POST', '/sales/receipts/e-adisyon/sap')[0].body).toEqual({ ids: [SALE_1, SALE_3], companyCode: 'TR01' });
    expect(await screen.findByText('2 adisyon SAP Excel olarak indi.')).toBeInTheDocument();
  });

  it('k5-kapanis 6: finans görme yetkisi olmayan kişi SAP Excel düğmesini görmez, PDF düğmesini görür', async () => {
    const access = ownerAccess();
    expect(access.permissions.FINANCE_VIEW).toBeUndefined();
    renderApp('/panel/fisler', { ...signedIn, routes: routes(access) });
    await screen.findByRole('table', { name: 'Fişler' });
    expect(screen.getByRole('button', { name: 'Seçilenleri PDF olarak indir (0)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /SAP Excel/ })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'SAP şirket kodu' })).toBeNull();
  });

  it('adresteki sıralama ilk açılışta uygulanır', async () => {
    const { api } = renderApp('/panel/fisler?sirala=tutar&yon=artan', { ...signedIn, routes: routes() });
    await screen.findByRole('table', { name: 'Fişler' });
    const q = lastQuery(api, '/sales');
    expect([q.get('sort'), q.get('dir')]).toEqual(['total', 'asc']);
    expect(screen.getByText(/toplam sütununa göre küçükten büyüğe/)).toBeInTheDocument();
  });

  it('sayfalama sonraki 50 fişi ister', async () => {
    const { api } = renderApp('/panel/fisler', { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales': salesList(undefined, 120) }) });
    await screen.findByRole('table', { name: 'Fişler' });
    expect(screen.getByText('1–50 / 120')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki sayfa' }));
    await waitFor(() => expect(lastQuery(api, '/sales').get('offset')).toBe('50'));
    expect(searchOf().get('sayfa')).toBe('2');
    // Süzgeç değişince ilk sayfaya dönülür.
    await pick('Fiş türü', 'İadeler');
    await waitFor(() => expect(lastQuery(api, '/sales').get('kind')).toBe('RETURN'));
    expect(lastQuery(api, '/sales').get('offset')).toBeNull();
  });

  it('boş, hatalı ve geçersiz aralık durumları', async () => {
    const empty = renderApp('/panel/fisler', { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales': salesList([], 0) }) });
    expect(await screen.findByText('Bu aralıkta fiş yok')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Satış kaynakları' })).toHaveAttribute('href', '/panel/satis-kaynaklari');
    empty.unmount();

    const failing = renderApp('/panel/fisler?tur=iade', { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales': reply(500, { message: 'Internal server error' }) }) });
    expect(await screen.findByText('Sistemde geçici bir sorun var. Biraz sonra tekrar deneyin.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
    failing.unmount();

    const { api } = renderApp('/panel/fisler?bas=2026-12-10&bit=2026-12-01', { ...signedIn, routes: routes() });
    expect(await screen.findByText('Başlangıç günü bitişten sonra olamaz.')).toBeInTheDocument();
    expect(api.find('GET', '/sales')).toHaveLength(0);
    expect(api.find('GET', '/sales-alerts/summary')).toHaveLength(0);
  });

  it('fişe dokununca ayrıntı açılır: kalemler, ödemeler, kaynak; kapanınca adres temizlenir', async () => {
    const paid = detail({ id: SALE_1, externalId: 'K-1042', receiptNo: '1042', status: 'COMPLETED', cancelledAt: null, cancelledAfterClose: false, flags: [], canReview: false, total: 12_000, discountTotal: 3_000, discountPct: 20, paidTotal: 11_000,
      payments: [{ method: 'CASH', label: 'Nakit', amount: 6_000 }, { method: 'MEAL_CARD', label: 'Multinet', amount: 5_000 }] });
    const { api } = renderApp('/panel/fisler', { ...signedIn, routes: routes(ownerAccess(), { [`GET /sales/${SALE_1}`]: paid }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Fiş 1042 ayrıntısı' }));
    const dialog = await screen.findByRole('dialog', { name: /Fiş 1042/ });
    expect(searchOf().get('fis')).toBe(SALE_1);
    await waitFor(() => expect(api.find('GET', `/sales/${SALE_1}`)).toHaveLength(1));

    const items = await within(dialog).findByRole('table', { name: 'Fiş kalemleri' });
    expect(within(items).getByRole('row', { name: /Latte LT Kahve 2 ₺45,00 %10 ₺90,00/ })).toBeInTheDocument();
    expect(within(items).getByRole('row', { name: /2 kalem ₺120,00/ })).toBeInTheDocument();
    const payments = within(dialog).getByRole('table', { name: 'Fiş ödemeleri' });
    expect(within(payments).getByRole('row', { name: 'Multinet ₺50,00' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Ön kasa');
    expect(dialog).toHaveTextContent('Kasa bağlantısı (kasa gönderiyor)');
    expect(dialog).toHaveTextContent('₺30,00 (%20)');
    expect(dialog).toHaveTextContent('Ödenen tutar fiş toplamından ₺10,00 eksik.');
    // Şüpheli işlem olmayan fişte inceleme bölümü yok.
    expect(within(dialog).queryByRole('region', { name: 'İnceleme' })).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(searchOf().get('fis')).toBeNull();
  });
});

describe('şüpheli işlemler sekmesi', () => {
  it('özet kutuları, kırılımlar, liste ve süzgeçler', async () => {
    const { api } = renderApp('/panel/fisler?sekme=supheli', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Şüpheli işlemler' });
    expect(within(screen.getByRole('region', { name: 'Şüpheli işlem' })).getByText('2 inceleme bekliyor')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Kapandıktan sonra iptal' })).toHaveTextContent('1₺120,00');
    expect(screen.getByRole('region', { name: 'İade' })).toHaveTextContent('₺80,00');
    expect(screen.getByRole('region', { name: 'Yüksek indirim' })).toHaveTextContent('indirim ₺100,00');
    expect(screen.getByRole('region', { name: 'İnceleme bekleyen' })).toHaveTextContent('2');
    expect(screen.getByRole('region', { name: 'Sorun yok' })).toHaveTextContent('1');
    expect(screen.getByRole('region', { name: 'Sorunlu' })).toHaveTextContent('0');

    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('1043');
    expect(within(rows[1]).getByText('Kapandıktan sonra iptal')).toBeInTheDocument();
    expect(within(rows[1]).getByText('İnceleme bekliyor')).toBeInTheDocument();
    expect(rows[2]).toHaveTextContent('₺100,00 (%25)');
    expect(rows[2]).toHaveTextContent('Ayşe Yılmaz: Personel indirimi');
    expect(within(rows[2]).getByRole('button', { name: 'Fiş K-1044: incelemeyi değiştir' })).toBeInTheDocument();

    const byStaff = screen.getByRole('table', { name: 'Personele göre' });
    expect(within(byStaff).getByRole('row', { name: 'Can Demir 2 1 1 0 1 1' })).toBeInTheDocument();
    expect(within(byStaff).getByRole('row', { name: /Belirtilmemiş/ })).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Şubeye göre' })).getByRole('row', { name: 'Kadıköy 3 1 1 1 1 2' })).toBeInTheDocument();

    await pick('İşlem türü', 'Yüksek indirim');
    await waitFor(() => expect(lastQuery(api, '/sales-alerts').get('kind')).toBe('HIGH_DISCOUNT'));
    await pick('İnceleme durumu', 'İnceleme bekleyen');
    await waitFor(() => expect(lastQuery(api, '/sales-alerts').get('review')).toBe('PENDING'));
    expect(searchOf().toString()).toBe('sekme=supheli&islem=indirim&inceleme=bekleyen');

    // Kırılımdaki ada dokununca yalnızca o kişinin fişleri.
    await userEvent.click(within(byStaff).getByRole('button', { name: 'Can Demir' }));
    await waitFor(() => expect(lastQuery(api, '/sales-alerts').get('staffId')).toBe(STAFF_1));
    expect(lastQuery(api, '/sales-alerts/summary').get('staffId')).toBe(STAFF_1);

    await userEvent.click(screen.getByRole('button', { name: 'CSV indir' }));
    await waitFor(() => expect(api.find('GET', '/sales-alerts/export')).toHaveLength(1));
    const csv = lastQuery(api, '/sales-alerts/export');
    expect([csv.get('table'), csv.get('kind'), csv.get('review'), csv.get('staffId')]).toEqual(['suspicious', 'HIGH_DISCOUNT', 'PENDING', STAFF_1]);
  });

  it('şüpheli işlem yoksa boş durum; kurallar yine açılır', async () => {
    const none: SaleAlertSummary = { period, totals: counts({ total: 0, cancelledCount: 0, lateCancelledCount: 0, returnCount: 0, discountCount: 0, pending: 0, ok: 0 }), branches: [], staff: [] };
    renderApp('/panel/fisler?sekme=supheli', { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales-alerts/summary': none, 'GET /sales-alerts': alerts([]) }) });
    expect(await screen.findByText('Bu aralıkta şüpheli işlem yok')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV indir' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Kuralları gör' }));
    expect(await screen.findByRole('dialog', { name: 'Şüpheli işlem kuralları' })).toBeInTheDocument();
  });

  it('inceleme: sorunlu işaretlerken not zorunlu; kaydedince liste yenilenir', async () => {
    const puts: FakeRequest[] = [];
    const { api } = renderApp('/panel/fisler?sekme=supheli', {
      ...signedIn,
      routes: routes(ownerAccess(), {
        [`PUT /sales-alerts/${SALE_2}/review`]: (req: FakeRequest) => {
          puts.push(req);
          return { saleId: SALE_2, review: { status: req.body.status, note: req.body.note ?? null, reviewerName: 'Ayşe Yılmaz', reviewedAt: '2026-12-13T09:00:00Z' } };
        },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Fiş 1043: incele' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fiş 1043 incelemesi' });
    expect(dialog).toHaveTextContent('Kadıköy');
    expect(dialog).toHaveTextContent('Can Demir');

    // Seçim yapmadan kaydetmez.
    await userEvent.click(within(dialog).getByRole('button', { name: 'İncelemeyi kaydet' }));
    expect(within(dialog).getByText('Sorun yok ya da Sorunlu seçin.')).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('radio', { name: 'Sorunlu' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'İncelemeyi kaydet' }));
    expect(within(dialog).getByText('Sorunlu işaretlerken ne olduğunu not olarak yazın.')).toBeInTheDocument();
    expect(puts).toHaveLength(0);

    await userEvent.type(within(dialog).getByRole('textbox', { name: /Not/ }), '  Kasa kapandıktan sonra iptal edilmiş, sorulacak  ');
    const before = api.find('GET', '/sales-alerts').length;
    await userEvent.click(within(dialog).getByRole('button', { name: 'İncelemeyi kaydet' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body).toEqual({ status: 'ISSUE', note: 'Kasa kapandıktan sonra iptal edilmiş, sorulacak' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(api.find('GET', '/sales-alerts').length).toBeGreaterThan(before));
    expect(api.find('GET', '/sales-alerts/summary').length).toBeGreaterThan(1);
  });

  it('inceleme: sorun yok notsuz kaydedilir; var olan inceleme geri alınır', async () => {
    const calls: FakeRequest[] = [];
    const record = (req: FakeRequest) => {
      calls.push(req);
      return { saleId: SALE_3, review: null };
    };
    renderApp('/panel/fisler?sekme=supheli', {
      ...signedIn,
      routes: routes(ownerAccess(), { [`PUT /sales-alerts/${SALE_2}/review`]: record, [`DELETE /sales-alerts/${SALE_3}/review`]: record }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Fiş 1043: incele' }));
    let dialog = await screen.findByRole('dialog', { name: 'Fiş 1043 incelemesi' });
    expect(within(dialog).queryByRole('button', { name: 'İncelemeyi geri al' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Sorun yok' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'İncelemeyi kaydet' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ status: 'OK' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: 'Fiş K-1044: incelemeyi değiştir' }));
    dialog = await screen.findByRole('dialog', { name: 'Fiş K-1044 incelemesi' });
    expect(within(dialog).getByRole('radio', { name: 'Sorun yok' })).toBeChecked();
    expect(within(dialog).getByRole('textbox', { name: /Not/ })).toHaveValue('Personel indirimi');
    await userEvent.click(within(dialog).getByRole('button', { name: 'İncelemeyi geri al' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].method).toBe('DELETE');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('kişi kendi fişini inceleyemez; sunucunun hatası gösterilir', async () => {
    const access = ownerAccess();
    access.membershipId = STAFF_1;
    renderApp('/panel/fisler?sekme=supheli', {
      ...signedIn,
      routes: routes(access, { [`PUT /sales-alerts/${SALE_3}/review`]: reply(400, { message: 'Bu fiş şüpheli işlem değil; inceleme gerekmiyor.' }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Fiş 1043: incele' }));
    let dialog = await screen.findByRole('dialog', { name: 'Fiş 1043 incelemesi' });
    expect(within(dialog).getByText(/kendi fişinizi inceleyemezsiniz/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'İncelemeyi kaydet' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Personeli eşlenmemiş fiş: form açık; sunucu reddederse mesajı görünür.
    await userEvent.click(screen.getByRole('button', { name: 'Fiş K-1044: incelemeyi değiştir' }));
    dialog = await screen.findByRole('dialog', { name: 'Fiş K-1044 incelemesi' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'İncelemeyi kaydet' }));
    expect(await within(dialog).findByText('Bu fiş şüpheli işlem değil; inceleme gerekmiyor.')).toBeInTheDocument();
  });

  it('adresteki fiş ayrıntıyı açar; ayrıntıdan inceleme yapılır', async () => {
    const puts: FakeRequest[] = [];
    let current = detail();
    const { api } = renderApp(`/panel/fisler?sekme=supheli&sube=${BRANCH_ID}&fis=${SALE_2}`, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        [`GET /sales/${SALE_2}`]: () => current,
        [`PUT /sales-alerts/${SALE_2}/review`]: (req: FakeRequest) => {
          puts.push(req);
          current = detail({ review: { status: 'OK', note: null, reviewerName: 'Ayşe Yılmaz', reviewedAt: '2026-12-13T09:00:00Z' } });
          return { saleId: SALE_2, review: current.review };
        },
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: /Fiş 1043/ });
    expect(screen.getByRole('tab', { name: /Şüpheli işlemler/, hidden: true })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(lastQuery(api, '/sales-alerts').get('branchId')).toBe(BRANCH_ID));
    expect(await within(dialog).findByText('Bu fiş kasadan önce tamamlanmış olarak geldi, sonra iptal edildi.')).toBeInTheDocument();
    const review = within(dialog).getByRole('region', { name: 'İnceleme' });
    expect(review).toHaveTextContent('Şubenin kurallarına göre şüpheli işlem: Kapandıktan sonra iptal.');
    expect(within(dialog).getByText('Bu fiş için ödeme bilgisi gelmedi.')).toBeInTheDocument();

    await userEvent.click(within(review).getByRole('radio', { name: 'Sorun yok' }));
    await userEvent.click(within(review).getByRole('button', { name: 'İncelemeyi kaydet' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    // Pencere açık kalır, yeni inceleme görünür ve geri alınabilir.
    expect(await within(review).findByText(/Ayşe Yılmaz ·/)).toBeInTheDocument();
    expect(within(review).getByRole('button', { name: 'İncelemeyi geri al' })).toBeInTheDocument();
  });

  it('bulunamayan fişte hata gösterir', async () => {
    renderApp(`/panel/fisler?sekme=supheli&fis=${SALE_1}`, { ...signedIn, routes: routes(ownerAccess(), { [`GET /sales/${SALE_1}`]: reply(404, { message: 'Fiş bulunamadı.' }) }) });
    const dialog = await screen.findByRole('dialog', { name: 'Fiş ayrıntısı' });
    expect(await within(dialog).findByText('Fiş bulunamadı.')).toBeInTheDocument();
  });
});

describe('şube kuralları', () => {
  it('yetkili kuralları değiştirir ve varsayılana döndürür', async () => {
    let current = settings();
    const calls: FakeRequest[] = [];
    const { api } = renderApp('/panel/fisler?sekme=supheli', {
      ...signedIn,
      routes: routes(ownerAccess(), {
        'GET /sales-alerts/settings': () => current,
        [`PUT /sales-alerts/settings/${BRANCH_ID}`]: (req: FakeRequest) => {
          calls.push(req);
          current = settings({ custom: true, updatedAt: '2026-12-13T09:00:00Z', rules: { ...rules, cancelMinTotal: 25_000, discountMinPct: 30, notifyEnabled: false } });
          return { branchId: BRANCH_ID, custom: true, rules: current.branches[0].rules };
        },
        [`DELETE /sales-alerts/settings/${BRANCH_ID}`]: (req: FakeRequest) => {
          calls.push(req);
          current = settings();
          return { branchId: BRANCH_ID, custom: false, rules };
        },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Kurallar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Şüpheli işlem kuralları' });
    expect(await within(dialog).findByText(/Bu şube varsayılan kuralları kullanıyor/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Varsayılana döndür' })).not.toBeInTheDocument();
    const pct = within(dialog).getByRole('textbox', { name: 'İndirim oranı en az' });
    expect(pct).toHaveValue('20');

    await userEvent.clear(pct);
    await userEvent.type(pct, '130');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(within(dialog).getByText('1 ile 100 arasında tam sayı yazın.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);

    await userEvent.clear(pct);
    await userEvent.type(pct, '30');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'En az fiş tutarı' }), '250');
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Şüpheli işlemde bildirim gönder' }));
    const listsBefore = api.find('GET', '/sales-alerts').length;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ ...rules, notifyEnabled: false, cancelMinTotal: 250, discountMinPct: 30 });
    expect(await within(dialog).findByText('Kurallar kaydedildi.')).toBeInTheDocument();
    expect(await within(dialog).findByText(/Bu şubeye özel kurallar geçerli/)).toBeInTheDocument();
    // Kural değişince şüpheli işlem listesi de yenilenir.
    await waitFor(() => expect(api.find('GET', '/sales-alerts').length).toBeGreaterThan(listsBefore));

    await userEvent.click(within(dialog).getByRole('button', { name: 'Varsayılana döndür' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].method).toBe('DELETE');
    expect(await within(dialog).findByText('Şube varsayılan kurallara döndü.')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('textbox', { name: 'İndirim oranı en az' })).toHaveValue('20'));
  });

  it('satış yönetimi yetkisi olmayan kuralları görür ama değiştiremez', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.SALES_MANAGE;
    renderApp('/panel/fisler?sekme=supheli', {
      ...signedIn,
      routes: routes(access, { 'GET /sales-alerts/settings': settings({ canManage: false, custom: true, rules: { ...rules, discountMinPct: 35, returnEnabled: false } }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Kurallar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Şüpheli işlem kuralları' });
    expect(await within(dialog).findByText(/değiştirmek için bu şubede satış yönetimi yetkisi gerekir/)).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'İndirim oranı en az' })).toHaveValue('35');
    expect(within(dialog).getByRole('textbox', { name: 'İndirim oranı en az' })).toBeDisabled();
    expect(within(dialog).getByRole('switch', { name: 'İadeleri şüpheli işlem say' })).not.toBeChecked();
    expect(within(dialog).getByRole('switch', { name: 'İadeleri şüpheli işlem say' })).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: 'Kaydet' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Varsayılana döndür' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Kapat' })).toBeInTheDocument();
  });
});

describe('indirim raporu sekmesi', () => {
  it('toplamlar, oran dilimleri, kırılımlar, grafik ve CSV', async () => {
    const { api } = renderApp('/panel/fisler?sekme=indirim', { ...signedIn, routes: routes() });
    expect(await screen.findByRole('region', { name: 'Toplam indirim' })).toHaveTextContent('₺600,00');
    expect(screen.getByRole('region', { name: 'Toplam indirim' })).toHaveTextContent('indirimsiz cironun %6,3 kadarı');
    expect(screen.getByRole('region', { name: 'İndirimli fiş' })).toHaveTextContent('40 fişin %15 kadarı');
    expect(screen.getByRole('region', { name: 'Ortalama indirim oranı' })).toHaveTextContent('%18,5');
    expect(screen.getByRole('region', { name: 'Yüksek indirim' })).toHaveTextContent('2');
    expect(screen.getByText('Günlere göre indirim')).toBeInTheDocument();

    const bands = screen.getByRole('table', { name: 'İndirim oranına göre' });
    expect(within(bands).getByRole('row', { name: /%20 – %50 2 ₺400,00 %66,7/ })).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Personele göre indirim' })).getByRole('row', { name: 'Can Demir 4 ₺450,00 %22 %75' })).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Şubeye göre indirim' })).getByRole('row', { name: 'Kadıköy 6 ₺600,00 %18,5 %100' })).toBeInTheDocument();
    const days = screen.getByRole('table', { name: 'Günlere göre indirim' });
    // İndirim olmayan gün tabloda yer tutmaz; toplam satırı var.
    expect(within(days).getAllByRole('row')).toHaveLength(3);
    expect(within(days).getByRole('row', { name: 'Toplam 6 ₺600,00' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Personele göre indirim: CSV indir' }));
    await waitFor(() => expect(lastQuery(api, '/sales-alerts/export').get('table')).toBe('discount-staff'));
    await userEvent.click(screen.getByRole('button', { name: 'Günlere göre indirim: CSV indir' }));
    await waitFor(() => expect(lastQuery(api, '/sales-alerts/export').get('table')).toBe('discount-days'));
  });

  it('satırdan o kişinin indirimli fişlerine, kutudan şüpheli işlemlere geçilir', async () => {
    const { api } = renderApp('/panel/fisler?sekme=indirim', { ...signedIn, routes: routes() });
    const staff = await screen.findByRole('table', { name: 'Personele göre indirim' });
    await userEvent.click(within(staff).getByRole('button', { name: 'Can Demir' }));
    await screen.findByRole('table', { name: 'Fişler' });
    const q = lastQuery(api, '/sales');
    expect([q.get('kind'), q.get('staffId')]).toEqual(['DISCOUNTED', STAFF_1]);
    expect(searchOf().toString()).toBe(`personel=${STAFF_1}&tur=indirimli`);

    await userEvent.click(screen.getByRole('tab', { name: 'İndirim raporu' }));
    await userEvent.click(await screen.findByRole('button', { name: 'şüpheli işlemlerde gör' }));
    await screen.findByRole('table', { name: 'Şüpheli işlemler' });
    expect(lastQuery(api, '/sales-alerts').get('kind')).toBe('HIGH_DISCOUNT');
  });

  it('indirimli fiş yoksa boş durum', async () => {
    const none = discounts();
    none.totals = { ...none.totals, discountedReceipts: 0, discountTotal: 0, discountRate: 0, avgDiscountPct: 0, discountedShare: 0, highCount: 0 };
    renderApp('/panel/fisler?sekme=indirim', { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales-alerts/discounts': none }) });
    expect(await screen.findByText('Bu aralıkta indirimli fiş yok')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'İndirimli fiş' })).toHaveTextContent('40 fişte indirim yok');
  });
});

describe('şüpheli işlem bildirimi', () => {
  it('zildeki bildirim Fişler sayfasında şubeyi ve fişi açar', async () => {
    const link = `/panel/fisler?sekme=supheli&sube=${BRANCH_ID}&fis=${SALE_2}`;
    const { api } = renderApp('/panel/satislar', {
      ...signedIn,
      routes: routes(ownerAccess(), {
        'GET /notifications/unread-count': { unread: 1 },
        'GET /notifications': {
          unread: 1,
          items: [{ id: 'n1', kind: 'SALES_SUSPICIOUS', title: 'Kadıköy: kapanmış fiş sonradan iptal edildi', body: 'Fiş 1043 · ₺120,00 · Can Demir', link, entityType: 'SALE', entityId: SALE_2, read: false, createdAt: '2026-12-12T11:01:00Z' }],
        },
        'POST /notifications/n1/read': { id: 'n1', read: true },
        [`GET /sales/${SALE_2}`]: detail(),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Bildirimler, 1 okunmamış' }));
    await userEvent.click(await screen.findByText('Kadıköy: kapanmış fiş sonradan iptal edildi'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/fisler'));
    expect(searchOf().toString()).toBe(link.split('?')[1]);
    expect(await screen.findByRole('dialog', { name: /Fiş 1043/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Şüpheli işlemler/, hidden: true })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(lastQuery(api, '/sales-alerts').get('branchId')).toBe(BRANCH_ID));
    expect(api.find('POST', '/notifications/n1/read')).toHaveLength(1);
  });
});

describe('POS fişi: panelden düzeltme (POS-5)', () => {
  const SALE_P = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7';
  const TICKET = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const posSale = () =>
    detail({ id: SALE_P, externalId: 'POS-57', receiptNo: '57', sourceKind: 'POS', sourceName: 'Satış ekranı', status: 'OPEN', cancelledAt: null, cancelledAfterClose: false, flags: [], total: 10_000, paidTotal: 6_000, payments: [{ method: 'CASH', label: 'Nakit', amount: 6_000 }] });
  const ticket = (over: object = {}) => ({
    ticket: {
      id: TICKET, version: 5, number: 57, status: 'OPEN', total: 10_000, paidTotal: 6_000, pendingTotal: 0, remaining: 4_000, tipTotal: 0, refundedTotal: 0, reopenCount: 0, canClose: false,
      lines: [
        { id: 'l1', name: 'Latte', quantity: 2, unitPrice: 4_500, total: 9_000, netTotal: 9_000, paidQuantity: 0, paidAmount: 0, unpaidNet: 9_000, refundedQuantity: 0, addedByName: 'Can Demir' },
        { id: 'l2', name: 'Su', quantity: 1, unitPrice: 1_000, total: 1_000, netTotal: 1_000, paidQuantity: 1, paidAmount: 1_000, unpaidNet: 0, refundedQuantity: 0 },
      ],
      payments: [{ id: 'p1', kind: 'CASH', name: 'Nakit', amount: 6_000, tip: 0, status: 'SUCCESS', source: 'MANUAL', takenByName: 'Can Demir', createdAt: '2026-12-12T10:20:00Z' }],
      removed: [{ id: 'l9', name: 'Kurabiye', quantity: 1, total: 3_000, kind: 'VOID', reason: 'Hatalı giriş', byName: 'Ayşe Yılmaz', at: '2026-12-12T10:30:00Z' }],
    },
    events: [
      { id: 'e1', at: '2026-12-12T10:00:00Z', type: 'OPEN', label: 'Adisyon açıldı', actorName: 'Can Demir', terminalName: 'Bar kasası', amount: null, panel: false, payload: null },
      { id: 'e2', at: '2026-12-12T10:20:00Z', type: 'PAY', label: 'Ödeme alındı', actorName: 'Can Demir', terminalName: 'Bar kasası', amount: 6_000, panel: false, payload: null },
      { id: 'e3', at: '2026-12-12T10:30:00Z', type: 'VOID_LINE', label: 'Kalem iptali', actorName: 'Ayşe Yılmaz', terminalName: 'Panel', amount: 3_000, panel: true, payload: { reason: 'Hatalı giriş' } },
    ],
    refunds: [],
    panel: { closingLocked: false, editWindowDays: 14, editUntil: null, editable: true, restorable: ['l9'], can: { addPayment: true, close: true, removeLine: true, reopen: true, voidPayment: true }, printable: false },
    ...over,
  });
  const posRoutes = (extra: Record<string, Route> = {}) =>
    routes(ownerAccess(), {
      [`GET /sales/${SALE_P}`]: posSale(),
      [`GET /pos-admin/tickets/by-sale/${SALE_P}`]: ticket(),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
      'GET /pos/payment-methods': {
        methods: [
          { id: 'pm1', kind: 'CASH', name: 'Nakit', archived: false },
          { id: 'pm2', kind: 'CARD', name: 'Kredi kartı', archived: false },
          { id: 'pm3', kind: 'ACCOUNT', name: 'Cari', archived: false },
        ],
        closingLines: [],
      },
      ...extra,
    });

  it('kasası sayılmış ödeme panelden iade edilir; onaylı eski kapanış engel olmaz, silme gösterilmez', async () => {
    const data = ticket();
    const path = `/pos-admin/tickets/${TICKET}/payments/p1/return`;
    const { api } = renderApp('/panel/fisler?fis=' + SALE_P, { ...signedIn, routes: posRoutes({
      ['GET /pos-admin/tickets/by-sale/' + SALE_P]: ticket({
        ticket: { ...data.ticket, payments: [{ ...data.ticket.payments[0], returnable: true }, { ...data.ticket.payments[0], id: 'p0', name: 'Kredi kartı', kind: 'CARD', status: 'RETURNED' }] },
        refunds: [{ id: 'r1', seq: 1, kind: 'OPEN_RETURN', amount: 6_000, reason: 'Şikâyet', byName: 'Can Demir', createdAt: '2026-12-12T10:20:00Z' }],
        panel: { ...data.panel, closingLocked: true, can: { ...data.panel.can, returnPayment: true } },
      }),
      ['POST ' + path]: {},
    }) });
    const actions = await screen.findByRole('region', { name: 'Adisyon düzeltme' });
    expect(within(actions).queryByRole('button', { name: /ödemesini sil$/ })).toBeNull();
    expect(within(actions).getAllByRole('button', { name: /ödemesini iade et$/ })).toHaveLength(1);
    expect(actions).toHaveTextContent('İade edildi');
    expect(actions).toHaveTextContent('Açık adisyon iadesi #1');
    await userEvent.click(within(actions).getByRole('button', { name: 'Nakit ödemesini iade et' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödemeyi iade et' });
    expect(dialog).toHaveTextContent('Nakit iade şimdi açık olan kasadan çıkar');
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Sebep/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Hatalı tahsilat' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'İade et' }));
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
    expect(api.find('POST', path)[0].body).toEqual({ expectedVersion: 5, reason: 'Hatalı tahsilat', reasonNote: null });
  });

  const paid = (cancel: object | null | undefined) => {
    const data = ticket();
    return ticket({
      ticket: { ...data.ticket, status: 'PAID', paidTotal: 10_000, remaining: 0, payments: [{ ...data.ticket.payments[0], amount: 10_000 }] },
      panel: { ...data.panel, ...(cancel === undefined ? {} : { cancel }) },
    });
  };
  const reasons = [{ name: 'Mükerrer kayıt', needsNote: false }, { name: 'Yönetici kararı', needsNote: true }];

  it('kapanmış adisyon tek adımda iptal edilir: sebep işletmenin listesinden, ekrandaki sürümle', async () => {
    const path = `/pos-admin/tickets/${TICKET}/cancel`;
    const { api } = renderApp('/panel/fisler?fis=' + SALE_P, { ...signedIn, routes: posRoutes({
      ['GET /pos-admin/tickets/by-sale/' + SALE_P]: paid({ allowed: true, reason: null, reasons }), ['POST ' + path]: { ticket: {} },
    }) });
    const actions = await screen.findByRole('region', { name: 'Adisyon düzeltme' });
    await userEvent.click(within(actions).getByRole('button', { name: 'Adisyonu iptal et' }));
    const dialog = await screen.findByRole('dialog', { name: 'Adisyonu iptal et' });
    // Çift dokunuşun ikincisi pencerenin dışına düşer; pencere açık kalır.
    await userEvent.click(dialog.closest('.MuiDialog-container')!);
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Müşteriye parasını geri verin');
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Sebep/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Yönetici kararı' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'İptal et' }));
    expect(within(dialog).getByText('Bu sebepte açıklama yazın.')).toBeInTheDocument();
    expect(api.find('POST', path)).toHaveLength(0);
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Açıklama/ }), 'İki kez girilmiş');
    await userEvent.click(within(dialog).getByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
    expect(api.find('POST', path)[0].body).toEqual({ expectedVersion: 5, reason: 'Yönetici kararı', reasonNote: 'İki kez girilmiş' });
  });

  it('iptal engeli düğmenin altında yazar; eski sunucuda ve yetkisizde düğme çıkmaz', async () => {
    const show = async (cancel: object | null | undefined) => {
      const r = renderApp('/panel/fisler?fis=' + SALE_P, { ...signedIn, routes: posRoutes({ ['GET /pos-admin/tickets/by-sale/' + SALE_P]: paid(cancel) }) });
      return { r, actions: await screen.findByRole('region', { name: 'Adisyon düzeltme' }) };
    };
    const blocked = await show({ allowed: false, reason: 'Bu adisyonda iade var.', reasons });
    expect(within(blocked.actions).getByRole('button', { name: 'Adisyonu iptal et' })).toBeDisabled();
    expect(blocked.actions).toHaveTextContent('Tek adımda iptal edilemez: Bu adisyonda iade var.');
    blocked.r.unmount();
    for (const none of [null, undefined]) {
      const { r, actions } = await show(none);
      expect(within(actions).queryByRole('button', { name: 'Adisyonu iptal et' })).toBeNull();
      r.unmount();
    }
  });

  it('D·P14/26 · onaydan önce ve vazgeçince kapanış isteği gitmez', async () => {
    const data = ticket();
    const path = '/pos-admin/tickets/' + TICKET + '/close';
    const { api } = renderApp('/panel/fisler?fis=' + SALE_P, { ...signedIn, routes: posRoutes({
      ['GET /pos-admin/tickets/by-sale/' + SALE_P]: ticket({ ticket: { ...data.ticket, paidTotal: 10000, remaining: 0, canClose: true } }),
      ['POST ' + path]: {},
    }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyonu kapat' }));
    await userEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(api.find('POST', path)).toHaveLength(0);
    await userEvent.click(await screen.findByRole('button', { name: 'Adisyonu kapat' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Kapatmayı onayla' }));
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
  });

  it('kalan varken kapat pasif ve nedeni yazılı; olay günlüğü; açık adisyonda "eksik" uyarısı yok', async () => {
    renderApp(`/panel/fisler?fis=${SALE_P}`, { ...signedIn, routes: posRoutes() });
    const dialog = await screen.findByRole('dialog', { name: /Fiş 57/ });
    const section = await within(dialog).findByRole('region', { name: 'Adisyon düzeltme' });
    expect(within(section).getByText('Satış ekranı adisyonu #57')).toBeInTheDocument();
    const close = within(section).getByRole('button', { name: 'Adisyonu kapat' });
    expect(close).toBeDisabled();
    expect(close).toHaveAccessibleDescription('Kalan ₺40,00 ödenmeden adisyon kapatılamaz.');
    expect(within(dialog).queryByText(/fiş toplamından .* eksik/)).not.toBeInTheDocument();
    const log = within(section).getByRole('list', { name: 'Olay günlüğü' });
    expect(within(log).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Adisyon açıldı'),
      expect.stringContaining('Ödeme alındı₺60,00'),
      expect.stringContaining('Hatalı giriş'),
    ]);
    // Tamamı ödenmiş kalem kaldırılamaz; ötekisi kaldırılabilir; 14 gün içindeki kaldırma geri alınabilir.
    expect(within(section).getByRole('button', { name: 'Su kalemini kaldır' })).toBeDisabled();
    expect(within(section).getByRole('button', { name: 'Latte kalemini kaldır' })).toBeEnabled();
    expect(within(section).getByRole('button', { name: 'Kurabiye kalemini geri al' })).toBeEnabled();
    expect(within(section).getByRole('button', { name: 'Tekrar yazdır' })).toBeDisabled();
  });

  it('kalemin altında giren, giriş saati ve kaçıncı sipariş yazar; eski sunucuda yalnız giren', async () => {
    const route = 'GET /pos-admin/tickets/by-sale/' + SALE_P;
    const entries = [
      { lineId: 'l1', byName: 'Can Demir', at: '2026-12-12T10:05:00Z', round: 1, deviceTime: false },
      { lineId: 'l2', byName: 'Ayşe Yılmaz', at: '2026-12-12T10:15:00Z', round: 2, deviceTime: true },
    ];
    const view = renderApp(`/panel/fisler?fis=${SALE_P}`, { ...signedIn, routes: posRoutes({ [route]: ticket({ entries }) }) });
    const table = await screen.findByRole('table', { name: 'Adisyon kalemleri' });
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(`Can Demir · ${fmtDateTime(entries[0].at)} · 1. sipariş`);
    expect(rows[2]).toHaveTextContent(`Ayşe Yılmaz · ${fmtDateTime(entries[1].at)} (Cihaz saati) · 2. sipariş`);
    view.unmount();

    renderApp(`/panel/fisler?fis=${SALE_P}`, { ...signedIn, routes: posRoutes() });
    const old = await screen.findByRole('table', { name: 'Adisyon kalemleri' });
    expect(old).toHaveTextContent('Can Demir');
    expect(old).not.toHaveTextContent('sipariş');
  });

  it.each(['fare', 'klavye'])('öndeki panel ödemesi %s ile tek kayıt gönderir', async (arac) => {
    const user = userEvent.setup();
    const path = `/pos-admin/tickets/${TICKET}/payments`;
    const { api } = renderApp(`/panel/fisler?fis=${SALE_P}`, {
      ...signedIn,
      routes: posRoutes({ [`POST ${path}`]: { ticket: ticket().ticket } }),
    });
    await user.click(await screen.findByRole('button', { name: 'Ödeme ekle' }));
    const drawer = await screen.findByRole('dialog', { name: 'Ödeme ekle' });
    const save = within(drawer).getByRole('button', { name: 'Ödemeyi kaydet' });
    await waitFor(() => expect(save).toBeEnabled());
    if (arac === 'fare') await user.click(save);
    else {
      save.focus();
      await user.keyboard('{Enter}');
    }
    await waitFor(() => expect(drawer).not.toBeInTheDocument());
    expect(api.find('POST', path).map(r => r.body)).toMatchObject([{ amount: 4000, paymentMethodId: 'pm1' }]);
  });

  it('ödeme ekle: yöntem ve kalan tutar önerilir; kasa kapanışı onaylıysa sunucunun mesajı gösterilir', async () => {
    const user = userEvent.setup();
    let locked = false;
    const { api } = renderApp(`/panel/fisler?fis=${SALE_P}`, {
      ...signedIn,
      routes: posRoutes({
        [`POST /pos-admin/tickets/${TICKET}/payments`]: () =>
          locked ? reply(409, { code: 'CLOSING_LOCKED', message: '2026-12-12 gününün kasa kapanışı onaylandı; bu adisyonda parasal düzeltme yapılamaz.' }) : { ticket: ticket().ticket },
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: /Fiş 57/ });
    await user.click(await within(dialog).findByRole('button', { name: 'Ödeme ekle' }));
    const drawer = await screen.findByRole('dialog', { name: 'Ödeme ekle' });
    const layer = (element: HTMLElement) => Number(getComputedStyle(element.closest('.MuiModal-root')!).zIndex);
    expect(layer(drawer)).toBeGreaterThan(layer(dialog));
    expect(within(drawer).getByLabelText(/Tutar/)).toHaveValue('40');
    // Cari ve diğer özel türler panelden alınmaz.
    await user.click(await within(drawer).findByLabelText(/Ödeme yöntemi/));
    expect(screen.queryByRole('option', { name: 'Cari' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: 'Kredi kartı' }));
    await user.clear(within(drawer).getByLabelText(/Tutar/));
    await user.type(within(drawer).getByLabelText(/Tutar/), '50');
    await user.click(within(drawer).getByRole('button', { name: 'Ödemeyi kaydet' }));
    expect(within(drawer).getByRole('alert')).toHaveTextContent('Tutar kalandan (₺40,00) fazla olamaz.');
    expect(api.find('POST', `/pos-admin/tickets/${TICKET}/payments`)).toHaveLength(0);

    locked = true;
    await user.clear(within(drawer).getByLabelText(/Tutar/));
    await user.type(within(drawer).getByLabelText(/Tutar/), '40');
    await user.type(within(drawer).getByLabelText(/Not/), 'Havale');
    await user.click(within(drawer).getByRole('button', { name: 'Ödemeyi kaydet' }));
    expect(await within(drawer).findByText(/kasa kapanışı onaylandı; bu adisyonda parasal düzeltme yapılamaz/)).toBeInTheDocument();
    expect(api.find('POST', `/pos-admin/tickets/${TICKET}/payments`)[0].body).toEqual({ paymentMethodId: 'pm2', amount: 4_000, note: 'Havale' });
  });

  it('kasa kapanışı onaylı günde düzeltme düğmeleri kapalı; kalem kaldırma sebep ister', async () => {
    const user = userEvent.setup();
    const { api, unmount } = renderApp(`/panel/fisler?fis=${SALE_P}`, {
      ...signedIn,
      routes: posRoutes({ [`GET /pos-admin/tickets/by-sale/${SALE_P}`]: ticket({ panel: { ...ticket().panel, closingLocked: true, closingApprovedByName: 'Ayşe Yılmaz' } }) }),
    });
    const section = await screen.findByRole('region', { name: 'Adisyon düzeltme' });
    expect(within(section).getByText(/Ayşe Yılmaz tarafından onaylandı/)).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Ödeme ekle' })).toBeDisabled();
    expect(within(section).queryByRole('button', { name: 'Nakit ödemesini sil' })).not.toBeInTheDocument();
    expect(api.find('GET', '/pos/payment-methods')).toHaveLength(0);
    unmount();

    const open = renderApp(`/panel/fisler?fis=${SALE_P}`, { ...signedIn, routes: posRoutes({ [`POST /pos-admin/tickets/${TICKET}/lines/l1/remove`]: { ticket: ticket().ticket } }) });
    const s2 = await screen.findByRole('region', { name: 'Adisyon düzeltme' });
    await user.click(within(s2).getByRole('button', { name: 'Latte kalemini kaldır' }));
    const confirm = await screen.findByRole('dialog', { name: 'Kalemi kaldır' });
    await user.click(within(confirm).getByRole('button', { name: 'Kaldır' }));
    expect(within(confirm).getByRole('alert')).toHaveTextContent('Sebep seçin.');
    await user.click(within(confirm).getByLabelText(/Sebep/));
    await user.click(await screen.findByRole('option', { name: 'Müşteri vazgeçti' }));
    await user.clear(within(confirm).getByLabelText(/Adet/));
    await user.type(within(confirm).getByLabelText(/Adet/), '1');
    await user.click(within(confirm).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(open.api.find('POST', `/pos-admin/tickets/${TICKET}/lines/l1/remove`)).toHaveLength(1));
    expect(open.api.find('POST', `/pos-admin/tickets/${TICKET}/lines/l1/remove`)[0].body).toEqual({ reason: 'Müşteri vazgeçti', reasonNote: null, quantity: 1 });
  });

  const deletedPayment = { id: 'old', kind: 'CASH', name: 'Nakit', status: 'VOIDED', source: 'PANEL', amount: 2_000 };
  const restorePath = `/pos-admin/tickets/${TICKET}/payments/old/restore`;
  const bySale = `GET /pos-admin/tickets/by-sale/${SALE_P}`;
  const restoreName = 'Nakit ödemesini geri al';
  const beforeRestore = { ...ticket().ticket, version: 7, payments: [...ticket().ticket.payments, deletedPayment] };

  const dollarCash = { ...deletedPayment, paymentMethodId: 'cash', foreign: { code: 'EUR', rate: 1.25, amount: 2000 },
    tendered: 2500, change: 500, tip: 0 };
  const prior = { ...beforeRestore, payments: [beforeRestore.payments[0], dollarCash] };
  const after = { ...prior, version: 8, paidTotal: 8000, remaining: 2000,
    payments: [prior.payments[0], { ...dollarCash, status: 'SUCCESS' }] };
  async function restoreReview(result: object) {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/fisler?fis=${SALE_P}`, { ...signedIn, routes: posRoutes({
      [bySale]: ticket({ ticket: prior, currency: 'USD' }), [`POST ${restorePath}`]: { ticket: result },
    }) });
    await user.click(await screen.findByRole('button', { name: restoreName }));
    const dialog = await screen.findByRole('dialog', { name: 'Silinen ödeme geri alınsın mı?' });
    return { api, dialog, confirm: () => user.click(within(dialog).getByRole('button', { name: 'Geri al' })) };
  }

  it('panel geri alma onayı alınan döviz ile karşılığını gösterir', async () => {
    const { dialog, confirm, api } = await restoreReview(after);
    expect(dialog).toHaveTextContent('€20,00');
    expect(dialog).toHaveTextContent('$25,00');
    expect(dialog).toHaveTextContent('Para üstü $5,00');
    await confirm();
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('POST', restorePath)).toHaveLength(1);
    expect(screen.queryByText(/Ödeme doğrulanamadı/)).toBeNull();
  });

  it.each([
    { payments: {} }, { payments: [null] }, { version: 7 }, { total: 10001 }, { paidTotal: 8001 }, { remaining: 0 }, { status: 'PAID' },
    { pendingTotal: 100 }, ...[{ tip: 100 }, { paymentMethodId: 'other' }, { tendered: 2600 }, { change: 400 },
      { foreign: { ...dollarCash.foreign, code: 'GBP' } }, { foreign: { ...dollarCash.foreign, rate: 1.26 } },
      { foreign: { ...dollarCash.foreign, amount: 2001 } }].map(patch => ({
        payments: [after.payments[0], { ...after.payments[1], ...patch }],
      })),
  ])('panel geri alma tutarsız yanıtı başarı saymaz %#', async patch => {
    const { api, confirm } = await restoreReview({ ...after, ...patch });
    await confirm();
    await waitFor(() => expect(api.find('GET', bySale.slice(4)).length).toBeGreaterThan(1));
    expect(screen.getByText(/Ödeme doğrulanamadı/)).toBeInTheDocument();
    expect(api.find('POST', restorePath)).toHaveLength(1);
  });

  it('silinen ödeme önce onay ister, çift tıklamada tek kayıt geri gelir ve fiş yenilenir', async () => {
    let current = beforeRestore;
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/fisler?fis=${SALE_P}`, { ...signedIn, routes: posRoutes({
      [bySale]: () => ticket({ ticket: current }),
      [`POST ${restorePath}`]: () => {
        current = { ...beforeRestore, version: 8, paidTotal: 8_000, remaining: 2_000,
          payments: [...ticket().ticket.payments, { ...deletedPayment, status: 'SUCCESS' }] };
        return { ticket: current };
      },
    }) });
    await user.click(await screen.findByRole('button', { name: restoreName }));
    const dialog = await screen.findByRole('dialog', { name: 'Silinen ödeme geri alınsın mı?' });
    expect(dialog).toHaveTextContent('tekrar para alınmayacak');
    expect(api.find('POST', restorePath)).toHaveLength(0);
    await user.dblClick(within(dialog).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(screen.queryByText('Silinen ödeme geri alınsın mı?')).not.toBeInTheDocument());
    expect(api.find('POST', restorePath)).toHaveLength(1);
    expect(api.find('POST', restorePath)[0].body).toEqual({ expectedVersion: 7 });
    expect(api.find('GET', bySale.slice(4)).length).toBeGreaterThan(1);
    expect(screen.queryByRole('button', { name: restoreName })).not.toBeInTheDocument();
  });

  it('ürünler değişmişse geri alma hatasını gösterir ve eski onayı kapatır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/fisler?fis=${SALE_P}`, { ...signedIn, routes: posRoutes({
      [bySale]: ticket({ ticket: beforeRestore }),
      [`POST ${restorePath}`]: () => reply(409, { code: 'POS_PAYMENT_LINES_CHANGED', message: 'Ödeme kalemleri değişmiş.' }),
    }) });
    await user.click(await screen.findByRole('button', { name: restoreName }));
    const dialog = await screen.findByRole('dialog', { name: 'Silinen ödeme geri alınsın mı?' });
    await user.click(within(dialog).getByRole('button', { name: 'Geri al' }));
    await screen.findByText(/Ödeme kalemleri değişmiş/);
    expect(screen.queryByText('Silinen ödeme geri alınsın mı?')).not.toBeInTheDocument();
    expect(api.find('POST', restorePath)).toHaveLength(1);
  });

  it.each([
    { panel: { ...ticket().panel, closingLocked: true } },
    { panel: { ...ticket().panel, can: { ...ticket().panel.can, addPayment: false } } },
    { panel: { ...ticket().panel, can: { ...ticket().panel.can, voidPayment: false } } },
    { ticket: { ...beforeRestore, status: 'PAID' } },
    { ticket: { ...beforeRestore, pendingTotal: 500 } },
    { ticket: { ...beforeRestore, payments: [{ ...deletedPayment, amount: 4_001 }] } },
    { ticket: { ...beforeRestore, payments: [{ ...deletedPayment, source: 'TERMINAL' }] } },
    { ticket: { ...beforeRestore, payments: [{ ...deletedPayment, refundedAmount: 1 }] } },
  ])('uygun olmayan ödemeye geri al göstermez (%#)', async (over) => {
    renderApp(`/panel/fisler?fis=${SALE_P}`, { ...signedIn, routes: posRoutes({
      [bySale]: ticket({ ticket: beforeRestore, ...over }),
    }) });
    await screen.findByText('Satış ekranı adisyonu #57');
    expect(screen.queryByRole('button', { name: restoreName })).not.toBeInTheDocument();
  });

  it('sürüm koruması eski geri alma onayını yenilenmiş fişe taşımaz', async () => {
    const user = userEvent.setup();
    let current = beforeRestore;
    const { api } = renderApp(`/panel/fisler?fis=${SALE_P}`, { ...signedIn, routes: posRoutes({
      [bySale]: () => ticket({ ticket: current }),
      [`POST ${restorePath}`]: () => {
        current = { ...beforeRestore, version: 9 };
        return reply(409, { code: 'TICKET_VERSION', message: 'Adisyon değişti.', ticket: current });
      },
    }) });
    await user.click(await screen.findByRole('button', { name: restoreName }));
    const dialog = await screen.findByRole('dialog', { name: 'Silinen ödeme geri alınsın mı?' });
    await user.click(within(dialog).getByRole('button', { name: 'Geri al' }));
    expect(await screen.findByText(/Fişi yeniden kontrol edin/)).toBeVisible();
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('GET', bySale.slice(4)).length).toBeGreaterThan(1);
    expect(api.find('POST', restorePath)).toHaveLength(1);
    expect(api.find('POST', restorePath)[0].body).toEqual({ expectedVersion: 7 });
  });

  it('sürüm koruması eski silme onayını kapatır, fişi yeniler ve ikinci kez göndermez', async () => {
    const user = userEvent.setup();
    const path = `/pos-admin/tickets/${TICKET}/payments/p1/void`;
    const { api } = renderApp(`/panel/fisler?fis=${SALE_P}`, { ...signedIn, routes: posRoutes({
      [`POST ${path}`]: () => reply(409, { code: 'TICKET_VERSION', message: 'Adisyon değişti.' }),
    }) });
    await user.click(await screen.findByRole('button', { name: 'Nakit ödemesini sil' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödemeyi sil' });
    await user.click(within(dialog).getByLabelText(/Sebep/));
    await user.click(await screen.findByRole('option', { name: 'Yanlış tutar' }));
    await user.click(within(dialog).getByRole('button', { name: 'Sil' }));
    expect(await screen.findByText(/Fişi yeniden kontrol edin/)).toBeVisible();
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('GET', bySale.slice(4)).length).toBeGreaterThan(1);
    expect(api.find('POST', path)).toHaveLength(1);
    expect(api.find('POST', path)[0].body).toMatchObject({ expectedVersion: 5 });
  });

  it('ödeme silmek onay isterse onay penceresi açılır; aynı silme başka yetkilinin PIN\'iyle yeniden gider', async () => {
    const user = userEvent.setup();
    const path = `/pos-admin/tickets/${TICKET}/payments/p1/void`;
    let sent = 0;
    const { api } = renderApp(`/panel/fisler?fis=${SALE_P}`, {
      ...signedIn,
      routes: posRoutes({
        [`POST ${path}`]: () => sent++
          ? { ticket: ticket().ticket }
          : reply(403, { code: 'POS_APPROVAL_REQUIRED', message: 'Ödeme silme için yönetici onayı gerekli.', approvalRequired: true, action: 'PAYMENT_DELETE', actionLabel: 'Ödeme silme', amount: 6_000, reasons: ['RULE'], details: ['Alınmış ödemeyi silmek iade gibidir: 50,00 ₺ ve üstü onay ister.'], approvers: [{ membershipId: 'm2', name: 'Banu Yönetici' }] }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Nakit ödemesini sil' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödemeyi sil' });
    await user.click(within(dialog).getByLabelText(/Sebep/));
    await user.click(await screen.findByRole('option', { name: 'Yanlış tutar' }));
    await user.click(within(dialog).getByRole('button', { name: 'Sil' }));
    const ask = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
    expect(ask).toHaveTextContent('50,00 ₺ ve üstü onay ister');
    for (const n of '9753') await user.click(within(ask).getByRole('button', { name: n }));
    await user.click(within(ask).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(2));
    expect(api.find('POST', path)[1].body).toEqual({ expectedVersion: 5, reason: 'Yanlış tutar', reasonNote: null, approval: { membershipId: 'm2', pin: '9753' } });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ödemeyi sil' })).not.toBeInTheDocument());
  });

  it('ödeme iadesi onay isterse onay penceresi açılır; vazgeçince iade penceresi durur, onayla aynı iade yeniden gider', async () => {
    const user = userEvent.setup();
    const path = `/pos-admin/tickets/${TICKET}/payments/p1/return`;
    const data = ticket();
    let sent = 0;
    const { api } = renderApp(`/panel/fisler?fis=${SALE_P}`, {
      ...signedIn,
      routes: posRoutes({
        ['GET /pos-admin/tickets/by-sale/' + SALE_P]: ticket({
          ticket: { ...data.ticket, payments: [{ ...data.ticket.payments[0], returnable: true }] },
          panel: { ...data.panel, can: { ...data.panel.can, returnPayment: true } },
        }),
        [`POST ${path}`]: () => sent++ > 1
          ? { ticket: data.ticket }
          : reply(403, { code: 'POS_APPROVAL_REQUIRED', message: 'İade için yönetici onayı gerekli.', approvalRequired: true, action: 'REFUND', actionLabel: 'İade', amount: 6_000, reasons: ['RULE'], details: ['İşletme kuralı: 50,00 ₺ ve üstü onay ister.'], approvers: [{ membershipId: 'm2', name: 'Banu Yönetici' }] }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Nakit ödemesini iade et' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödemeyi iade et' });
    await user.click(within(dialog).getByLabelText(/Sebep/));
    await user.click(await screen.findByRole('option', { name: 'Hatalı tahsilat' }));
    await user.click(within(dialog).getByRole('button', { name: 'İade et' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Yönetici onayı' })).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Ödemeyi iade et' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'İade et' }));
    const ask = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
    expect(ask).toHaveTextContent('50,00 ₺ ve üstü onay ister');
    for (const n of '9753') await user.click(within(ask).getByRole('button', { name: n }));
    await user.click(within(ask).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(3));
    expect(api.find('POST', path)[2].body).toEqual({ expectedVersion: 5, reason: 'Hatalı tahsilat', reasonNote: null, approval: { membershipId: 'm2', pin: '9753' } });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ödemeyi iade et' })).not.toBeInTheDocument());
  });

  it('listede açık POS adisyonunun kısmi ödemesi "toplamdan farklı" sayılmaz', async () => {
    renderApp('/panel/fisler', {
      ...signedIn,
      routes: routes(ownerAccess(), { 'GET /sales': salesList([row({ id: SALE_P, externalId: 'POS-57', receiptNo: '57', status: 'OPEN', total: 10_000, paidTotal: 6_000 }), row({ id: SALE_3, receiptNo: '1044', total: 30_000, paidTotal: 29_000 })]) }),
    });
    const open = (await screen.findByRole('button', { name: 'Fiş 57 ayrıntısı' })).closest('tr')!;
    expect(open).not.toHaveTextContent('toplamdan farklı');
    expect(screen.getByRole('button', { name: 'Fiş 1044 ayrıntısı' }).closest('tr')).toHaveTextContent('toplamdan farklı');
  });

  it('satış ekranından gelmeyen fişte düzeltme bölümü yok', async () => {
    renderApp(`/panel/fisler?fis=${SALE_2}`, { ...signedIn, routes: routes(ownerAccess(), { [`GET /sales/${SALE_2}`]: detail() }) });
    await screen.findByRole('dialog', { name: /Fiş 1043/ });
    expect(screen.queryByRole('region', { name: 'Adisyon düzeltme' })).not.toBeInTheDocument();
  });
});

describe('fişlerde kayıtlı para birimi', () => {
  const WEEK = '/panel/fisler?bas=2026-12-07&bit=2026-12-13';
  const MODA = '66666666-6666-4666-8666-666666666666';
  const inCurrency = (currency: string, rows = salesList().rows): SalesList => ({ ...salesList(rows.map((r) => ({ ...r, currency }))), currency, currencies: [currency] });
  /** Bir fiş lira, bir fiş avro, bir fiş de tanınmayan bir kodla kayıtlı. */
  const mixedList = (): SalesList => ({
    ...salesList([row({ currency: 'TRY' }), row({ id: SALE_2, receiptNo: '1043', currency: 'EUR', total: 12_000, paidTotal: 12_000 }), row({ id: SALE_3, receiptNo: '1044', currency: 'E1R', total: 30_000, paidTotal: 30_000 })]),
    sums: { total: null, discountTotal: null, guests: 5 }, currency: null, currencies: ['E1R', 'EUR', 'TRY'],
  });
  const setting = (currency: string) => ({ 'GET /businesses': [{ ...business, currency }] });
  const footer = () => screen.getByRole('row', { name: /^Toplam \(/ });
  const receiptRow = (no: string) => screen.getByRole('button', { name: `Fiş ${no} ayrıntısı` }).closest('tr')!;
  const exportButtons = () => screen.getAllByRole('button', { name: /^(CSV|Excel|Seçilenleri|Sayfadaki kapalı)/ });

  beforeEach(() => vi.mocked(saveBlob).mockClear());

  it.each([
    ['TRY', 'EUR', '₺', '€'],
    ['EUR', 'TRY', '€', '₺'],
  ])('%s ile kaydedilen fişler, işletme ayarı %s olduktan sonra da kendi biriminde kalır', async (stored, now, symbol, other) => {
    renderApp(`${WEEK}&fis=${SALE_2}`, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        ...setting(now),
        'GET /sales': inCurrency(stored),
        [`GET /sales/${SALE_2}`]: detail({ currency: stored, status: 'COMPLETED', cancelledAt: null, cancelledAfterClose: false, flags: [], paidTotal: 11_000, discountTotal: 1_000, payments: [{ method: 'CARD', label: 'Kart', amount: 11_000 }] }),
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: /Fiş 1043/ });
    // Toplam, ödenen, KDV, kalem birim fiyatı, ödeme ve fark cümlesi aynı birimde.
    for (const amount of ['120,00', '110,00', '10,91', '45,00']) expect(dialog).toHaveTextContent(symbol + amount);
    expect(dialog).toHaveTextContent(`Ödenen tutar fiş toplamından ${symbol}10,00 eksik.`);
    expect(dialog).not.toHaveTextContent(other);

    const table = screen.getByRole('table', { name: 'Fişler', hidden: true });
    expect(table).toHaveTextContent(`${symbol}450,00`);
    expect(table).toHaveTextContent(`${symbol}870,00`);
    expect(table).not.toHaveTextContent(other);
  });

  it('karma listede her fiş kendi biriminde kalır; ortak toplam ve dosya alma kapanır', async () => {
    const { api } = renderApp(WEEK, { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales': mixedList() }) });
    const table = await screen.findByRole('table', { name: 'Fişler' });
    expect(receiptRow('1042')).toHaveTextContent('₺450,00');
    expect(receiptRow('1043')).toHaveTextContent('€120,00');
    expect(receiptRow('1044')).toHaveTextContent('300,00 E1R');

    expect(footer()).toHaveTextContent(/^Toplam \(3 fiş\)5––$/);
    expect(screen.getByText(/Birden çok para birimi\. Toplam hesaplanmadı\./)).toHaveTextContent('(EUR, TRY)');
    expect(screen.queryByText(/iptal ve iade fişlerinin tutarını da içerir/)).not.toBeInTheDocument();
    expect(exportButtons().length).toBeGreaterThanOrEqual(5);
    for (const button of exportButtons()) expect(button).toBeDisabled();
    expect(within(table).queryByRole('checkbox', { name: 'Fiş 1042 seç' })).not.toBeInTheDocument();
    expect(api.calls.filter((c) => /export|e-adisyon/.test(c.path))).toHaveLength(0);
  });

  it('tek para biriminde dosya kaydedilir', async () => {
    renderApp(WEEK, { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales': inCurrency('EUR'), 'GET /sales/receipts/export': 'dosya' }) });
    await userEvent.click(await screen.findByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.anything(), 'fisler.csv'));
    expect(footer()).toHaveTextContent('€870,00');
  });

  it.each([
    ['CSV', 'GET /sales/receipts/export'],
    ['Excel', 'GET /sales/receipts/export'],
    ['Sayfadaki kapalı adisyonların hepsi (2)', 'POST /sales/receipts/e-adisyon'],
  ])('%s hazırlanırken ikinci para birimi gelirse dosya kaydedilmez, eski toplam kalkar', async (name, route) => {
    const { api } = renderApp(WEEK, { ...signedIn, routes: routes(ownerAccess(), { 'GET /sales': inCurrency('EUR'), [route]: mixedCurrency('EUR', 'TRY') }) });
    const button = await screen.findByRole('button', { name });
    expect(footer()).toHaveTextContent('€870,00');
    await userEvent.click(button);

    expect(await screen.findByText(/Birden çok para birimi\. Toplam hesaplanmadı\./)).toHaveTextContent('(EUR, TRY)');
    expect(saveBlob).not.toHaveBeenCalled();
    expect(api.calls.filter((c) => /export|e-adisyon/.test(c.path))).toHaveLength(1);
    expect(footer()).not.toHaveTextContent('€');
    // Tek tek fişler geçerli; yalnız ortak toplam ve dosyalar kapanır.
    expect(receiptRow('1042')).toHaveTextContent('€450,00');
    for (const b of exportButtons()) expect(b).toBeDisabled();
  });

  it('avro şubeden lira şubeye geçince tutarlar yeni birimle etiketlenmez; yoldaki eski dosya kaydedilmez', async () => {
    const lira = gate(inCurrency('TRY', [row({ id: SALE_3, receiptNo: '2001', branchId: MODA, branchName: 'Moda' })]));
    const file = gate('dosya');
    const { api } = renderApp(`${WEEK}&sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        'GET /branches': [branch, { ...branch, id: MODA, name: 'Moda' }],
        'GET /sales': (req: FakeRequest) => (req.query.get('branchId') === MODA ? lira.route() : inCurrency('EUR')),
        'GET /sales/receipts/export': file.route,
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(api.find('GET', '/sales/receipts/export')).toHaveLength(1));
    await pick('Şube', 'Moda');
    await waitFor(() => expect(lastQuery(api, '/sales').get('branchId')).toBe(MODA));

    // Yeni yanıt gelene kadar eski avro tutarlara lira işareti konmaz, dosya istenemez.
    expect(screen.queryByText(/₺/)).not.toBeInTheDocument();
    for (const button of screen.queryAllByRole('button', { name: /^(CSV|Excel)$/ })) expect(button).toBeDisabled();
    file.open();
    lira.open();
    await screen.findByRole('button', { name: 'Fiş 2001 ayrıntısı' });
    expect(receiptRow('2001')).toHaveTextContent('₺450,00');
    expect(footer()).toHaveTextContent('₺870,00');
    expect(screen.queryByText(/€/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV' })).toBeEnabled();
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it('avro satış ekranı fişinde ek tutarlar, adisyon düzeltme, ödeme formu ve ürün değiştirme avro kalır', async () => {
    const TICKET = '99999999-9999-4999-8999-999999999999';
    const line = { id: 'l1', name: 'Latte', quantity: 2, unitPrice: 4_500, total: 9_000 };
    const { api } = renderApp(`${WEEK}&fis=${SALE_2}`, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        ...setting('TRY'),
        'GET /sales': inCurrency('EUR'),
        [`GET /sales/${SALE_2}`]: detail({ currency: 'EUR', sourceKind: 'POS', status: 'OPEN', cancelledAt: null, cancelledAfterClose: false, flags: [], tipTotal: 1_500, serviceCharge: 700, treatTotal: 3_300 }),
        [`GET /pos-admin/tickets/by-sale/${SALE_2}`]: {
          ticket: { id: TICKET, number: 43, status: 'OPEN', total: 12_000, paidTotal: 5_000, remaining: 7_000, tipTotal: 1_500, lines: [line], payments: [{ id: 'p1', kind: 'CASH', name: 'Nakit', amount: 5_000, tip: 1_500, status: 'SUCCESS' }] },
          refunds: [{ id: 'r1', amount: 2_000, createdAt: '2026-12-12T10:20:00Z' }],
          paymentMethods: [{ id: 'm1', name: 'Nakit', kind: 'CASH' }],
          panel: { closingLocked: false, editWindowDays: 14, editable: true, restorable: [], can: { addPayment: true, close: true, removeLine: true, reopen: true, voidPayment: true, changeProduct: true } },
        },
        [`GET /pos-admin/tickets/${TICKET}/lines/l1/products`]: { items: [{ menuItemId: 'ayran', name: 'Ayran', unitPrice: 2_500, needsSelection: false }], current: { unitPrice: 4_500, quantity: 2 } },
        [`POST /pos-admin/tickets/${TICKET}/lines/l1/change-product/preview`]: {
          lineId: 'l1', quantity: 2, keepPrice: false, from: { menuItemId: 'latte', name: 'Latte', unitPrice: 4_500, amount: 9_000 }, to: { menuItemId: 'ayran', name: 'Ayran', unitPrice: 2_500, listUnitPrice: 2_500, amount: 5_000 },
          lineDiff: -4_000, ticket: { status: 'OPEN', totalBefore: 12_000, totalAfter: 8_000, diff: -4_000, paid: 5_000, pending: 0, balanceAfter: 3_000, outcome: 'STAYS_OPEN' }, stock: { saleDeduction: false, fromRecipe: false, toRecipe: false }, needsIncrease: false, allowed: true,
        },
        [`POST /pos-admin/tickets/${TICKET}/payments`]: {},
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: /Fiş 1043/ });
    const actions = await within(dialog).findByRole('region', { name: 'Adisyon düzeltme' });
    for (const amount of ['€120,00', '€50,00', '€90,00', '€20,00', 'Kalan €70,00 ödenmeden adisyon kapatılamaz.', '€15,00 bahşiş']) expect(actions).toHaveTextContent(amount);
    for (const amount of ['€7,00', '€15,00 (toplama girmez)', '€33,00']) expect(dialog).toHaveTextContent(amount);

    await userEvent.click(within(actions).getByRole('button', { name: /ürününü değiştir|Ürünü değiştir/ }));
    const change = await screen.findByRole('dialog', { name: 'Ürünü değiştir' });
    expect(change).toHaveTextContent('Latte · 2 adet · €90,00');
    await userEvent.click(await within(change).findByRole('button', { name: /Ayran.*€25,00/ }));
    expect(await within(change).findByText('€120,00 → €80,00')).toBeInTheDocument();
    expect(change).toHaveTextContent('−€40,00');
    expect(change).toHaveTextContent('değişimden sonra kalan €30,00');
    expect(change).not.toHaveTextContent('₺');
    await userEvent.click(within(change).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(change).not.toBeInTheDocument());

    await userEvent.click(within(actions).getByRole('button', { name: 'Ödeme ekle' }));
    const form = await screen.findByRole('dialog', { name: 'Ödeme ekle' });
    const amount = within(form).getByRole('textbox', { name: /^Tutar \(EUR\)/ });
    await userEvent.clear(amount);
    await userEvent.type(amount, '70,01');
    await userEvent.click(within(form).getByRole('button', { name: 'Ödemeyi kaydet' }));
    expect(within(form).getByText('Tutar kalandan (€70,00) fazla olamaz.')).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'POST' && c.path.endsWith('/payments'))).toBe(false);
    expect(form).not.toHaveTextContent(/₺|TL/);
    expect(dialog).not.toHaveTextContent('₺');
  });

  it.each([
    ['EUR', '₺', '€'],
    ['TRY', '€', '₺'],
    [undefined, 'yok', ''],
  ])('iade fişinden açılan adisyon asıl satışın biriminde; alan yoksa işaret konmaz (%s)', async (original, other, symbol) => {
    // İade fişinin kendi birimi asıl satıştan farklı kaydedilmiş olabilir.
    const refund = original === 'EUR' ? 'TRY' : 'EUR';
    const own = refund === 'EUR' ? '€' : '₺';
    renderApp(`${WEEK}&fis=${SALE_2}`, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        ...setting(refund),
        [`GET /sales/${SALE_2}`]: detail({ currency: refund, type: 'RETURN', sourceKind: 'POS', status: 'COMPLETED', cancelledAt: null, cancelledAfterClose: false, flags: [] }),
        [`GET /pos-admin/tickets/by-sale/${SALE_2}`]: {
          ...(original && { currency: original }),
          ticket: { id: 'a1', number: 43, status: 'OPEN', total: 61_000, paidTotal: 25_000, remaining: 36_000, tipTotal: 1_500, refundedTotal: 2_000, lines: [{ id: 'l1', name: 'Latte', quantity: 2, unitPrice: 4_600, total: 9_200 }], payments: [{ id: 'p1', kind: 'CASH', name: 'Nakit', amount: 25_000, tip: 1_500, status: 'SUCCESS' }] },
          events: [{ id: 'e1', at: '2026-12-12T10:20:00Z', type: 'PAY', label: 'Ödeme alındı', actorName: 'Can Demir', terminalName: null, amount: 25_000, panel: false, payload: null }],
          refunds: [{ id: 'r1', amount: 2_000, createdAt: '2026-12-12T10:20:00Z' }],
          paymentMethods: [{ id: 'm1', name: 'Nakit', kind: 'CASH' }],
          panel: { closingLocked: false, editWindowDays: 14, editable: true, restorable: [], can: { addPayment: true, close: true, removeLine: true, reopen: true, voidPayment: true } },
        },
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: /Fiş 1043/ });
    const actions = await within(dialog).findByRole('region', { name: 'Adisyon düzeltme' });
    for (const amount of ['610,00', '250,00', '360,00', '92,00', '20,00', '15,00']) expect(actions).toHaveTextContent(symbol + amount);
    expect(actions).toHaveTextContent(`Kalan ${symbol}360,00 ödenmeden adisyon kapatılamaz.`);
    expect(actions).not.toHaveTextContent(other);
    if (!original) expect(actions.textContent).not.toMatch(/[₺€]|TL|TRY|EUR/);
    // Fişin kendi tutarı iadenin kayıtlı biriminde kalır.
    expect(dialog).toHaveTextContent(`${own}120,00`);

    await userEvent.click(within(actions).getByRole('button', { name: 'Ödeme ekle' }));
    const form = await screen.findByRole('dialog', { name: 'Ödeme ekle' });
    const label = { EUR: /^Tutar \(EUR\)/, TRY: /^Tutar \(TL\)/ }[original ?? ''] ?? /^Tutar(?! \()/;
    expect(within(form).getByRole('textbox', { name: label })).toBeInTheDocument();
    expect(form).toHaveTextContent(`${symbol}360,00`);
    if (!original) expect(form.textContent).not.toMatch(/[₺€]|TL|TRY|EUR/);
  });

  it('normal satış fişinde eski sunucu birim göndermezse satışın kendi birimi kullanılır', async () => {
    renderApp(`${WEEK}&fis=${SALE_2}`, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        ...setting('TRY'),
        [`GET /sales/${SALE_2}`]: detail({ currency: 'EUR', sourceKind: 'POS', status: 'OPEN', cancelledAt: null, cancelledAfterClose: false, flags: [] }),
        [`GET /pos-admin/tickets/by-sale/${SALE_2}`]: { ticket: { id: 'a1', number: 43, status: 'OPEN', total: 61_000, paidTotal: 0, remaining: 61_000, lines: [], payments: [] } },
      }),
    });
    const actions = await screen.findByRole('region', { name: 'Adisyon düzeltme' });
    expect(actions).toHaveTextContent('€610,00');
    expect(actions).not.toHaveTextContent('₺');
  });

  it.each([
    ['EUR', '€', { total: 111_000, discountTotal: 2_000, guests: 9 }],
    ['TRY', '₺', { total: 111_000, discountTotal: 2_000, guests: 9 }],
    ['karma', '', { total: null, discountTotal: null, guests: 9 }],
    [undefined, '₺', { total: 111_000, discountTotal: 2_000, guests: 9 }],
  ])('dosya karma dönünce boşalan alt toplam, süzgeç değişince yeni liste gelene kadar geri gelmez (%s)', async (next, symbol, sums) => {
    const first = inCurrency('EUR');
    first.sums.guests = 5;
    const late = gate({ ...salesList(), sums, ...(next === 'karma' ? { currency: null, currencies: ['EUR', 'TRY'] } : next && { currency: next, currencies: [next] }) });
    const { api } = renderApp(WEEK, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        'GET /sales': (req: FakeRequest) => (req.query.get('type') || req.query.get('kind') || req.query.get('status') || req.query.get('method') ? late.route() : first),
        'GET /sales/receipts/export': mixedCurrency('EUR', 'TRY'),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'CSV' }));
    expect(await screen.findByText(/Birden çok para birimi\. Toplam hesaplanmadı\./)).toBeInTheDocument();
    expect(footer()).toHaveTextContent(/––$/);

    const before = api.find('GET', '/sales').length;
    await pick('Ödeme tipi', 'Nakit');
    await waitFor(() => expect(api.find('GET', '/sales').length).toBeGreaterThan(before));
    // Eski satırlar soluk durur; eski alt toplam ve misafir sayısı geri yazılmaz.
    expect(receiptRow('1042')).toHaveTextContent('€450,00');
    expect(footer()).toHaveTextContent(/^Toplam \(3 fiş\)–––$/);
    expect(screen.queryByText(/iptal ve iade fişlerinin tutarını da içerir/)).not.toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: /^(CSV|Excel)$/ })) expect(button).toBeDisabled();

    late.open();
    await waitFor(() => expect(footer()).toHaveTextContent(next === 'karma' ? /^Toplam \(3 fiş\)9––$/ : `9${symbol}1.110,00${symbol}20,00`));
    if (next === 'karma') expect(screen.getByRole('button', { name: 'CSV' })).toBeDisabled();
    else {
      expect(screen.getByRole('button', { name: 'CSV' })).toBeEnabled();
      expect(screen.queryByText(/Birden çok para birimi/)).not.toBeInTheDocument();
    }
  });

  it('iade fişinde birim bilinmiyorsa geçersiz tutar uyarısı da birim adı vermez', async () => {
    const { api } = renderApp(`${WEEK}&fis=${SALE_2}`, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        [`GET /sales/${SALE_2}`]: detail({ currency: 'EUR', type: 'RETURN', sourceKind: 'POS', status: 'COMPLETED', cancelledAt: null, cancelledAfterClose: false, flags: [] }),
        [`GET /pos-admin/tickets/by-sale/${SALE_2}`]: {
          ticket: { id: 'a1', number: 43, status: 'OPEN', total: 61_000, paidTotal: 25_000, remaining: 36_000, lines: [], payments: [] },
          paymentMethods: [{ id: 'm1', name: 'Nakit', kind: 'CASH' }],
          panel: { closingLocked: false, editWindowDays: 14, editable: true, restorable: [], can: { addPayment: true, close: true, removeLine: true, reopen: true, voidPayment: true } },
        },
      }),
    });
    const actions = await screen.findByRole('region', { name: 'Adisyon düzeltme' });
    await userEvent.click(within(actions).getByRole('button', { name: 'Ödeme ekle' }));
    const form = await screen.findByRole('dialog', { name: 'Ödeme ekle' });
    const amount = within(form).getByRole('textbox', { name: /^Tutar/ });
    await userEvent.clear(amount);
    await userEvent.type(amount, 'abc');
    await userEvent.click(within(form).getByRole('button', { name: 'Ödemeyi kaydet' }));
    const alert = await within(form).findByRole('alert');
    expect(api.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/payments'))).toHaveLength(0);
    expect(alert).toHaveTextContent('Geçerli bir tutar yazın');
    expect(alert.textContent).not.toMatch(/[₺€]|TL|TRY|EUR/);
  });

  it('dosya karma dönünce boşalan alt toplam, başka süzgeçten geri dönülünce de yeni liste gelene kadar yazılmaz', async () => {
    const again = gate({ ...salesList(), sums: { total: null, discountTotal: null, guests: 9 }, currency: null, currencies: ['EUR', 'TRY'] });
    let conflict = false;
    const { api } = renderApp(WEEK, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        'GET /sales': (req: FakeRequest) => (req.query.get('method') ? inCurrency('EUR', [row({ id: SALE_3, receiptNo: '2001' })]) : conflict ? again.route() : inCurrency('EUR')),
        'GET /sales/receipts/export': mixedCurrency('EUR', 'TRY'),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'CSV' }));
    expect(await screen.findByText(/Birden çok para birimi\. Toplam hesaplanmadı\./)).toBeInTheDocument();
    expect(footer()).toHaveTextContent(/––$/);
    conflict = true;

    await pick('Ödeme tipi', 'Nakit');
    expect(await screen.findByRole('button', { name: 'Fiş 2001 ayrıntısı' })).toBeInTheDocument();
    const before = api.find('GET', '/sales').length;
    await pick('Ödeme tipi', 'Bütün ödeme tipleri');
    await waitFor(() => expect(api.find('GET', '/sales').length).toBeGreaterThan(before));
    expect(receiptRow('1042')).toHaveTextContent('€450,00');
    expect(footer()).toHaveTextContent(/––$/);
    again.open();
    await waitFor(() => expect(footer()).toHaveTextContent(/^Toplam \(3 fiş\)9––$/));
  });

  const alertsIn = (list: ReturnType<typeof alerts>, codes: string[]) => ({
    ...list, rows: list.rows.map((r, i) => ({ ...r, currency: codes[i % codes.length] })), currency: codes.length === 1 ? codes[0] : null, currencies: codes,
  });

  it('şüpheli işlemlerde karma kapsam: eski özet kalkar, fişler kendi biriminde kalır', async () => {
    renderApp(`${WEEK}&sekme=supheli&sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        'GET /branches': [branch, { ...branch, id: MODA, name: 'Moda' }],
        'GET /sales-alerts': (req: FakeRequest) => alertsIn(alerts(), req.query.get('branchId') ? ['EUR'] : ['TRY', 'EUR']),
        'GET /sales-alerts/summary': (req: FakeRequest) => (req.query.get('branchId') ? { ...summary(), currency: 'EUR', currencies: ['EUR'] } : mixedCurrency('EUR', 'TRY')),
      }),
    });
    expect(await screen.findByRole('region', { name: 'Kapandıktan sonra iptal' })).toHaveTextContent('€120,00');
    await waitFor(() => expect(screen.getByRole('button', { name: 'CSV indir' })).toBeEnabled());

    await pick('Şube', 'Bütün şubeler');
    expect(await screen.findByText(/Birden çok para birimi\. Toplam hesaplanmadı\./)).toHaveTextContent('(EUR, TRY)');
    expect(screen.queryByRole('region', { name: 'Kapandıktan sonra iptal' })).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Şubeye göre' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV indir' })).toBeDisabled();
    const rows = within(await screen.findByRole('table', { name: 'Şüpheli işlemler' })).getAllByRole('row');
    await waitFor(() => expect(rows[1]).toHaveTextContent('₺120,00'));
    expect(rows[2]).toHaveTextContent('€300,00');
  });

  it.each([
    ['supheli', 'CSV indir', 'Kapandıktan sonra iptal', '€120,00'],
    ['indirim', 'Personele göre indirim: CSV indir', 'Toplam indirim', '€600,00'],
  ])('%s sekmesinde dosya alınırken ikinci para birimi gelirse özet kalkar, dosya kaydedilmez', async (tab, name, tile, amount) => {
    renderApp(`${WEEK}&sekme=${tab}`, {
      ...signedIn,
      routes: routes(ownerAccess(), {
        ...setting('TRY'),
        'GET /sales-alerts': alertsIn(alerts(), ['EUR']),
        'GET /sales-alerts/summary': { ...summary(), currency: 'EUR', currencies: ['EUR'] },
        'GET /sales-alerts/discounts': { ...discounts(), currency: 'EUR', currencies: ['EUR'] },
        'GET /sales-alerts/export': mixedCurrency('EUR', 'TRY'),
      }),
    });
    expect(await screen.findByRole('region', { name: tile })).toHaveTextContent(amount);
    expect(screen.queryByText(/₺/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name }));
    expect(await screen.findByText(/Birden çok para birimi\. Toplam hesaplanmadı\./)).toHaveTextContent('(EUR, TRY)');
    expect(saveBlob).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: tile })).not.toBeInTheDocument();
    for (const button of screen.queryAllByRole('button', { name })) expect(button).toBeDisabled();
  });
});
