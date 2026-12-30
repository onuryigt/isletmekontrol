import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { lightTokens } from '../../design/tokens';
import { renderApp } from '../../test/render';
import type { AttendanceReport, LeaveReport, PunctualityReport, TaskReport, TaskReportRow } from '../../api/types';
import { defaultFilters, rangeError, rateStatus, reportQuery, signedDuration } from './ReportsPage';
import {
  activePreset,
  shownPreset,
  attendanceHighlights,
  attendanceTiles,
  fulfilment,
  leaveHighlights,
  leaveTiles,
  pctChange,
  pointChange,
  presetRange,
  previousRange,
  punctuality,
  punctualityHighlights,
  punctualityTiles,
  rangeDays,
  sortBy,
  taskHighlights,
  taskTiles,
} from './reportInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const meta = { from: '2026-11-11', to: '2026-12-10', timeZone: 'Europe/Istanbul', branches: [] };

describe('raporlar', () => {
  it('sorgu dizesini filtrelere göre kurar, şube seçiliyse işletmeyi göndermez', () => {
    const f = { ...defaultFilters(new Date(2026, 11, 10)), businessId: 'b1', branchId: 's1' };
    expect(f.from).toBe('2026-11-11');
    expect(f.to).toBe('2026-12-10');
    expect(reportQuery('attendance', f)).toBe('/reports/attendance?from=2026-11-11&to=2026-12-10&branchId=s1');
    expect(reportQuery('punctuality', { ...f, branchId: '' }, 'csv')).toBe('/reports/punctuality?from=2026-11-11&to=2026-12-10&businessId=b1&graceMinutes=5&format=csv');
    expect(reportQuery('tasks', { ...f, branchId: '', businessId: '', groupBy: 'branch' })).toBe('/reports/tasks?from=2026-11-11&to=2026-12-10&groupBy=branch');
  });

  it('geçersiz tarih aralığını yakalar', () => {
    const f = defaultFilters();
    expect(rangeError({ ...f, from: '2026-12-10', to: '2026-12-01' })).toMatch(/sonra olamaz/);
    expect(rangeError({ ...f, from: '2025-01-01', to: '2026-12-01' })).toMatch(/366/);
    expect(rangeError({ ...f, from: '2026-12-01', to: '2026-12-01' })).toBeNull();
    expect(signedDuration(-45)).toBe('-45 dk');
    expect(signedDuration(90)).toBe('+1 sa 30 dk');
  });

  it('menüde yalnızca rapor yetkisiyle görünür', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.REPORT_VIEW;
    renderApp('/panel/raporlar', { ...signedIn, routes: signedInRoutes(access) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
  });

  it('mesai raporunu tablo olarak gösterir, sekme değişince ilgili raporu ister', async () => {
    const { api } = renderApp('/panel/raporlar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /reports/attendance': {
          ...meta,
          rows: [{ membershipId: 'm1', personName: 'Mehmet Kaya', daysWorked: 3, records: 3, workedMinutes: 1500, grossMinutes: 1560, unpaidBreakMinutes: 60, plannedMinutes: 1440, differenceMinutes: 60, openRecords: 0, editedRecords: 1 }],
          totals: { workedMinutes: 1500, unpaidBreakMinutes: 60, plannedMinutes: 1440, records: 3 },
        },
        'GET /reports/tasks': { ...meta, byAssignee: [], byBranch: [] },
      },
    });
    expect(await screen.findByText('Mehmet Kaya')).toBeInTheDocument();
    expect(screen.getAllByText('+1 sa').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('tab', { name: 'Görev' }));
    expect(await screen.findByText('Bu aralıkta kayıt yok')).toBeInTheDocument();
    expect(api.find('GET', '/reports/tasks')[0].query.get('groupBy')).toBe('assignee');
  });

  it('şube filtresi sorguya eklenir', async () => {
    const { api } = renderApp('/panel/raporlar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /reports/attendance': { ...meta, rows: [], totals: { workedMinutes: 0, unpaidBreakMinutes: 0, plannedMinutes: 0, records: 0 } } },
    });
    await screen.findByText('Bu aralıkta kayıt yok');
    await userEvent.click(screen.getByRole('combobox', { name: 'Şube' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Kadıköy' }));
    await waitFor(() => expect(api.find('GET', '/reports/attendance').some((c) => c.query.get('branchId') === BRANCH_ID)).toBe(true));
  });
});

