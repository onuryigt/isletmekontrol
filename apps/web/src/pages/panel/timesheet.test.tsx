import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Timesheet, TimesheetCell, TimesheetTotals } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { cellText, currentMonth, hm, hoursText, parseHours, parseRate, settingsSummary, timesheetQuery } from './TimesheetPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const cell = (day: string, patch: Partial<TimesheetCell> = {}): TimesheetCell => ({
  day,
  status: 'NONE',
  netMinutes: 0,
  regularMinutes: 0,
  overtimeMinutes: 0,
  restDayWorkMinutes: 0,
  holidayWorkMinutes: 0,
  leaveType: null,
  restDay: false,
  holiday: null,
  open: false,
  ...patch,
});

const totals = (patch: Partial<TimesheetTotals> = {}): TimesheetTotals => ({
  workedDays: 0,
  netMinutes: 0,
  regularMinutes: 0,
  overtimeMinutes: 0,
  restDayWorkMinutes: 0,
  holidayWorkMinutes: 0,
  leaveDays: 0,
  leaveDaysByType: {},
  absentDays: 0,
  restDays: 0,
  holidayDays: 0,
  openDays: 0,
  weightedMinutes: 0,
  ...patch,
});

const settings = { dailyLimitMinutes: null, weeklyLimitMinutes: 2700, weeklyRestDay: 7, overtimeRatePct: 150, restDayRatePct: 150, holidayRatePct: 200 };

const sheet: Timesheet = {
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe' },
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe' }],
  from: '2026-12-01',
  to: '2026-12-03',
  timeZone: 'Europe/Istanbul',
  branches: [{ id: BRANCH_ID, name: 'Kadıköy' }],
  settings,
  days: [
    { day: '2026-12-01', weekday: 2, holiday: null },
    { day: '2026-12-02', weekday: 3, holiday: null },
    { day: '2026-12-03', weekday: 4, holiday: null },
  ],
  leaveTypes: ['ANNUAL', 'SICK'],
  rows: [
    {
      membershipId: 'm1',
      personName: 'Mehmet Kaya',
      restDay: 7,
      restDaySource: 'business',
      cells: [cell('2026-12-01', { status: 'WORK', netMinutes: 570, regularMinutes: 480, overtimeMinutes: 90 }), cell('2026-12-02', { status: 'ABSENT' }), cell('2026-12-03', { status: 'LEAVE', leaveType: 'SICK' })],
      totals: totals({ workedDays: 1, netMinutes: 570, regularMinutes: 480, overtimeMinutes: 90, absentDays: 1, leaveDays: 1, leaveDaysByType: { SICK: 1 }, weightedMinutes: 615 }),
    },
  ],
  totals: { people: 1, workedDays: 1, netMinutes: 570, regularMinutes: 480, overtimeMinutes: 90, restDayWorkMinutes: 0, holidayWorkMinutes: 0, leaveDays: 1, absentDays: 1, weightedMinutes: 615 },
};

describe('puantaj', () => {
  it('yardımcılar', () => {
    expect(currentMonth(new Date(2026, 0, 5))).toBe('2026-01');
    expect(timesheetQuery({ month: '2026-12', businessId: 'b1', branchId: '' }, 'xlsx')).toBe('/timesheet?month=2026-12&businessId=b1&format=xlsx');
    expect(timesheetQuery({ month: '2026-12', businessId: 'b1', branchId: 's1' })).toBe('/timesheet?month=2026-12&branchId=s1');
    expect(hm(450)).toBe('7:30');
    expect(hoursText(450)).toBe('7,5');
    expect(parseHours('7,5')).toBe(450);
    expect(parseHours('')).toBeNull();
    expect(parseHours('abc')).toBeNaN();
    expect(parseRate('1,5')).toBe(150);
    expect(cellText(cell('2026-12-01', { status: 'REST' }))).toBe('HT');
    expect(cellText(cell('2026-12-01', { status: 'HOLIDAY', netMinutes: 300 }))).toBe('5:00');
    expect(settingsSummary(settings)).toBe('haftalık 45 saat üstü fazla mesai sayılır; hafta tatili pazar.');
    expect(settingsSummary({ ...settings, weeklyLimitMinutes: null, weeklyRestDay: null })).toMatch(/sınırı tanımlı değil; hafta tatili yok/);
  });

  it('tabloyu ve bordro özetini gösterir, ay değişince yeniden ister', async () => {
    const { api } = renderApp('/panel/puantaj', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /timesheet': sheet },
    });
    const grid = await screen.findByRole('table', { name: 'Puantaj tablosu' });
    expect(screen.getByRole('region', { name: 'Net çalışma' })).toHaveTextContent('9,5 saat');
    expect(screen.getByRole('region', { name: 'Fazla mesai ve tatil çalışması' })).toHaveTextContent('1,5 saat');
    expect(screen.getByRole('region', { name: 'İzin ve devamsızlık' })).toHaveTextContent('1 gün izin · 1 gün devamsız');
    const row = within(grid).getByText('Mehmet Kaya').closest('tr')!;
    expect(within(row).getAllByText('9:30')).toHaveLength(2);
    expect(within(row).getByText('D')).toBeInTheDocument();
    expect(within(row).getByText('İ')).toBeInTheDocument();
    expect(within(row).getByText('1:30')).toBeInTheDocument();

    const summary = screen.getByRole('table', { name: 'Bordro özeti' });
    expect(within(summary).getByText('Hastalık / rapor (gün)')).toBeInTheDocument();
    expect(within(summary).getAllByText('1,5').length).toBeGreaterThan(0);
    expect(within(summary).getByText('Toplam')).toBeInTheDocument();

    const month = screen.getByLabelText('Ay');
    await userEvent.clear(month);
    await userEvent.type(month, '2026-11');
    await waitFor(() => expect(api.find('GET', '/timesheet').some((c) => c.query.get('month') === '2026-11')).toBe(true));
  });

  it('ayarlar: sınırları kaydeder, resmi tatil ekler', async () => {
    const { api } = renderApp('/panel/puantaj', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /timesheet': sheet,
        'GET /timesheet/settings': { businessId: BUSINESS_ID, settings, isDefault: true, canEdit: true, holidays: [], restDays: [] },
        'PUT /timesheet/settings': (req: any) => req.body,
        'POST /timesheet/holidays/turkey': { added: 7, skipped: 0 },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Puantaj ayarları' }));
    const daily = await screen.findByLabelText('Günlük (saat)');
    await userEvent.type(daily, '9');
    const weekly = screen.getByLabelText('Haftalık (saat)');
    await userEvent.clear(weekly);
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/timesheet/settings')).toHaveLength(1));
    expect(api.find('PUT', '/timesheet/settings')[0].body).toMatchObject({ businessId: BUSINESS_ID, dailyLimitMinutes: 540, weeklyLimitMinutes: null, weeklyRestDay: 7, overtimeRatePct: 150 });

    await userEvent.click(screen.getByRole('button', { name: "Türkiye'nin sabit resmi tatillerini ekle" }));
    expect(await screen.findByText('7 gün eklendi.')).toBeInTheDocument();
    expect(api.find('POST', '/timesheet/holidays/turkey')[0].body).toEqual({ businessId: BUSINESS_ID, year: new Date().getFullYear() });
  });

  it('menüde yalnızca rapor yetkisiyle görünür', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.REPORT_VIEW;
    renderApp('/panel/puantaj', { ...signedIn, routes: signedInRoutes(access) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
  });
});
