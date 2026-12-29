/** Anasayfa: stok nabzı kırılımı, izinler, doğum günleri, son muhasebe kayıtları ve tazelik rozeti. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { HomePeople, RecentEntries, StockPulse } from '../../../lib/panoHome';
import { birthdayText, coverageText, pulseHref } from '../../../lib/panoHome';
import { ACCOUNT_ID, BRANCH_ID, type FakeRequest, ownerAccess, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { overview } from '../stock/fixtures';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const pulse = (over: Partial<StockPulse> = {}): StockPulse => ({
  period: { from: '2026-12-21', to: '2026-12-21', label: 'Bugün', includesToday: true },
  asOf: '2026-12-21T10:00:00Z',
  costAvailable: true,
  salesAllowed: true,
  branchCount: 1,
  lines: [
    { kind: 'sale', label: 'Satış', quantity: 40, value: 1_200_000, revenue: 1_100_000, cost: 300_000, items: 6, knownItems: 5, unknown: ['Kumru'] },
    { kind: 'waste', label: 'Zayi (fire)', quantity: 3, value: null, revenue: null, cost: 15_000, items: 2, knownItems: 2, unknown: [] },
    { kind: 'treat', label: 'İkram', quantity: 4, value: 40_000, revenue: null, cost: 9_000, items: 2, knownItems: 2, unknown: [] },
    { kind: 'staff', label: 'Personel tüketimi', quantity: 2, value: 30_000, revenue: null, cost: 0, items: 1, knownItems: 0, unknown: ['Tost'] },
  ],
  coverage: { items: 10, known: 8 },
  ...over,
});

const people = (over: Partial<HomePeople> = {}): HomePeople => ({
  today: '2026-12-21',
  leaves: {
    weekFrom: '2026-12-21',
    weekTo: '2026-12-27',
    approvedCount: 1,
    onLeaveToday: 1,
    approved: [{ id: 'l1', membershipId: 'p1', personName: 'Ayşe Demir', type: 'ANNUAL', typeLabel: 'Yıllık izin', startDate: '2026-12-21', endDate: '2026-12-23', startTime: null, endTime: null, onLeaveToday: true }],
    pendingCount: 2,
    pending: [
      { id: 'l2', membershipId: 'p2', personName: 'Mehmet Kaya', type: 'EXCUSE', typeLabel: 'Mazeret izni', startDate: '2026-12-24', endDate: '2026-12-24', startTime: '10:00', endTime: '12:00', onLeaveToday: false },
      { id: 'l3', membershipId: 'p3', personName: 'Zeynep Ak', type: 'ANNUAL', typeLabel: 'Yıllık izin', startDate: '2026-12-29', endDate: '2026-12-30', startTime: null, endTime: null, onLeaveToday: false },
    ],
  },
  birthdays: {
    from: '2026-12-21',
    to: '2026-12-27',
    items: [
      { membershipId: 'p4', personName: 'Can Öz', date: '2026-12-21', monthDay: '12-21', inDays: 0 },
      { membershipId: 'p5', personName: 'Elif Su', date: '2026-12-25', monthDay: '12-25', inDays: 4 },
    ],
  },
  ...over,
});

const entries: RecentEntries = {
  canInvoices: true,
  canExpenses: true,
  items: [
    { id: 'i1', source: 'INVOICE', kind: 'PURCHASE', kindLabel: 'Gider faturası', title: 'Toptancı A', documentNo: 'GF-12', date: '2026-12-20', amount: 250_000, direction: 'out', status: 'PENDING', statusLabel: 'Onay bekliyor', branchName: 'Merkez', createdByName: 'Onur', createdAt: '2026-12-21T09:00:00Z' },
    { id: 'e1', source: 'EXPENSE', kind: 'EXPENSE', kindLabel: 'Gider', title: 'Kırtasiye', documentNo: null, date: '2026-12-20', amount: 12_000, direction: 'out', status: null, statusLabel: 'Ofis', branchName: 'Merkez', createdByName: 'Onur', createdAt: '2026-12-21T08:00:00Z' },
    { id: 'c1', source: 'INVOICE', kind: 'COLLECTION', kindLabel: 'Tahsilat', title: 'Müşteri B', documentNo: 'T-3', date: '2026-12-19', amount: 80_000, direction: 'in', status: 'APPROVED', statusLabel: 'Onaylı', branchName: 'Merkez', createdByName: 'Onur', createdAt: '2026-12-20T08:00:00Z' },
  ],
};

const homeAccess = () => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, STOCK_VIEW: 'ACCOUNT', FINANCE_VIEW: 'ACCOUNT' } } as typeof a;
};

const homeRoutes = (over: Record<string, unknown> = {}) => ({
  ...signedInRoutes(homeAccess()),
  'GET /stock/overview': overview({ criticalCount: 1 }),
  'GET /overview/stock-pulse': () => pulse(),
  'GET /overview/people': () => people(),
  'GET /overview/recent-entries': () => entries,
  ...over,
});

describe('anasayfa yardımcıları', () => {
  it('rapor bağlantıları aynı dönem ve şubeyle kurulur', () => {
    const r = { from: '2026-12-15', to: '2026-12-21', branchId: 'b1' };
    expect(pulseHref('sale', r)).toBe('/panel/satis-raporlari/sell-counts?from=2026-12-15&to=2026-12-21&branchId=b1');
    expect(pulseHref('treat', r)).toBe('/panel/satis-raporlari/treats?from=2026-12-15&to=2026-12-21&branchId=b1');
    expect(pulseHref('staff', r)).toBe('/panel/satis-ekrani/odeme-raporlari?sekme=personel&bas=2026-12-15&bit=2026-12-21&sube=b1');
    expect(pulseHref('waste', { from: '2026-12-15', to: '2026-12-21' })).toBe('/panel/stok/zayi?bas=2026-12-15&bit=2026-12-21');
  });
  it('doğum günü yalnız gün ve ayla yazılır; kapsama notu', () => {
    expect(birthdayText({ monthDay: '12-21', inDays: 0 })).toBe('Bugün');
    expect(birthdayText({ monthDay: '12-22', inDays: 1 })).toBe('Yarın');
    expect(birthdayText({ monthDay: '01-02', inDays: 5 })).toBe('2 Ocak');
    expect(coverageText({ items: 10, known: 8 })).toBe('8/10 kalemin maliyeti biliniyor');
  });
});

describe('anasayfa kartları', () => {
  it('stok nabzı dört satırı, maliyeti, kapsamayı ve kritik uyarıyı gösterir; satırlar rapora bağlanır', async () => {
    const { api } = renderApp('/panel?donem=last7', { ...signedIn, routes: homeRoutes() });
    const card = await screen.findByRole('region', { name: 'Stok nabzı' });
    const table = await within(card).findByRole('table', { name: 'Dönemin stok tüketimi' });
    const rows = within(table).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Tür'),
      expect.stringMatching(/Satış.*12\.000.*en az.*3\.000/),
      expect.stringMatching(/Zayi \(fire\).*3 kayıt.*–.*150/),
      expect.stringMatching(/İkram.*400.*90/),
      expect.stringMatching(/Personel tüketimi.*300.*en az/),
    ]);
    expect(within(card).getByRole('link', { name: 'İkram: raporu gör' })).toHaveAttribute('href', '/panel/satis-raporlari/treats?from=2026-12-21&to=2026-12-21');
    expect(within(card).getByText('8/10 kalemin maliyeti biliniyor')).toBeInTheDocument();
    expect(within(card).getByText(/2 kalemin maliyeti bilinmiyor.*Kumru, Tost/)).toBeInTheDocument();
    expect(within(card).getByText('1 ürün kritik seviyede')).toBeInTheDocument();
    await waitFor(() => expect(api.calls.some((c) => c.path === '/overview/stock-pulse' && c.query.get('preset') === 'last7')).toBe(true));
  });

  it('stok modülü kapalıysa maliyet sütunu yerine açıklama çıkar', async () => {
    renderApp('/panel', { ...signedIn, routes: homeRoutes({ 'GET /overview/stock-pulse': () => pulse({ costAvailable: false, coverage: null }) }) });
    const card = await screen.findByRole('region', { name: 'Stok nabzı' });
    await within(card).findByRole('table', { name: 'Dönemin stok tüketimi' });
    expect(within(card).queryByRole('columnheader', { name: 'Maliyet' })).not.toBeInTheDocument();
    expect(within(card).getByText('Maliyet, stok modülü açıkken reçetelerden hesaplanır.')).toBeInTheDocument();
  });

  it('izinler, doğum günleri ve son muhasebe kayıtları listelenir; yıl yazılmaz', async () => {
    renderApp('/panel', { ...signedIn, routes: homeRoutes() });
    const leaves = await screen.findByRole('region', { name: 'İzinler' });
    expect(await within(leaves).findByText('2 talep onay bekliyor')).toBeInTheDocument();
    expect(within(leaves).getByRole('list', { name: 'Bekleyen izin talepleri' })).toHaveTextContent('Mehmet Kaya · Mazeret izni');
    expect(within(leaves).getByRole('list', { name: 'Bu haftanın onaylı izinleri' })).toHaveTextContent('Ayşe Demir');
    expect(within(leaves).getByRole('link', { name: 'İzinlere git' })).toHaveAttribute('href', '/panel/izinler');

    const bdays = screen.getByRole('region', { name: 'Doğum günleri' });
    const list = within(bdays).getByRole('list', { name: 'Yaklaşan doğum günleri' });
    expect(list).toHaveTextContent('Can Öz');
    expect(list).toHaveTextContent('Bugün');
    expect(list).toHaveTextContent('25 Aralık');
    expect(list.textContent).not.toMatch(/19\d\d|20\d\d|yaş/);

    const ledger = await screen.findByRole('region', { name: 'Son muhasebe kayıtları' });
    const items = await within(ledger).findAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(within(ledger).getByRole('link', { name: 'Toptancı A' })).toHaveAttribute('href', '/panel/finans/faturalar?belge=i1');
    expect(within(ledger).getByRole('link', { name: 'Kırtasiye' })).toHaveAttribute('href', '/panel/finans/giderler');
    expect(items[0]).toHaveTextContent('Onay bekliyor');
    expect(within(ledger).getByLabelText(/Giriş/)).toHaveTextContent('+');
  });

  it('son muhasebe kayıtları türe göre sekmelenir; süzgeci sunucu yapar, sekmeler boş türde de durur', async () => {
    const user = userEvent.setup();
    const kinds = ['PURCHASE', 'SALES', 'PAYMENT', 'COLLECTION', 'DISPATCH', 'EXPENSE'];
    const { api } = renderApp('/panel', { ...signedIn, routes: homeRoutes({
      'GET /overview/recent-entries': (r: FakeRequest) => {
        const kind = r.query.get('kind');
        return { ...entries, kinds, items: kind ? (kind === 'SALES' ? [] : [{ ...entries.items[0], id: 'eski', title: 'Aylar önceki toptancı' }]) : entries.items };
      },
    }) });
    const card = await screen.findByRole('region', { name: 'Son muhasebe kayıtları' });
    expect((await within(card).findAllByRole('tab')).map((x) => x.textContent)).toEqual(['Tümü', 'Gider faturası', 'Gelir faturası', 'Ödeme', 'Tahsilat', 'İrsaliye', 'Gider']);
    await user.click(within(card).getByRole('tab', { name: 'Gider faturası' }));
    expect(await within(card).findByText('Aylar önceki toptancı')).toBeInTheDocument();
    expect(within(card).queryByText('Kırtasiye')).not.toBeInTheDocument();
    expect(api.find('GET', '/overview/recent-entries').some((c) => c.query.get('kind') === 'PURCHASE')).toBe(true);
    await user.click(within(card).getByRole('tab', { name: 'Gelir faturası' }));
    expect(await within(card).findByText('Bu türde kayıt yok.')).toBeInTheDocument();
    expect(within(card).getAllByRole('tab')).toHaveLength(7);
  });

  it('boş durumlar', async () => {
    renderApp('/panel', {
      ...signedIn,
      routes: homeRoutes({
        'GET /overview/people': () => people({ leaves: { weekFrom: '2026-12-21', weekTo: '2026-12-27', approvedCount: 0, onLeaveToday: 0, approved: [], pendingCount: 0, pending: [] }, birthdays: { from: '2026-12-21', to: '2026-12-27', items: [] } }),
        'GET /overview/recent-entries': () => ({ items: [], canInvoices: true, canExpenses: false }),
      }),
    });
    const leaves = await screen.findByRole('region', { name: 'İzinler' });
    expect(await within(leaves).findByText('Bu hafta onaylı izin yok.')).toBeInTheDocument();
    expect(screen.getByText('Önümüzdeki 30 günde doğum günü yok.')).toBeInTheDocument();
    expect(await screen.findByText('Henüz fatura, ödeme, tahsilat ya da gider kaydı yok.')).toBeInTheDocument();
  });

  it('sunucu bölümü boş verirse (yetki yok) kart görünmez', async () => {
    renderApp('/panel', { ...signedIn, routes: homeRoutes({ 'GET /overview/people': () => people({ leaves: null, birthdays: null }) }) });
    await screen.findByRole('region', { name: 'Stok nabzı' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'İzinler' })).not.toBeInTheDocument());
    expect(screen.queryByRole('region', { name: 'Doğum günleri' })).not.toBeInTheDocument();
  });

  it('personel bu kartları ve uçları hiç görmez', async () => {
    const { api } = renderApp('/panel', { ...signedIn, routes: { ...signedInRoutes(staffAccess()) } });
    await new Promise((r) => setTimeout(r, 80));
    expect(screen.queryByRole('region', { name: 'İzinler' })).not.toBeInTheDocument();
    expect(api.calls.some((c) => c.path.startsWith('/overview/people') || c.path.startsWith('/overview/stock-pulse') || c.path.startsWith('/overview/recent-entries'))).toBe(false);
  });

  it('"Canlı · ss:dd" rozeti tıklanınca pano verisini tazeler', async () => {
    const user = userEvent.setup();
    let n = 0;
    const { api } = renderApp('/panel', { ...signedIn, routes: homeRoutes({ 'GET /overview/stock-pulse': (_: FakeRequest) => (n++, pulse()) }) });
    const badge = await screen.findByTestId('pano-live-badge');
    await waitFor(() => expect(badge).toHaveTextContent(/^Canlı · \d{2}:\d{2}$/));
    expect(badge).toHaveAccessibleName(/5 dakikada bir kendiliğinden tazelenir/);
    const before = api.calls.filter((c) => c.path === '/overview/stock-pulse').length;
    await user.click(badge);
    await waitFor(() => expect(api.calls.filter((c) => c.path === '/overview/stock-pulse').length).toBeGreaterThan(before));
    expect(n).toBeGreaterThan(1);
    void BRANCH_ID;
  });

  const freshness = (stale: number) => ({ asOf: '2026-12-21T10:00:00Z', sources: [], counts: { OK: 1, STALE: stale, ERROR: 0, NEVER: 0, PAUSED: 0 } });
  const count = (api: ReturnType<typeof renderApp>['api'], path: string) => api.find('GET', path).length;

  it('canlı akıştan "değişti" gelince pano hemen, tıklamadan tazelenir', async () => {
    let push: (text: string) => void = () => undefined;
    const stream = () => new Response(new ReadableStream<Uint8Array>({ start: (c) => { push = (s) => c.enqueue(new TextEncoder().encode(s)); } }), { headers: { 'Content-Type': 'text/event-stream' } });
    const { api, unmount } = renderApp('/panel', { ...signedIn, routes: homeRoutes({ 'GET /overview/pano-stream': stream }) });
    await waitFor(() => expect(screen.getByTestId('pano-live-badge')).toHaveTextContent(/^Canlı · \d{2}:\d{2}$/));
    expect(count(api, '/overview/pano-stream')).toBe(1);
    const before = count(api, '/overview/stock-pulse');
    push('event: ping\ndata: {}\n\n');
    await new Promise((r) => setTimeout(r, 50));
    expect(count(api, '/overview/stock-pulse')).toBe(before);
    push('event: changed\ndata: {}\n\n');
    await waitFor(() => expect(count(api, '/overview/stock-pulse')).toBe(before + 1));
    unmount();
  });

  it('kendiliğinden yenilenir: uyarılar 2, pano 5 dakikada bir', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'], shouldAdvanceTime: true });
    try {
      const { api, unmount } = renderApp('/panel', { ...signedIn, routes: homeRoutes({ 'GET /overview/today': { asOf: '2026-12-21T10:00:00Z', presence: null, attention: { total: 0, items: [] } } }) });
      await waitFor(() => expect(screen.getByTestId('pano-live-badge')).toHaveTextContent(/^Canlı · \d{2}:\d{2}$/));
      await waitFor(() => expect(count(api, '/overview/today')).toBeGreaterThan(0));
      const [alerts, pano] = [count(api, '/overview/today'), count(api, '/overview/stock-pulse')];
      await vi.advanceTimersByTimeAsync(110_000);
      expect([count(api, '/overview/today'), count(api, '/overview/stock-pulse')]).toEqual([alerts, pano]);
      await vi.advanceTimersByTimeAsync(20_000);
      await waitFor(() => expect(count(api, '/overview/today')).toBe(alerts + 1));
      expect(count(api, '/overview/stock-pulse')).toBe(pano);
      await vi.advanceTimersByTimeAsync(180_000);
      await waitFor(() => expect(count(api, '/overview/stock-pulse')).toBe(pano + 1));
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('kasa verisi gecikince rozetin rengi değişir ve nedeni yazılır', async () => {
    const dot = async (stale: number) => {
      const view = renderApp('/panel', { ...signedIn, routes: homeRoutes({ 'GET /overview/freshness': freshness(stale) }) });
      await waitFor(() => expect(count(view.api, '/overview/freshness')).toBeGreaterThan(0));
      const badge = await screen.findByTestId('pano-live-badge');
      await waitFor(() => expect(badge).toHaveTextContent(/^Canlı · /));
      const late = /bazı kasa kaynaklarından veri gecikiyor/;
      if (stale) await waitFor(() => expect(badge).toHaveAccessibleName(late));
      else expect(badge).not.toHaveAccessibleName(late);
      const color = getComputedStyle(badge.querySelector('[aria-hidden]')!.firstElementChild ?? badge.querySelector('[aria-hidden]')!).backgroundColor;
      view.unmount();
      return color;
    };
    const ok = await dot(0);
    const late = await dot(1);
    expect(ok).toMatch(/^rgb/);
    expect(late).toMatch(/^rgb/);
    expect(late).not.toBe(ok);
  });
});

describe('stok nabzında kayıtlı para birimi', () => {
  it('tek birimde satış ve maliyet o birimde yazılır; karma dönemde satırlar yerine nedeni çıkar', async () => {
    const first = renderApp('/panel', { ...signedIn, routes: homeRoutes({ 'GET /overview/stock-pulse': pulse({ currency: 'EUR', currencies: ['EUR'] }) }) });
    const table = await screen.findByRole('table', { name: 'Dönemin stok tüketimi' });
    expect(within(table).getByRole('row', { name: /^Satış/ })).toHaveTextContent('€12.000');
    expect(within(table).getByRole('row', { name: /^Zayi/ })).toHaveTextContent('€150');
    expect(screen.getByText(/indirimler düşülmüş ciro €11\.000/)).toBeInTheDocument();
    expect(table).not.toHaveTextContent('₺');
    first.unmount();

    renderApp('/panel', { ...signedIn, routes: homeRoutes({ 'GET /overview/stock-pulse': pulse({ lines: [], coverage: null, currency: null, currencies: ['EUR', 'TRY'] }) }) });
    const card = await screen.findByRole('region', { name: 'Stok nabzı' });
    expect(await within(card).findByRole('alert')).toHaveTextContent('Birden çok para birimi. Toplam hesaplanmadı. (EUR, TRY)');
    expect(within(card).queryByRole('table', { name: 'Dönemin stok tüketimi' })).not.toBeInTheDocument();
    expect(within(card).queryByText(/tüketimi yok/)).not.toBeInTheDocument();
  });
});
