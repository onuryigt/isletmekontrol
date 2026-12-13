import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Leave } from '../../api/types';
import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { agoText, daysWithin, filterLeaves, leaveStats, overlapText, timelineRows } from './LeavesPanelPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const leave = (over: Partial<Leave>): Leave => ({
  id: 'l1',
  membershipId: 'm-1',
  personName: 'Ayşe Yılmaz',
  type: 'ANNUAL',
  startDate: '2026-12-20',
  endDate: '2026-12-22',
  days: 3,
  note: null,
  status: 'APPROVED',
  decidedAt: null,
  decisionNote: null,
  createdAt: '2026-12-01T08:00:00Z',
  ...over,
});

describe('izin yardımcıları', () => {
  it('özet: bekleyen, bugün izinde, önümüzdeki 7 gün, bu ay', () => {
    const now = new Date(2026, 11, 13, 10);
    const list = [
      leave({ id: 'a', status: 'PENDING', createdAt: '2026-12-08T09:00:00Z' }),
      leave({ id: 'b', status: 'PENDING', createdAt: '2026-12-12T09:00:00Z', membershipId: 'm-2' }),
      leave({ id: 'c', membershipId: 'm-3', personName: 'Can', startDate: '2026-12-12', endDate: '2026-12-14', days: 3 }),
      leave({ id: 'd', membershipId: 'm-4', personName: 'Deniz', startDate: '2026-12-18', endDate: '2027-01-03', days: 17 }),
      leave({ id: 'e', membershipId: 'm-5', personName: 'Ece', startDate: '2026-11-28', endDate: '2026-12-02', days: 5 }),
      leave({ id: 'f', status: 'REJECTED', startDate: '2026-12-13', endDate: '2026-12-13', days: 1 }),
    ];
    const s = leaveStats(list, now);
    expect(s.pending).toBe(2);
    expect(s.oldestPendingDays).toBe(5);
    expect(s.today.map((l) => l.personName)).toEqual(['Can']);
    expect(s.next7People).toBe(1);
    expect(s.monthApprovedDays).toBe(3 + 14 + 2);
    expect(daysWithin({ startDate: '2026-11-28', endDate: '2026-12-02' }, '2026-12-01', '2026-12-31')).toBe(2);
    expect(daysWithin({ startDate: '2026-11-01', endDate: '2026-11-02' }, '2026-12-01', '2026-12-31')).toBe(0);
  });

  it('yazılar, takvim satırları ve süzgeç', () => {
    const now = new Date(2026, 11, 13, 10);
    expect(agoText('2026-12-13T07:00:00Z', now)).toBe('bugün');
    expect(agoText('2026-12-12T07:00:00Z', now)).toBe('dün');
    expect(agoText('2026-12-08T07:00:00Z', now)).toBe('5 gün önce');
    expect(overlapText({ membershipId: 'x', personName: 'Can', type: 'ANNUAL', status: 'APPROVED', startDate: '2026-12-11', endDate: '2026-12-11' })).toMatch(/^Can \(.+, onaylı\)$/);

    const rows = timelineRows(
      [
        leave({ id: 'a', startDate: '2026-12-05', endDate: '2026-12-09' }),
        leave({ id: 'b', startDate: '2026-12-31', endDate: '2027-01-02', status: 'PENDING' }),
        leave({ id: 'c', membershipId: 'm-2', personName: 'Burak', startDate: '2026-12-10', endDate: '2026-12-10', status: 'REJECTED' }),
        leave({ id: 'd', membershipId: 'm-3', personName: 'Can', startDate: '2026-12-08', endDate: '2026-12-08' }),
      ],
      '2026-12-07',
      28,
    );
    expect(rows.map((r) => r.personName)).toEqual(['Ayşe Yılmaz', 'Can']);
    expect(rows[0].segments.map((s) => [s.start, s.span])).toEqual([
      [0, 3],
      [24, 3],
    ]);
    expect(rows[1].segments[0]).toMatchObject({ start: 1, span: 1 });

    const list = [leave({ id: 'a' }), leave({ id: 'b', personName: 'Burak', type: 'SICK', status: 'PENDING', startDate: '2026-12-25' })];
    expect(filterLeaves(list, { q: '', status: '', type: '' }).map((l) => l.id)).toEqual(['b', 'a']);
    expect(filterLeaves(list, { q: 'bur', status: '', type: '' }).map((l) => l.id)).toEqual(['b']);
    expect(filterLeaves(list, { q: '', status: 'APPROVED', type: '' }).map((l) => l.id)).toEqual(['a']);
    expect(filterLeaves(list, { q: '', status: '', type: 'SICK' }).map((l) => l.id)).toEqual(['b']);
  });
});

