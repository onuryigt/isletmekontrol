import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { defaultFilters, rangeError, reportQuery, signedDuration } from './ReportsPage';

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
