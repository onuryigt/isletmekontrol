import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import type { AttentionItem, CurrentPayRate, DailyOverview, DayFigures, DayLabor, PayRateHistory, SalesSummary, TeamDay, TeamShift, TodayOverview } from '../../api/types';
import { niceMax, visibleHours } from '../../components/charts/HourlyChart';
import { attentionText } from '../../lib/attention';
import { ACCOUNT_ID, branch, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, type Route, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { telefonGenisligi } from '../../test/telefon';
import { comparisonOf, fmtRatio, laborNotes, pctChange, targetStatus } from './DailyOverview';
import { periodRange } from './PeriodSales';
import { shiftBadge, sortShifts, teamSummary } from './TeamToday';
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
    expect(attentionText(item('COUNT_DIFF', { cashDifference: 40.5 }), now).text).toBe('Kasa sayımında ₺40,50 fazla var');
    expect(attentionText(item('COUNT_DIFF', { cashDifference: -0.01 }), now).text).toBe('Kasa sayımında ₺0,01 açık var');
    for (const cashDifference of [null, 0, -0, 1e-12]) {
      const alert = attentionText(item('COUNT_DIFF', { cashDifference, flagged: 2, templateName: 'Depo', countedBy: 'Ece' }), now);
      expect(alert).toEqual({ text: 'Depo · Farklı kalem · 2, sayan Ece', action: 'Sayımı incele' });
      expect(alert.text).not.toMatch(/₺|fazla|açık/);
    }
    expect(attentionText(item('COUNT_DIFF', {}), now).text).toBe('Sayım farkı');
    expect(attentionText(item('POS_LONG_OPEN', { count: 3, minutes: 720 }), now).text).toBe('3 adisyon 12 saatten uzun süredir açık');
    expect(attentionText(item('POS_LONG_OPEN', { count: 3, minutes: 90 }), now).text).toBe('3 adisyon 90 dakikadan uzun süredir açık');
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

  it('uyarının dayandığı fişler ve reçeteler isteyince açılır; yapan bilinmiyorsa fişi açan yerine yazılmaz', async () => {
    const receipt = { kind: 'TREAT' as const, saleId: 's1', ticketId: 't1', receiptNo: '42', tableName: 'Masa 1', personName: null, staffName: 'Ali Kasa', at: '2026-12-11T09:40:00Z', minutes: null, amount: 30_000, currency: 'EUR', reason: 'İşletme ikramı', link: '/panel/fisler?fis=s1' };
    const full: TodayOverview = {
      ...todayData(),
      attentionDetail: true,
      attention: { total: 2, items: [
        { id: 'a', kind: 'POS_TREAT_RATE', severity: 'warning', branchId: BRANCH_ID, branchName: 'Kadıköy', at: '', link: '/panel/satis-ekrani/kasa', data: { ratio: 23.1 }, receipts: { total: 14, items: [receipt, { ...receipt, saleId: 's2', receiptNo: '43', personName: 'Mine Müdür', link: null }] } },
        { id: 'r', kind: 'RECIPE_UNIT', severity: 'warning', branchId: null, branchName: null, at: '', link: '/panel/stok/receteler', data: { count: 1, recipeName: 'Latte', businessName: 'Kafe' },
          recipes: { total: 1, items: [{ recipeId: 'l', recipeName: 'Latte', recipeKind: 'MENU', optionName: null, productId: 'p', productName: 'Süt', quantity: 200, unit: 'ml', stockUnit: 'kg', reason: 'FAMILY' }] } },
      ] },
    };
    const { api } = renderApp('/panel', { ...signedIn, routes: { ...routes(overview()), 'GET /overview/today': (req: { query: URLSearchParams }) => (req.query.get('detail') === 'true' ? full : { ...todayData(), attentionDetail: false }) } });
    await userEvent.click(await screen.findByRole('button', { name: 'Fişleri göster (14)' }));
    expect(screen.getByRole('link', { name: '€300,00 · Masa 1 · Fiş 42' })).toHaveAttribute('href', '/panel/fisler?fis=s1');
    expect(screen.getByText(/^yapan bilinmiyor · Fişi açan: Ali Kasa/)).toBeInTheDocument();
    expect(screen.getByText(/^İkram eden: Mine Müdür/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Fiş 43/ })).not.toBeInTheDocument();
    expect(screen.getByText('ve 12 fiş daha')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Satırları göster (1)' }));
    expect(screen.getByText('Latte: Süt ml olarak girilmiş, ürünün stok birimi kg.')).toBeInTheDocument();
    expect(api.find('GET', '/overview/today').map((c) => c.query.get('detail'))).toEqual([null, 'true']);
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
    expect(within(hero).getByText('En yoğun saat · 10:00')).toBeInTheDocument();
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

    expect(within(section).getByLabelText('Şube')).toHaveTextContent('Bütün şubeler');
    await userEvent.click(within(section).getByLabelText('Şube'));
    await userEvent.click(await screen.findByRole('option', { name: 'Moda' }));
    await waitFor(() => expect(api.find('GET', '/overview/daily').some((c) => c.query.get('branchId') === BRANCH2)).toBe(true));
    await waitFor(() => expect(api.find('GET', '/overview/today').some((c) => c.query.get('branchId') === BRANCH2)).toBe(true));
  });

  describe('telefonda', () => {
    telefonGenisligi();
    beforeEach(() => localStorage.removeItem('ik.panoPeriodOpen'));

    it('dikkat listesi beş satırda durur, kalanı açılır', async () => {
      const items = Array.from({ length: 7 }, (_, i) => ({ id: 'u' + i, kind: 'BREAK_OVER' as const, severity: 'warning' as const, branchId: BRANCH_ID, branchName: 'Kadıköy', at: '', link: '/panel/giris-cikis', data: { personName: 'Kişi ' + i, overMinutes: 12, limitMinutes: 30 } }));
      renderApp('/panel', { ...signedIn, routes: { ...routes(overview()), 'GET /overview/today': { ...todayData(), attention: { total: 9, items } } } });
      const list = await screen.findByRole('list', { name: 'Dikkat isteyenler listesi' });
      expect(list.children).toHaveLength(5);
      expect(screen.queryByText(/kayıt daha var/)).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Hepsini göster (7)' }));
      expect(list.children).toHaveLength(7);
      expect(screen.getByText('2 kayıt daha var; en önemlileri gösteriliyor.')).toBeInTheDocument();
    });

    it('dönem görünümü istenene kadar katlıdır ve istek atmaz; dönemli bağlantıda açık gelir', async () => {
      const first = renderApp('/panel', { ...signedIn, routes: { ...routes(overview()), 'GET /overview/today': todayData() } });
      await userEvent.click(await screen.findByRole('button', { name: 'Dönem görünümünü aç' }));
      expect(await screen.findByRole('button', { name: 'Geçen hafta' })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Dönem görünümünü kapat' }));
      expect(screen.queryByRole('button', { name: 'Geçen hafta' })).toBeNull();
      first.unmount();

      const second = renderApp('/panel', { ...signedIn, routes: { ...routes(overview()), 'GET /overview/today': todayData() } });
      await screen.findByRole('button', { name: 'Dönem görünümünü aç' });
      expect(second.api.find('GET', '/overview/period')).toHaveLength(0);
      second.unmount();

      renderApp('/panel?donem=dun', { ...signedIn, routes: { ...routes(overview()), 'GET /overview/today': todayData() } });
      expect(await screen.findByRole('button', { name: 'Geçen hafta' })).toBeInTheDocument();
    });
  });

  it('dikkat listesi boşsa sakin bir satır, yüklenemezse kısa bir not gösterir', async () => {
    const calm = todayData();
    calm.attention = { items: [], total: 0 };
    renderApp('/panel', { ...signedIn, routes: { ...routes(overview()), 'GET /overview/today': calm } });
    expect(await screen.findByText('Şu an bakmanız gereken bir şey yok.')).toBeInTheDocument();
  });

  it('tek uyarı tekil yazılır', async () => {
    const data = todayData();
    data.attention = { ...data.attention, byBranch: [{ branchId: BRANCH2, count: 1, critical: 1 }, { branchId: BRANCH_ID, count: 1, critical: 0 }] };
    renderApp('/panel', { ...signedIn, routes: { ...routes(overview()), 'GET /overview/today': data } });
    const board = await screen.findByRole('region', { name: 'Şubelere göre' });
    expect(await within(board).findByText('1 kritik uyarı')).toBeInTheDocument();
    expect(within(board).getByText('1 uyarı')).toBeInTheDocument();
  });

  it('birkaç şubeye bakan kişi şubeleri ekipten önce, uyarı sayılarıyla görür; şubeye dokununca sayfa onunla açılır', async () => {
    const data = todayData();
    data.attention = { ...data.attention, byBranch: [{ branchId: BRANCH2, count: 3, critical: 1 }] };
    const { api } = renderApp('/panel', { ...signedIn, routes: { ...routes(overview()), 'GET /overview/today': data } });
    const board = await screen.findByRole('region', { name: 'Şubelere göre' });
    const moda = within(board).getByRole('article', { name: 'Moda' });
    expect(await within(moda).findByText('3 uyarı, 1 kritik')).toBeInTheDocument();
    expect(within(within(board).getByRole('article', { name: 'Kadıköy' })).queryByText(/uyarı/)).toBeNull();
    await userEvent.click(within(moda).getByRole('button', { name: 'Moda' }));
    await waitFor(() => expect(api.find('GET', '/overview/daily').at(-1)!.query.get('branchId')).toBe(BRANCH2));
    expect(api.find('GET', '/overview/today').at(-1)!.query.get('branchId')).toBe(BRANCH2);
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

const teamShift = (over: Partial<TeamShift>): TeamShift => ({
  id: over.personName ?? 's',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  membershipId: 'm',
  personName: 'Kişi',
  roleName: 'Barista',
  startsAt: '2026-12-11T06:00:00Z',
  endsAt: '2026-12-11T14:00:00Z',
  note: null,
  state: 'WORKING',
  lateMinutes: 0,
  earlyLeaveMinutes: 0,
  firstClockIn: '2026-12-11T05:58:00Z',
  lastClockOut: null,
  ...over,
});

function teamDay(over: Partial<TeamDay> = {}): TeamDay {
  return {
    day: '2026-12-11',
    isToday: true,
    timeZone: 'Europe/Istanbul',
    asOf: '2026-12-11T12:00:00Z',
    graceMinutes: 5,
    statusKnown: true,
    shifts: [
      teamShift({ personName: 'Ali Demir', state: 'WORKING' }),
      teamShift({ personName: 'Ayşe Kara', state: 'WORKING', lateMinutes: 20, firstClockIn: '2026-12-11T06:20:00Z' }),
      teamShift({ personName: 'Berk Can', state: 'NOT_ARRIVED', startsAt: '2026-12-11T11:00:00Z', firstClockIn: null }),
      teamShift({ personName: 'Deniz Ak', state: 'ON_BREAK', branchId: BRANCH2, branchName: 'Moda' }),
      teamShift({ personName: 'Ece Su', state: 'ON_LEAVE', firstClockIn: null }),
    ],
    unplanned: [{ membershipId: 'm9', personName: 'Cem Kaya', roleName: 'Garson', branchId: BRANCH2, branchName: 'Moda', firstClockIn: '2026-12-11T09:00:00Z', lastClockOut: null, onBreak: false }],
    counts: { planned: 5, working: 4, onBreak: 1, late: 1, notArrived: 1, absent: 0, onLeave: 1, unplanned: 1 },
    tasks: {
      total: 6,
      done: 4,
      open: 2,
      overdue: 1,
      photoPending: 1,
      branches: [
        { branchId: BRANCH_ID, branchName: 'Kadıköy', total: 4, done: 3, overdue: 0 },
        { branchId: BRANCH2, branchName: 'Moda', total: 2, done: 1, overdue: 1 },
      ],
      next: [{ id: 't1', title: 'Kasa sayımı', branchName: 'Moda', dueAt: '2026-12-11T19:00:00Z', assigneeName: null }],
    },
    ...over,
  };
}

const summary = (): SalesSummary => {
  const t = { gross: 1_250_000, returns: 0, net: 1_250_000, receipts: 410, avgBasket: 3_049, discount: 0, cancelledCount: 2, cancelledTotal: 9_000, returnCount: 0 };
  return {
    period: { from: '2026-12-05', to: '2026-12-11', timeZone: 'Europe/Istanbul' },
    totals: t,
    compare: { kind: 'previous', from: '2026-11-28', to: '2026-12-04', totals: { ...t, net: 1_000_000 }, change: { net: 25, gross: 25, receipts: 5, avgBasket: 3 } },
    branches: [],
    businesses: [],
    days: [
      { day: '2026-12-10', net: 700_000, receipts: 220 },
      { day: '2026-12-11', net: 550_000, receipts: 190 },
    ],
    hours: [],
    payments: [
      { method: 'CARD', label: 'Kart', amount: 1_000_000, count: 300, share: 80 },
      { method: 'CASH', label: 'Nakit', amount: 250_000, count: 110, share: 20 },
    ],
    products: [
      { name: 'Latte', code: 'L1', category: 'Kahve', quantity: 120, revenue: 300_000, receipts: 110 },
      { name: 'Tost', code: 'T1', category: 'Yemek', quantity: 60, revenue: 150_000, receipts: 55 },
    ],
    categories: [],
  };
};

describe('günün ekibi ve satış eğilimi', () => {
  it('rozet, sıralama ve özet satırı', () => {
    const now = new Date('2026-12-11T11:40:00Z');
    expect(shiftBadge(teamShift({ state: 'NOT_ARRIVED', startsAt: '2026-12-11T11:00:00Z' }), now)).toEqual({ status: 'critical', label: 'Gelmedi · 40 dk' });
    expect(shiftBadge(teamShift({ state: 'NOT_ARRIVED', startsAt: '2026-12-11T11:30:00Z' }), now)).toEqual({ status: 'behind', label: 'Gelmedi · 10 dk' });
    expect(shiftBadge(teamShift({ state: 'ON_BREAK' }))).toMatchObject({ label: 'Molada' });
    expect(shiftBadge(teamShift({ state: 'ABSENT' }))).toEqual({ status: 'critical', label: 'Gelmedi' });
    const order = sortShifts(teamDay().shifts!).map((s) => s.personName);
    expect(order).toEqual(['Berk Can', 'Ayşe Kara', 'Ali Demir', 'Deniz Ak', 'Ece Su']);
    expect(teamSummary(teamDay())).toBe('5 vardiya · 4 kişi içeride · 1 molada · 1 gelmedi · 1 geç · 1 izinli · 1 plansız giriş');
    expect(teamSummary(teamDay({ shifts: [], unplanned: [], counts: { planned: 0, working: 0, onBreak: 0, late: 0, notArrived: 0, absent: 0, onLeave: 0, unplanned: 0 } }))).toBe('Bugün için vardiya yazılmamış');
  });

  it('molayı aşan yazıyla ayrılır ve öne gelir; biten görevler notuyla görünür', async () => {
    const over = teamShift({ personName: 'Zeki Uz', state: 'ON_BREAK', break: { startedAt: '2026-12-11T09:00:00Z', limitMinutes: 15, over: true, overMinutes: 25 } });
    expect(shiftBadge(over)).toEqual({ status: 'critical', label: 'Molada, 25 dakika aştı' });
    expect(sortShifts([...teamDay().shifts!, over]).map((x) => x.personName).indexOf('Zeki Uz')).toBe(1);
    const completed = [1, 2, 3, 4].map((n) => ({ id: `k${n}`, title: `İş ${n}`, branchName: 'Moda', completedAt: '2026-12-11T08:10:00Z', completedByName: n === 1 ? null : 'Mine Müdür', note: n === 1 ? 'Dolap 4 derece' : null }));
    renderApp('/panel', { ...signedIn, routes: routes(teamDay({ tasks: { ...teamDay().tasks!, completed } })) });
    const list = await screen.findByRole('list', { name: 'Biten görevler' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(within(list).getByText('Dolap 4 derece')).toBeInTheDocument();
    expect(within(list).getByText('Hesaptan ayrılan kişi · Moda')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '1 görev daha' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
  });

  it('dönem aralığı seçilen güne göre', () => {
    expect(periodRange('2026-12-11', '7')).toEqual({ from: '2026-12-05', to: '2026-12-11' });
    expect(periodRange('2026-12-11', '30')).toEqual({ from: '2026-11-12', to: '2026-12-11' });
    expect(periodRange('2026-12-11', 'month')).toEqual({ from: '2026-12-01', to: '2026-12-11' });
    expect(periodRange('2026-03-02', '7')).toEqual({ from: '2026-02-24', to: '2026-03-02' });
  });

  const routes = (team: TeamDay) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /branches': [
      { id: BRANCH_ID, businessId: BUSINESS_ID, name: 'Kadıköy', address: null, latitude: null, longitude: null, geofenceRadiusM: 100, timezone: null, createdAt: '' },
      { id: BRANCH2, businessId: BUSINESS_ID, name: 'Moda', address: null, latitude: null, longitude: null, geofenceRadiusM: 100, timezone: null, createdAt: '' },
    ],
    'GET /overview/daily': overview(),
    'GET /overview/team': team,
    'GET /sales/summary': summary(),
  });

  it('ekip kartı kimin geldiğini, geç kaldığını, gelmediğini gösterir ve süzülür', async () => {
    renderApp('/panel', { ...signedIn, routes: routes(teamDay()) });
    const card = await screen.findByRole('region', { name: 'Günün ekibi' });
    expect(within(card).getByText(/5 vardiya · 4 kişi içeride/)).toBeInTheDocument();
    const list = within(card).getByRole('list', { name: 'Vardiyalar' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Berk Can');
    expect(rows[0]).toHaveTextContent('Gelmedi');
    expect(within(card).getByText('20 dk geç')).toBeInTheDocument();
    expect(within(card).getByText('İzinli')).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'Vardiyasız girişler' })).toHaveTextContent('Cem Kaya');
    expect(within(card).getByRole('list', { name: 'Vardiyasız girişler' })).toHaveTextContent('Plansız çalışıyor');
    await userEvent.click(within(card).getByRole('button', { name: 'Geç kaldı 1' }));
    expect(within(within(card).getByRole('list', { name: 'Vardiyalar' })).getAllByRole('listitem')).toHaveLength(1);
    expect(within(card).queryByRole('list', { name: 'Vardiyasız girişler' })).not.toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Vardiya planı' })).toHaveAttribute('href', '/panel/vardiya');
  });

  it('görev kartı ilerlemeyi, gecikeni ve sıradakileri gösterir', async () => {
    renderApp('/panel', { ...signedIn, routes: routes(teamDay()) });
    const card = await screen.findByRole('region', { name: 'Günün görevleri' });
    expect(within(card).getByText('4/6')).toBeInTheDocument();
    expect(within(card).getByText('1 görevin saati geçti, hâlâ açık')).toBeInTheDocument();
    expect(within(card).getByText('1 açık görev fotoğraf bekliyor')).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'Şubelere göre görevler' })).toHaveTextContent('Moda1/2 · 1 gecikmiş');
    expect(within(card).getByRole('list', { name: 'Açık görevler' })).toHaveTextContent('Kasa sayımı');
    expect(within(card).getByRole('list', { name: 'Açık görevler' })).toHaveTextContent('Atanmamış');
  });

  it('satış eğilimi: dönem toplamı, fark, en çok satanlar, ödeme dağılımı; dönem değişince yeniden ister', async () => {
    const { api } = renderApp('/panel', { ...signedIn, routes: routes(teamDay()) });
    const card = await screen.findByRole('region', { name: 'Satış eğilimi' });
    expect(await within(card).findByText('+%25')).toBeInTheDocument();
    expect(within(card).getByText(/önceki dönem/)).toHaveTextContent('10.000');
    expect(within(card).getByRole('region', { name: 'En çok satanlar' })).toHaveTextContent('Latte');
    expect(within(card).getByRole('region', { name: 'Ödeme dağılımı' })).toHaveTextContent('Kart');
    expect(within(card).getByRole('region', { name: 'Ödeme dağılımı' })).toHaveTextContent('%80');
    const first = api.find('GET', '/sales/summary');
    expect(first[0].query.toString()).toMatch(/from=2026-12-05&to=2026-12-11&compare=previous/);
    await userEvent.click(within(card).getByRole('button', { name: 'Bu ay' }));
    await waitFor(() => expect(api.find('GET', '/sales/summary').some((c) => /from=2026-12-01/.test(c.query.toString()))).toBe(true));
  });

  it('ekibi yalnız görebilen kişi giriş-çıkış ve vardiya planına karttan gider', async () => {
    const base = staffAccess();
    const lead = { ...base, permissions: { ...base.permissions, ATTENDANCE_VIEW: 'BRANCH', SHIFT_VIEW: 'BRANCH', TASK_MANAGE: 'BRANCH' } } as typeof base;
    renderApp('/panel', { ...signedIn, routes: { ...routes(teamDay()), ...signedInRoutes(lead) } });
    const card = await screen.findByRole('region', { name: 'Günün ekibi' });
    expect(within(card).getByRole('link', { name: 'Giriş-çıkış' })).toHaveAttribute('href', '/panel/giris-cikis');
    expect(within(card).getByRole('link', { name: 'Vardiya planı' })).toHaveAttribute('href', '/panel/vardiya');
  });

  it('yetkisi olmayan bölüm çizilmez', async () => {
    renderApp('/panel', { ...signedIn, routes: routes(teamDay({ shifts: null, unplanned: null, counts: null, statusKnown: false })) });
    expect(await screen.findByRole('region', { name: 'Günün görevleri' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Günün ekibi' })).not.toBeInTheDocument();
  });
});

describe('günlük özette kayıtlı para birimi', () => {
  /** İşletme ayarı lira, iki şube; birim yalnız özet yanıtından gelir. */
  const open = (daily: Route, extra: Record<string, Route> = {}, path = '/panel') =>
    renderApp(path, {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /branches': [branch, { ...branch, id: BRANCH2, name: 'Moda' }], 'GET /overview/daily': daily, ...extra },
    });
  const euro = (over: Partial<DailyOverview> = {}) => overview({ currency: 'EUR', currencies: ['EUR'], currencyTotals: [], laborCurrency: 'EUR', laborCurrencies: ['EUR'], ...over });
  const mixed = (over: Partial<DailyOverview> = {}) => overview({
    sales: null, target: null, currency: null, currencies: ['EUR', 'TRY'],
    currencyTotals: [{ currency: 'EUR', net: 120_000, receipts: 4 }, { currency: 'TRY', net: 300_000, receipts: 6 }],
    laborCurrency: 'TRY', laborCurrencies: ['TRY'], ...over,
  });
  const daily = () => screen.findByRole('region', { name: 'Günlük özet' });

  it('ayar lira olsa da avro satışlar avro kalır; ücret başka birimdeyse oran yazılmaz', async () => {
    const o = euro({
      laborCurrency: 'TRY', laborCurrencies: ['TRY'],
      target: { target: 400_000, net: 150_000, achievement: 37.5, expectedNow: 200_000, branches: [] },
    });
    o.sales!.hourly = { day: Array.from({ length: 24 }, (_, h) => (h === 10 ? 60_000 : 0)), lastWeek: Array.from({ length: 24 }, () => 0), currentHour: 11 };
    open(o, { 'GET /sales/summary': { ...summary(), currency: 'EUR', currencies: ['EUR'], compare: null } });
    const section = await daily();
    const hero = await within(section).findByRole('region', { name: 'Ciro' });
    expect(hero).toHaveTextContent('€1.500');
    expect(hero).toHaveTextContent('€500'); // dün, bu saate kadar
    expect(hero).toHaveTextContent('€1.500 / €4.000');
    await userEvent.hover(within(hero).getByTestId('hour-10'));
    expect(within(hero).getByRole('tooltip')).toHaveTextContent('€600');
    expect(hero).not.toHaveTextContent('₺');
    expect(within(section).getByRole('region', { name: 'Ortalama sepet' })).toHaveTextContent('€150');

    // Ücret lira, satış avro: maliyet kendi biriminde, ikisi birbirine bölünmez.
    expect(within(section).getByRole('region', { name: 'Personel maliyeti' })).toHaveTextContent('₺450');
    expect(within(section).queryByRole('region', { name: 'Personel maliyetinin ciroya oranı' })).not.toBeInTheDocument();
    const card = within(section).getByRole('article', { name: 'Kadıköy' });
    expect(card).toHaveTextContent('€1.000');
    expect(card).toHaveTextContent('personel ₺300');
    expect(card).not.toHaveTextContent('personel/ciro');

    // Satış eğilimi de aynı birimde; önceki dönem başka birimdeyse nedeni yazılır.
    expect(await within(section).findByText('Para birimleri farklı olduğu için dönemler karşılaştırılmadı.')).toBeInTheDocument();
    expect(within(section).getByText('€12.500')).toBeInTheDocument();
  });

  it('ücret ve satış aynı birimdeyse oran yazılır', async () => {
    open(euro());
    const section = await daily();
    expect(await within(section).findByRole('region', { name: 'Personel maliyetinin ciroya oranı' })).toHaveTextContent('%30');
    expect(within(section).getByRole('region', { name: 'Personel maliyetinin ciroya oranı' })).toHaveTextContent('€450');
  });

  it('karma günde her birim ayrı satırdadır; ortak toplam, sepet ve satış eğilimi çıkmaz', async () => {
    const { api } = open(mixed(), { 'GET /sales/summary': summary() });
    const section = await daily();
    const sales = await within(section).findByRole('region', { name: 'Ciro' });
    expect(sales).toHaveTextContent(/^Birden çok para birimiEUR · 4 fiş€1\.200,00TRY · 6 fiş₺3\.000,00Tek toplam için şube seçin\.$/);
    expect(section).not.toHaveTextContent('4.200');
    expect(within(section).queryByRole('region', { name: 'Ortalama sepet' })).not.toBeInTheDocument();
    expect(within(section).queryByText(/Henüz satış verisi gelmedi/)).not.toBeInTheDocument();
    // Personel maliyeti tek birimde: görünür ama ciroya oranlanmaz.
    expect(within(section).getByRole('region', { name: 'Personel maliyeti' })).toHaveTextContent('₺450');
    expect(api.find('GET', '/sales/summary')).toHaveLength(0);
  });

  it('ücretler de karmaysa maliyet toplanmaz; seçilen günde satış yoksa boş toplam uydurulmaz', async () => {
    open(mixed({ currencyTotals: [], laborCurrency: null, laborCurrencies: ['EUR', 'TRY'] }));
    const section = await daily();
    expect(await within(section).findByRole('region', { name: 'Ciro' })).toHaveTextContent(/^Birden çok para birimiTek toplam için şube seçin\.$/);
    expect(within(section).getByRole('alert')).toHaveTextContent('Birden çok para birimi. Toplam hesaplanmadı. (EUR, TRY)');
    expect(within(section).queryByRole('region', { name: 'Personel maliyeti' })).not.toBeInTheDocument();
    expect(section).not.toHaveTextContent(/[₺€]/);
  });

  it('avro şubeden lira şubeye ve bütün şubelere geçince önceki birimin tutarı kalmaz', async () => {
    open((req: FakeRequest) => {
      const id = req.query.get('branchId');
      if (id === BRANCH_ID) return euro({ labor: null });
      return id === BRANCH2 ? overview({ currency: 'TRY', currencies: ['TRY'], currencyTotals: [], labor: null }) : mixed({ labor: null });
    });
    const section = await daily();
    const pick = async (name: string) => {
      await userEvent.click(within(section).getByLabelText('Şube'));
      await userEvent.click(await screen.findByRole('option', { name }));
    };
    await within(section).findByText('Tek toplam için şube seçin.');
    await pick('Kadıköy');
    expect(await within(section).findByText('€1.500')).toBeInTheDocument();
    expect(section).not.toHaveTextContent('₺');
    await pick('Moda');
    expect(await within(section).findByText('₺1.500')).toBeInTheDocument();
    expect(section).not.toHaveTextContent('€');
    await pick('Bütün şubeler');
    expect(await within(section).findByText('Tek toplam için şube seçin.')).toBeInTheDocument();
    expect(section).not.toHaveTextContent('1.500');
  });

  it('üst şerit günün cirosunu kendi biriminde, karma günde tutarsız gösterir', async () => {
    const pulse = { asOf: '2026-12-11T12:00:00Z', inside: null, todayNet: 150_000, lastSaleAt: '2026-12-11T11:50:00Z', currency: 'EUR', currencies: ['EUR'] };
    const first = open(overview(), { 'GET /overview/pulse': pulse });
    const label = 'Bugün ciro';
    expect((await screen.findByText(label)).parentElement).toHaveTextContent('Bugün ciro €1.500');
    first.unmount();
    open(overview(), { 'GET /overview/pulse': { ...pulse, todayNet: null, currency: null, currencies: ['EUR', 'TRY'] } });
    expect((await screen.findByText(label)).parentElement).toHaveTextContent('Bugün ciro Birden çok para birimi');
    expect(screen.getByText('Son satış')).toBeInTheDocument();
  });
});
