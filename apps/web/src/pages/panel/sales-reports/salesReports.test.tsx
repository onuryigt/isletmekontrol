import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { saveBlob } from '../../../lib/download';
import { cellText, type CatalogEntry, datePresets, dayRuleText, fmtMinutes, reportQs, type SalesReport, sortRows } from '../../../lib/salesReports';
import { ACCOUNT_ID, branch, BRANCH_ID, business, BUSINESS_ID, type FakeRequest, gate, mixedCurrency, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { navFor } from '../PanelLayout';

vi.mock('../../../lib/download', () => ({ saveBlob: vi.fn() }));

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const GROUP_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const SALE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';

const catalog: CatalogEntry[] = [
  { slug: 'ledger', title: 'Gün defteri', group: 'Günlük hesap', description: 'Gün gün ciro, KDV ayrımı, indirim, ikram, iptal ve silinen tutarlar.', filters: ['range'] },
  { slug: 'ledger-day', title: 'Günün hesabı', group: 'Günlük hesap', description: 'Tek günün dökümü.', filters: ['day'], hidden: true },
  { slug: 'items', title: 'Kalem dökümü', group: 'Adisyon ve ödeme', description: 'Satılan her kalem, fişiyle birlikte.', filters: ['range', 'staff', 'category', 'line', 'q'], paged: true },
  { slug: 'days-side', title: 'Günleri yan yana koy', group: 'Karşılaştırma', description: 'Seçtiğiniz en çok 10 gün.', filters: ['days', 'until'] },
];

const base = (slug: string, over: Partial<SalesReport> = {}): SalesReport => ({
  slug, title: catalog.find((c) => c.slug === slug)!.title, description: '', paged: false, limit: 100, offset: 0, branchCount: 1, generatedAt: '2026-12-13T09:00:00Z',
  columns: [], rows: [], range: { fromDay: '2026-12-01', toDay: '2026-12-13' }, ...over,
});

const ledger = (): SalesReport =>
  base('ledger', {
    columns: [
      { key: 'day', label: 'Gün', kind: 'text' },
      { key: 'revenue', label: 'Ciro', kind: 'money' },
      { key: 'tax', label: 'KDV', kind: 'money' },
      { key: 'receipts', label: 'Fiş', kind: 'number' },
    ],
    rows: [
      { day: '11.12.2026', revenue: 120_000, tax: 10_909, receipts: 4, _link: { slug: 'ledger-day', params: { day: '2026-12-11' } } },
      { day: '12.12.2026', revenue: 450_000, tax: 40_909, receipts: 9, _link: { slug: 'ledger-day', params: { day: '2026-12-12' } } },
    ],
    totals: { revenue: 570_000, tax: 51_818, receipts: 13 },
    cards: [{ key: 'revenue', label: 'Ciro', value: 570_000, kind: 'money' }, { key: 'avg', label: 'Fiş ortalaması', value: 43_846, kind: 'money', hint: '13 fiş' }],
    chart: { labels: ['11.12', '12.12'], kind: 'money', series: [{ name: 'Ciro', values: [120_000, 450_000] }] },
    notes: ['Maliyet rakamları stok aşamasında eklenecek.'],
  });

const items = (rows = 2, count = 230): SalesReport =>
  base('items', {
    paged: true, count,
    columns: [{ key: 'product', label: 'Ürün', kind: 'text' }, { key: 'kind', label: 'Tür', kind: 'rowkind' }, { key: 'total', label: 'Tutar', kind: 'money' }],
    rows: [{ product: 'Latte', kind: 'Satış', total: 9_500, _saleId: SALE_ID }, { product: 'Çay', kind: 'İkram', total: 0, _saleId: SALE_ID }].slice(0, rows),
    totals: { total: 9_500 },
  });

const options = { staff: [{ value: 'g1', label: 'Can Demir' }], categories: ['İçecek', 'Yemek'], devices: [], channels: [], tables: [], groups: [], methods: [] };

function routes(extra: Record<string, Route> = {}, access = ownerAccess()) {
  return { ...signedInRoutes(access), 'GET /sales-reports': catalog, 'GET /sales-reports/options': options, 'GET /sales-reports/ledger': ledger(), 'GET /sales-reports/items': items(), ...extra };
}

describe('satış raporları: yardımcılar', () => {
  it('hücre yazımı, süre ve sıralama', () => {
    expect(cellText('money', 123_456)).toMatch(/1\.234,56/);
    expect(cellText('number', 1500)).toBe('1.500');
    expect(cellText('percent', 12.34)).toBe('%12,3');
    expect(cellText('minutes', 95)).toBe('1 sa 35 dk');
    expect(cellText('bool', true)).toBe('Evet');
    expect(cellText('text', null)).toBe('–');
    expect(cellText('rowkind', 7, 'number')).toBe('7');
    expect(fmtMinutes(45)).toBe('45 dk');
    expect(fmtMinutes(120)).toBe('2 sa');
    const rows = [{ a: 2, b: 'çay' }, { a: 10, b: 'Ayran' }, { a: null, b: 'su' }];
    expect(sortRows(rows, 'a', 'desc').map((r) => r.a)).toEqual([10, 2, null]);
    expect(sortRows(rows, 'b', 'asc').map((r) => r.b)).toEqual(['Ayran', 'çay', 'su']);
  });

  it('sorgu metni yalnızca bilinen süzgeçleri taşır; hazır aralıklar; iş günü kuralı metni', () => {
    expect([...new URLSearchParams(reportQs(new URLSearchParams('from=2026-12-01&to=2026-12-13&staff=g1&bilinmeyen=1&q='))).entries()].sort()).toEqual([['from', '2026-12-01'], ['staff', 'g1'], ['to', '2026-12-13']]);
    expect(reportQs({ branchId: BRANCH_ID, from: undefined })).toBe(`branchId=${BRANCH_ID}`);
    const presets = datePresets(new Date(2026, 11, 13, 12));
    expect(presets.find((p) => p.key === '7')).toMatchObject({ from: '2026-12-07', to: '2026-12-13' });
    // 13 Aralık 2026 pazar: hafta pazartesi başlar, geçen hafta yedi gündür.
    expect(presets.find((p) => p.key === 'week')).toMatchObject({ label: 'Bu hafta', from: '2026-12-07', to: '2026-12-13' });
    expect(presets.find((p) => p.key === 'prevWeek')).toMatchObject({ label: 'Geçen hafta', from: '2026-11-30', to: '2026-12-06' });
    expect(presets.find((p) => p.key === 'prevYear')).toMatchObject({ label: 'Geçen yıl', from: '2025-01-01', to: '2025-12-31' });
    // Yılın ilk haftası önceki yıla taşar; pazartesi günü "Bu hafta" tek gündür.
    expect(datePresets(new Date(2027, 0, 1, 12)).find((p) => p.key === 'week')).toMatchObject({ from: '2026-12-28', to: '2027-01-01' });
    expect(datePresets(new Date(2026, 11, 14, 12)).find((p) => p.key === 'week')).toMatchObject({ from: '2026-12-14', to: '2026-12-14' });
    expect(presets.find((p) => p.key === 'prevMonth')).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(dayRuleText({ effectiveHour: 0, source: 'NONE' })).toMatch(/takvim günüdür/);
    expect(dayRuleText({ effectiveHour: 4, source: 'BRANCH' })).toMatch(/04:00/);
    expect(dayRuleText({ effectiveHour: 2, source: 'HOURS' })).toMatch(/Çalışma saatlerinden: 02:00/);
  });
});

describe('satış raporları: giriş ve liste', () => {
  it('menüde Raporlar grubunda durur; yetkisi olmayan panele döner', async () => {
    const group = navFor(ownerAccess()).groups.find((g) => g.label === 'Raporlar')!;
    expect(group.items.map((i) => i.to)).toContain('/panel/satis-raporlari');
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.SALES_VIEW;
    delete access.permissions.SALES_MANAGE;
    expect(navFor(access).groups.flatMap((g) => g.items).some((i) => i.to === '/panel/satis-raporlari')).toBe(false);
    renderApp('/panel/satis-raporlari/ledger', { ...signedIn, routes: routes({}, access) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
  });

  it('satış modülü kapalıysa rapor yerine modül uyarısı çıkar', async () => {
    const access = ownerAccess();
    delete access.permissions.SALES_VIEW;
    delete access.permissions.SALES_MANAGE;
    access.modules = { SALES: false };
    const { api } = renderApp('/panel/satis-raporlari/ledger', { ...signedIn, routes: routes({}, access) });
    expect(await screen.findByText(/Satış ve kasa modülü bu hesapta kapalı/)).toBeInTheDocument();
    expect(api.find('GET', '/sales-reports/ledger')).toHaveLength(0);
  });

  it('liste raporları gruplar, gizli olanı göstermez, aramayla süzer', async () => {
    renderApp('/panel/satis-raporlari', { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Gün defteri' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Günlük hesap' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Günün hesabı' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Kalem dökümü/ })).toHaveAttribute('href', '/panel/satis-raporlari/items');
    expect(screen.getByRole('link', { name: /Ürün rapor grupları/ })).toHaveAttribute('href', '/panel/satis-raporlari/gruplar');
    expect(screen.getByRole('link', { name: /İş günü kuralı/ })).toHaveAttribute('href', '/panel/satis-raporlari/is-gunu');
    await userEvent.type(screen.getByLabelText('Rapor ara'), 'kalem');
    expect(screen.queryByRole('heading', { name: 'Gün defteri' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kalem dökümü' })).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Rapor ara'));
    await userEvent.type(screen.getByLabelText('Rapor ara'), 'zzz');
    expect(await screen.findByText('Bu aramaya uyan rapor yok')).toBeInTheDocument();
  });
});

describe('satış raporları: rapor sayfası', () => {
  it('gün defterinde tutar ve işaret süzgeçleri; güne inince ve dosyada da korunur', async () => {
    const filters = ['amount', 'marks'];
    const list = catalog.map(c => c.slug.startsWith('ledger') ? { ...c, filters: [...c.filters, ...filters] } : c);
    const { api } = renderApp('/panel/satis-raporlari/ledger?from=2026-12-01&to=2026-12-13', { ...signedIn, routes: routes({
      'GET /sales-reports': list, 'GET /sales-reports/ledger-day': base('ledger-day', { paged: true, count: 0 }), 'GET /sales-reports/ledger/export': reply(500, { message: 'Deneme' }) }) });
    await screen.findByRole('table', { name: 'Gün defteri' });
    const last = (path = '/sales-reports/ledger') => api.find('GET', path).at(-1)!.query;
    await userEvent.type(screen.getByLabelText('Tutar'), '250,00');
    await waitFor(() => expect([last().get('amountMin'), last().get('amountMax')]).toEqual(['25000', '25000']));
    await userEvent.type(screen.getByLabelText('Üst tutar'), '300');
    await waitFor(() => expect([last().get('amountMin'), last().get('amountMax')]).toEqual(['25000', '30000']));
    for (const name of ['Bölünmüş', 'Birleştirilmiş', 'Servis ücretli', 'İndirimli', 'İadeli']) await userEvent.click(screen.getByRole('checkbox', { name }));
    await waitFor(() => expect(['split', 'merged', 'service', 'discount', 'refunded'].map(x => last().get(x))).toEqual(Array(5).fill('yes')));
    const active = screen.getByRole('group', { name: 'Etkin süzgeçler' });
    expect(within(active).getByText('Tutar: 250,00 – 300,00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Günlük rapor XLSX' }));
    await waitFor(() => expect(last('/sales-reports/ledger/export').get('split')).toBe('yes'));
    expect(screen.getByRole('link', { name: 'Açık adisyonlar' }).getAttribute('href')).not.toContain('split');
    await userEvent.click(await screen.findByText('12.12.2026'));
    await waitFor(() => expect(last('/sales-reports/ledger-day')).toBeTruthy());
    const day = last('/sales-reports/ledger-day');
    expect([day.get('day'), day.get('amountMin'), day.get('amountMax'), day.get('split'), day.get('refunded')]).toEqual(['2026-12-12', '25000', '30000', 'yes', 'yes']);
    await userEvent.click(within(await screen.findByRole('group', { name: 'Etkin süzgeçler' })).getByRole('button', { name: 'Tümünü temizle' }));
    await waitFor(() => expect(last('/sales-reports/ledger-day').get('amountMin')).toBeNull());
    expect(screen.getByLabelText('Tutar')).toHaveValue('');
  });

  it('sabit durum adı sunucunun çevirisiyle görünür; kayıttan gelen aynı ad değişmez', async () => {
    const data = base('items', { columns: [{ key: 'status', label: 'Status', kind: 'text' }, { key: 'channel', label: 'Kanal', kind: 'text' }],
      rows: [{ status: 'İptal', channel: 'İptal' }, { status: 'Tamamlandı', channel: 'Salon' }], valueLabels: { İptal: 'Storno' } });
    renderApp('/panel/satis-raporlari/items', { ...signedIn, routes: routes({ 'GET /sales-reports/items': data }) });
    const table = await screen.findByRole('table', { name: 'Kalem dökümü' });
    const cells = within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((x) => x.textContent));
    expect(cells).toEqual([['Storno', 'İptal'], ['Tamamlandı', 'Salon']]);
  });

  it('kartlar, tablo, toplam satırı, not; sütuna göre sıralar', async () => {
    renderApp('/panel/satis-raporlari/ledger', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Gün defteri' });
    expect(within(screen.getByRole('group', { name: 'Özet' })).getByText('Fiş ortalaması')).toBeInTheDocument();
    const body = () => within(table).getAllByRole('row').slice(1, 3).map((r) => within(r).getAllByRole('cell')[0].textContent);
    expect(body()).toEqual(['11.12.2026', '12.12.2026']);
    const total = within(table).getAllByRole('row').at(-1)!;
    expect(within(total).getByText('Toplam')).toBeInTheDocument();
    expect(total).toHaveTextContent(/5\.700,00/);
    expect(total).toHaveTextContent('13');
    expect(screen.getByText('Maliyet rakamları stok aşamasında eklenecek.')).toBeInTheDocument();
    await userEvent.click(within(table).getByRole('button', { name: /Ciro/ }));
    expect(body()).toEqual(['12.12.2026', '11.12.2026']);
    await userEvent.click(within(table).getByRole('button', { name: /Ciro/ }));
    expect(body()).toEqual(['11.12.2026', '12.12.2026']);
  });

  it('hazır aralık ve şube süzgeci sorguya ve adrese yazılır', async () => {
    const { api } = renderApp('/panel/satis-raporlari/ledger', { ...signedIn, routes: routes() });
    await screen.findByRole('table', { name: 'Gün defteri' });
    const preset = datePresets().find((p) => p.key === '7')!;
    await userEvent.click(screen.getByRole('button', { name: 'Son 7 gün' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/ledger').at(-1)!.query.get('from')).toBe(preset.from));
    expect(api.find('GET', '/sales-reports/ledger').at(-1)!.query.get('to')).toBe(preset.to);
    expect(screen.getByTestId('location').getAttribute('data-search')).toContain(`from=${preset.from}`);
    await userEvent.click(screen.getByRole('combobox', { name: 'Şube' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Kadıköy' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/ledger').at(-1)!.query.get('branchId')).toBe(BRANCH_ID));
    expect(screen.getByTestId('location').getAttribute('data-search')).toContain(`branchId=${BRANCH_ID}`);
  });

  it('satıra tıklayınca günün hesabına iner; aralık ve şube taşınır', async () => {
    const day = base('ledger-day', { columns: [{ key: 'label', label: 'Kalem', kind: 'text' }, { key: 'value', label: 'Değer', kind: 'rowkind' }], rows: [{ label: 'Ciro', value: 450_000, _kind: 'money' }] });
    const { api } = renderApp(`/panel/satis-raporlari/ledger?from=2026-12-01&to=2026-12-13&branchId=${BRANCH_ID}`, { ...signedIn, routes: routes({ 'GET /sales-reports/ledger-day': day }) });
    const table = await screen.findByRole('table', { name: 'Gün defteri' });
    await userEvent.click(within(table).getByText('12.12.2026'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/satis-raporlari/ledger-day'));
    const search = screen.getByTestId('location').getAttribute('data-search')!;
    expect(search).toContain('day=2026-12-12');
    expect(search).toContain(`branchId=${BRANCH_ID}`);
    expect(await screen.findByRole('heading', { name: 'Günün hesabı' })).toBeInTheDocument();
    await waitFor(() => expect(api.find('GET', '/sales-reports/ledger-day').at(-1)!.query.get('day')).toBe('2026-12-12'));
    expect(await screen.findByText(/4\.500,00/)).toBeInTheDocument();
  });

  it('sayfalı raporda süzgeç, sayfalama ve fişe inme', async () => {
    const detail = { id: SALE_ID, externalId: 'K-1', receiptNo: '1', branchId: BRANCH_ID, branchName: 'Kadıköy', sourceName: 'Ön kasa', sourceKind: 'API', soldAt: '2026-12-12T10:15:00Z', receivedAt: '2026-12-12T10:16:00Z',
      type: 'SALE', status: 'COMPLETED', total: 9_500, discountTotal: 0, paidTotal: 9_500, cancelledAt: null, cancelledAfterClose: false, staffName: 'Can Demir', staffMembershipId: null, note: null, flags: [], review: null, canReview: false,
      items: [{ name: 'Latte', code: null, category: 'İçecek', quantity: 1, unitPrice: 9_500, total: 9_500 }], payments: [{ method: 'CARD', label: 'Kredi/banka kartı', amount: 9_500 }] };
    const { api } = renderApp('/panel/satis-raporlari/items', { ...signedIn, routes: routes({ [`GET /sales/${SALE_ID}`]: detail }) });
    const table = await screen.findByRole('table', { name: 'Kalem dökümü' });
    expect(screen.getByText('1–100 / 230')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'Kategori' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Yemek' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/items').at(-1)!.query.get('category')).toBe('Yemek'));
    await userEvent.click(screen.getByRole('button', { name: /next page|sonraki/i }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/items').at(-1)!.query.get('offset')).toBe('100'));
    expect(api.find('GET', '/sales-reports/items').at(-1)!.query.get('category')).toBe('Yemek');
    await userEvent.type(screen.getByLabelText('Ara'), 'latte');
    await waitFor(() => expect(api.find('GET', '/sales-reports/items').at(-1)!.query.get('q')).toBe('latte'));
    expect(api.find('GET', '/sales-reports/items').at(-1)!.query.get('offset')).toBeNull();
    await userEvent.click(within(table).getByText('Latte'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(api.find('GET', `/sales/${SALE_ID}`)).toHaveLength(1));
  });

  it('zaman kırılımında toplam satırı için geçersiz adet ölçüsü seçilemez', async () => {
    const entry = { ...catalog[0], slug: 'matrix', title: 'Zaman kırılımı', filters: ['dim', 'measure'] };
    renderApp('/panel/satis-raporlari/matrix', { ...signedIn, routes: routes({
      'GET /sales-reports': [...catalog, entry], 'GET /sales-reports/matrix': { ...ledger(), ...entry },
    }) });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Ölçü' }));
    expect(screen.getByRole('option', { name: /Adet/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('hazır "Bugün" sunucunun bildirdiği iş gününü seçer', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-raporlari/ledger', { ...signedIn, routes: routes({ 'GET /sales-reports/ledger': { ...ledger(), businessDay: '2026-11-30' } }) });
    await screen.findAllByRole('table');
    await user.click(await screen.findByRole('button', { name: 'Bugün' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/ledger').at(-1)?.query.get('from')).toBe('2026-11-30'));
  });

  it('en çok 10 gün seçilir; günler sorguya virgülle gider', async () => {
    const side = base('days-side', { columns: [{ key: 'label', label: 'Kalem', kind: 'text' }], rows: [{ label: 'Ciro' }] });
    const { api } = renderApp('/panel/satis-raporlari/days-side?days=2026-12-05', { ...signedIn, routes: routes({ 'GET /sales-reports/days-side': side, 'GET /sales-reports/options': { ...options, today: '2026-12-13' } }) });
    await screen.findByRole('table', { name: 'Günleri yan yana koy' });
    const picker = screen.getByRole('group', { name: 'Karşılaştırılacak günler' });
    expect(within(picker).getByText('1 / 10 gün')).toBeInTheDocument();
    await userEvent.type(within(picker).getByLabelText('Gün ekle'), '2026-12-01');
    await userEvent.click(within(picker).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/days-side').at(-1)!.query.get('days')).toBe('2026-12-01,2026-12-05'));
    expect(within(picker).getByText('2 / 10 gün')).toBeInTheDocument();
    await userEvent.type(within(picker).getByLabelText('Gün ekle'), '2026-12-14');
    expect(within(picker).getByRole('button', { name: 'Ekle' })).toBeDisabled();
  });

  it('rapor PDF desteği varsa süzülmüş dönemi dosyaya taşır', async () => {
    const { api } = renderApp('/panel/satis-raporlari/ledger?from=2026-12-01&to=2026-12-13', {
      ...signedIn, routes: routes({
        'GET /sales-reports': catalog.map(row => ({ ...row, exportFormats: ['csv', 'xlsx', 'pdf'] })),
        'GET /sales-reports/ledger/export': reply(200, 'pdf'),
      }),
    });
    await screen.findByRole('table', { name: 'Gün defteri' });
    await userEvent.click(screen.getByRole('button', { name: 'PDF indir' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/ledger/export')).toHaveLength(1));
    const query = api.find('GET', '/sales-reports/ledger/export')[0].query;
    expect(query.get('format')).toBe('pdf');
    expect(query.get('from')).toBe('2026-12-01');
    expect(query.get('to')).toBe('2026-12-13');
  });

  it('dışa aktarım aynı süzgeçlerle iner; boşken düğmeler kapalı; yazdırma düğmesi', async () => {
    const calls: FakeRequest[] = [];
    const exportRoute = (req: FakeRequest) => {
      calls.push(req);
      return reply(200, 'x');
    };
    renderApp('/panel/satis-raporlari/ledger?from=2026-12-01&to=2026-12-13', { ...signedIn, routes: routes({ 'GET /sales-reports/ledger/export': exportRoute }) });
    await screen.findByRole('table', { name: 'Gün defteri' });
    expect(screen.queryByRole('button', { name: 'PDF indir' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Yazdır / PDF' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].query.get('format')).toBe('xlsx');
    expect(calls[0].query.get('from')).toBe('2026-12-01');
  });

  it('boş sonuç, sunucu hatası ve bilinmeyen rapor', async () => {
    const first = renderApp('/panel/satis-raporlari/ledger', { ...signedIn, routes: routes({ 'GET /sales-reports/ledger': base('ledger', { columns: ledger().columns }) }) });
    expect(await screen.findByText('Bu süzgeçlerle kayıt yok')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Yazdır / PDF' })).toBeDisabled();
    first.unmount();
    const second = renderApp('/panel/satis-raporlari/ledger', { ...signedIn, routes: routes({ 'GET /sales-reports/ledger': reply(400, { message: 'Bu raporun aralığı en fazla 366 gün olabilir.' }) }) });
    expect(await screen.findByText('Bu raporun aralığı en fazla 366 gün olabilir.')).toBeInTheDocument();
    second.unmount();
    renderApp('/panel/satis-raporlari/yok-boyle', { ...signedIn, routes: routes() });
    expect(await screen.findByText('Böyle bir rapor yok')).toBeInTheDocument();
  });
});

describe('fiş ayrıntısında derinlik', () => {
  const detail = (over: Record<string, unknown> = {}) => ({
    id: SALE_ID, externalId: 'K-1', receiptNo: '1', branchId: BRANCH_ID, branchName: 'Kadıköy', sourceName: 'Ön kasa', sourceKind: 'API', soldAt: '2026-12-12T22:15:00Z', receivedAt: '2026-12-12T22:16:00Z',
    type: 'SALE', status: 'COMPLETED', total: 9_500, discountTotal: 0, discountPct: 0, taxTotal: null, paidTotal: 9_500, cancelledAt: null, cancelledAfterClose: false, staffName: 'Can Demir', staffMapped: false, flags: [], review: null, canReview: false,
    items: [{ name: 'Latte', category: 'İçecek', productCode: null, quantity: 1, unitPrice: 9_500, total: 9_500, taxLabel: null, taxRateBp: null, staffName: null }],
    payments: [{ method: 'CARD', label: 'Kredi/banka kartı', amount: 9_500 }], ...over,
  });
  const listRoutes = (d: unknown) => routes({ 'GET /sales': { period: { from: '2026-12-07', to: '2026-12-13', timeZone: 'Europe/Istanbul' }, total: 0, sums: { total: 0, discountTotal: 0 }, rows: [] }, [`GET /sales/${SALE_ID}`]: d });

  it('kasa gönderdiyse masa, kişi, kanal, bahşiş, ikram, silinen kalem, geçmeyen ödeme ve banka bilgisi görünür', async () => {
    renderApp(`/panel/fisler?fis=${SALE_ID}`, {
      ...signedIn,
      routes: listRoutes(
        detail({
          tableName: 'Masa 4', tableSection: 'Bahçe', guestCount: 3, channel: 'Salon', tipTotal: 1_000, serviceCharge: 500, treatTotal: 4_000, discountName: 'Öğrenci', deviceName: 'Kasa 2', businessDate: '2026-12-12',
          items: [
            { name: 'Latte', category: 'İçecek', productCode: null, quantity: 1, unitPrice: 9_500, total: 9_500, taxLabel: null, taxRateBp: null, staffName: null },
            { name: 'Kurabiye', category: 'Tatlı', productCode: null, quantity: 1, unitPrice: 0, total: 0, taxLabel: null, taxRateBp: null, staffName: null, treat: true, grossTotal: 4_000 },
            { name: 'Kek', category: 'Tatlı', productCode: null, quantity: 1, unitPrice: 5_000, total: 3_000, taxLabel: null, taxRateBp: null, staffName: null, treat: false, treatPart: 2_000, grossTotal: 5_000, discountTotal: 0 },
          ],
          payments: [{ method: 'CARD', label: 'Kredi/banka kartı', amount: 9_500, bank: { bankName: 'Örnek Bank', authCode: 'A1B2', referenceNo: 'R-77', terminalId: null, cardLast4: '4242', paidAt: null } }],
          removedItems: [{ name: 'Çay', quantity: 2, total: 3_000, waste: true, sentToKitchen: true, reason: 'Yanlış sipariş', note: null, removedAt: null, removedByName: 'Ece' }],
          voidPayments: [{ method: 'CARD', label: 'Kredi/banka kartı', amount: 9_500, state: 'FAILED', removedByName: null }],
        }),
      ),
    });
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Masa 4 (Bahçe)')).toBeInTheDocument();
    expect(within(dialog).getByText('Salon')).toBeInTheDocument();
    expect(within(dialog).getByText(/toplama girmez/)).toBeInTheDocument();
    // Tamamı ikram olan kurabiye ve kalanı "Ödenmez" kapanan kek.
    expect(within(dialog).getAllByText(/^İkram \(/).map((e) => e.textContent)).toEqual([expect.stringContaining('40,00'), expect.stringContaining('20,00')]);
    const removed = within(dialog).getByRole('table', { name: 'Silinen kalemler' });
    expect(within(removed).getByText('Yanlış sipariş')).toBeInTheDocument();
    expect(within(removed).getByText('Zayi', { selector: 'td' })).toBeInTheDocument();
    expect(within(within(dialog).getByRole('table', { name: 'Geçmeyen ve silinen ödemeler' })).getByText('Geçmedi')).toBeInTheDocument();
    const bank = within(dialog).getByRole('table', { name: 'Ödemelerin banka bilgileri' });
    expect(within(bank).getByText('•••• 4242')).toBeInTheDocument();
    expect(within(bank).getByText('R-77')).toBeInTheDocument();
  });

  it('kasa göndermediyse ek bölüm çıkmaz; açık adisyon rozeti ve süzgeci', async () => {
    const first = renderApp(`/panel/fisler?fis=${SALE_ID}`, { ...signedIn, routes: listRoutes(detail()) });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('table', { name: 'Fiş kalemleri' });
    expect(within(dialog).queryByRole('table', { name: 'Silinen kalemler' })).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Masa')).not.toBeInTheDocument();
    first.unmount();
    const { api } = renderApp(`/panel/fisler?tur=acik&fis=${SALE_ID}`, { ...signedIn, routes: listRoutes(detail({ status: 'OPEN', paidTotal: null, payments: [] })) });
    const open = await screen.findByRole('dialog');
    expect(await within(open).findAllByText('Açık adisyon')).not.toHaveLength(0);
    await waitFor(() => expect(api.find('GET', '/sales').at(-1)!.query.get('kind')).toBe('OPEN'));
  });
});

describe('ürün rapor grupları', () => {
  const group = { id: GROUP_ID, name: 'Sıcak içecekler', accountingCode: '600.01', description: null, archived: false, updatedAt: '2026-12-10T10:00:00Z', items: [{ key: 'latte', name: 'Latte' }] };
  const products = [{ key: 'latte', name: 'Latte', code: null, category: 'İçecek', quantity: 40 }, { key: 'cay', name: 'Çay', code: null, category: 'İçecek', quantity: 90 }];

  it('grup kurar: ad zorunlu, seçilen ürünler gövdede', async () => {
    let body: any;
    const { api } = renderApp('/panel/satis-raporlari/gruplar', {
      ...signedIn,
      routes: routes({
        'GET /sales-report-groups': { canManage: true, groups: [] },
        'GET /sales-report-groups/products': products,
        'POST /sales-report-groups': (req: FakeRequest) => {
          body = req.body;
          return { ...group, id: 'yeni' };
        },
      }),
    });
    expect(await screen.findByText('Henüz rapor grubu yok')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Yeni grup' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.click(within(dialog).getByLabelText('Rapor türü'));
    for (const label of ['Ürün sayısı', 'Opsiyon sayısı', 'Her ikisi']) expect(screen.getByRole('option', { name: label })).toBeVisible();
    await userEvent.click(screen.getByRole('option', { name: 'Her ikisi' }));
    await userEvent.type(within(dialog).getByLabelText(/Grup adı/), 'Sıcak içecekler');
    await userEvent.type(within(dialog).getByLabelText('Muhasebe grup kodu'), '600.01');
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: /Çay/ }));
    expect(within(dialog).getByText('Gruptaki ürünler (1)')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(body).toEqual({ reportType: 'BOTH', name: 'Sıcak içecekler', accountingCode: '600.01', items: [{ name: 'Çay' }] }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.find('GET', '/sales-report-groups').length).toBeGreaterThan(1);
  });

  it('arşivleme onay ister; arşiv sekmesinden geri alınır; yetkisiz kullanıcı düzenleyemez', async () => {
    const first = renderApp('/panel/satis-raporlari/gruplar', {
      ...signedIn,
      routes: routes({
        'GET /sales-report-groups': (req: FakeRequest) => ({ canManage: true, groups: req.query.get('archived') ? [{ ...group, archived: true }] : [group] }),
        [`DELETE /sales-report-groups/${GROUP_ID}`]: { ok: true },
        [`POST /sales-report-groups/${GROUP_ID}/restore`]: group,
      }),
    });
    expect(await screen.findByText('Sıcak içecekler')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Raporu aç' })).toHaveAttribute('href', `/panel/satis-raporlari/sell-counts?groupId=${GROUP_ID}`);
    await userEvent.click(screen.getByRole('button', { name: 'Arşivle' }));
    const confirm = await screen.findByRole('dialog');
    expect(within(confirm).getByText(/Arşiv sekmesinden geri alabilirsiniz/)).toBeInTheDocument();
    expect(first.api.find('DELETE', `/sales-report-groups/${GROUP_ID}`)).toHaveLength(0);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(first.api.find('DELETE', `/sales-report-groups/${GROUP_ID}`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('tab', { name: 'Arşiv' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(first.api.find('POST', `/sales-report-groups/${GROUP_ID}/restore`)).toHaveLength(1));
    first.unmount();
    renderApp('/panel/satis-raporlari/gruplar', { ...signedIn, routes: routes({ 'GET /sales-report-groups': { canManage: false, groups: [group] } }) });
    expect(await screen.findByText('Sıcak içecekler')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Düzenle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yeni grup' })).not.toBeInTheDocument();
    expect(screen.getByText(/hesap kapsamında olması gerekir/)).toBeInTheDocument();
  });
});

describe('iş günü kuralı', () => {
  const rule = { branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Örnek', cutoffHour: null, effectiveHour: 0, source: 'NONE', canManage: true };

  it('kesim saati onayla değişir; yetkisiz şubede seçim kapalıdır', async () => {
    let body: any;
    const { api, unmount } = renderApp('/panel/satis-raporlari/is-gunu', {
      ...signedIn,
      routes: routes({
        'GET /sales-reports/day-rule': [rule],
        [`PUT /sales-reports/day-rule/${BRANCH_ID}`]: (req: FakeRequest) => {
          body = req.body;
          return { ...rule, cutoffHour: 4, effectiveHour: 4, source: 'BRANCH' };
        },
      }),
    });
    expect(await screen.findByText(/takvim günüdür/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'Kadıköy kesim saati' }));
    await userEvent.click(await screen.findByRole('option', { name: '04:00' }));
    const confirm = await screen.findByRole('dialog');
    expect(within(confirm).getByText(/yeniden günlenir \(04:00\)/)).toBeInTheDocument();
    expect(api.find('PUT', `/sales-reports/day-rule/${BRANCH_ID}`)).toHaveLength(0);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Değiştir' }));
    await waitFor(() => expect(body).toEqual({ cutoffHour: 4 }));
    unmount();
    renderApp('/panel/satis-raporlari/is-gunu', { ...signedIn, routes: routes({ 'GET /sales-reports/day-rule': [{ ...rule, canManage: false }] }) });
    expect(await screen.findByRole('combobox', { name: 'Kadıköy kesim saati' })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('57. aşama: günler yan yana satırları, masasız sekmesi, ürün süzgeci', () => {
  const more: CatalogEntry[] = [
    ...catalog.filter((c) => c.slug !== 'days-side'),
    { slug: 'days-side', title: 'Günleri yan yana koy', group: 'Karşılaştırma', description: 'Seçtiğiniz en çok 10 gün.', filters: ['days', 'until', 'groupBy', 'measure', 'category', 'products'] },
    { slug: 'tables', title: 'Masa raporu', group: 'Salon', description: 'Masa başına ciro.', filters: ['range'] },
    { slug: 'tables-none', title: 'Masasız satışlar', group: 'Salon', description: 'Masası olmayan fişler.', filters: ['range', 'orderType', 'channel', 'q'], paged: true, hidden: true },
    { slug: 'staff-matrix', title: 'Personel satış tablosu', group: 'Personel', description: 'Garson ve ürün.', filters: ['range', 'groupBy', 'measure', 'category', 'products', 'group'] },
  ];
  const products = [
    { key: 'latte|', name: 'Latte', code: null, category: 'Kahve', quantity: 12 },
    { key: 'su, 0,5 lt|S1', name: 'Su, 0,5 lt', code: 'S1', category: 'İçecek', quantity: 30 },
  ];
  const base57 = (slug: string, over: Partial<SalesReport> = {}): SalesReport => ({ ...base('ledger', over), slug, title: more.find((c) => c.slug === slug)!.title });
  const routes57 = (extra: Record<string, Route> = {}) => routes({ 'GET /sales-reports': more, 'GET /sales-report-groups/products': products, ...extra });

  it('Günler yan yana: kategori satırları seçilir, hazır gün kümesi ve adet ölçüsü sorguya gider', async () => {
    const side = base57('days-side', {
      columns: [{ key: 'section', label: 'Bölüm', kind: 'text' }, { key: 'label', label: 'Kalem', kind: 'text' }, { key: 'd_2026-12-12', label: '2026-12-12 Cumartesi', kind: 'rowkind' }],
      rows: [{ section: 'Toplam', label: 'Net ciro', 'd_2026-12-12': 10_000, _kind: 'money' }, { section: 'Kategori', label: 'Kahve', 'd_2026-12-12': 4_000, _kind: 'money' }],
    });
    const { api } = renderApp('/panel/satis-raporlari/days-side', { ...signedIn, routes: routes57({ 'GET /sales-reports/days-side': side }) });
    const table = await screen.findByRole('table', { name: 'Günleri yan yana koy' });
    expect(within(table).getByText('Kahve')).toBeInTheDocument();
    const last = () => api.find('GET', '/sales-reports/days-side').at(-1)!.query;

    await userEvent.click(screen.getByLabelText('Kırılım'));
    await userEvent.click(await screen.findByRole('option', { name: 'Kategori satırları' }));
    await waitFor(() => expect(last().get('groupBy')).toBe('category'));
    await userEvent.click(screen.getByLabelText('Ölçü'));
    await userEvent.click(await screen.findByRole('option', { name: 'Adet' }));
    await waitFor(() => expect(last().get('measure')).toBe('quantity'));

    const picker = screen.getByRole('group', { name: 'Karşılaştırılacak günler' });
    await userEvent.click(within(picker).getByRole('button', { name: 'Son 4 aynı gün' }));
    await waitFor(() => expect(last().get('days')?.split(',')).toHaveLength(4));
    const days = last().get('days')!.split(',');
    expect(new Date(days[3]).getTime() - new Date(days[0]).getTime()).toBe(21 * 86_400_000);
    await userEvent.click(within(picker).getByRole('button', { name: 'Son 7 gün' }));
    await waitFor(() => expect(last().get('days')).toBeNull());

    // "Yalnızca toplamlar" seçilince kırılım adresten kalkar.
    await userEvent.click(screen.getByLabelText('Kırılım'));
    await userEvent.click(await screen.findByRole('option', { name: 'Yalnızca toplamlar' }));
    await waitFor(() => expect(last().get('groupBy')).toBeNull());
  });

  it('ürün süzgeci birden çok ürün seçer; anahtarlar ayrı ayrı kodlanıp virgülle gider', async () => {
    const matrix = base57('staff-matrix', { columns: [{ key: 'staff', label: 'Garson', kind: 'text' }, { key: 'total', label: 'Toplam', kind: 'money' }], rows: [{ staff: 'Can Demir', total: 5_000 }] });
    const { api } = renderApp('/panel/satis-raporlari/staff-matrix?from=2026-12-01&to=2026-12-13', { ...signedIn, routes: routes57({ 'GET /sales-reports/staff-matrix': matrix }) });
    await screen.findByRole('table', { name: 'Personel satış tablosu' });
    const input = screen.getByRole('combobox', { name: 'Ürünler' });
    await userEvent.click(input);
    await userEvent.click(await screen.findByRole('option', { name: 'Latte' }));
    await userEvent.click(input);
    await userEvent.click(await screen.findByRole('option', { name: 'Su, 0,5 lt (S1)' }));
    const last = () => api.find('GET', '/sales-reports/staff-matrix').at(-1)!.query;
    await waitFor(() => expect(last().get('products')).toBe(`${encodeURIComponent('latte|')},${encodeURIComponent('su, 0,5 lt|S1')}`));
    expect(screen.getByRole('button', { name: 'Su, 0,5 lt (S1)' })).toBeInTheDocument();
    // Adresten açılınca seçim geri gelir.
    const q = last().get('products')!;
    expect(q.split(',').map(decodeURIComponent)).toEqual(['latte|', 'su, 0,5 lt|S1']);
  });

  it('masa raporunda Masalar ve Masasız sekmeleri; masasız sekmesinde satış türü süzgeci', async () => {
    const tables = base57('tables', { columns: [{ key: 'table', label: 'Masa', kind: 'text' }], rows: [{ table: 'B4' }] });
    const none = base57('tables-none', {
      paged: true, count: 1,
      columns: [{ key: 'receipt', label: 'Fiş no', kind: 'text' }, { key: 'orderType', label: 'Satış türü', kind: 'text' }],
      rows: [{ receipt: '3003', orderType: 'Gel-al', _saleId: SALE_ID }],
      sections: [{ title: 'Satış türüne göre', columns: [{ key: 'label', label: 'Satış türü', kind: 'text' }], rows: [{ label: 'Gel-al' }] }],
    });
    const { api } = renderApp('/panel/satis-raporlari/tables?from=2026-12-01&to=2026-12-13', { ...signedIn, routes: routes57({ 'GET /sales-reports/tables': tables, 'GET /sales-reports/tables-none': none }) });
    await screen.findByRole('table', { name: 'Masa raporu' });
    expect(screen.queryByLabelText('Satış türü')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Masasız' }));
    await screen.findByRole('table', { name: 'Masasız satışlar' });
    expect(screen.getByRole('tab', { name: 'Masasız' })).toHaveAttribute('aria-selected', 'true');
    const first = api.find('GET', '/sales-reports/tables-none').at(-1)!.query;
    expect([first.get('from'), first.get('to')]).toEqual(['2026-12-01', '2026-12-13']);
    await userEvent.click(screen.getByLabelText('Satış türü'));
    await userEvent.click(await screen.findByRole('option', { name: 'Gel-al' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/tables-none').at(-1)!.query.get('orderType')).toBe('TAKEAWAY'));
    expect(screen.getByRole('region', { name: 'Satış türüne göre' })).toBeInTheDocument();
  });
});

describe('POS-2: seçim grubu raporları', () => {
  const optionCatalog: CatalogEntry[] = [
    ...catalog,
    { slug: 'option-sales', title: 'Seçim grubu satışları', group: 'Seçenek ve menü', description: 'Hangi seçenek kaç kez seçildi.', filters: ['range', 'groupBy', 'q'] },
    { slug: 'set-components', title: 'Menü bileşenleri', group: 'Seçenek ve menü', description: 'Set menü bileşenleri.', filters: ['range', 'q'] },
  ];
  const report: SalesReport = {
    slug: 'option-sales', title: 'Seçim grubu satışları', description: '', paged: false, limit: 100, offset: 0, branchCount: 1, generatedAt: '2026-12-13T09:00:00Z',
    range: { fromDay: '2026-12-01', toDay: '2026-12-13' },
    columns: [{ key: 'group', label: 'Grup', kind: 'text' }, { key: 'option', label: 'Seçenek', kind: 'text' }, { key: 'required', label: 'Zorunlu', kind: 'bool' }, { key: 'qty', label: 'Adet', kind: 'number' }],
    rows: [{ group: 'Boy', option: 'Büyük', required: true, qty: 12 }],
  };

  it('katalogda "Seçenek ve menü" grubu; tür sekmesi Tümü/Zorunlu/İsteğe bağlı/Porsiyon ve sorguya yazılır', async () => {
    const { api } = renderApp('/panel/satis-raporlari', { ...signedIn, routes: routes({ 'GET /sales-reports': optionCatalog, 'GET /sales-reports/option-sales': report }) });
    expect(await screen.findByRole('region', { name: 'Seçenek ve menü' })).toHaveTextContent('Seçim grubu satışları');

    await userEvent.click(screen.getByRole('link', { name: /Seçim grubu satışları/ }));
    const table = await screen.findByRole('table', { name: 'Seçim grubu satışları' });
    expect(within(table).getByText('Evet')).toBeInTheDocument();
    // t-rapor2: tür seçimi açılır liste yerine sekme
    const tabs = screen.getByRole('tablist', { name: 'Seçim türü' });
    expect(within(tabs).getAllByRole('tab').map((o) => o.textContent)).toEqual(['Tümü', 'Zorunlu', 'İsteğe bağlı', 'Porsiyon']);
    await userEvent.click(within(tabs).getByRole('tab', { name: 'Porsiyon' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/option-sales').at(-1)!.query.get('groupBy')).toBe('portion'));
  });
});

describe('POS-2b: satış adetlerinde "Menü ek ücreti"', () => {
  it('API sütunu gönderince tabloda ve toplamda para olarak görünür', async () => {
    const sellCatalog: CatalogEntry[] = [...catalog, { slug: 'sell-counts', title: 'Satış adetleri', group: 'Ürün', description: 'Ürün ürün satış adetleri.', filters: ['range'] }];
    const report = base('ledger', {
      slug: 'sell-counts', title: 'Satış adetleri',
      columns: [{ key: 'product', label: 'Ürün', kind: 'text' }, { key: 'qty', label: 'Adet', kind: 'number' }, { key: 'bundleExtra', label: 'Menü ek ücreti', kind: 'money' }],
      rows: [{ product: 'Sufle', qty: 3, bundleExtra: 9_000 }, { product: 'Kola', qty: 2, bundleExtra: 0 }],
      totals: { qty: 5, bundleExtra: 9_000 },
    });
    renderApp('/panel/satis-raporlari/sell-counts', { ...signedIn, routes: routes({ 'GET /sales-reports': sellCatalog, 'GET /sales-reports/sell-counts': report }) });
    const table = await screen.findByRole('table', { name: 'Satış adetleri' });
    expect(within(table).getByRole('columnheader', { name: /Menü ek ücreti/ })).toBeInTheDocument();
    const sufle = within(table).getByText('Sufle').closest('tr')!;
    expect(sufle).toHaveTextContent(/90,00/);
    expect(within(table).getAllByRole('row').at(-1)!).toHaveTextContent(/90,00/);
  });
});

describe('raporlarda kayıtlı para birimi', () => {
  const EURO_CAFE = '77777777-7777-4777-8777-777777777777';
  const RANGE = 'from=2026-12-01&to=2026-12-13';
  const NOTICE = /Birden çok para birimi\. Toplam hesaplanmadı\./;
  const inCurrency = (report: SalesReport, currency: string): SalesReport => ({ ...report, currency, currencies: [currency] });
  const table = () => screen.findByRole('table', { name: 'Gün defteri' });
  const outputs = () => ['CSV', 'Excel', 'Arka planda hazırla', 'Yazdır / PDF', 'Günlük rapor XLSX'].map((name) => screen.getByRole('button', { name }));
  const expectMixed = async () => {
    expect(await screen.findByText(NOTICE)).toHaveTextContent('(EUR, TRY)');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Özet' })).not.toBeInTheDocument();
    expect(screen.getByRole('main')).not.toHaveTextContent(/5\.700,00/);
  };

  beforeEach(() => vi.mocked(saveBlob).mockClear());

  it.each([
    ['EUR', 'TRY', '€', '₺'],
    ['TRY', 'EUR', '₺', '€'],
  ])('%s satışların raporu, işletme ayarı %s olduktan sonra da kendi biriminde kalır', async (stored, now, symbol, other) => {
    const report = inCurrency(ledger(), stored);
    report.rows[0].tax = null;
    report.sections = [{ title: 'Ödemeler', columns: [{ key: 'label', label: 'Tür', kind: 'text' }, { key: 'amount', label: 'Tutar', kind: 'money' }], rows: [{ label: 'Kart', amount: 80_000 }] }];
    renderApp(`/panel/satis-raporlari/ledger?${RANGE}`, { ...signedIn, routes: routes({ 'GET /businesses': [{ ...business, currency: now }], 'GET /sales-reports/ledger': report }) });
    const rows = within(await table()).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(`${symbol}1.200,00–4`); // hesaplanmayan KDV tire kalır
    expect(rows[3]).toHaveTextContent(`Toplam${symbol}5.700,00${symbol}518,18`);
    expect(screen.getByRole('region', { name: 'Fiş ortalaması' })).toHaveTextContent(`${symbol}438,46`);
    expect(within(screen.getByRole('table', { name: 'Ödemeler' })).getByRole('row', { name: /Kart/ })).toHaveTextContent(`${symbol}800,00`);
    // Grafik ekseni ve toplamı dahil raporda öbür birimin işareti yok.
    expect(document.getElementById('sales-report-print')).not.toHaveTextContent(other);
  });

  it('masa raporunda bölüm toplamı da raporun biriminde', async () => {
    const tables: CatalogEntry = { slug: 'tables', title: 'Masalar', group: 'Masa', description: '', filters: ['range'] };
    const report = inCurrency({ ...ledger(), slug: 'tables', title: 'Masalar', cards: [], chart: undefined, totals: null, columns: [{ key: 'table', label: 'Masa', kind: 'text' }, { key: 'net', label: 'Net', kind: 'money' }], rows: [{ table: 'B1', section: 'Bahçe', net: 20_000 }, { table: 'B2', section: 'Bahçe', net: 30_000 }] }, 'EUR');
    renderApp(`/panel/satis-raporlari/tables?${RANGE}`, { ...signedIn, routes: routes({ 'GET /sales-reports': [...catalog, tables], 'GET /sales-reports/tables': report }) });
    expect(await screen.findByText('Bahçe · €500,00')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /B1/ })).toHaveTextContent('€200,00');
  });

  it('tek para biriminde rapor dosyası kaydedilir', async () => {
    renderApp(`/panel/satis-raporlari/ledger?${RANGE}`, { ...signedIn, routes: routes({ 'GET /sales-reports/ledger': inCurrency(ledger(), 'EUR'), 'GET /sales-reports/ledger/export': 'dosya' }) });
    await table();
    for (const [i, name] of ['CSV', 'Günlük rapor XLSX'].entries()) {
      await userEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(i + 1));
    }
    expect(vi.mocked(saveBlob).mock.calls.map((c) => c[1])).toEqual(['satis-ledger.csv', 'ledger.xlsx']);
  });

  it.each(['CSV', 'Excel', 'Günlük rapor XLSX'])('%s hazırlanırken ikinci para birimi gelirse dosya kaydedilmez, rapor ve bütün çıktılar kapanır', async (name) => {
    const { api } = renderApp(`/panel/satis-raporlari/ledger?${RANGE}`, { ...signedIn, routes: routes({ 'GET /sales-reports/ledger': inCurrency(ledger(), 'EUR'), 'GET /sales-reports/ledger/export': mixedCurrency('EUR', 'TRY') }) });
    expect(await table()).toHaveTextContent('€5.700,00');
    await userEvent.click(screen.getByRole('button', { name }));
    await expectMixed();
    for (const button of outputs()) expect(button).toBeDisabled();
    expect(saveBlob).not.toHaveBeenCalled();
    expect(api.find('GET', '/sales-reports/ledger/export')).toHaveLength(1);
    // Süzgeçler durur; kapsam değişince rapor yeniden açılır.
    await userEvent.click(within(screen.getByRole('group', { name: 'Hazır aralıklar' })).getAllByRole('button')[0]);
    expect(await table()).toHaveTextContent('€5.700,00');
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it.each([
    ['EUR', '€'],
    ['TRY', '₺'],
    [undefined, '₺'],
  ])('yalnız Kalem listesi XLSX karma dönerse defter, tutarları ve öbür dosyalar yerinde kalır (%s)', async (currency, symbol) => {
    const { api } = renderApp(`/panel/satis-raporlari/ledger?${RANGE}`, { ...signedIn, routes: routes({
      'GET /sales-reports/ledger': currency ? inCurrency(ledger(), currency) : ledger(),
      'GET /sales-reports/items/export': mixedCurrency('EUR', 'TRY'),
      'GET /sales-reports/ledger/export': 'dosya',
    }) });
    expect(await table()).toHaveTextContent(`${symbol}5.700,00`);
    await userEvent.click(screen.getByRole('button', { name: 'Kalem listesi XLSX' }));
    const notice = await screen.findByText(NOTICE);
    expect(notice.closest('[role="alert"]')).toHaveTextContent('(EUR, TRY)');
    expect(saveBlob).not.toHaveBeenCalled();
    expect(await table()).toHaveTextContent(`${symbol}5.700,00`);
    expect(screen.getByRole('region', { name: 'Fiş ortalaması' })).toHaveTextContent(`${symbol}438,46`);
    for (const button of outputs()) expect(button).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Günlük rapor XLSX' }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.anything(), 'ledger.xlsx'));
    expect(api.find('GET', '/sales-reports/items/export')).toHaveLength(1);
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(await table()).toHaveTextContent(`${symbol}5.700,00`);
  });

  it('gün başına sayfalı Excel karma dönerse dosya kaydedilmez, matris kalkar', async () => {
    const matrix: CatalogEntry = { slug: 'matrix', title: 'Matris', group: 'Karşılaştırma', description: '', filters: ['range'] };
    renderApp(`/panel/satis-raporlari/matrix?${RANGE}`, { ...signedIn, routes: routes({ 'GET /sales-reports': [...catalog, matrix], 'GET /sales-reports/matrix': inCurrency({ ...ledger(), slug: 'matrix', title: 'Matris' }, 'EUR'), 'GET /sales-reports/matrix/export': mixedCurrency('EUR', 'TRY') }) });
    expect(await screen.findByRole('table', { name: 'Matris' })).toHaveTextContent('€5.700,00');
    await userEvent.click(screen.getByRole('button', { name: 'Excel · gün başına sayfa' }));
    await expectMixed();
    expect(screen.getByRole('button', { name: 'Excel · gün başına sayfa' })).toBeDisabled();
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it('yenileme karma dönerse aynı raporun önceki tutarları da ekrandan kalkar', async () => {
    let answer: unknown = { ...inCurrency(ledger(), 'EUR'), generatedAt: new Date().toISOString() };
    renderApp(`/panel/satis-raporlari/ledger?${RANGE}`, { ...signedIn, routes: routes({ 'GET /sales-reports/ledger': () => answer }) });
    expect(await table()).toHaveTextContent('€5.700,00');
    for (const button of outputs()) expect(button).toBeEnabled();
    answer = mixedCurrency('EUR', 'TRY');
    await userEvent.click(screen.getByRole('button', { name: /Raporu yenile/ }));
    await expectMixed();
    for (const button of outputs()) expect(button).toBeDisabled();
    // Süzülecek tek kapsam bulunabilsin diye süzgeçler kalır, yeniden deneme önerilmez.
    expect(screen.getByRole('group', { name: 'Süzgeçler' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument();
  });

  it('avro işletmeden lira işletmeye geçince şube seçimi düşer, eski tutar ve yoldaki dosya yeni kapsama taşınmaz', async () => {
    const lira = gate(inCurrency(ledger(), 'TRY'));
    const file = gate('dosya');
    const { api } = renderApp(`/panel/satis-raporlari/ledger?${RANGE}&businessId=${EURO_CAFE}&branchId=berlin`, {
      ...signedIn,
      routes: routes({
        'GET /businesses': [business, { ...business, id: EURO_CAFE, name: 'Berlin Kafe', currency: 'EUR' }],
        'GET /branches': [branch, { ...branch, id: 'berlin', businessId: EURO_CAFE, name: 'Mitte' }],
        'GET /sales-reports/ledger': (req: FakeRequest) => {
          const id = req.query.get('businessId');
          return id === EURO_CAFE ? inCurrency(ledger(), 'EUR') : id === BUSINESS_ID ? lira.route() : mixedCurrency('EUR', 'TRY');
        },
        'GET /sales-reports/ledger/export': file.route,
      }),
    });
    const last = () => api.find('GET', '/sales-reports/ledger').at(-1)!.query;
    const pickBusiness = async (name: string) => {
      await userEvent.click(screen.getByRole('combobox', { name: 'İşletme' }));
      await userEvent.click(await screen.findByRole('option', { name }));
    };
    expect(await table()).toHaveTextContent('€5.700,00');
    await userEvent.click(screen.getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(api.find('GET', '/sales-reports/ledger/export')).toHaveLength(1));

    await pickBusiness('Yılmaz Kafe');
    await waitFor(() => expect(last().get('businessId')).toBe(BUSINESS_ID));
    expect(last().get('branchId')).toBeNull();
    expect(screen.queryByRole('table', { name: 'Gün defteri' })).not.toBeInTheDocument();
    for (const button of outputs()) expect(button).toBeDisabled();
    file.open();
    lira.open();
    expect(await table()).toHaveTextContent('₺5.700,00');
    expect(document.getElementById('sales-report-print')).not.toHaveTextContent('€');
    expect(saveBlob).not.toHaveBeenCalled();

    await pickBusiness('Bütün işletmeler');
    await expectMixed();
    for (const button of outputs()) expect(button).toBeDisabled();
  });
});
