/** Ana sayfa kartları: şube başına kasa verisi, kritik stoğun kaç gün yeteceği ve haftalık şube farkları. */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { LANGS, readLanguage } from '../../../../scripts/i18n-lib.mjs';
import { __resetLanguageSync } from '../../../components/shell/LanguageMenu';
import { setLanguage } from '../../../i18n';
import type { BranchFreshness, BranchMovers, PanoFreshness, PanoPeriod } from '../../../lib/pano';
import type { StockOutlook, StockOverview } from '../../../lib/stock';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { BranchChanges, BranchDataRows, lateCount, StockEstimate } from './PanoAttention';

const src = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const NOW = '2026-12-22T10:00:00Z';
const LONG = 'Çekmeköy-Taşdelen-Alemdağ-Bahçelievler-Mahallesi-Uzun-Adlı-Şube';

const fresh = (over: Partial<BranchFreshness> = {}): BranchFreshness => ({
  branchId: 'b1', branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', state: 'FRESH', late: false, openNow: true,
  lastSaleAt: '2026-12-22T09:55:00Z', lastDataAt: '2026-12-22T09:55:00Z', lastSyncOkAt: null, minutesSince: 5, limitMinutes: 60, sourceName: 'Ana kasa', ...over,
});
const source = (over: Partial<PanoFreshness['sources'][number]> = {}): PanoFreshness['sources'][number] => ({
  id: 's1', name: 'Ana kasa', kind: 'PULL', branchName: 'Kadıköy', lastDataAt: '2026-12-22T09:55:00Z', minutesSince: 5, staleAfterMinutes: 60, state: 'FRESH', error: null, ...over,
});
const freshness = (over: Partial<PanoFreshness> = {}): PanoFreshness => ({ asOf: NOW, sources: [], counts: { FRESH: 0, LATE: 0, STALE: 0, NEVER: 0, ERROR: 0 }, ...over });
const many = (n: number, over: Partial<BranchFreshness> = {}) => Array.from({ length: n }, (_, i) => fresh({ branchId: `b${i}`, branchName: `Şube ${i + 1}`, ...over }));

const change = (over: Partial<BranchMovers['rising'][number]> = {}) => ({ id: 'r1', name: 'Moda', businessName: 'Yılmaz Kafe', net: 112_550, previousNet: 100_000, changePct: 12.5, salesDays: 7, previousSalesDays: 7, ...over });
const movers = (over: Partial<BranchMovers> = {}): BranchMovers => ({
  comparison: { from: '2026-12-14', to: '2026-12-20', previousFrom: '2026-12-07', previousTo: '2026-12-13' },
  risingCount: 1, fallingCount: 1, unchangedCount: 0, notComparedCount: 0,
  rising: [change()], falling: [change({ id: 'f1', name: 'Beşiktaş', net: 60_000, changePct: -40 })], notCompared: [], ...over,
});

type Trend = NonNullable<PanoPeriod['trend']>;
const trend = (over: Partial<Trend> = {}): Trend => ({
  weeks: [{ week: '2026-12-14', net: 172_550, partial: false }], weekChangePct: null, lastWeekRank: null, best: null, worst: null, fourWeekChangePct: null,
  sentence: 'Haftanın özeti.', topRiser: null, topFaller: null, ...over,
});
const period = (over: Partial<PanoPeriod> = {}): PanoPeriod => ({
  period: { preset: 'today', label: 'Bugün', from: '2026-12-22', to: '2026-12-22', days: 1, previous: { from: '2026-12-21', to: '2026-12-21', days: 1 }, includesToday: true },
  timeZone: 'Europe/Istanbul', asOf: NOW, sameTimeCompared: true, sales: null, labor: null, trend: trend({ movers: movers() }), ...over,
});

const critical = (i: number, over: Partial<StockOverview['critical'][number]> = {}): StockOverview['critical'][number] =>
  ({ productId: `p${i}`, name: `Ürün ${i}`, code: `STK-${i}`, branchId: BRANCH_ID, branchName: 'Kadıköy', quantity: 2, criticalLevel: 5, unit: 'kg', ...over });
const stock = (rows: StockOverview['critical'], criticalCount = rows.length): StockOverview => ({
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', stockValue: 0 }], productCount: 20, warehouseCount: 1, stockValue: 0, unpricedCount: 0, criticalCount, critical: rows, recentMovements: [],
  wasteWeek: { from: '2026-12-21', to: '2026-12-22', count: 0, cost: 0, previousCount: 0, previousCost: 0, byReason: [] },
  entryMonth: { from: '2026-12-01', to: '2026-12-22', count: 0, total: 0 }, can: { entry: false, waste: false, adjust: false, manage: false },
});

