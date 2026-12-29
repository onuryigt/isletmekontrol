import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Leave, MyAccess } from '../../api/types';
import { setLanguage } from '../../i18n';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { actualText, actualTotals } from './LeavesPanelPage';
import { limitNote, parseLimit } from './pos/PosStaffWalletsPage';
import { type BudgetBranch, type BudgetMonth, type BudgetOverview, budgetChangeText, parseBudgetInputs, suggestInputs } from './SalesBudgets';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH2 = '66666666-6666-4666-8666-666666666666';
const MEMBER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const YEAR = new Date().getFullYear();

const month = (m: number, over: Partial<BudgetMonth> = {}): BudgetMonth => ({ month: m, budget: null, actual: 0, lastYear: 0, progressPct: null, expectedPct: null, gap: null, forecast: null, status: 'NONE', alertedAt: null, ...over });
function branch(over: Partial<BudgetBranch> = {}): BudgetBranch {
  return {
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    businessId: BUSINESS_ID,
    businessName: 'Yılmaz Kafe',
    canManage: true,
    today: `${YEAR}-04-11`,
    alertThresholdPct: 90,
    months: Array.from({ length: 12 }, (_, i) => month(i + 1, { lastYear: 1_000_000 })),
    year: { budget: 0, actual: 0, progressPct: null, lastYear: 12_000_000, changeVsLastYear: null },
    ...over,
  };
}
function overview(rows: BudgetBranch[]): BudgetOverview {
  const budget = rows.reduce((a, r) => a + r.year.budget, 0);
  const actual = rows.reduce((a, r) => a + r.year.actual, 0);
  return {
    year: YEAR,
    canManage: rows.some((r) => r.canManage),
    branches: rows,
    totals: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, budget: 0, actual: 0, lastYear: 0, progressPct: null })),
    total: { budget, actual, progressPct: budget ? Math.round((actual / budget) * 1000) / 10 : null, behind: rows.filter((r) => r.months.some((m) => m.status === 'BEHIND')).length },
  };
}
const summary = { period: { from: '2026-11-12', to: '2026-12-11', timeZone: 'Europe/Istanbul' }, totals: { gross: 0, returns: 0, net: 0, receipts: 0, avgBasket: 0, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 }, compare: null, branches: [], businesses: [], days: [], hours: [], payments: [], products: [], categories: [] };

