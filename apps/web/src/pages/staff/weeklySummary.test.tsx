import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { notificationTarget } from '../../components/NotificationBell';
import { signedInRoutes, staffAccess, user } from '../../test/fakeApi';
import { signedIn } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';
import { avatarTypeProblem } from './MyProfilePage';
import { weekLabel, workedChange, type WeeklySummary } from './weeklySummary';

const summary = (over: Partial<WeeklySummary> = {}): WeeklySummary => ({
  weekStart: '2026-12-07',
  weekEnd: '2026-12-13',
  timeZone: 'Europe/Istanbul',
  complete: true,
  currentWeek: '2026-12-14',
  weeks: ['2026-12-14', '2026-12-07', '2026-11-30'],
  shifts: { count: 5, plannedMinutes: 2400 },
  attendance: {
    workedMinutes: 2310,
    daysWorked: 5,
    records: 5,
    missingClockOut: 1,
    lateCount: 1,
    lateMinutes: 12,
    earlyLeaveCount: 0,
    absentCount: 0,
    onLeaveCount: 0,
    onTimeCount: 4,
    breakMinutes: 150,
    breakCount: 5,
    longBreaks: 0,
  },
  previous: { workedMinutes: 2400, lateCount: 0 },
  tasks: { assigned: 6, completed: 5, onTime: 5, overdueOpen: 0, completionRate: 83, completedByMe: 4, averageRating: 4.5, ratedCount: 2 },
  days: Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-${String(7 + i).padStart(2, '0')}`, plannedMinutes: i < 5 ? 480 : 0, workedMinutes: i < 5 ? 462 : 0, late: i === 1, absent: false, onLeave: false })),
  bonus: null,
  hasActivity: true,
  ...over,
});

describe('haftalık özetim (personel ekranı)', () => {
  it('yardımcılar: hafta adı ve önceki haftayla fark', () => {
    expect(weekLabel('2026-12-14', '2026-12-14')).toBe('Bu hafta');
    expect(weekLabel('2026-12-07', '2026-12-14')).toBe('Geçen hafta');
    expect(workedChange(2310, 2400)).toBe('Önceki haftaya göre -1 sa 30 dk');
    expect(workedChange(10, null)).toBeNull();
    expect(avatarTypeProblem({ type: 'image/gif' })).toMatch(/JPEG/);
    expect(avatarTypeProblem({ type: 'image/webp' })).toBeNull();
  });

  it('bildirim haftayı açar; bozuk bağlantıda sayfanın kendisi', () => {
    expect(notificationTarget({ kind: 'WEEKLY_SUMMARY_READY', entityType: null, link: '/m/haftalik-ozet?hafta=2026-12-07' }, 'staff')).toBe('/m/haftalik-ozet?hafta=2026-12-07');
    expect(notificationTarget({ kind: 'WEEKLY_SUMMARY_READY', entityType: null, link: 'https://kotu.example/x' }, 'panel')).toBe('/m/haftalik-ozet');
  });

  it('bildirimdeki haftayı gösterir; başka hafta seçilebilir', async () => {
    const { api } = renderApp('/m/haftalik-ozet?hafta=2026-12-07', {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'GET /me/weekly-summary': (req: { query: URLSearchParams }) => summary(req.query.get('week') === '2026-12-14' ? { weekStart: '2026-12-14', weekEnd: '2026-12-20', complete: false } : {}) },
    });
    expect(await screen.findByRole('group', { name: 'Çalışılan süre: 38 sa 30 dk' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Tamamladığım: 4' })).toBeInTheDocument();
    expect(screen.getByText('Önceki haftaya göre -1 sa 30 dk')).toBeInTheDocument();
    expect(screen.getByText(/1 kayıtta çıkış yapılmamış/)).toBeInTheDocument();
    expect(api.find('GET', '/me/weekly-summary')[0].query.get('week')).toBe('2026-12-07');
    await userEvent.click(screen.getByRole('button', { name: 'Bu hafta' }));
    expect(await screen.findByText('Hafta sürüyor; rakamlar şu ana kadarki durumu gösterir.')).toBeInTheDocument();
  });

  it('profil fotoğrafını yükler ve kaldırır', async () => {
    let avatarUpdatedAt: string | null = null;
    const { api } = renderApp('/m/profil', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /me': () => ({ user: { ...user, avatarUpdatedAt }, accounts: [(signedInRoutes(staffAccess())['GET /me'] as { accounts: unknown[] }).accounts[0]] }),
        'POST /me/avatar': () => {
          avatarUpdatedAt = '2026-12-13T10:00:00.000Z';
          return { hasAvatar: true, avatarUpdatedAt };
        },
        'DELETE /me/avatar': () => {
          avatarUpdatedAt = null;
          return { hasAvatar: false, avatarUpdatedAt: null };
        },
        'GET /me/avatar': { status: 404, body: { message: 'yok' } },
      },
    });
    await screen.findByRole('button', { name: 'Fotoğraf yükle' });
    await userEvent.upload(screen.getByTestId('profil-foto'), new File(['x'], 'ben.png', { type: 'image/png' }));
    expect(await screen.findByRole('button', { name: 'Fotoğrafı kaldır' })).toBeInTheDocument();
    expect(api.find('POST', '/me/avatar')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Fotoğrafı kaldır' }));
    // Kaldırma onay ister; onaysız istek gitmez.
    const dialog = await screen.findByRole('dialog', { name: 'Fotoğraf kaldırılsın mı?' });
    expect(api.find('DELETE', '/me/avatar')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaldır' }));
    expect(await screen.findByRole('button', { name: 'Fotoğraf yükle' })).toBeInTheDocument();
    await waitFor(() => expect(api.find('DELETE', '/me/avatar')).toHaveLength(1));
  });
});
