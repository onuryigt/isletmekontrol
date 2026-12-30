/** Pano dağılım kartları, kayan dönemler ve tarih seçicinin uzun kısayolları. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { fittingPresets, DEFAULT_PRESETS } from '../../../components/table/DateRangeField';
import { daysInRange, presetRange, RANGE_PRESET_LABEL } from '../../../lib/dateRange';
import type { PanoPeriod } from '../../../lib/pano';
import type { SalesReport } from '../../../lib/salesReports';
import { ACCOUNT_ID, branch, BRANCH_ID, type FakeRequest, mixedCurrency, ownerAccess, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { reportHref, topShares } from './PanoBreakdowns';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const loc = () => screen.getByTestId('location');

describe('pano dağılım yardımcıları', () => {
  it('payları büyükten küçüğe sıralar, fazlasını "Diğer"de toplar, sıfırları atar', () => {
    const rows = [
      { label: 'Nakit', amount: 100, share: 10, receipts: 4 },
      { label: 'Kart', amount: 600, share: 60, receipts: 20 },
      { label: 'Boş', amount: 0, share: 0, receipts: 0 },
      { label: 'Yemek kartı', amount: 150, share: 15, receipts: 5 },
      { label: 'Online', amount: 80, share: 8, receipts: 3 },
      { label: 'Havale', amount: 40, share: 4, receipts: 1 },
      { label: 'Çek', amount: 30, share: 3, receipts: 1 },
    ];
    const out = topShares(rows, 5);
    expect(out.map((r) => r.label)).toEqual(['Kart', 'Yemek kartı', 'Nakit', 'Online', 'Diğer']);
    expect(out[4]).toEqual({ rest: true, label: 'Diğer', amount: 70, share: 7, receipts: 2 });
    expect(topShares(rows.slice(0, 2))).toHaveLength(2);
  });

  it('rapor bağlantısı aynı dönem, şube ve kırılımla kurulur', () => {
    expect(reportHref('register', { from: '2026-12-01', to: '2026-12-07', branchId: 'b1' }, { groupBy: 'channel' })).toBe('/panel/satis-raporlari/register?from=2026-12-01&to=2026-12-07&branchId=b1&groupBy=channel');
    expect(reportHref('open-checks', { from: '2026-12-01', to: '2026-12-01' })).toBe('/panel/satis-raporlari/open-checks?from=2026-12-01&to=2026-12-01');
  });
});

describe('tarih seçicinin uzun kısayolları', () => {
  const now = new Date(2026, 11, 21);
  it('son 60 ve son 90 gün bugünle biter', () => {
    expect(presetRange('last60', now)).toEqual({ from: '2026-10-23', to: '2026-12-21' });
    expect(daysInRange(presetRange('last90', now))).toBe(90);
    expect(RANGE_PRESET_LABEL.last90).toBe('Son 90 gün');
  });
  it('sayfanın gün sınırını aşan kısayollar listeden çıkar', () => {
    expect(fittingPresets(DEFAULT_PRESETS, undefined, now)).toContain('last90');
    const short = fittingPresets(DEFAULT_PRESETS, 31, now);
    expect(short).toContain('last30');
    expect(short).not.toContain('last60');
    expect(short).not.toContain('last90');
    expect(fittingPresets(DEFAULT_PRESETS, 92, now)).toContain('last90');
  });
});

const period = (preset: PanoPeriod['period']['preset']): PanoPeriod => ({
  period: { preset, label: preset === 'last7' ? 'Son 7 gün' : 'Bugün', from: '2026-12-15', to: '2026-12-21', days: 7, previous: { from: '2026-12-08', to: '2026-12-14', days: 7 }, includesToday: true },
  timeZone: 'Europe/Istanbul',
  asOf: '2026-12-21T10:00:00Z',
  sameTimeCompared: true,
  sales: {
    total: { net: 700_000, previousNet: 500_000, changePct: 40, receipts: 70, avgBasket: 10_000 },
    branches: [{ id: BRANCH_ID, name: 'Merkez', businessId: 'b', businessName: 'Deneme', net: 700_000, receipts: 70, avgBasket: 10_000, previousNet: 500_000, changePct: 40 }],
    daily: [{ day: '2026-12-21', net: 100_000, previousDay: '2026-12-14', previousNet: 80_000 }],
  },
  labor: null,
  trend: null,
});

const report = (slug: string, over: Partial<SalesReport>): SalesReport => ({
  slug, title: slug, description: '', paged: false, limit: 0, offset: 0, branchCount: 1, generatedAt: '2026-12-21T10:00:00Z', columns: [], rows: [], ...over,
});

const reportRoute = (req: FakeRequest) => {
  const slug = req.path.split('/').pop();
  const by = req.query.get('groupBy');
  if (slug === 'register' && by === 'channel') return report('register', { rows: [{ label: 'Masa', amount: 500_000, share: 71.4, receipts: 50 }, { label: 'Paket', amount: 200_000, share: 28.6, receipts: 20 }] });
  if (slug === 'register') return report('register', { rows: [{ label: 'Kredi kartı', amount: 700_000, share: 100, count: 70 }] });
  if (slug === 'sell-counts') return report('sell-counts', { rows: [{ label: 'Çay', quantity: 300, revenue: 9_000 }, { label: 'Tost', quantity: 40, revenue: 8_000 }] });
  if (slug === 'open-checks') return report('open-checks', { count: 0, rows: [], cards: [{ key: 'count', label: 'Açık adisyon', value: 0, kind: 'number' }] });
  return report(String(slug), {});
};

describe('pano dağılım kartları', () => {
  it('"Son 7 gün" seçilir; kartlar rapor uçlarından dolar ve rapora bağlanır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /overview/period': (req: FakeRequest) => period((req.query.get('preset') ?? 'today') as 'today'),
        'GET /sales-reports/register': reportRoute,
        'GET /sales-reports/sell-counts': reportRoute,
        'GET /sales-reports/open-checks': reportRoute,
      },
    });
    const section = await screen.findByRole('region', { name: 'Dönem görünümü' });
    await user.click(within(section).getByRole('button', { name: 'Son 7 gün' }));
    await waitFor(() => expect(loc()).toHaveAttribute('data-search', '?donem=last7'));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/overview/period' && c.query.get('preset') === 'last7')).toBe(true));

    const channels = await within(section).findByRole('region', { name: 'Kanal dağılımı' });
    expect(await within(channels).findByText('Masa')).toBeInTheDocument();
    expect(within(channels).getByText('%71,4')).toBeInTheDocument();
    expect(within(channels).getByRole('img', { name: /Kanal dağılımı: Masa %71,4, Paket %28,6/ })).toBeInTheDocument();
    expect(within(channels).getByRole('link', { name: 'Kanal dağılımı: raporu gör' })).toHaveAttribute('href', '/panel/satis-raporlari/register?from=2026-12-15&to=2026-12-21&groupBy=channel');

    const payments = within(section).getByRole('region', { name: 'Ödeme dağılımı' });
    expect(await within(payments).findByText('Kredi kartı')).toBeInTheDocument();

    const top = within(section).getByRole('region', { name: 'En çok satanlar' });
    const items = await within(top).findAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Çay');
    expect(items[0]).toHaveTextContent('300 adet');

    const open = within(section).getByRole('region', { name: 'Açık adisyonlar' });
    expect(await within(open).findByText('Bu dönemde açık adisyon yok.')).toBeInTheDocument();

    const reportCalls = api.calls.filter((c) => c.path.startsWith('/sales-reports/'));
    // u-pano: kanal ve ödeme kartları önceki eş dönemi de ister; başka kart istemez.
    const previous = reportCalls.filter((c) => c.query.get('from') === '2026-12-08');
    expect([...new Set(previous.map((c) => `${c.path}:${c.query.get('groupBy')}:${c.query.get('to')}`))].sort()).toEqual(['/sales-reports/register:channel:2026-12-14', '/sales-reports/register:payment:2026-12-14']);
    expect(reportCalls.filter((c) => !previous.includes(c)).every((c) => c.query.get('from') === '2026-12-15' && c.query.get('to') === '2026-12-21')).toBe(true);
    // Dönem bugünü içerdiği için yalnız pay farkı yazılır (aynı rakamlar: "aynı").
    expect(within(channels).getByText(/pay farkı/)).toBeInTheDocument();
    expect(within(channels).getAllByText('aynı').length).toBeGreaterThan(0);
  });

  it('satış izni yoksa kartlar ve rapor sorguları hiç çıkmaz', async () => {
    const access = ownerAccess();
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: { ...signedInRoutes({ ...access, modules: { ...access.modules, SALES: false } } as typeof access), 'GET /overview/period': () => period('today') },
    });
    const section = await screen.findByRole('region', { name: 'Dönem görünümü' });
    await waitFor(() => expect(api.calls.some((c) => c.path === '/overview/period')).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(within(section).queryByRole('region', { name: 'Kanal dağılımı' })).not.toBeInTheDocument();
    expect(api.calls.some((c) => c.path.startsWith('/sales-reports/'))).toBe(false);
  });
});

describe('dönem görünümünde kayıtlı para birimi', () => {
  const inCurrency = <T extends object>(body: T, currency: string) => ({ ...body, currency, currencies: [currency] });
  const labor = (): PanoPeriod['labor'] => ({
    total: { cost: 210_000, previousCost: 200_000, minutes: 600, changePct: 5, ratio: 30, previousRatio: null },
    branches: [{ id: BRANCH_ID, name: 'Merkez', businessName: 'Deneme', cost: 210_000, minutes: 600, plannedCost: 0, previousCost: 200_000, changePct: 5, ratio: 30, previousRatio: null }],
    missingRates: [],
  });
  const trend = (): PanoPeriod['trend'] => ({
    weeks: [{ week: '2026-12-07', net: 500_000, partial: false }, { week: '2026-12-14', net: 700_000, partial: true }],
    weekChangePct: null, lastWeekRank: null, best: null, worst: null, fourWeekChangePct: null, sentence: 'Satışlar artıyor.', topRiser: null, topFaller: null,
  });
  const mixed = (over: Partial<PanoPeriod> = {}): PanoPeriod => ({
    ...period('today'), sales: null, trend: null, currency: null, currencies: ['EUR', 'TRY'], laborCurrency: 'TRY', laborCurrencies: ['TRY'],
    currencyTotals: [{ currency: 'EUR', net: 120_000, receipts: 4 }, { currency: 'TRY', net: 300_000, receipts: 6 }], ...over,
  });
  /** İşletme ayarı lira; birim dönem ve rapor yanıtlarından gelir. */
  const open = (answer: Route, report: Route) =>
    renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /branches': [branch, { ...branch, id: 'sube-2', name: 'Moda' }],
        'GET /overview/period': answer,
        'GET /sales-reports/register': report, 'GET /sales-reports/sell-counts': report, 'GET /sales-reports/open-checks': report,
      },
    });
  const view = () => screen.findByRole('region', { name: 'Dönem görünümü' });

  it('satış, eğilim ve dağılım kartları avro kalır; başka birimdeki önceki dönemle fark yazılmaz', async () => {
    open(
      { ...period('today'), currency: 'EUR', currencies: ['EUR'], laborCurrency: 'TRY', laborCurrencies: ['TRY'], labor: labor(), trend: trend() },
      (req: FakeRequest) => {
        const current = req.query.get('from') === '2026-12-15';
        const open = req.path.endsWith('open-checks') ? { cards: [{ key: 'count', label: 'Açık adisyon', value: 2, kind: 'number' as const }, { key: 'total', label: 'Tutar', value: 45_000, kind: 'money' as const }] } : {};
        return inCurrency({ ...reportRoute(req), ...open }, current ? 'EUR' : 'TRY');
      },
    );
    const section = await view();
    expect(await within(section).findByRole('region', { name: 'Net satış · Bugün' })).toHaveTextContent('€7.000');
    expect(within(section).getByRole('region', { name: 'Sepet ortalaması' })).toHaveTextContent('€100');
    const channels = await within(section).findByRole('region', { name: 'Kanal dağılımı' });
    expect(await within(channels).findByText('€5.000')).toBeInTheDocument();
    expect(await within(section).findByText('€90')).toBeInTheDocument(); // en çok satan: Çay
    expect(await within(section).findByText('€450')).toBeInTheDocument(); // açık adisyon
    // Önceki dönem lira: pay farkı da önceki dönem satırı da çıkmaz.
    expect(within(channels).queryByText(/pay farkı|Önceki dönem/)).not.toBeInTheDocument();
    expect(within(channels).queryByText('aynı')).not.toBeInTheDocument();

    // Lira ücret avro ciroya bölünmez.
    const wages = within(section).getByRole('region', { name: 'Personel maliyeti' });
    expect(wages).toHaveTextContent('₺2.100');
    expect(wages).not.toHaveTextContent('%30');
    expect(section.textContent?.match(/₺/g)).toHaveLength(2); // yalnız ücretin toplamı ve şube satırı
  });

  it('karma dönemde her birim ayrı satırdadır; avro şubeden geçince önceki toplam ve dağılım kartları kalkar', async () => {
    const user = userEvent.setup();
    const { api } = open(
      (req: FakeRequest) => (req.query.get('branchId') === BRANCH_ID ? inCurrency({ ...period('today'), trend: trend() }, 'EUR') : mixed({ labor: labor() })),
      (req: FakeRequest) => inCurrency(reportRoute(req), 'EUR'),
    );
    const section = await view();
    const totals = await within(section).findByRole('region', { name: 'Net satış · Bugün' });
    expect(totals).toHaveTextContent(/EUR · 4 fiş€1\.200,00TRY · 6 fiş₺3\.000,00Tek toplam için şube seçin\.$/);
    expect(section).not.toHaveTextContent('4.200');
    expect(within(section).getByRole('region', { name: 'Personel maliyeti' })).not.toHaveTextContent('%30');
    expect(api.calls.some((c) => c.path.startsWith('/sales-reports/'))).toBe(false);

    const pick = async (name: string) => {
      await user.click(within(section).getByRole('combobox', { name: 'Şube' }));
      await user.click(await screen.findByRole('option', { name }));
    };
    await pick('Kadıköy');
    expect(await within(section).findByText('€7.000')).toBeInTheDocument();
    expect(await within(section).findByRole('region', { name: 'Kanal dağılımı' })).toBeInTheDocument();
    expect(loc()).toHaveAttribute('data-search', `?sube=${BRANCH_ID}`);
    await pick('Bütün şubeler');
    await waitFor(() => expect(loc()).toHaveAttribute('data-search', ''));
    expect(await within(section).findByText('Tek toplam için şube seçin.')).toBeInTheDocument();
    expect(section).not.toHaveTextContent('7.000');
    expect(within(section).queryByRole('region', { name: 'Kanal dağılımı' })).not.toBeInTheDocument();
    expect(within(section).queryByText('Haftalık satış eğilimi')).not.toBeInTheDocument();
  });

  it('ücretler farklı birimlerdeyse maliyet toplanmaz, satış kalır', async () => {
    open({ ...inCurrency(period('today'), 'EUR'), labor: labor(), laborCurrency: null, laborCurrencies: ['EUR', 'TRY'] }, (req: FakeRequest) => inCurrency(reportRoute(req), 'EUR'));
    const section = await view();
    expect(await within(section).findByRole('alert')).toHaveTextContent('Birden çok para birimi. Toplam hesaplanmadı. (EUR, TRY)');
    expect(within(section).queryByRole('region', { name: 'Personel maliyeti' })).not.toBeInTheDocument();
    expect(section).not.toHaveTextContent('2.100');
    expect(within(section).getByRole('region', { name: 'Net satış · Bugün' })).toHaveTextContent('€7.000');
  });

  it('dağılım raporu karma dönerse kart tutar yerine nedeni yazar', async () => {
    open(inCurrency(period('today'), 'EUR'), (req: FakeRequest) => (req.query.get('groupBy') === 'channel' ? mixedCurrency('EUR', 'TRY') : inCurrency(reportRoute(req), 'EUR')));
    const channels = await within(await view()).findByRole('region', { name: 'Kanal dağılımı' });
    expect(await within(channels).findByRole('alert')).toHaveTextContent('(EUR, TRY)');
    expect(within(channels).queryByRole('button')).not.toBeInTheDocument();
    expect(channels).not.toHaveTextContent('€');
  });
});