describe('aylık ciro bütçesi yardımcıları', () => {
  it('TL girişleri, öneri ve değişiklik metni', () => {
    expect(parseBudgetInputs(['100.000', '', '0', '1.250,50', ...Array(8).fill('')])).toEqual([100000, 0, 0, 1250.5, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(parseBudgetInputs(['abc', ...Array(11).fill('')])).toBeNull();
    expect(parseBudgetInputs(['30.000.000', ...Array(11).fill('')])).toBeNull();
    expect(suggestInputs([1_234_567, 0], 10)).toEqual(['13.600', '']);
    expect(budgetChangeText({ row: 2, branchId: 'b', branchName: 'Moda', status: 'CHANGED', months: [12_000_000, null, ...Array(10).fill(null)], before: [10_000_000, 5_000_000, ...Array(10).fill(null)] })).toBe(
      'Oca ₺100.000,00 → ₺120.000,00 · Şub ₺50.000,00 → yok',
    );
    expect(budgetChangeText({ row: 2, branchId: 'b', branchName: 'Moda', status: 'NEW', months: [12_000_000, ...Array(11).fill(null)] }, 'EUR')).toBe('Oca €120.000,00');
    expect(budgetChangeText({ row: 3, branchId: null, branchName: null, status: 'ERROR', error: 'Şube bulunamadı' })).toBe('Şube bulunamadı');
  });
});

describe('satışlar sayfasında aylık ciro bütçesi', () => {
  it('ilerleme gösterilir, bütçe geçen yıldan önerilip kaydedilir', async () => {
    const user = userEvent.setup();
    const kadikoy = branch({
      months: Array.from({ length: 12 }, (_, i) =>
        i === 3
          ? month(4, { budget: 3_000_000, actual: 800_000, lastYear: 1_000_000, progressPct: 26.7, expectedPct: 33.3, gap: -200_000, forecast: 2_400_000, status: 'BEHIND' })
          : month(i + 1, { lastYear: 1_000_000 }),
      ),
      year: { budget: 3_000_000, actual: 800_000, progressPct: 26.7, lastYear: 12_000_000, changeVsLastYear: null },
    });
    const moda = branch({ branchId: BRANCH2, branchName: 'Moda', canManage: false });
    const { api } = renderApp('/panel/satislar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales/summary': summary,
        'GET /sales-targets': [],
        'GET /sales-targets/budgets': overview([kadikoy, moda]),
        'PUT /sales-targets/budgets': { changed: 1 },
      },
    });
    const table = await screen.findByRole('table', { name: `${YEAR} ciro bütçesi` });
    expect(within(table).getByText('Geride')).toBeInTheDocument();
    expect(within(table).getAllByText('%26,7').length).toBeGreaterThan(0);
    // Moda'yı değiştirme yetkisi yok: tek düğme.
    expect(within(table).getAllByRole('button')).toHaveLength(1);
    expect(screen.getByText('Geride kalan şube')).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Nisan (TL)')).toHaveValue('30.000');
    await user.clear(within(dialog).getByLabelText('Geçen yıla göre büyüme (%)'));
    await user.type(within(dialog).getByLabelText('Geçen yıla göre büyüme (%)'), '20');
    await user.click(within(dialog).getByRole('button', { name: 'Geçen yıldan öner' }));
    expect(within(dialog).getByLabelText('Ocak (TL)')).toHaveValue('12.000');
    await user.clear(within(dialog).getByLabelText('Aralık (TL)'));
    await user.type(within(dialog).getByLabelText('Aralık (TL)'), 'abc');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(within(dialog).getByText(/TL olarak girin/)).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText('Aralık (TL)'));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/sales-targets/budgets')).toHaveLength(1));
    expect(api.find('PUT', '/sales-targets/budgets')[0].body).toEqual({
      year: YEAR,
      alertThresholdPct: 90,
      rows: [{ branchId: BRANCH_ID, months: [...Array(11).fill(12000), 0] }],
    });
  });

  it('birimi farklı şubeler ayrı toplanır, sayılmayan satış söylenir', async () => {
    const user = userEvent.setup();
    const budget = { budget: 1_000_000, actual: 250_000, progressPct: 25, lastYear: 0, changeVsLastYear: null };
    const one = branch({ currency: 'EUR', otherCurrencies: ['TRY', 'USD'], year: budget, months: Array.from({ length: 12 }, (_, i) => month(i + 1, i ? {} : { budget: 1_000_000, actual: 250_000, lastYear: 100_000, progressPct: 25, status: 'MISSED' })) });
    const two = branch({ branchId: BRANCH2, branchName: 'Moda', currency: 'EUR', otherCurrencies: [], year: budget });
    const three = branch({ branchId: MEMBER, branchName: 'Bodrum', currency: 'TRY', otherCurrencies: [] });
    const monthTotals = (progressPct: number | null) => Array.from({ length: 12 }, (_, i) => ({ month: i + 1, budget: progressPct ? 100 : 0, actual: 0, lastYear: 0, progressPct }));
    const none = { budget: null, actual: null, progressPct: null };
    renderApp('/panel/satislar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales/summary': summary,
        'GET /sales-targets': [],
        'GET /sales-targets/budgets': {
          ...overview([one, two, three]),
          currency: null,
          totals: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, ...none, lastYear: null })),
          total: { ...none, behind: 0 },
          currencyTotals: [
            { currency: 'EUR', totals: monthTotals(25), total: { budget: 2_000_000, actual: 500_000, progressPct: 25 } },
            { currency: 'TRY', totals: monthTotals(null), total: { budget: 0, actual: 0, progressPct: null } },
          ],
        } satisfies BudgetOverview,
      },
    });
    const table = await screen.findByRole('table', { name: `${YEAR} ciro bütçesi` });
    expect(within(table).getByText('Sayılmayan satış: TL, USD')).toBeInTheDocument();
    // Tek şubeli TL için ayrıca toplam satırı yazılmaz; birimsiz "Toplam" hiç yoktur.
    expect(within(table).getByText('Toplam (EUR)')).toBeInTheDocument();
    expect(within(table).queryByText('Toplam (TL)')).toBeNull();
    expect(within(table).queryByText('Toplam')).toBeNull();
    expect(screen.getByText('Yıl bütçesi €20.000,00 · İlerleme %25')).toBeInTheDocument();
    expect(screen.getByText('€5.000,00')).toBeInTheDocument();
    expect(screen.getByText(/Kur çevrilmez/)).toBeInTheDocument();
    expect(screen.queryByText(/için bütçe girilmemiş/)).toBeNull();

    await user.click(within(table).getAllByRole('button')[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Ocak (EUR)')).toHaveValue('10.000');
    expect(within(dialog).getByText('Geçen yıl €1.000,00')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Şubat (EUR)'), 'abc');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(within(dialog).getByText(/EUR olarak girin/)).toBeInTheDocument();
  });

  it('kutudaki tutar İngilizce arayüzde de okunur ve kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satislar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales/summary': summary,
        'GET /sales-targets': [],
        'GET /sales-targets/budgets': overview([branch({ months: Array.from({ length: 12 }, (_, i) => month(i + 1, { budget: 5_000_050 })) })]),
        'PUT /sales-targets/budgets': { changed: 1 },
      },
    });
    await screen.findByRole('table', { name: `${YEAR} ciro bütçesi` });
    await act(() => setLanguage('en', { remember: false }));
    const table = await screen.findByRole('table', { name: `${YEAR} revenue budget` });
    await user.click(within(table).getByRole('button'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.find('PUT', '/sales-targets/budgets')).toHaveLength(1));
    expect(api.find('PUT', '/sales-targets/budgets')[0].body).toMatchObject({ rows: [{ months: Array(12).fill(50_000.5) }] });
  });

  it('bütçe yoksa yönlendirir; yetkisiz kullanıcı içe aktaramaz', async () => {
    renderApp('/panel/satislar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales/summary': summary,
        'GET /sales-targets': [],
        'GET /sales-targets/budgets': overview([branch({ canManage: false })]),
      },
    });
    expect(await screen.findByText(/için bütçe girilmemiş\. Bütçeyi satış yöneticisi girer\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Excel'e aktar" })).toBeInTheDocument();
    expect(screen.queryByText("Excel'den yükle")).not.toBeInTheDocument();
  });
});

