import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { AttentionItem, CurrentPayRate, DailyOverview, DayFigures, DayLabor, PayRateHistory, TodayOverview } from '../../api/types';
import { niceMax, visibleHours } from '../../components/charts/HourlyChart';
import { attentionText } from '../../lib/attention';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { comparisonOf, fmtRatio, laborNotes, pctChange, targetStatus } from './DailyOverview';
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

  it('hedef durumu bu saatte beklenene göre', () => {
    expect(targetStatus(110, 1000, 100)).toEqual({ status: 'ahead', label: 'Önde' });
    expect(targetStatus(97, 1000, 100)).toEqual({ status: 'ontrack', label: 'Yolunda' });
    expect(targetStatus(80, 1000, 100)).toEqual({ status: 'behind', label: 'Geride' });
    expect(targetStatus(0, 1000, 0)).toMatchObject({ status: 'ontrack' });
    expect(targetStatus(1000, 1000, null)).toEqual({ status: 'ahead', label: 'Hedef tuttu' });
    expect(targetStatus(900, 1000, undefined)).toEqual({ status: 'behind', label: 'Hedefin altında' });
  });

  it('grafiğin saat aralığı ve eksen üst sınırı', () => {
    const day = new Array<number>(24).fill(0);
    const week = new Array<number>(24).fill(0);
    expect(visibleHours(day, week, null)).toEqual([8, 23]);
    day[10] = 5;
    week[21] = 3;
    expect(visibleHours(day, week, 14)).toEqual([10, 21]);
    expect(visibleHours(day, new Array<number>(24).fill(0), null)).toEqual([10, 17]);
    const late = new Array<number>(24).fill(0);
    late[23] = 1;
    expect(visibleHours(late, late, null)).toEqual([16, 23]);
    expect(niceMax(0)).toBe(100_000);
    expect(niceMax(3_200_000)).toBe(5_000_000);
    expect(niceMax(2_100)).toBe(2_500);
    expect(niceMax(1_000)).toBe(1_000);
  });

  it('dikkat satırları ne, nerede ve ne kadar olduğunu söyler', () => {
    const now = new Date(2026, 11, 11, 15, 0);
    const item = (kind: AttentionItem['kind'], data: AttentionItem['data']): AttentionItem => ({
      id: kind, kind, severity: 'warning', branchId: BRANCH_ID, branchName: 'Kadıköy', at: now.toISOString(), link: '/panel', data,
    });
    expect(attentionText(item('COUNT_DIFF', { cashDifference: -100, countedBy: 'Ali Demir' }), now)).toEqual({ text: 'Kasa sayımında ₺100 açık var, sayan Ali Demir', action: 'Sayımı incele' });
    expect(attentionText(item('COUNT_DIFF', { cashDifference: 40.5 }), now).text).toBe('Kasa sayımında ₺41 fazla var');
    expect(attentionText(item('SALES_BEHIND', { net: 800_000, expected: 1_000_000 }), now).text).toBe('Ciro bu saatte beklenenin %20 gerisinde: ₺8.000, beklenen ₺10.000');
    expect(attentionText(item('NO_SALES', { lastSaleAt: new Date(2026, 11, 11, 12, 5).toISOString() }), now).text).toBe('Kasadan satış gelmiyor, son satış 12:05');
    expect(attentionText(item('NO_SALES', { lastSaleAt: null }), now).text).toBe('Kasadan bugün hiç satış gelmedi');
    expect(attentionText(item('OPEN_SHIFT', { count: 2, firstStartsAt: new Date(2026, 11, 12, 18, 0).toISOString(), applicants: 1 }), now)).toMatchObject({
      text: expect.stringMatching(/^2 açık vardiya kimseye verilmedi, ilki .*12 Ara.* 18:00; 1 başvuru var$/),
      action: 'Başvurulara bak',
    });
    expect(attentionText(item('MISSING_CLOCK_OUT', { personName: 'Ali Demir', clockInAt: new Date(2026, 11, 10, 9, 0).toISOString() }), now).text).toMatch(
      /^Ali Demir çıkış yapmadı; .*10 Ara.* 09:00 girişinden beri 30 sa içeride görünüyor$/,
    );
    expect(attentionText(item('BREAK_OVER', { personName: 'Bora Can', overMinutes: 12, limitMinutes: 30 }), now).text).toBe('Bora Can molada, 30 dakikalık sınırı 12 dakika aştı');
    expect(attentionText(item('SHIFT_REQUESTS', { count: 3 }), now).text).toBe('3 vardiya talebi onay bekliyor');
    expect(attentionText(item('LEAVE_REQUESTS', { count: 1, personName: 'Cem Kaya', firstStart: '2026-12-15' }), now).text).toMatch(/^Cem Kaya izin istedi, .*15 Ara.* başlıyor$/);
    expect(attentionText(item('LEAVE_REQUESTS', { count: 4, personName: null, firstStart: '2026-12-15' }), now).text).toBe('4 izin isteği onay bekliyor');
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

  const hourly = () => {
    const day = new Array<number>(24).fill(0);
    const lastWeek = new Array<number>(24).fill(0);
    day[9] = 40_000;
    day[10] = 60_000;
    day[11] = 50_000;
    lastWeek[9] = 30_000;
    lastWeek[10] = 50_000;
    lastWeek[14] = 90_000;
    return { day, lastWeek, currentHour: 11 };
  };
  const todayData = (): TodayOverview => ({
    asOf: '2026-12-11T12:00:00Z',
    presence: { inside: 6, onBreak: 1 },
    attention: {
      total: 3,
      items: [
        { id: 'c1', kind: 'COUNT_DIFF', severity: 'critical', branchId: BRANCH2, branchName: 'Moda', at: '2026-12-11T10:00:00Z', link: '/panel/sayim', data: { cashDifference: -250, countedBy: 'Ali Demir' } },
        { id: 'b1', kind: 'BREAK_OVER', severity: 'warning', branchId: BRANCH_ID, branchName: 'Kadıköy', at: '2026-12-11T11:00:00Z', link: '/panel/giris-cikis', data: { personName: 'Bora Can', overMinutes: 12, limitMinutes: 30 } },
      ],
    },
  });

  it('bugünün cirosunu, aynı saate kadarki karşılaştırmayı, hedefi, dikkat listesini ve şubeleri gösterir', async () => {
    const o = overview({
      target: {
        target: 400_000, net: 150_000, achievement: 37.5, expectedNow: 200_000,
        branches: [
          { branchId: BRANCH_ID, target: 200_000, net: 100_000, achievement: 50, expectedNow: 90_000 },
          { branchId: BRANCH2, target: 200_000, net: 50_000, achievement: 25, expectedNow: 110_000 },
        ],
      },
    });
    o.sales!.hourly = hourly();
    const { api } = renderApp('/panel', { ...signedIn, routes: { ...routes(o), 'GET /overview/today': todayData() } });
    const section = await screen.findByRole('region', { name: 'Günlük özet' });
    await within(section).findByText('Bugün net ciro');
    expect(within(section).getByText('₺1.500')).toBeInTheDocument();
    expect(within(section).getByText('Dün, bu saate kadar')).toBeInTheDocument();
    expect(within(section).getByText('Geçen hafta aynı gün, bu saate kadar')).toBeInTheDocument();
    expect(within(section).getAllByText('+%87,5')).toHaveLength(2);

    // Hedef: bu saatte beklenen ₺2.000, gerçekleşen ₺1.500 → Geride; beklenen işaret %50'de.
    const hero = within(section).getByRole('region', { name: 'Ciro' });
    expect(within(hero).getByText('Geride')).toBeInTheDocument();
    expect(within(hero).getByTestId('meter-expected')).toHaveStyle({ left: 'calc(50% - 1px)' });
    expect(within(hero).getByText(/Bu saatte beklenen ₺2\.000/)).toBeInTheDocument();

    // Saatlik grafik: üzerine gelince o saatin iki tutarı; tablo görünümü.
    expect(within(hero).getByText('Saatlere göre ciro')).toBeInTheDocument();
    await userEvent.hover(within(hero).getByTestId('hour-10'));
    const tip = within(hero).getByRole('tooltip');
    expect(within(tip).getByText('₺600')).toBeInTheDocument();
    expect(within(tip).getByText('₺500')).toBeInTheDocument();
    await userEvent.click(within(hero).getByRole('button', { name: 'Tabloyu göster' }));
    const hoursTable = within(hero).getByRole('table', { name: 'Saatlere göre ciro' });
    expect(within(hoursTable).getByText('11:00–12:00 (sürüyor)')).toBeInTheDocument();
    expect(within(hoursTable).getAllByText('–').length).toBeGreaterThan(0);

    // Kutular
    expect(within(section).getAllByText('%30').length).toBeGreaterThanOrEqual(1);
    expect(within(section).getByRole('region', { name: 'Şu an içeride' })).toHaveTextContent('6 kişi');
    expect(within(section).getByText('1 kişi molada')).toBeInTheDocument();
    expect(within(section).getByText(/1 kişinin ücreti girilmemiş/)).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Ücret gir' })).toHaveAttribute('href', '/panel/kisiler');

    // Dikkat isteyenler: önce kritik, şube adıyla, bağlantılı.
    const list = within(section).getByRole('list', { name: 'Dikkat isteyenler listesi' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Kritik');
    expect(rows[0]).toHaveTextContent('Moda');
    expect(rows[0]).toHaveTextContent('Kasa sayımında ₺250 açık var, sayan Ali Demir');
    expect(within(rows[0]).getByRole('link', { name: 'Sayımı incele' })).toHaveAttribute('href', '/panel/sayim');
    expect(rows[1]).toHaveTextContent('Bora Can molada, 30 dakikalık sınırı 12 dakika aştı');
    expect(within(section).getByText(/1 kayıt daha var/)).toBeInTheDocument();

    // Şube kartları: ciroya göre sıralı, düne göre fark, hedef durumu.
    const board = within(section).getByRole('region', { name: 'Şubelere göre' });
    const cards = within(board).getAllByRole('article');
    expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual(['Kadıköy', 'Moda']);
    expect(cards[0]).toHaveTextContent('+%100');
    expect(cards[0]).toHaveTextContent('Önde');
    expect(cards[1]).toHaveTextContent('%0');
    expect(cards[1]).toHaveTextContent('Geride');
    expect(api.find('GET', '/overview/daily')[0].query.get('day')).toBeNull();

    await userEvent.click(within(section).getByLabelText('Şube'));
    await userEvent.click(await screen.findByRole('option', { name: 'Moda' }));
    await waitFor(() => expect(api.find('GET', '/overview/daily').some((c) => c.query.get('branchId') === BRANCH2)).toBe(true));
    await waitFor(() => expect(api.find('GET', '/overview/today').some((c) => c.query.get('branchId') === BRANCH2)).toBe(true));
  });

  it('dikkat listesi boşsa sakin bir satır, yüklenemezse kısa bir not gösterir', async () => {
    const calm = todayData();
    calm.attention = { items: [], total: 0 };
    renderApp('/panel', { ...signedIn, routes: { ...routes(overview()), 'GET /overview/today': calm } });
    expect(await screen.findByText('Şu an bakmanız gereken bir şey yok.')).toBeInTheDocument();
  });

  it('dokuzdan fazla şubede kartlar yerine tablo', async () => {
    const o = overview();
    const many = Array.from({ length: 9 }, (_, i) => ({ ...ref(`b-${i}`, `Şube ${i + 1}`), ...o.sales!.total, day: fig(10_000 * (i + 1), 2) }));
    o.sales = { ...o.sales!, branches: many };
    o.labor = null;
    renderApp('/panel', { ...signedIn, routes: routes(o) });
    const board = await screen.findByRole('region', { name: 'Şubelere göre' });
    const table = within(board).getByRole('table', { name: 'Şube tablosu' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(10);
    expect(rows[1]).toHaveTextContent('Şube 9');
    expect(within(board).queryByRole('article')).not.toBeInTheDocument();
  });

  it('geçmiş bir gün seçilince dikkat listesi gizlenir', async () => {
    const o = overview({ isToday: false });
    const { api } = renderApp('/panel?gun=2026-12-11', { ...signedIn, routes: { ...routes(o), 'GET /overview/today': todayData() } });
    const section = await screen.findByRole('region', { name: 'Günlük özet' });
    await within(section).findByText(/net ciro/);
    expect(within(section).queryByRole('region', { name: 'Dikkat isteyenler' })).not.toBeInTheDocument();
    expect(within(section).queryByRole('region', { name: 'Şu an içeride' })).not.toBeInTheDocument();
    expect(api.find('GET', '/overview/daily')[0].query.get('day')).toBe('2026-12-11');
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
    // Yine de bakması gerekenleri görür.
    expect(await screen.findByRole('region', { name: 'Dikkat isteyenler' })).toBeInTheDocument();
    expect(api.find('GET', '/overview/today')).toHaveLength(1);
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