describe('rapor özetleri', () => {
  const att = (rows: Partial<AttendanceReport['rows'][number]>[]): AttendanceReport => {
    const full = rows.map((r, i) => ({
      membershipId: `m${i + 1}`,
      personName: `Kişi ${i + 1}`,
      daysWorked: 5,
      records: 5,
      workedMinutes: 2400,
      grossMinutes: 2500,
      unpaidBreakMinutes: 100,
      plannedMinutes: 2400,
      differenceMinutes: 0,
      openRecords: 0,
      editedRecords: 0,
      ...r,
    }));
    return {
      ...meta,
      rows: full,
      totals: {
        workedMinutes: full.reduce((s, r) => s + r.workedMinutes, 0),
        unpaidBreakMinutes: full.reduce((s, r) => s + r.unpaidBreakMinutes, 0),
        plannedMinutes: full.reduce((s, r) => s + r.plannedMinutes, 0),
        records: full.reduce((s, r) => s + r.records, 0),
      },
    };
  };

  it('hazır aralıklar ve önceki dönem', () => {
    const now = new Date(2026, 11, 13); // pazar
    expect(presetRange('this-week', now)).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(presetRange('last-week', now)).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(presetRange('this-month', now)).toEqual({ from: '2026-12-01', to: '2026-12-13' });
    expect(presetRange('last-month', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('last-30', now)).toEqual({ from: '2026-11-14', to: '2026-12-13' });
    expect(presetRange('this-year', now)).toEqual({ from: '2026-01-01', to: '2026-12-13' });
    expect(activePreset({ from: '2026-11-01', to: '2026-11-30' }, now)).toBe('last-month');
    expect(activePreset({ from: '2026-11-02', to: '2026-11-30' }, now)).toBeNull();
    expect(previousRange({ from: '2026-11-01', to: '2026-11-30' })).toEqual({ from: '2026-10-02', to: '2026-10-31' });
    expect(previousRange({ from: '2026-03-01', to: '2026-03-07' })).toEqual({ from: '2026-02-22', to: '2026-02-28' });
    expect(rangeDays({ from: '2026-03-01', to: '2026-03-07' })).toBe(7);
  });

  it('iki hazır aralık aynı günlere düşünce yalnız son dokunulan seçili görünür', () => {
    const now = new Date(2026, 11, 30);
    const range = presetRange('last-30', now);
    expect(range).toEqual(presetRange('this-month', now));
    expect(shownPreset(range, 'last-30', now)).toBe('last-30');
    expect(shownPreset(range, 'this-month', now)).toBe('this-month');
    // Tarih elle değişince dokunulan düğmeye değil, günlere bakılır.
    expect(shownPreset(presetRange('last-month', now), 'last-30', now)).toBe('last-month');
    expect(shownPreset({ from: '2026-12-02', to: '2026-12-30' }, 'last-30', now)).toBeNull();
  });

  it('karşılaştırma ve oran yardımcıları', () => {
    expect(pctChange(110, 100)).toBe(10);
    expect(pctChange(5, 0)).toBeNull();
    expect(pointChange(90, 87.5)).toBe('+2,5 puan');
    expect(pointChange(80, 80)).toBe('±0 puan');
    expect(pointChange(null, 80)).toBeUndefined();
    expect(punctuality({ onTime: 1, late: 1, absent: 1 })).toBe(33.3);
    expect(punctuality({ onTime: 0, late: 0, absent: 0 })).toBeNull();
    expect(fulfilment(90, 120)).toBe(75);
    expect(fulfilment(90, 0)).toBeNull();
    expect(rateStatus(96)).toBe('ahead');
    expect(rateStatus(85)).toBe('behind');
    expect(rateStatus(50)).toBe('critical');
    expect(sortBy([{ v: 'Şule' }, { v: 'Can' }, { v: 'Ömer' }], (r) => r.v, 'asc').map((r) => r.v)).toEqual(['Can', 'Ömer', 'Şule']);
    expect(sortBy([{ v: 1 }, { v: null }, { v: 3 }], (r) => r.v, 'desc').map((r) => r.v)).toEqual([3, 1, null]);
  });

  it('mesai kartları önceki dönemle karşılaştırır', () => {
    const cur = att([{ workedMinutes: 2100, differenceMinutes: -300, openRecords: 1 }, { personName: 'Fazla', workedMinutes: 2580, differenceMinutes: 180, editedRecords: 2 }]);
    const prev = att([{ workedMinutes: 2000 }, { workedMinutes: 2000 }]);
    const tiles = attendanceTiles(cur, prev);
    expect(tiles[0]).toMatchObject({ label: 'Net çalışılan', value: '78 sa', change: '+%17', note: 'önceki döneme göre' });
    expect(tiles[1]).toMatchObject({ label: 'Planlanan', value: '80 sa', note: '%97,5 gerçekleşti' });
    expect(tiles[2]).toMatchObject({ label: 'Fark', value: '-2 sa', trend: 'bad' });
    expect(tiles[4]).toMatchObject({ label: 'Kontrol edilecek', value: '3', note: '1 açık kayıt · 2 düzeltilen' });
    const h = attendanceHighlights(cur).map((x) => x.text);
    expect(h).toEqual([
      'Kişi 1 planlanandan 5 sa az çalıştı.',
      'Fazla planın 3 sa üstünde çalıştı; fazla mesaiye bakın.',
      'Kişi 1 için çıkışı yapılmamış 1 kayıt var.',
      '2 giriş-çıkış kaydı elle düzeltildi.',
    ]);
  });

  it('geç kalma, izin ve görev özetleri', () => {
    const pun: PunctualityReport = {
      ...meta,
      graceMinutes: 5,
      incidentsTotal: 4,
      rows: [
        { membershipId: 'a', personName: 'Ayşe', shifts: 10, onTime: 7, late: 2, lateMinutes: 35, absent: 1, onLeave: 0, earlyLeave: 0, earlyLeaveMinutes: 0, pending: 0 },
        { membershipId: 'b', personName: 'Burak', shifts: 8, onTime: 8, late: 0, lateMinutes: 0, absent: 0, onLeave: 1, earlyLeave: 1, earlyLeaveMinutes: 20, pending: 0 },
      ],
    };
    const pt = punctualityTiles(pun, { ...pun, rows: [{ ...pun.rows[0], onTime: 5, late: 4, absent: 1 }] });
    expect(pt[0]).toMatchObject({ label: 'Dakiklik', value: '%83,3', change: '+33,3 puan', trend: 'good' });
    expect(pt[1]).toMatchObject({ label: 'Geç kalma', value: '2', change: '-%50', trend: 'good', note: 'toplam 35 dk' });
    expect(punctualityHighlights(pun).map((x) => x.text)).toEqual(['En çok geç kalan Ayşe: 2 kez, toplam 35 dk.', 'Ayşe 1 vardiyaya gelmedi.', 'Burak 1 kez erken çıktı.']);

    const lv: LeaveReport = {
      ...meta,
      types: ['ANNUAL', 'SICK'],
      rows: [
        { membershipId: 'a', personName: 'Ayşe', approvedDays: { ANNUAL: 3, SICK: 1 }, approvedTotal: 4, pending: 1, rejected: 0 },
        { membershipId: 'b', personName: 'Burak', approvedDays: { ANNUAL: 0, SICK: 2 }, approvedTotal: 2, pending: 0, rejected: 1 },
      ],
    };
    const lt = leaveTiles(lv);
    expect(lt.map((t) => t.value)).toEqual(['6 gün', '2', '1', '1', 'Yıllık izin']);
    expect(leaveHighlights(lv)[0].text).toBe('En çok izin kullanan Ayşe: 4 gün.');

    const row = (key: string, name: string, created: number, done: number, overdue = 0): TaskReportRow => ({
      key,
      name,
      created,
      done,
      doneOnTime: done,
      doneLate: 0,
      open: created - done,
      overdue,
      completionRate: Math.round((done / created) * 100),
    });
    const tr: TaskReport = { ...meta, byAssignee: [row('a', 'Ayşe', 10, 5, 2), row('b', 'Burak', 4, 4)], byBranch: [row('s', 'Kadıköy', 14, 9, 2)] };
    expect(taskTiles(tr)[0]).toMatchObject({ label: 'Tamamlanma', value: '%64,3', note: '9 / 14 görev' });
    expect(taskHighlights(tr.byAssignee, 'assignee')).toEqual([
      { text: 'Ayşe görevlerin %50 kadarını tamamladı.', membershipId: 'a', tone: 'crit' },
      { text: 'Ayşe: süresi geçmiş 2 görev.', membershipId: 'a', tone: 'warn' },
      { text: 'Burak bütün görevleri zamanında bitirdi.', membershipId: 'b', tone: 'good' },
    ]);
  });

  const rich = att([
    { personName: 'Zeynep Ak', workedMinutes: 2100, differenceMinutes: -300 },
    { personName: 'Ali Can', workedMinutes: 2580, differenceMinutes: 180 },
    { personName: 'Mert Su' },
    { personName: 'Nur Er' },
    { personName: 'Ece Tan' },
    { personName: 'Banu Ok' },
  ]);

  it('kartlar, öne çıkanlar, sıralama, arama ve kişi kartına geçiş', async () => {
    renderApp('/panel/raporlar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /reports/attendance': rich, 'GET /members/m1/profile': { notFound: true } },
    });
    const table = await screen.findByRole('table', { name: 'Mesai raporu' });
    expect(within(screen.getByRole('region', { name: 'Net çalışılan' })).getByText('238 sa')).toBeInTheDocument();
    const highlights = within(screen.getByRole('region', { name: 'Öne çıkanlar' }));
    expect(highlights.getByText('Zeynep Ak planlanandan 5 sa az çalıştı.')).toBeInTheDocument();
    const overtime = highlights.getByText(/Ali Can planın 3 sa üstünde/).closest('li');
    expect(overtime?.querySelector('[aria-hidden="true"]')).toHaveStyle({ backgroundColor: lightTokens.warn });
    expect(screen.getByRole('region', { name: 'Diğer raporlar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Personel maliyeti/ })).toHaveAttribute('href', '/panel/personel-maliyeti');

    const names = () => within(table).getAllByRole('button', { name: /kartını aç/ }).map((b) => b.textContent);
    expect(names()[0]).toBe('Ali Can');
    await userEvent.click(within(table).getByRole('button', { name: 'Fark' }));
    expect(names()[0]).toBe('Ali Can');
    await userEvent.click(within(table).getByRole('button', { name: 'Fark' }));
    expect(names()[0]).toBe('Zeynep Ak');

    await userEvent.type(screen.getByLabelText('Kişi ara'), 'mert');
    expect(names()).toEqual(['Mert Su']);

    await userEvent.click(within(table).getByRole('button', { name: 'Mert Su kartını aç' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m3'));
  });

  it('hazır aralık seçince tarihleri değiştirir ve önceki dönemi de ister', async () => {
    const { api } = renderApp('/panel/raporlar', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /reports/attendance': rich } });
    await screen.findByRole('table', { name: 'Mesai raporu' });
    expect(screen.getByRole('button', { name: 'Son 30 gün' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Geçen ay' }));
    const want = presetRange('last-month');
    const prev = previousRange(want);
    await waitFor(() => {
      const calls = api.find('GET', '/reports/attendance');
      expect(calls.some((c) => c.query.get('from') === want.from && c.query.get('to') === want.to)).toBe(true);
      expect(calls.some((c) => c.query.get('from') === prev.from && c.query.get('to') === prev.to)).toBe(true);
    });
    expect(screen.getByRole('button', { name: 'Geçen ay' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('kişi görme yetkisi yoksa satırlar bağlantı olmaz', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.MEMBER_VIEW;
    delete access.permissions.PAYROLL_VIEW;
    renderApp('/panel/raporlar', { ...signedIn, routes: { ...signedInRoutes(access), 'GET /reports/attendance': rich } });
    const table = await screen.findByRole('table', { name: 'Mesai raporu' });
    expect(within(table).getByText('Mert Su')).toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: /kartını aç/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Personel maliyeti/ })).not.toBeInTheDocument();
  });
});
