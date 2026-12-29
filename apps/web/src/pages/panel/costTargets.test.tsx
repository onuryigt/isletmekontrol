import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { BranchSalesTarget, DailyOverview, LaborCell, LaborCostReport } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { defaultLaborFilters, laborQuery, laborRangeError, missingText } from './LaborCostPage';
import { hourInOpenHours, intradayError, parseDailyAmounts, targetSummary } from './SalesTargets';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH2 = '66666666-6666-4666-8666-666666666666';

const cell = (cost: number, net: number | null, ratio: number | null): LaborCell => ({ cost, minutes: 600, plannedCost: 0, plannedMinutes: 0, net, ratio });

function report(over: Partial<LaborCostReport> = {}): LaborCostReport {
  return {
    from: '2026-10-19',
    to: '2026-12-11',
    groupBy: 'week',
    timeZone: 'Europe/Istanbul',
    asOf: '2026-12-11T12:00:00Z',
    salesVisible: true,
    branches: [
      { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', salesVisible: true, ...cell(180_000, 600_000, 30) },
      { id: BRANCH2, name: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', salesVisible: true, ...cell(50_000, 0, null) },
    ],
    total: cell(230_000, 600_000, 38.3),
    periods: [
      { key: '2026-11-30', label: '30 Kasım – 6 Aralık', from: '2026-11-30', to: '2026-12-06', total: cell(60_000, 0, null), branches: [] },
      { key: '2026-12-07', label: '7–11 Aralık', from: '2026-12-07', to: '2026-12-11', total: cell(170_000, 600_000, 28.3), branches: [] },
    ],
    people: [
      { membershipId: 'm-1', personName: 'Ali Kaya', branchIds: [BRANCH_ID], cost: 180_000, minutes: 720, plannedCost: 0, plannedMinutes: 0, periods: [] },
    ],
    hiddenPeople: 1,
    missingRates: [],
    ...over,
  };
}

describe('maliyet ve hedef yardımcıları', () => {
  it('rapor sorgusu ve aralık', () => {
    const f = defaultLaborFilters();
    expect(laborQuery(f)).toBe('/reports/labor-cost?groupBy=week');
    expect(laborQuery({ ...f, groupBy: 'month', from: '2026-10-01', to: '2026-12-11', businessId: 'b', branchId: 's' }, 'person')).toBe(
      '/reports/labor-cost?groupBy=month&from=2026-10-01&to=2026-12-11&branchId=s&format=csv&by=person',
    );
    expect(laborRangeError({ ...f, from: '2026-12-12', to: '2026-12-01' })).toMatch(/sonra olamaz/);
    expect(laborRangeError(f)).toBeNull();
    expect(missingText(['A', 'B', 'C', 'D'])).toMatch(/^4 kişinin ücreti girilmemiş \(A, B, C ve diğerleri\)/);
  });

  it('günlük hedef girişi', () => {
    expect(parseDailyAmounts(['10.000', '10000', '', '0', '1.250,50', '7', '8'])).toEqual([10000, 10000, 0, 0, 1250.5, 7, 8]);
    expect(parseDailyAmounts(['abc', '', '', '', '', '', ''])).toBeNull();
    expect(targetSummary(Array(7).fill(1_000_000))).toMatch(/^Her gün ₺10\.000,00/);
    expect(targetSummary([100, 100, 0, 0, 0, 0, 0])).toMatch(/^Haftalık ₺2,00/);
    expect(targetSummary(Array(7).fill(0))).toBe('Hedef yok');
  });

  it('gece yarısını geçen çalışma saatleri', () => {
    const night = { openHour: 18, closeHour: 2 };
    expect(hourInOpenHours(23, night)).toBe(true);
    expect(hourInOpenHours(1, night)).toBe(true);
    expect(hourInOpenHours(2, night)).toBe(false);
    expect(hourInOpenHours(12, night)).toBe(false);
    const base = { intradayEnabled: true, intradayThresholdPct: 80 };
    expect(intradayError({ ...base, ...night, intradayFromHour: 22 })).toBeNull();
    expect(intradayError({ ...base, ...night, intradayFromHour: 1 })).toBeNull();
    expect(intradayError({ ...base, ...night, intradayFromHour: 13 })).toMatch(/açılış ile kapanış arasında/);
    expect(intradayError({ ...base, openHour: 9, closeHour: 9, intradayFromHour: 9 })).toMatch(/aynı olamaz/);
  });
});

describe('personel maliyeti ekranı', () => {
  it('menüde görünür; özet, dönemler, şubeler, kişiler ve CSV', async () => {
    const { api } = renderApp('/panel/personel-maliyeti', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /reports/labor-cost': (req: any) => (req.query.get('format') === 'csv' ? 'x' : report()) },
    });
    expect((await screen.findAllByText('%38,3')).length).toBeGreaterThan(0);
    const periods = screen.getByRole('table', { name: 'Dönemlere göre' });
    expect(within(periods).getByRole('cell', { name: '7–11 Aralık' })).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Şubelere göre' })).getByRole('cell', { name: 'Moda' })).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Kişilere göre' })).getByRole('cell', { name: 'Ali Kaya' })).toBeInTheDocument();
    expect(screen.getByText(/ücretini göremediğiniz 1 kişinin/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Kişilere göre CSV' }));
    await waitFor(() => expect(api.find('GET', '/reports/labor-cost').some((c) => c.query.get('by') === 'person' && c.query.get('format') === 'csv')).toBe(true));

    await userEvent.click(screen.getByRole('button', { name: 'Aylık' }));
    await waitFor(() => expect(api.find('GET', '/reports/labor-cost').some((c) => c.query.get('groupBy') === 'month')).toBe(true));
  });

  it('ciroyu göremeyen oranı görmez; menüde yer alır', async () => {
    renderApp('/panel/personel-maliyeti', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /reports/labor-cost': report({ salesVisible: false, total: cell(230_000, null, null) }) },
    });
    expect(await screen.findByRole('table', { name: 'Dönemlere göre' })).toBeInTheDocument();
    expect(screen.queryByText('Ciroya oranı')).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Oran' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
    expect(within(await screen.findByRole('navigation', { name: 'Ana menü' })).getByText('Personel maliyeti')).toBeInTheDocument();
  });

  it('yetkisi olmayan panele döner', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.PAYROLL_VIEW;
    delete access.permissions.PAYROLL_MANAGE;
    renderApp('/panel/personel-maliyeti', { ...signedIn, routes: signedInRoutes(access) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).queryByText('Personel maliyeti')).not.toBeInTheDocument();
    expect(within(nav).getByText('Satışlar')).toBeInTheDocument();
  });
});