describe('personel indirimi aylık limiti', () => {
  it('limit girişi ve uyarı metni', () => {
    expect(parseLimit('')).toBeNull();
    expect(parseLimit('1.500')).toBe(1500);
    expect(parseLimit('250,50')).toBe(250.5);
    expect(parseLimit('abc')).toBeUndefined();
    expect(parseLimit('2.000.000')).toBeUndefined();
    expect(limitNote({ monthlyLimit: null, monthUsed: 0 })).toEqual({ text: 'Sınır yok', level: 'none' });
    expect(limitNote({ monthlyLimit: 100_000, monthUsed: 85_000, monthLeft: 15_000, monthLevel: 'NEAR' })).toEqual({ text: 'Bu ay ₺850,00 / ₺1.000,00 · kalan ₺150,00', level: 'near' });
    expect(limitNote({ monthlyLimit: 100_000, monthUsed: 100_000, monthLeft: 0, monthLevel: 'FULL' }).level).toBe('full');
  });

  it('aylık sınır İngilizce arayüzde de geçerli kalır ve değiştirilir', async () => {
    const user = userEvent.setup();
    const a = ownerAccess();
    const access = { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
    const { api } = renderApp('/panel/satis-ekrani/personel-indirimleri', {
      ...signedIn,
      routes: {
        ...signedInRoutes(access),
        'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
        'GET /pos-admin/staff-points/wallets': { today: '2026-12-13', items: [{ membershipId: MEMBER, name: 'Deniz Kaya', balance: 120, dailyPoints: 50, usedToday: 0, monthlyLimit: 150_000, monthUsed: 0, monthLeft: 150_000, monthPct: 0, monthLevel: 'OK' }] },
        [`PUT /pos-admin/staff-points/wallets/${MEMBER}`]: { ok: true },
      },
    });
    await screen.findByRole('table', { name: 'Personel puanları' });
    await act(() => setLanguage('en', { remember: false }));
    const box = await screen.findByDisplayValue('1.500');
    await user.click(box);
    await user.tab();
    expect(box).toBeValid();
    expect(api.find('PUT', `/pos-admin/staff-points/wallets/${MEMBER}`)).toHaveLength(0);
    await user.clear(box);
    await user.type(box, '1.750');
    await user.tab();
    await waitFor(() => expect(api.find('PUT', `/pos-admin/staff-points/wallets/${MEMBER}`)).toHaveLength(1));
    expect(api.find('PUT', `/pos-admin/staff-points/wallets/${MEMBER}`)[0].body).toMatchObject({ monthlyLimit: 1750 });
  });

  it('cüzdan satırında aylık limit girilir, dolunca uyarı görünür', async () => {
    const user = userEvent.setup();
    const a = ownerAccess();
    const access = { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
    const { api } = renderApp('/panel/satis-ekrani/personel-indirimleri', {
      ...signedIn,
      routes: {
        ...signedInRoutes(access),
        'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
        'GET /pos-admin/staff-points/wallets': {
          today: '2026-12-13',
          items: [{ membershipId: MEMBER, name: 'Deniz Kaya', balance: 120, dailyPoints: 50, usedToday: 0, monthlyLimit: 100_000, monthUsed: 100_000, monthLeft: 0, monthPct: 100, monthLevel: 'FULL' }],
        },
        [`PUT /pos-admin/staff-points/wallets/${MEMBER}`]: { ok: true },
      },
    });
    const table = await screen.findByRole('table', { name: 'Personel puanları' });
    expect(within(table).getByText(/Limit doldu/)).toBeInTheDocument();
    const field = within(table).getByRole('textbox', { name: 'Deniz Kaya aylık indirim limiti' });
    expect(field).toHaveValue('1.000');
    await user.clear(field);
    await user.type(field, '1.500{Enter}');
    await waitFor(() => expect(api.find('PUT', `/pos-admin/staff-points/wallets/${MEMBER}`)).toHaveLength(1));
    expect(api.find('PUT', `/pos-admin/staff-points/wallets/${MEMBER}`)[0].body).toEqual({ businessId: BUSINESS_ID, dailyPoints: 50, monthlyLimit: 1500 });
  });
});

describe('izinde planlanan ile gerçekleşen', () => {
  const leave = (over: Partial<Leave>): Leave => ({
    id: 'l1', membershipId: 'm-1', personName: 'Ayşe Yılmaz', type: 'ANNUAL', startDate: '2026-12-01', endDate: '2026-12-05', days: 5, note: null, status: 'APPROVED', decidedAt: null, decisionNote: null, createdAt: '2026-11-20T08:00:00Z', ...over,
  });
  const worked = { plannedDays: 5, elapsedDays: 5, workedDays: 2, workedMinutes: 210, actualDays: 3, diffDays: -2 };

  it('hücre metni ve toplam', () => {
    expect(actualText(null)).toBeNull();
    expect(actualText({ ...worked, workedDays: 0, workedMinutes: 0, actualDays: 5, diffDays: 0 })).toEqual({ text: '5 gün izinli, fark yok', warn: false });
    expect(actualText(worked)).toEqual({ text: '3 gün izinli · 2 gün çalıştı (3 sa 30 dk) · fark -2 gün', warn: true });
    expect(actualTotals([leave({ actual: worked }), leave({ id: 'l2', membershipId: 'm-2', actual: { ...worked, workedDays: 0, workedMinutes: 0, actualDays: 5, diffDays: 0 } }), leave({ id: 'l3' })])).toEqual({ planned: 10, actual: 8, worked: 2, people: 1 });
    expect(actualTotals([leave({})])).toBeNull();
  });

  it('Tümü sekmesinde Gerçekleşen sütunu ve özet', async () => {
    renderApp('/panel/izinler?sekme=tumu', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /leaves': [leave({ actual: worked }), leave({ id: 'l2', personName: 'Can Kaya', status: 'PENDING', actual: null })] },
    });
    const table = await screen.findByRole('table', { name: 'İzin talepleri' });
    expect(within(table).getByRole('columnheader', { name: 'Gerçekleşen' })).toBeInTheDocument();
    expect(within(table).getByText(/2 gün çalıştı/)).toBeInTheDocument();
    expect(screen.getByText(/planlanan 5 gün, gerçekleşen 3 gün \(1 kişi izin günlerinde toplam 2 gün giriş yaptı\)/)).toBeInTheDocument();
  });
});
