import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { CurrentPayRate, DailyOverview, DayFigures, DayLabor, PayRateHistory } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { comparisonOf, fmtRatio, laborNotes, pctChange } from './DailyOverview';
import { parseTl, rateText } from './WageDialog';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH2 = '66666666-6666-4666-8666-666666666666';

const fig = (net: number, receipts: number): DayFigures => ({ net, gross: net, returns: 0, receipts, avgBasket: receipts ? Math.round(net / receipts) : 0, cancelledCount: 0 });
const lab = (cost: number, ratio: number | null): DayLabor => ({ cost, minutes: 600, plannedCost: 0, plannedMinutes: 0, openRecords: 0, ratio });
const ref = (id: string, name: string) => ({ id, name, businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' });

function overview(over: Partial<DailyOverview> = {}): DailyOverview {
  const sales = (net: number) => ({ day: fig(net, 10), previousDay: fig(100_000, 8), lastWeek: fig(200_000, 12), previousDaySameTime: fig(50_000, 4), lastWeekSameTime: fig(80_000, 6) });
  return {
    day: '2026-12-11',
    previousDay: '2026-12-10',
    lastWeekDay: '2026-12-04',
    timeZone: 'Europe/Istanbul',
    isToday: true,
    asOf: '2026-12-11T12:00:00Z',
    sales: { lastSaleAt: '2026-12-11T11:50:00Z', total: sales(150_000), branches: [{ ...ref(BRANCH_ID, 'Kadıköy'), ...sales(100_000) }, { ...ref(BRANCH2, 'Moda'), ...sales(50_000) }] },
    labor: {
      total: { day: lab(45_000, 30), previousDay: lab(30_000, 30), lastWeek: lab(40_000, 20) },
      branches: [
        { ...ref(BRANCH_ID, 'Kadıköy'), day: lab(30_000, 30), previousDay: lab(0, 0), lastWeek: lab(0, 0) },
        { ...ref(BRANCH2, 'Moda'), day: lab(15_000, 30), previousDay: lab(0, 0), lastWeek: lab(0, 0) },
      ],
      missingRates: [{ membershipId: 'm-3', personName: 'Cem Kaya' }],
    },
    ...over,
  };
}

describe('genel bakış yardımcıları', () => {
  it('değişim, oran ve karşılaştırma', () => {
    expect(pctChange(150, 100)).toBe(50);
    expect(pctChange(50, 0)).toBeNull();
    expect(fmtRatio(27.7)).toBe('%27,7');
    expect(fmtRatio(null)).toBe('–');
    const o = overview();
    expect(comparisonOf(o, 'previousDay')).toMatchObject({ label: 'Dün, bu saate kadar', figures: { net: 50_000 }, full: { net: 100_000 } });
    expect(comparisonOf({ ...o, isToday: false }, 'lastWeek')).toMatchObject({ label: 'Geçen hafta aynı gün', figures: { net: 200_000 } });
    expect(comparisonOf({ ...o, sales: null }, 'lastWeek')).toBeNull();
    expect(laborNotes(o.labor!)[0]).toMatch(/1 kişinin ücreti girilmemiş \(Cem Kaya\)/);
  });

  it('TL tutarı okunur', () => {
    expect(parseTl('150')).toBe(150);
    expect(parseTl('33.750,50')).toBe(33750.5);
    expect(parseTl('33.750')).toBe(33750);
    expect(parseTl('12.5')).toBe(12.5);
    expect(parseTl('₺ 1.200')).toBe(1200);
    expect(parseTl('0')).toBeNull();
    expect(parseTl('1,234')).toBeNull();
    expect(parseTl('abc')).toBeNull();
    expect(rateText({ id: 'r', membershipId: 'm', payType: 'MONTHLY', amount: 3_375_000, monthlyHours: 225, hourlyCost: 15_000, effectiveFrom: '2026-12-01', createdAt: '' })).toMatch(
      /Aylık .*33\.750,00.*225 saat.*150,00/,
    );
  });
});

describe('genel bakış ekranı', () => {
  const routes = (o: DailyOverview, access = ownerAccess()) => ({
    ...signedInRoutes(access),
    'GET /branches': [
      { id: BRANCH_ID, businessId: BUSINESS_ID, name: 'Kadıköy', address: null, latitude: null, longitude: null, geofenceRadiusM: 100, timezone: null, createdAt: '' },
      { id: BRANCH2, businessId: BUSINESS_ID, name: 'Moda', address: null, latitude: null, longitude: null, geofenceRadiusM: 100, timezone: null, createdAt: '' },
    ],
    'GET /overview/daily': o,
  });

  it('bugünün cirosunu, aynı saate kadarki karşılaştırmayı, oranı ve şubeleri gösterir', async () => {
    const { api } = renderApp('/panel', { ...signedIn, routes: routes(overview()) });
    const section = await screen.findByRole('region', { name: 'Günlük özet' });
    await within(section).findByText('Bugün net ciro');
    expect(within(section).getByText('Dün, bu saate kadar')).toBeInTheDocument();
    expect(within(section).getByText('Geçen hafta aynı gün, bu saate kadar')).toBeInTheDocument();
    expect(within(section).getAllByText('%30').length).toBeGreaterThanOrEqual(1);
    expect(within(section).getByText(/1 kişinin ücreti girilmemiş/)).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Ücret gir' })).toHaveAttribute('href', '/panel/kisiler');
    const table = within(section).getByRole('table', { name: 'Şubelere göre' });
    expect(within(table).getByText('Moda')).toBeInTheDocument();
    expect(within(table).getByText('+100%')).toBeInTheDocument();
    expect(within(table).getByText('0%')).toBeInTheDocument();
    expect(api.find('GET', '/overview/daily')[0].query.get('day')).toBeNull();

    await userEvent.click(within(section).getByLabelText('Şube'));
    await userEvent.click(await screen.findByRole('option', { name: 'Moda' }));
    await waitFor(() => expect(api.find('GET', '/overview/daily').some((c) => c.query.get('branchId') === BRANCH2)).toBe(true));
  });

  it('satış izni yoksa yalnız maliyeti, ücret izni yoksa yalnız ciroyu gösterir', async () => {
    renderApp('/panel', { ...signedIn, routes: routes(overview({ sales: null, labor: { ...overview().labor!, total: { day: lab(45_000, null), previousDay: lab(0, null), lastWeek: lab(0, null) } } })) });
    const section = await screen.findByRole('region', { name: 'Günlük özet' });
    expect((await within(section).findAllByText('Personel maliyeti')).length).toBeGreaterThanOrEqual(1);
    expect(within(section).queryByText(/net ciro/)).not.toBeInTheDocument();
    expect(within(section).queryByText(/%/)).not.toBeInTheDocument();
  });

  it('henüz satış yoksa kaynağa yönlendirir; izinsiz kişiye kart görünmez', async () => {
    const empty = overview({ labor: null });
    empty.sales = { ...empty.sales!, lastSaleAt: null };
    renderApp('/panel', { ...signedIn, routes: routes(empty) });
    expect(await screen.findByText(/Henüz satış verisi gelmedi/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Satış kaynağı ekle' })).toHaveAttribute('href', '/panel/satis-kaynaklari');
    expect(screen.queryByText(/Personel maliyeti/)).not.toBeInTheDocument();
  });

  it('satış ve ücret izni olmayan yöneticiye günlük özet çağrılmaz', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.SALES_VIEW;
    delete access.permissions.PAYROLL_VIEW;
    const { api } = renderApp('/panel', { ...signedIn, routes: routes(overview(), access) });
    await screen.findByText('Başlarken');
    expect(screen.queryByRole('region', { name: 'Günlük özet' })).not.toBeInTheDocument();
    expect(api.find('GET', '/overview/daily')).toHaveLength(0);
  });
});

describe('ücret', () => {
  const member = (id: string, name: string, isOwner = false) => ({
    id, status: 'ACTIVE', user: { id: `u-${id}`, fullName: name, email: `${id}@ornek.com`, phone: null }, role: { id: 'r', name: isOwner ? 'Hesap Sahibi' : 'Personel', isOwner }, units: [{ businessId: null, branchId: BRANCH_ID }],
  });
  const current: CurrentPayRate[] = [
    { membershipId: 'm-1', personName: 'Ali Demir', current: { id: 'r1', membershipId: 'm-1', payType: 'HOURLY', amount: 15_000, monthlyHours: 225, hourlyCost: 15_000, effectiveFrom: '2026-12-01', createdAt: '' }, upcoming: null },
    { membershipId: 'm-2', personName: 'Bora Can', current: null, upcoming: null },
  ];
  const history: PayRateHistory = { membershipId: 'm-1', personName: 'Ali Demir', rates: current[0].current ? [current[0].current] : [] };

  it('kişi listesinde ücreti gösterir ve yeni ücret girer', async () => {
    const { api } = renderApp('/panel/kisiler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /members': [member('m-owner', 'Ayşe Yılmaz', true), member('m-1', 'Ali Demir'), member('m-2', 'Bora Can')],
        'GET /payroll/rates': current,
        'GET /payroll/members/m-1/rates': history,
        'POST /payroll/members/m-1/rates': { id: 'r2' },
      },
    });
    expect(await screen.findByText(/Saatlik ₺150,00/)).toBeInTheDocument();
    expect(screen.getByText(/Ücret girilmemiş/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ali Demir ücreti' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/gününden geçerli/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByLabelText('Ücret tipi'));
    await userEvent.click(await screen.findByRole('option', { name: 'Aylık' }));
    await userEvent.type(within(dialog).getByLabelText(/Aylık tutar/), '33.750,50');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ücreti kaydet' }));
    await waitFor(() => expect(api.find('POST', '/payroll/members/m-1/rates')).toHaveLength(1));
    expect(api.find('POST', '/payroll/members/m-1/rates')[0].body).toMatchObject({ payType: 'MONTHLY', amount: 33750.5, monthlyHours: 225 });
  });

  it('geçersiz tutar gönderilmez', async () => {
    const { api } = renderApp('/panel/kisiler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /members': [member('m-1', 'Ali Demir')], 'GET /payroll/rates': current, 'GET /payroll/members/m-1/rates': history },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Ali Demir ücreti' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Saatlik tutar/), '12,345');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ücreti kaydet' }));
    expect(await within(dialog).findByText(/Tutarı TL olarak girin/)).toBeInTheDocument();
    expect(api.find('POST', '/payroll/members/m-1/rates')).toHaveLength(0);
  });

  it('ücret izni olmayan ücret görmez ve istemez', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.PAYROLL_VIEW;
    delete access.permissions.PAYROLL_MANAGE;
    const { api } = renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(access), 'GET /members': [member('m-1', 'Ali Demir')] } });
    await screen.findByText('Ali Demir');
    expect(screen.queryByRole('button', { name: 'Ali Demir ücreti' })).not.toBeInTheDocument();
    expect(api.find('GET', '/payroll/rates')).toHaveLength(0);
  });

  it('ücret yöneticisi kendi ücretini değiştiremez, yalnız görür', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    access.membershipId = 'm-1';
    renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(access), 'GET /members': [member('m-1', 'Ali Demir')], 'GET /payroll/rates': current, 'GET /payroll/members/m-1/rates': history } });
    await userEvent.click(await screen.findByRole('button', { name: 'Ali Demir ücreti' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/gününden geçerli/);
    expect(within(dialog).queryByRole('button', { name: 'Ücreti kaydet' })).not.toBeInTheDocument();
  });
});