describe('izinler ekranı', () => {
  const today = dayKey(new Date());
  const in3 = dayKey(addDays(new Date(), 3));
  const in4 = dayKey(addDays(new Date(), 4));
  const pending = leave({
    id: 'p1',
    membershipId: 'm-2',
    personName: 'Can Demir',
    status: 'PENDING',
    startDate: in3,
    endDate: in4,
    days: 2,
    createdAt: new Date(Date.now() - 4 * 86_400_000).toISOString(),
    canDecide: true,
    shiftConflicts: 1,
    branchNames: ['Kadıköy'],
    usedDaysThisYear: 6,
    overlaps: [{ membershipId: 'm-1', personName: 'Ayşe Yılmaz', type: 'ANNUAL', status: 'APPROVED', startDate: today, endDate: in4 }],
  });
  const approved = leave({ id: 'a1', startDate: today, endDate: in4, days: 5 });
  const routes = () => ({ ...signedInRoutes(ownerAccess()), 'GET /leaves': [pending, approved] });

  it('özet kartları ve karar bağlamıyla bekleyen talep', async () => {
    renderApp('/panel/izinler', { ...signedIn, routes: routes() });
    const card = await screen.findByRole('region', { name: 'Can Demir izin talebi' });
    expect(within(screen.getByRole('region', { name: 'Bekleyen talep' })).getByText('1')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Bugün izinde' })).getByText('Ayşe Yılmaz')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Bekleyen talep' })).getByText('en eskisi 4 gündür bekliyor')).toBeInTheDocument();
    expect(within(card).getByText('Kadıköy · 4 gün önce istendi · bu yıl 6 gün izin kullandı')).toBeInTheDocument();
    expect(within(card).getByText(/Aynı şubeden bu günlerde izinli: Ayşe Yılmaz/)).toBeInTheDocument();
    expect(within(card).getByText(/1 vardiyası var/)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Can Demir' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m-2'));
  });

  it('takvim kişileri ve izin günlerini çizer', async () => {
    renderApp('/panel/izinler', { ...signedIn, routes: routes() });
    await userEvent.click(await screen.findByRole('tab', { name: 'Takvim' }));
    const table = screen.getByRole('table', { name: 'Kişilere göre izin günleri' });
    expect(within(table).getAllByRole('rowheader').map((r) => r.textContent)).toEqual(['Ayşe Yılmaz', 'Can Demir']);
    const cells = within(table).getAllByRole('cell');
    expect(cells.map((c) => c.getAttribute('data-status')).sort()).toEqual(['APPROVED', 'PENDING']);
    expect(cells.find((c) => c.getAttribute('data-status') === 'PENDING')!.getAttribute('aria-label')).toMatch(/^Can Demir · Yıllık izin · .* · Bekliyor$/);
    const from = dayKey(startOfWeek(new Date()));
    expect(screen.getByRole('region', { name: 'İzin takvimi' })).toHaveTextContent(new RegExp(from.slice(8).replace(/^0/, '')));
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki haftalar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki haftalar' }));
    expect(await screen.findByText('Bu haftalarda izin yok')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Bu haftaya dön' }));
    expect(screen.getByRole('table', { name: 'Kişilere göre izin günleri' })).toBeInTheDocument();
  });

  it('tümü sekmesi süzülür', async () => {
    renderApp('/panel/izinler', { ...signedIn, routes: routes() });
    await userEvent.click(await screen.findByRole('tab', { name: 'Tümü' }));
    const table = screen.getByRole('table', { name: 'İzin talepleri' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    await userEvent.type(screen.getByLabelText('Kişi ara'), 'can');
    expect(within(screen.getByRole('table', { name: 'İzin talepleri' })).getAllByRole('row')).toHaveLength(2);
    await userEvent.clear(screen.getByLabelText('Kişi ara'));
    await userEvent.type(screen.getByLabelText('Kişi ara'), 'zzz');
    expect(screen.getByText('Bu süzgece uyan talep yok.')).toBeInTheDocument();
  });
});