describe('ciro hedefleri', () => {
  const target = (over: Partial<BranchSalesTarget> = {}): BranchSalesTarget => ({
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    businessId: BUSINESS_ID,
    businessName: 'Yılmaz Kafe',
    timeZone: 'Europe/Istanbul',
    canManage: true,
    target: null,
    recent: [],
    live: false,
    alerts: [],
    ...over,
  });
  const summary = { period: { from: '2026-11-12', to: '2026-12-11', timeZone: 'Europe/Istanbul' }, totals: { gross: 0, returns: 0, net: 0, receipts: 0, avgBasket: 0, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 }, compare: null, branches: [], businesses: [], days: [], hours: [], payments: [], products: [], categories: [] };

  it('satışlar sayfasında hedef girilir', async () => {
    const { api } = renderApp('/panel/satislar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales/summary': summary,
        'GET /sales-targets': [target(), target({ branchId: BRANCH2, branchName: 'Moda', canManage: false, target: { dailyAmounts: Array(7).fill(500_000), alertEnabled: true, alertThresholdPct: 90, checkHour: 9, openHour: 9, closeHour: 23, intradayEnabled: false, intradayThresholdPct: 80, intradayFromHour: 13, noSalesMinutes: 0, updatedAt: '' }, recent: [{ day: '2026-12-10', target: 500_000, net: 300_000, status: 'MISSED', achievement: 60 }] })],
        'PUT /sales-targets/33333333-3333-4333-8333-333333333333': { dailyAmounts: Array(7).fill(1_000_000) },
      },
    });
    const table = await screen.findByRole('table', { name: 'Ciro hedefleri' });
    expect(within(table).getByText(/Her gün ₺5\.000,00/)).toBeInTheDocument();
    expect(within(table).getByText('%60')).toBeInTheDocument();
    expect(within(table).getAllByRole('button')).toHaveLength(1);

    await userEvent.click(within(table).getByRole('button', { name: 'Hedef koy' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(within(dialog).getByText(/En az bir gün/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Pazartesi (TL)'), '10.000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Pazartesiyi her güne yaz' }));
    await userEvent.clear(within(dialog).getByLabelText('Pazar (TL)'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/sales-targets/${BRANCH_ID}`)).toHaveLength(1));
    expect(api.find('PUT', `/sales-targets/${BRANCH_ID}`)[0].body).toEqual({
      dailyAmounts: [10000, 10000, 10000, 10000, 10000, 10000, 0],
      alertEnabled: true,
      alertThresholdPct: 100,
      checkHour: 9,
      openHour: 9,
      closeHour: 23,
      intradayEnabled: false,
      intradayThresholdPct: 80,
      intradayFromHour: 13,
      noSalesMinutes: 0,
    });
  });

  it('hedef şubenin para biriminde gösterilir ve girilir', async () => {
    const saved = { dailyAmounts: Array(7).fill(500_000), alertEnabled: true, alertThresholdPct: 90, checkHour: 9, openHour: 9, closeHour: 23, intradayEnabled: false, intradayThresholdPct: 80, intradayFromHour: 13, noSalesMinutes: 0, updatedAt: '' };
    renderApp('/panel/satislar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales/summary': summary, 'GET /sales-targets': [target({ currency: 'EUR', target: saved })] },
    });
    const table = await screen.findByRole('table', { name: 'Ciro hedefleri' });
    expect(within(table).getByText('Her gün €5.000,00')).toBeInTheDocument();
    await userEvent.click(within(table).getByRole('button', { name: 'Düzenle' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByLabelText('Pazartesi (EUR)')).toHaveValue('5.000');
    await userEvent.type(dialog.getByLabelText('Pazar (EUR)'), 'abc');
    await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(dialog.getByText(/EUR olarak girin/)).toBeInTheDocument();
  });

  it('gün içi uyarıları ayarlar ve son uyarıları gösterir', async () => {
    const saved = { dailyAmounts: Array(7).fill(500_000), alertEnabled: true, alertThresholdPct: 90, checkHour: 9, openHour: 9, closeHour: 23, intradayEnabled: false, intradayThresholdPct: 80, intradayFromHour: 13, noSalesMinutes: 0, updatedAt: '' };
    const { api } = renderApp('/panel/satislar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales/summary': summary,
        'GET /sales-targets': [
          target({ target: { ...saved, noSalesMinutes: 60 }, live: true, alerts: [{ day: '2026-12-11', kind: 'NO_SALES', net: 0, expected: null, at: '2026-12-11T09:30:00Z' }] }),
          target({ branchId: BRANCH2, branchName: 'Moda', target: { ...saved, intradayEnabled: true } }),
        ],
        [`PUT /sales-targets/${BRANCH_ID}`]: saved,
      },
    });
    const table = await screen.findByRole('table', { name: 'Ciro hedefleri' });
    expect(within(table).getByText('Gün içi uyarı açık')).toBeInTheDocument();
    expect(within(table).getByText('Gün içi uyarı açık, kasa bağlantısı yok')).toBeInTheDocument();
    expect(within(table).getByText(/Satış yok ·/)).toBeInTheDocument();

    await userEvent.click(within(table).getAllByRole('button', { name: 'Düzenle' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText(/kasa bağlantısı son 7 günde/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByLabelText('Gün içinde hedefin gerisinde kalınca bildir'));
    // Kontrol saati kapanıştan sonra olamaz.
    await userEvent.click(within(dialog).getByLabelText('Kapanış'));
    await userEvent.click(await screen.findByRole('option', { name: '12:00' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(within(dialog).getByText(/Gün içi kontrol saati açılış ile kapanış arasında/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByLabelText('Kapanış'));
    await userEvent.click(await screen.findByRole('option', { name: '22:00' }));
    await userEvent.clear(within(dialog).getByLabelText('Gün içi eşik (%)'));
    await userEvent.type(within(dialog).getByLabelText('Gün içi eşik (%)'), '70');
    await userEvent.click(within(dialog).getByLabelText('Satış gelmezse uyar'));
    await userEvent.click(await screen.findByRole('option', { name: '90 dakika' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/sales-targets/${BRANCH_ID}`)).toHaveLength(1));
    expect(api.find('PUT', `/sales-targets/${BRANCH_ID}`)[0].body).toMatchObject({
      openHour: 9,
      closeHour: 22,
      intradayEnabled: true,
      intradayThresholdPct: 70,
      intradayFromHour: 13,
      noSalesMinutes: 90,
    });
  });

  it('kasa bağlantısı olmayan şubede uyarı notu gösterir', async () => {
    renderApp('/panel/satislar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales/summary': summary, 'GET /sales-targets': [target()] },
    });
    const table = await screen.findByRole('table', { name: 'Ciro hedefleri' });
    await userEvent.click(within(table).getByRole('button', { name: 'Hedef koy' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/kasa bağlantısı son 7 günde veri göndermedi/)).toBeInTheDocument();
  });

  it('genel bakış hedefi gösterir ve bildirimden gelen günü açar', async () => {
    const fig = (net: number) => ({ net, gross: net, returns: 0, receipts: 3, avgBasket: 0, cancelledCount: 0 });
    const day = { day: fig(600_000), previousDay: fig(0), lastWeek: fig(0), previousDaySameTime: null, lastWeekSameTime: null };
    const o: DailyOverview = {
      day: '2026-12-10',
      previousDay: '2026-12-09',
      lastWeekDay: '2026-12-03',
      timeZone: 'Europe/Istanbul',
      isToday: false,
      asOf: '2026-12-11T12:00:00Z',
      sales: { lastSaleAt: '2026-12-10T18:00:00Z', total: day, branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', ...day }] },
      labor: null,
      target: { target: 1_000_000, net: 600_000, achievement: 60, branches: [{ branchId: BRANCH_ID, target: 1_000_000, net: 600_000, achievement: 60 }] },
    };
    const { api } = renderApp(`/panel?gun=2026-12-10&sube=${BRANCH_ID}`, { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /overview/daily': o } });
    const bar = await screen.findByLabelText('Ciro hedefi');
    expect(within(bar).getByText('%60')).toBeInTheDocument();
    const q = api.find('GET', '/overview/daily')[0].query;
    expect(q.get('day')).toBe('2026-12-10');
    expect(q.get('branchId')).toBe(BRANCH_ID);
  });
});
