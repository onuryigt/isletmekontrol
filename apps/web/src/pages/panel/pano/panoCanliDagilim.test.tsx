/**
 * Canlı rozet tıklanınca ve canlı olay gelince kanal, ödeme, en çok satan ve açık
 * adisyon kartları ('sales-report' sorgusu) da tazelenir.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { BranchMovers, PanoPeriod } from '../../../lib/pano';
import type { SalesReport } from '../../../lib/salesReports';
import { ACCOUNT_ID, BRANCH_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import type { StockOutlook } from '../../../lib/stock';
import { renderApp } from '../../../test/render';
import { outlookText } from '../stock/outlook';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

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

describe('saatlik dağılım ve açık masa', () => {
  const mount = (over: Partial<PanoPeriod>) => renderApp('/panel?donem=last7', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /overview/period': { ...period('last7'), ...over } } });
  const sales = period('last7').sales!;
  const days = [...sales.daily, { ...sales.daily[0], day: '2026-12-20' }];

  it('dönemin saatleri ve dönemden bağımsız açık masa; rapor bağlantısı aynı tarihleri taşır', async () => {
    const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, net: hour === 9 ? 700_000 : hour === 3 ? -500 : 0, receipts: hour === 9 ? 70 : 0, previousNet: 0 }));
    mount({ sales: { ...sales, daily: days, hourly }, openNow: { tables: 3, tickets: 6 } });
    expect(await screen.findByText('Şu an açık masa')).toBeInTheDocument();
    expect(screen.getByText('Açık adisyon: 6')).toBeInTheDocument();
    expect(screen.getByText('En yoğun saat · 09:00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Saatlik raporu aç' })).toHaveAttribute('href', '/panel/satis-raporlari/matrix?bucket=hour&from=2026-12-15&to=2026-12-21');
  });

  it('eski sunucuda iki kart da görünmez', async () => {
    mount({ sales: { ...sales, daily: days } });
    await screen.findByText('Sepet ortalaması');
    expect(screen.queryByText('Şu an açık masa')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Saatlik raporu aç' })).not.toBeInTheDocument();
  });
});

describe('artan ve düşen şubeler, kritik stok', () => {
  const shop = (id: string, name: string, net: number, changePct: number) => ({ id, name, businessName: 'Deneme', net, previousNet: 100_000, changePct });
  const trend: NonNullable<PanoPeriod['trend']> = { weeks: [], sentence: '', topRiser: null, topFaller: null } as never;
  const movers: BranchMovers = {
    comparison: { from: '2026-12-14', to: '2026-12-20', previousFrom: '2026-12-07', previousTo: '2026-12-13' },
    risingCount: 7, fallingCount: 1, unchangedCount: 2, notComparedCount: 1,
    rising: [shop('s1', 'Kadıköy', 150_000, 50)], falling: [shop('s2', 'Moda', 80_000, -20)],
    notCompared: [{ id: 's3', name: 'Beşiktaş', businessName: 'Deneme', reason: 'NO_SALES_LAST_WEEK' }],
  };
  const mount = (over: Partial<PanoPeriod>) => renderApp('/panel?donem=last7', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /overview/period': { ...period('last7'), ...over } } });

  it('şubeler haftasıyla listelenir, satışı olmayan şube düşmüş sayılmaz', async () => {
    mount({ trend: { ...trend, movers } });
    const up = await screen.findByRole('list', { name: 'Satışı artan' });
    expect(within(up).getByRole('link', { name: 'Kadıköy' })).toHaveAttribute('href', '/panel?donem=lastWeek&sube=s1');
    const down = screen.getByRole('list', { name: 'Satışı düşen' });
    expect(within(down).getAllByRole('listitem')).toHaveLength(1);
    expect(down).not.toHaveTextContent('Beşiktaş');
    expect(screen.getByText('Beşiktaş: Geçen hafta satış yok')).toBeInTheDocument();
    expect(screen.getByText('Listede olmayan şube: 6')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Şube raporu' })).toHaveAttribute('href', '/panel/satis-raporlari/branches?from=2026-12-14&to=2026-12-20');
  });

  it('aynı kaldı sınırı seçilince o sınırla yeniden sorulur, seçim hatırlanır; eski sunucuda seçici yoktur', async () => {
    const user = userEvent.setup();
    const answer = (req: FakeRequest) => {
      const flatPct = Number(req.query.get('flatPct') ?? 0);
      return { ...period('last7'), trend: { ...trend, movers: flatPct ? { ...movers, flatPct, risingCount: 0, rising: [], unchangedCount: 9 } : { ...movers, flatPct } } };
    };
    const open = () => renderApp('/panel?donem=last7', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /overview/period': answer } });
    const { api, unmount } = open();
    const pick = await screen.findByRole('combobox', { name: 'Aynı kaldı sayılan değişim' });
    expect(pick).toHaveTextContent('Yalnız hiç değişmeyen');
    expect(api.find('GET', '/overview/period').every((c) => !c.query.has('flatPct'))).toBe(true);
    await user.click(pick);
    await user.click(await screen.findByRole('option', { name: '%5 ve altı' }));
    expect(await screen.findByText(/Aynı kalan şube: 9/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Kadıköy' })).toBeNull();
    expect(api.find('GET', '/overview/period').at(-1)!.query.get('flatPct')).toBe('5');
    unmount();
    open();
    expect(await screen.findByText(/Aynı kalan şube: 9/)).toBeInTheDocument();
    cleanup();
    mount({ trend: { ...trend, movers } });
    expect(await screen.findByRole('link', { name: 'Kadıköy' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Aynı kaldı sayılan değişim' })).toBeNull();
    localStorage.removeItem('ik.panel.sube-sabit');
  });

  it('tek şubede ve eski sunucuda kart çıkmaz', async () => {
    mount({ trend: { ...trend, movers: null } });
    await screen.findByText('Sepet ortalaması');
    expect(screen.queryByText('Satışı artan ve düşen şubeler')).not.toBeInTheDocument();
  });

  it('kritik ürünün kaç gün yeteceği ya da nedeni yazılır; bilgi yoksa boş kalır', () => {
    const o = (state: StockOutlook['state'], daysLeft: number | null = null, dailyUse: number | null = null) => outlookText({ state, daysLeft, dailyUse, historyDays: 28 }, 'kg');
    expect(o('DAYS', 2.5, 1.2)).toBe('Kalan gün: 2,5 · günde 1,2 kg');
    expect(o('DAYS', 0.4, 5)).toBe('Bir günden az yeter · günde 5 kg');
    expect(o('OUT')).toBe('Stok bitti');
    expect(o('NO_USE')).toBe('Son 28 günde kullanım yok');
    expect(o('PRODUCTION')).toMatch(/Üretimde/);
    expect(outlookText(undefined, 'kg')).toBe('');
    expect(outlookText(null, 'kg')).toBe('');
  });
});

describe('pano dağılım kartları', () => {
  const REPORTS = ['open-checks', 'sell-counts', 'register'];
  const setup = async () => {
    let push: (text: string) => void = () => undefined;
    const stream = () => new Response(new ReadableStream<Uint8Array>({ start: (c) => { push = (s) => c.enqueue(new TextEncoder().encode(s)); } }), { headers: { 'Content-Type': 'text/event-stream' } });
    const view = renderApp('/panel', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /overview/pano-stream': stream, 'GET /overview/period': period('today'), 'GET /sales-reports/register': reportRoute, 'GET /sales-reports/sell-counts': reportRoute, 'GET /sales-reports/open-checks': reportRoute },
    });
    const badge = await screen.findByTestId('pano-live-badge');
    await waitFor(() => expect(badge).toHaveTextContent(/^Canlı · /));
    const counts = () => REPORTS.map((slug) => view.api.find('GET', '/sales-reports/' + slug).length);
    await waitFor(() => expect(Math.min(...counts())).toBeGreaterThan(0));
    return { ...view, badge, counts, before: counts(), changed: () => push('event: changed\ndata: {}\n\n') };
  };

  it('canlı rozete tıklayınca dağılım kartları da tazelenir', async () => {
    const { api, badge, counts, before, unmount } = await setup();
    const periods = api.find('GET', '/overview/period').length;
    await userEvent.click(badge);
    await waitFor(() => expect(api.find('GET', '/overview/period')).toHaveLength(periods + 1));
    await waitFor(() => expect(counts().every((n, i) => n > before[i])).toBe(true));
    unmount();
  });

  it('canlı olay gelince dağılım kartları da tazelenir', async () => {
    const { api, counts, before, changed, unmount } = await setup();
    const periods = api.find('GET', '/overview/period').length;
    changed();
    await waitFor(() => expect(api.find('GET', '/overview/period')).toHaveLength(periods + 1));
    await waitFor(() => expect(counts().every((n, i) => n > before[i])).toBe(true));
    unmount();
  });
});