/** Sahip; `drop` izinleri çıkarır. Stok izni örnek sahipte yoktur, burada eklenir. */
function access(...drop: string[]) {
  const a = ownerAccess();
  a.permissions = { ...a.permissions, STOCK_VIEW: 'ACCOUNT' };
  for (const k of drop) delete a.permissions[k];
  return a;
}
function open(over: Record<string, Route> = {}, who = access(), path = '/panel') {
  return renderApp(path, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(who),
      'GET /overview/period': period(),
      'GET /overview/freshness': freshness({ branches: [fresh()], branchTotal: 1, lateCount: 0, sources: [source()] }),
      'GET /stock/overview': stock([critical(1)]),
      ...over,
    },
  });
}
const card = (name: string) => screen.findByRole('region', { name }, { timeout: 30_000 });
const badge = (label: string) => screen.getByText(label).closest('[data-status]')?.getAttribute('data-status');

describe('şube başına kasa verisi', () => {
  it.each<[string, Partial<BranchFreshness>, string, string]>([
    ['kaynak yok', { state: 'NO_SOURCE', openNow: null, minutesSince: null, limitMinutes: null, sourceName: null }, 'Kaynak belirsiz', 'locked'],
    ['durdurulmuş', { state: 'PAUSED', openNow: false, minutesSince: null, sourceName: null }, 'Durduruldu', 'locked'],
    ['bağlantı hatası, şube kapalı', { state: 'ERROR', late: true, openNow: false }, 'Bağlantı hatası', 'critical'],
    ['hiç veri gelmedi ve süre aşıldı', { state: 'NEVER', late: true, minutesSince: null, lastSaleAt: null }, 'Hiç veri gelmedi', 'behind'],
    ['hiç veri gelmedi, süre dolmadı', { state: 'NEVER', minutesSince: null, lastSaleAt: null }, 'Hiç veri gelmedi', 'locked'],
    ['gecikmeli', { state: 'LATE', late: true, minutesSince: 90 }, 'Gecikmeli', 'behind'],
    ['uzun süredir sessiz', { state: 'STALE', late: true, minutesSince: 500 }, 'Gecikmeli', 'behind'],
    ['kapanmadan önce gecikmiş', { state: 'STALE', late: true, openNow: false, minutesSince: 900 }, 'Gecikmeli', 'behind'],
    ['mesai dışında sessiz', { state: 'STALE', openNow: false, minutesSince: 600 }, 'Mesai dışında', 'locked'],
    ['yeni açıldı, gece sessizliği sayılmaz', { state: 'STALE', openNow: true, minutesSince: 600 }, 'Gecikme sınırı aşılmadı', 'locked'],
    ['güncel, saat girilmemiş', { openNow: null }, 'Güncel', 'ahead'],
  ])('%s: tek durum yazar', (_ad, over, label, tone) => {
    const { container } = render(<BranchDataRows f={freshness({ branches: [fresh(over)] })}>{null}</BranchDataRows>);
    expect(badge(label)).toBe(tone);
    expect(container.querySelectorAll('[data-status]')).toHaveLength(1);
    expect(container.textContent).not.toMatch(/null|undefined|NaN/);
  });

  it('son veri süresi yoksa son satış zamanı yazılır; ikisi de yoksa boş kalır', () => {
    render(<BranchDataRows f={freshness({ branches: [
      fresh({ branchId: 'a', branchName: 'A', minutesSince: 0 }),
      fresh({ branchId: 'b', branchName: 'B', state: 'PAUSED', minutesSince: null, sourceName: null }),
      fresh({ branchId: 'c', branchName: 'C', state: 'NO_SOURCE', minutesSince: null, lastSaleAt: null, sourceName: null, businessName: 'Tek Kafe' }),
    ] })}>{null}</BranchDataRows>);
    expect(screen.getByText('Yılmaz Kafe · Ana kasa · Son veri az önce')).toBeInTheDocument();
    expect(screen.getByText(/^Yılmaz Kafe · Son satış · .*\d\d:\d\d$/)).toBeInTheDocument();
    expect(screen.getByText('Tek Kafe')).toBeInTheDocument();
  });

  it('ilk dört şube açıkta, kalanı açılır listede; toplam listeden büyükse kaç şubenin gösterildiği yazılır', () => {
    const { container } = render(<BranchDataRows f={freshness({ branches: many(50), branchTotal: 73, lateCount: 0 })}>{null}</BranchDataRows>);
    const more = screen.getByText('Diğer şubeler (46)').closest('details')!;
    expect(more).not.toHaveAttribute('open');
    expect(more.querySelectorAll('[data-status]')).toHaveLength(46);
    expect(container.querySelectorAll('[data-status]')).toHaveLength(50);
    expect(screen.getByText('73 şubeden ilk 50 tanesi gösteriliyor')).toBeInTheDocument();
    cleanup();
    render(<BranchDataRows f={freshness({ branches: many(4), branchTotal: 4 })}>{null}</BranchDataRows>);
    expect(screen.queryByText(/Diğer şubeler|tanesi gösteriliyor/)).toBeNull();
  });

  it('gecikme sayısı sunucunun toplamıdır; toplam gelmezse satırlardan, şube satırı gelmezse kaynaklardan sayılır', () => {
    expect(lateCount(freshness({ branches: many(50, { late: true, state: 'LATE' }), branchTotal: 73, lateCount: 61 }))).toBe(61);
    expect(lateCount(freshness({ branches: [fresh(), fresh({ branchId: 'b2', late: true })] }))).toBe(1);
    expect(lateCount(freshness({ sources: [source(), source({ id: 's2', state: 'LATE' }), source({ id: 's3', state: 'ERROR' })] }))).toBe(2);
    expect(lateCount(freshness({ branches: [], sources: [source()] }))).toBe(0);
  });

  it('kart başlığı listenin uzunluğunu değil bütün şubelerin sayısını yazar', async () => {
    open({ 'GET /overview/freshness': freshness({ branches: many(50), branchTotal: 73, lateCount: 61 }) });
    expect(await within(await card('Kasa verisi')).findByText('73 şube · 61 gecikme')).toBeInTheDocument();
  });

  it('şube müdürü: kaynak listesi boşken şubesinin durumu görünür, kaynak bölümü ve sayfa bağlantısı çıkmaz', async () => {
    open(
      { 'GET /overview/freshness': freshness({ branches: [fresh({ sourceName: null, late: true, state: 'LATE', minutesSince: 90 })], branchTotal: 1, lateCount: 1 }) },
      access('SALES_MANAGE'),
    );
    const c = await card('Kasa verisi');
    expect(within(c).getByText('1 şube · 1 gecikme')).toBeInTheDocument();
    expect(within(c).getByText('Yılmaz Kafe · Son veri 1 sa önce')).toBeInTheDocument();
    expect(within(c).queryByText('Kaynaklar')).toBeNull();
    expect(within(c).queryByRole('link')).toBeNull();
  });

  it('eski yanıt: şube alanları yokken kaynaklar doğrudan listelenir', async () => {
    open({ 'GET /overview/freshness': freshness({ sources: [source(), source({ id: 's2', name: 'Paket kasası', state: 'STALE', minutesSince: 300 })] }) });
    const c = await card('Kasa verisi');
    expect(within(c).getByText('1 kaynakta sorun var')).toBeInTheDocument();
    expect(within(c).getByText('Paket kasası · Kadıköy').closest('details')).toBeNull();
    expect(within(c).getByText('Veri gelmiyor')).toBeInTheDocument();
  });

  it('kaynak da şube de yoksa ya da satış izni yoksa kart çıkmaz', async () => {
    const { api } = open({ 'GET /overview/freshness': freshness() });
    await card('Stok nabzı');
    await waitFor(() => expect(api.find('GET', '/overview/freshness').length).toBeGreaterThan(0));
    expect(screen.queryByRole('region', { name: 'Kasa verisi' })).toBeNull();
    cleanup();
    const second = open({}, access('SALES_VIEW'));
    await card('Stok nabzı');
    expect(screen.queryByRole('region', { name: 'Kasa verisi' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Şubelerde haftalık değişim' })).toBeNull();
    expect(second.api.find('GET', '/overview/freshness')).toHaveLength(0);
  });
});

describe('kritik stok kaç gün yeter', () => {
  const o = (over: Partial<StockOutlook>): StockOutlook => ({ state: 'DAYS', daysLeft: null, dailyUse: null, historyDays: 28, ...over });

  it.each<[StockOutlook['state'], string]>([
    ['OUT', 'Stok bitti'],
    ['NO_USE', 'Tüketim kaydı yok'],
    ['SHORT_HISTORY', 'Tahmin için geçmiş yetersiz'],
    ['SALES_NOT_DEDUCTED', 'Bazı satışlar stoktan düşülmedi'],
    ['PRODUCTION', 'Üretim hareketi var'],
    ['TRANSFER', 'Transfer hareketi var'],
  ])('%s: gün yerine nedeni yazılır', (state, text) => {
    const { container } = render(<StockEstimate outlook={o({ state, daysLeft: state === 'OUT' ? 0 : null })} unit="kg" />);
    expect(container).toHaveTextContent(new RegExp(`^${text}$`));
  });

  it('gün ve günlük tüketim yazılır; bir günden azsa sayı yerine uyarı çıkar', () => {
    const { container, rerender } = render(<StockEstimate outlook={o({ daysLeft: 3.4, dailyUse: 1.234 })} unit="kg" />);
    expect(container).toHaveTextContent(/^Yaklaşık 3,4 gün yeter · Son 28 günde günlük 1,234 kg$/);
    rerender(<StockEstimate outlook={o({ daysLeft: 1, dailyUse: 0 })} unit="kg" />);
    expect(container).toHaveTextContent(/^Yaklaşık 1 gün yeter$/);
    rerender(<StockEstimate outlook={o({ daysLeft: 0, dailyUse: null })} unit="kg" />);
    expect(container).toHaveTextContent(/^Bir günden az yeter$/);
  });

  it('hesap yoksa ya da bilinmeyen durum gelirse hiçbir şey yazılmaz', () => {
    const { container, rerender } = render(<StockEstimate outlook={null} unit="kg" />);
    expect(container).toBeEmptyDOMElement();
    for (const x of [undefined, o({}), o({ daysLeft: -1 }), o({ state: 'YENI' as 'OUT' }), o({ state: 'toString' as 'OUT' })]) {
      rerender(<StockEstimate outlook={x} unit="kg" />);
      expect(container).toBeEmptyDOMElement();
    }
  });

  it('kartta eski yanıt, boş hesap ve gün birlikte açılır; sayı bütün kritikleri, liste ilk dördü gösterir', async () => {
    open({ 'GET /stock/overview': stock([critical(1), critical(2, { outlook: null }), critical(3, { outlook: o({ daysLeft: 2, dailyUse: 1 }) }), critical(4, { name: LONG }), critical(5)], 17) });
    const c = await card('Stok nabzı');
    expect(within(c).getByText('17 ürün kritik seviyede')).toBeInTheDocument();
    expect(within(c).getAllByRole('link', { name: / · Kadıköy$/ })).toHaveLength(4);
    expect(within(c).getAllByText(/gün yeter/)).toHaveLength(1);
    const link = within(c).getByRole('link', { name: `${LONG} · Kadıköy` });
    expect(link).toHaveAttribute('href', '/panel/stok/urunler/p4');
    // 320 px: uzun ad kesilmez, satır içinde kırılır.
    expect(getComputedStyle(link).whiteSpace).not.toBe('nowrap');
    expect(getComputedStyle(link.parentElement!.parentElement!).overflowWrap).toBe('anywhere');
  });

  it('stok izni yoksa kart çıkmaz ve sorgu gitmez', async () => {
    const { api } = open({}, access('STOCK_VIEW'));
    await card('Kasa verisi');
    expect(screen.queryByRole('region', { name: 'Stok nabzı' })).toBeNull();
    expect(api.find('GET', '/stock/overview')).toHaveLength(0);
  });
});

describe('haftalık şube farkları', () => {
  it.each<[BranchMovers['notCompared'][number]['reason'], string]>([
    ['NO_SALES_LAST_WEEK', 'Geçen hafta satış yok'],
    ['NO_POSITIVE_BASE', 'Önceki net satış sıfır veya negatif'],
    ['NO_SALES_PREVIOUS_WEEK', 'Önceki hafta satış yok'],
    ['NO_SALES', 'İki haftada da satış yok'],
  ])('%s: nedeni şubenin yanında yazar', (reason, text) => {
    render(<BranchChanges movers={movers({ notComparedCount: 1, notCompared: [{ id: 'n', name: 'Şile', businessName: 'Yılmaz Kafe', reason }] })} />);
    expect(screen.getByText('Şile · Yılmaz Kafe').parentElement).toHaveTextContent(`Şile · Yılmaz Kafe${text}`);
  });

  it('bilinmeyen neden tire olur', () => {
    render(<BranchChanges movers={movers({ notComparedCount: 1, notCompared: [{ id: 'n', name: 'Şile', businessName: 'Yılmaz Kafe', reason: 'YENI' as 'NO_SALES' }] })} />);
    expect(screen.getByText('Şile · Yılmaz Kafe').parentElement).toHaveTextContent('Şile · Yılmaz Kafe—');
  });

  it('sayılar bütün şubelerden; kısa listede kaç şubenin gösterildiği yazılır', () => {
    const five = Array.from({ length: 5 }, (_, i) => change({ id: `r${i}`, name: `Artan ${i}` }));
    render(<BranchChanges movers={movers({ risingCount: 12, rising: five, unchangedCount: 3, notComparedCount: 9, notCompared: [{ id: 'n', name: 'Şile', businessName: 'Y', reason: 'NO_SALES' }] })} />);
    const up = screen.getByRole('heading', { level: 3, name: 'Satışı artan (12)' }).parentElement!;
    expect(within(up).getByText('İlk 5 şube gösteriliyor')).toBeInTheDocument();
    const down = screen.getByRole('heading', { level: 3, name: 'Satışı düşen (1)' }).parentElement!;
    expect(within(down).queryByText(/şube gösteriliyor/)).toBeNull();
    expect(screen.getByText('3 şubenin satışı değişmedi')).toBeInTheDocument();
    const rest = screen.getByText('Karşılaştırılamayan şubeler (9)').closest('details')!;
    expect(within(rest).getByText('İlk 1 şube gösteriliyor')).toBeInTheDocument();
    expect(rest).not.toHaveAttribute('open');
  });

  it('artan ve düşen yoksa karşılaştırılamayanlar açık gelir', () => {
    render(<BranchChanges movers={movers({ risingCount: 0, fallingCount: 0, rising: [], falling: [], notComparedCount: 1, notCompared: [{ id: 'n', name: 'Şile', businessName: 'Y', reason: 'NO_SALES' }] })} />);
    expect(screen.getByText('Karşılaştırılamayan şubeler (1)').closest('details')).toHaveAttribute('open');
  });

  it('karşılaştırılan iki haftanın tarihleri önceki → sonraki sırasıyla yazar', () => {
    render(<BranchChanges movers={movers()} />);
    expect(screen.getByRole('region', { name: 'Şubelerde haftalık değişim' })).toHaveTextContent(/7 Ara.*13 Ara.*→.*14 Ara.*20 Ara/);
  });

  it.each<[string, Partial<PanoPeriod>, string | null]>([
    ['tek birim', { currency: 'EUR', currencies: ['EUR'] }, '€1.000,00 → €1.125,50'],
    ['yalnız birim listesi', { currencies: ['USD'] }, '$1.000,00 → $1.125,50'],
    ['birim verilmemiş', {}, null],
    ['birim bilinmiyor', { currency: null, currencies: [] }, null],
  ])('%s: yüzde yazar, tutar yalnız bilinen birimle', async (_ad, over, amount) => {
    open({ 'GET /overview/period': period(over) });
    const c = await card('Şubelerde haftalık değişim');
    expect(within(c).getByText('+%12,5')).toBeInTheDocument();
    expect(within(c).getByText('-%40')).toBeInTheDocument();
    if (amount) expect(c).toHaveTextContent(amount);
    else expect(c).not.toHaveTextContent(/1\.000,00|[₺€$]/);
  });

  it.each<[string, Partial<PanoPeriod>]>([
    ['karma birim', { currency: null, currencies: ['EUR', 'TRY'], currencyTotals: [{ currency: 'EUR', net: 1, receipts: 1 }, { currency: 'TRY', net: 1, receipts: 1 }] }],
    ['eğilim yok', { trend: null }],
    ['eski yanıt', { trend: trend() }],
    ['tek şube', { trend: trend({ movers: null }) }],
  ])('%s: kart çıkmaz, sayfa açılır', async (_ad, over) => {
    open({ 'GET /overview/period': period(over) });
    await screen.findByText(/itibarıyla/);
    expect(screen.queryByRole('region', { name: 'Şubelerde haftalık değişim' })).toBeNull();
    expect(await card('Kasa verisi')).toBeInTheDocument();
  });

  it('dönem uçu kapalıysa kart çıkmaz, öbür kartlar açılır', async () => {
    open({ 'GET /overview/period': reply(403, { message: 'Yetki yok' }) });
    expect(await card('Kasa verisi')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Şubelerde haftalık değişim' })).toBeNull();
  });
});

describe('ana sayfa kartları: bağlantılar, dar ekran ve diller', () => {
  it('şube süzgeci üç sorguya da gider; kaynak bağlantısı yetkilide açılan sayfaya gider', async () => {
    const { api } = open({}, access(), `/panel?sube=${BRANCH_ID}`);
    const c = await card('Kasa verisi');
    expect(within(c).getByRole('link', { name: 'Kaynaklar' })).toHaveAttribute('href', '/panel/satis-kaynaklari');
    await card('Stok nabzı');
    for (const path of ['/overview/period', '/overview/freshness', '/stock/overview'])
      expect(api.calls.some((r) => r.path === path && r.query.get('branchId') === BRANCH_ID), path).toBe(true);
    // Canlı rozetiyle kart aynı uçtan okur: süzgeçsiz tek istek kalmamalı.
    expect(api.find('GET', '/overview/freshness').map((r) => r.query.get('branchId')).filter((id) => id !== BRANCH_ID)).toEqual([]);
  });

  it.each<[string, string, string, string]>([
    ['Kasa verisi', 'Kaynaklar', '/panel/satis-kaynaklari', '/sales-sources'],
    ['Stok nabzı', 'Stok durumu', '/panel/stok/durum', '/stock/levels'],
    ['Stok nabzı', 'Ürün 1 · Kadıköy', '/panel/stok/urunler/p1', '/stock/products/p1'],
  ])('%s: "%s" bağlantısı izinli kişide açılan bir sayfaya götürür', async (region, name, path, query) => {
    const { api } = open();
    await userEvent.click(within(await card(region)).getByRole('link', { name }));
    // Sayfa kendi verisini istediyse açılmıştır; izin yoksa ana sayfaya döner.
    await waitFor(() => expect(api.find('GET', query).length).toBeGreaterThan(0), { timeout: 30_000 });
    expect(screen.getByTestId('location')).toHaveTextContent(path);
  });

  it('açılır bölümler tarayıcının kendi summary düğmesidir, en az 44 px ve uzun metin kırılır', () => {
    render(<BranchDataRows f={freshness({ branches: many(5, { branchName: LONG }), sources: [source()] })}>{null}</BranchDataRows>);
    for (const text of ['Diğer şubeler (1)', 'Kaynaklar']) {
      const s = screen.getByText(text);
      expect(s.tagName).toBe('SUMMARY');
      expect(s.parentElement!.firstElementChild).toBe(s);
      expect(getComputedStyle(s).minHeight).toBe('44px');
    }
    const name = screen.getAllByText(LONG)[0];
    expect(getComputedStyle(name).whiteSpace).not.toBe('nowrap');
    expect(getComputedStyle(name.parentElement!).flexWrap).toBe('wrap');
    expect(getComputedStyle(name.parentElement!.parentElement!).overflowWrap).toBe('anywhere');
  });

  const keys = [
    'Gecikme uyarısı kapalı', '{n} kaynakta sorun var', 'Kaynaklar',
    'Kaynak belirsiz', 'Mesai dışında', 'Gecikme sınırı aşılmadı', '{n} şubeden ilk {m} tanesi gösteriliyor', '{n} şube · {m} gecikme',
    'Tüketim kaydı yok', 'Tahmin için geçmiş yetersiz', 'Bazı satışlar stoktan düşülmedi', 'Üretim hareketi var', 'Transfer hareketi var', 'Bir günden az yeter', 'Yaklaşık {n} gün yeter', 'Son {n} günde günlük {m} {unit}',
    'Geçen hafta satış yok', 'Önceki hafta satış yok', 'Önceki net satış sıfır veya negatif', 'İki haftada da satış yok', 'İlk {n} şube gösteriliyor',
    'Şubelerde haftalık değişim', 'Satışı artan', 'Satışı düşen', '{n} şubenin satışı değişmedi', 'Karşılaştırılamayan şubeler',
  ];
  it('altı dil var', () => expect([...LANGS].sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'ru']));
  it.each(LANGS)('%s: yeni metinler çevrilmiş ve ekranda o dille çıkar', async (lang: string) => {
    const dict = readLanguage(src, lang).merged;
    expect(keys.filter((k) => !dict.get(k)?.trim() || dict.get(k) === k)).toEqual([]);
    await setLanguage(lang as 'de', { remember: false });
    const { container } = render(<>
      <BranchDataRows f={freshness({ branches: [fresh({ state: 'NO_SOURCE' })] })}>{null}</BranchDataRows>
      <StockEstimate outlook={{ state: 'TRANSFER', daysLeft: null, dailyUse: null, historyDays: 28 }} unit="kg" />
      <BranchChanges movers={movers({ notComparedCount: 1, notCompared: [{ id: 'n', name: 'X', businessName: 'Y', reason: 'NO_SALES' }] })} />
    </>);
    for (const k of ['Kaynak belirsiz', 'Transfer hareketi var', 'Satışı artan', 'İki haftada da satış yok']) {
      expect(container).toHaveTextContent(dict.get(k)!);
      expect(container).not.toHaveTextContent(k);
    }
  });
});

describe('ana sayfa kartları: kapatılan bulgular', () => {
  const okBranch = { branches: [fresh()], branchTotal: 1, lateCount: 0 };
  const broken = source({ id: 'e1', name: 'Yeni kasa', branchName: null, state: 'ERROR', lastDataAt: null, minutesSince: null, error: 'Anahtar geçersiz' });
  const live = () => screen.findByTestId('pano-live-badge', {}, { timeout: 30_000 });
  const dot = (b: HTMLElement) => getComputedStyle(b.querySelector('.MuiButton-startIcon > span')!).backgroundColor;
  const parts = (c: HTMLElement) => within(c).getByText('Kaynaklar', { selector: 'summary' }).closest('details')!;

  it('şubeler güncelken kaynağın bağlantı hatası alt başlıkta, açık listede ve canlı rozetinde görünür', async () => {
    open({ 'GET /overview/freshness': freshness({ ...okBranch, sources: [source()] }) });
    const calm = await card('Kasa verisi');
    expect(within(calm).getByText('1 şube · 0 gecikme')).toBeInTheDocument();
    expect(parts(calm)).not.toHaveAttribute('open');
    const calmBadge = await live();
    const calmDot = dot(calmBadge);
    expect(calmBadge).not.toHaveAccessibleName(/sorun var/);
    cleanup();

    open({ 'GET /overview/freshness': freshness({ ...okBranch, sources: [source(), broken] }) });
    const c = await card('Kasa verisi');
    expect(within(c).getByText('1 şube · 0 gecikme · 1 kaynakta sorun var')).toBeInTheDocument();
    expect(parts(c)).toHaveAttribute('open');
    expect(within(c).getByText(/Anahtar geçersiz/)).toBeVisible();
    expect(within(c).getByText('Bağlantı hatası').closest('[data-status]')).toHaveAttribute('data-status', 'critical');
    const b = await live();
    expect(b).toHaveAccessibleName(/1 kaynakta sorun var/);
    expect(b).not.toHaveAccessibleName(/veri gecikiyor/);
    expect(dot(b)).not.toBe(calmDot);
  });

  it('altıdan çok kaynakta hatalıların hepsi listelenir ve başta durur', async () => {
    const ok = Array.from({ length: 7 }, (_, i) => source({ id: `s${i}`, name: `Kasa ${i}` }));
    const bad = Array.from({ length: 8 }, (_, i) => source({ ...broken, id: `e${i}`, name: `Hatalı ${i}` }));
    open({ 'GET /overview/freshness': freshness({ ...okBranch, sources: [...ok, bad[0]] }) });
    let c = await card('Kasa verisi');
    expect(parts(c).querySelectorAll('[data-status]')).toHaveLength(6);
    expect(parts(c).querySelector('[data-status]')).toHaveTextContent('Bağlantı hatası');
    cleanup();
    open({ 'GET /overview/freshness': freshness({ ...okBranch, sources: [...ok, ...bad] }) });
    c = await card('Kasa verisi');
    expect(within(c).getByText('1 şube · 0 gecikme · 8 kaynakta sorun var')).toBeInTheDocument();
    expect(within(parts(c)).getAllByText('Bağlantı hatası')).toHaveLength(8);
  });

  it('tazelemede hata çıkarsa liste açılır; kullanıcının kapattığı liste sonraki tazelemede kapalı kalır', async () => {
    let data = freshness({ ...okBranch, sources: [source()] });
    open({ 'GET /overview/freshness': () => data });
    const c = await card('Kasa verisi');
    expect(parts(c)).not.toHaveAttribute('open');
    data = freshness({ ...okBranch, sources: [source(), broken] });
    await userEvent.click(await live());
    await within(c).findByText('1 şube · 0 gecikme · 1 kaynakta sorun var');
    expect(parts(c)).toHaveAttribute('open');
    expect(screen.getByTestId('pano-live-badge')).toHaveFocus();
    parts(c).open = false;
    fireEvent(parts(c), new Event('toggle'));
    data = freshness({ ...okBranch, sources: [source(), broken, source({ ...broken, id: 'e2', name: 'Paket kasası' })] });
    await userEvent.click(screen.getByTestId('pano-live-badge'));
    await within(c).findByText('1 şube · 0 gecikme · 2 kaynakta sorun var');
    expect(parts(c).open).toBe(false);
    data = freshness({ ...okBranch, sources: [source()] });
    await userEvent.click(screen.getByTestId('pano-live-badge'));
    await within(c).findByText('1 şube · 0 gecikme');
    await waitFor(() => expect(screen.getByTestId('pano-live-badge')).not.toHaveAccessibleName(/sorun var/));
  });

  it('şube değişince önceki şubenin kaynak hatası kartta ve rozette kalmaz', async () => {
    let release: () => void = () => undefined;
    const wait = new Promise<void>((r) => { release = r; });
    const { api } = open({
      'GET /branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: 'x' }, { id: 'b2', name: 'Moda', businessId: 'x' }],
      'GET /overview/freshness': async (r: { query: URLSearchParams }) => {
        if (!r.query.get('branchId')) return freshness({ ...okBranch, sources: [broken] });
        await wait;
        return freshness({ ...okBranch, sources: [source()] });
      },
    });
    await within(await card('Kasa verisi')).findByText(/1 kaynakta sorun var/);
    await userEvent.click(within(screen.getByRole('region', { name: 'Dönem görünümü' })).getAllByRole('combobox', { name: 'Şube' })[0]);
    await userEvent.click(await screen.findByRole('option', { name: /Kadıköy/ }));
    await waitFor(() => expect(api.find('GET', '/overview/freshness').some((r) => r.query.get('branchId') === BRANCH_ID)).toBe(true));
    expect(screen.queryByText(/kaynakta sorun var/)).toBeNull();
    expect(await live()).not.toHaveAccessibleName(/sorun var/);
    release();
    expect(await within(await card('Kasa verisi')).findByText('1 şube · 0 gecikme')).toBeInTheDocument();
    expect(await live()).not.toHaveAccessibleName(/sorun var/);
  });

  it.each([401, 403, 409, 503])('kasa verisi ucu %i dönerse uydurma durum yazılmaz', async (status) => {
    const { api } = open({ 'GET /overview/freshness': reply(status, { message: 'Olmadı' }) });
    await waitFor(() => expect(api.find('GET', '/overview/freshness').length).toBeGreaterThan(0), { timeout: 30_000 });
    if (status !== 401) await card('Stok nabzı');
    expect(screen.queryByRole('region', { name: 'Kasa verisi' })).toBeNull();
    expect(screen.queryByText(/kaynakta sorun var|0 gecikme/)).toBeNull();
  });

  it.each<[string, Partial<BranchFreshness>, string]>([
    ['on gündür sessiz', { state: 'STALE', minutesSince: 14_400 }, 'Gecikme uyarısı kapalı'],
    ['bir günü aşmış', { state: 'LATE', minutesSince: 1_500 }, 'Gecikme uyarısı kapalı'],
    ['veri geliyor', { state: 'FRESH' }, 'Güncel'],
    ['hiç veri yok', { state: 'NEVER', minutesSince: null }, 'Hiç veri gelmedi'],
    ['bağlantı hatası', { state: 'ERROR', late: true }, 'Bağlantı hatası'],
  ])('sınırsız kasa, %s: "sınır aşılmadı" yazmaz', (_ad, over, label) => {
    const { container } = render(<BranchDataRows f={freshness({ branches: [fresh({ limitMinutes: null, ...over })] })}>{null}</BranchDataRows>);
    expect(container.querySelectorAll('[data-status]')).toHaveLength(1);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByText('Gecikme sınırı aşılmadı')).toBeNull();
    if (label === 'Gecikme uyarısı kapalı') expect(badge(label)).toBe('locked');
  });

  it('"Stok durumu" seçili şubeyle açılır; şube seçili değilse süzgeçsiz gider', async () => {
    const { api } = open({}, access(), `/panel?sube=${BRANCH_ID}`);
    const link = within(await card('Stok nabzı')).getByRole('link', { name: 'Stok durumu' });
    expect(link).toHaveAttribute('href', `/panel/stok/durum?sube=${BRANCH_ID}`);
    await userEvent.click(link);
    await waitFor(() => expect(api.find('GET', '/stock/levels').length).toBeGreaterThan(0), { timeout: 30_000 });
    expect(api.find('GET', '/stock/levels').map((r) => r.query.get('branchId'))).toEqual(api.find('GET', '/stock/levels').map(() => BRANCH_ID));
    cleanup();
    open();
    expect(within(await card('Stok nabzı')).getByRole('link', { name: 'Stok durumu' })).toHaveAttribute('href', '/panel/stok/durum');
  });

  it('uzun şube adında yüzde bölünmez ve daralmaz; ad kırılır', () => {
    render(<BranchChanges movers={movers({ rising: [change({ name: LONG })] })} />);
    const pct = getComputedStyle(screen.getByText('+%12,5'));
    expect(pct.whiteSpace).toBe('nowrap');
    expect(pct.flexShrink).toBe('0');
    const name = screen.getByText(LONG);
    expect(getComputedStyle(name).minWidth).toMatch(/^0(px)?$/);
    expect(getComputedStyle(name).whiteSpace).not.toBe('nowrap');
    expect(getComputedStyle(name.parentElement!.parentElement!).overflowWrap).toBe('anywhere');
  });

  it.each(LANGS)('%s: hata ve kapalı uyarı metinleri kartta ve rozette o dille çıkar', async (lang: string) => {
    const dict = readLanguage(src, lang).merged;
    const problem = dict.get('{n} kaynakta sorun var')!.replace('{n}', '1');
    // Panel dili erişim yanıtından gelir.
    __resetLanguageSync();
    await setLanguage(lang as 'de', { remember: false });
    open({ 'GET /overview/freshness': freshness({ ...okBranch, branches: [fresh({ state: 'STALE', limitMinutes: null })], sources: [broken] }) }, { ...access(), language: lang as 'de' });
    const b = await live();
    await waitFor(() => expect(b.getAttribute('aria-label')).toContain(problem), { timeout: 30_000 });
    expect(b.getAttribute('aria-label')).not.toMatch(/kaynakta sorun|Şimdi tazelemek/);
    expect(await screen.findByText(dict.get('Gecikme uyarısı kapalı')!)).toBeInTheDocument();
    expect(screen.getByText((x) => x.endsWith(` · ${problem}`))).toBeInTheDocument();
  });
});
