import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Task } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { dueText, sortByUrgency, taskCounts, urgencyOf } from './myTaskInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

function task(id: string, over: Partial<Task> = {}): Task {
  return {
    id, branchId: BRANCH_ID, branchName: 'Kadıköy', assigneeId: null, assigneeName: null, title: id, description: null, checklist: [], dueAt: null,
    status: 'OPEN', completedAt: null, completedByName: null, canComplete: true, canManage: false, photoRequired: false, photos: [], recurrenceLabel: null, createdAt: '2026-12-01T00:00:00Z',
    ...over,
  } as Task;
}

describe('görevlerim yardımcıları', () => {
  it('aciliyet, sıralama, sayılar ve kalan süre', () => {
    const now = new Date('2026-12-10T10:00:00');
    const list = [
      task('tarihsiz'),
      task('yarın', { dueAt: '2026-12-11T09:00:00' }),
      task('bugün', { dueAt: '2026-12-10T18:00:00' }),
      task('geçti', { dueAt: '2026-12-10T08:00:00' }),
      task('bitti', { status: 'DONE', completedAt: '2026-12-10T09:30:00' }),
    ];
    expect(urgencyOf(list[2], now)).toBe('today');
    expect(sortByUrgency(list.filter((t) => t.status === 'OPEN'), now).map((t) => t.id)).toEqual(['geçti', 'bugün', 'yarın', 'tarihsiz']);
    expect(taskCounts(list, now)).toEqual({ open: 4, overdue: 1, today: 1, doneToday: 1 });
    expect(dueText('2026-12-10T10:40:00', now)).toBe('40 dk kaldı');
    expect(dueText('2026-12-10T08:00:00', now)).toBe('2 sa gecikti');
    expect(dueText('2026-12-13T10:00:00', now)).toBe('3 gün kaldı');
  });

  it('ekranda özet, aciliyet sırası, kalan süre ve kontrol listesi ilerlemesi', async () => {
    renderApp('/m/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /tasks': [
          task('Vitrin temizliği', { dueAt: inMin(60 * 30) }),
          task('Kasa kapanışı', { dueAt: inMin(-90), checklist: [{ text: 'Z raporu', done: true }, { text: 'Para say', done: false }] }),
        ],
      },
    });
    expect(await screen.findByText('2 açık görev · 1 gecikmiş')).toBeInTheDocument();
    const cards = screen.getAllByRole('region');
    expect(cards[0]).toHaveAccessibleName('Kasa kapanışı');
    expect(within(cards[0]).getByText(/1 sa gecikti/)).toBeInTheDocument();
    expect(within(cards[0]).getByText('Kontrol listesi: 1 / 2')).toBeInTheDocument();
  });
});
