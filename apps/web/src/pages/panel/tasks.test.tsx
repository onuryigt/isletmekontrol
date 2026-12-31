import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Task } from '../../api/types';
import { addDays } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { assigneesOf, doneLine, filterTasks, groupDone, groupOpen, openGroupOf, spanText, taskStats, workload } from './taskInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const task = (over: Partial<Task>): Task => ({
  id: 't1',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  assigneeId: null,
  assigneeName: null,
  title: 'Açılış kontrolü',
  description: null,
  checklist: [],
  dueAt: null,
  status: 'OPEN',
  completedAt: null,
  completedByName: null,
  createdAt: '2026-12-01T08:00:00Z',
  canManage: true,
  canComplete: true,
  photoRequired: false,
  photos: [],
  recurrenceId: null,
  occurrenceDate: null,
  recurrenceLabel: null,
  ...over,
});

const at = (d: Date) => d.toISOString();

describe('görev yardımcıları', () => {
  const now = new Date(2026, 11, 13, 14, 0); // 13 Aralık Paz 14:00 (yerel)
  const list = [
    task({ id: 'a', dueAt: at(new Date(2026, 11, 12, 22, 0)), assigneeId: 'm-1', assigneeName: 'Ayşe' }), // 16 saat gecikti
    task({ id: 'b', dueAt: at(new Date(2026, 11, 13, 9, 0)) }), // 5 saat gecikti
    task({ id: 'c', dueAt: at(new Date(2026, 11, 13, 22, 0)), assigneeId: 'm-2', assigneeName: 'Can' }), // bugün
    task({ id: 'd', dueAt: at(new Date(2026, 11, 17, 10, 0)) }), // bu hafta
    task({ id: 'e', dueAt: at(new Date(2026, 11, 30, 10, 0)) }), // daha sonra
    task({ id: 'f' }), // son zamanı yok
    task({ id: 'g', status: 'DONE', dueAt: at(new Date(2026, 11, 13, 10, 0)), completedAt: at(new Date(2026, 11, 13, 9, 30)), completedByName: 'Ayşe', assigneeId: 'm-1', assigneeName: 'Ayşe' }),
    task({ id: 'h', status: 'DONE', dueAt: at(new Date(2026, 11, 11, 10, 0)), completedAt: at(new Date(2026, 11, 12, 13, 0)), completedByName: 'Can', assigneeId: 'm-2', assigneeName: 'Can' }),
    task({ id: 'i', status: 'DONE', completedAt: at(new Date(2026, 11, 1, 9, 0)) }), // 7 günden eski
  ];

  it('kutucuklar: açık, geciken, bugün, 7 günde biten ve zamanında oranı', () => {
    expect(taskStats(list, now)).toEqual({
      open: 6,
      overdue: 2,
      oldestOverdueHours: 16,
      dueToday: 1,
      noDue: 1,
      doneToday: 1,
      done7: 2,
      onTimeRate7: 50,
      lateDone7: 1,
    });
    expect(taskStats([], now).onTimeRate7).toBeNull();
  });

  it('açıkları son zamana göre gruplar; boş grup yok, sıra sabit', () => {
    const groups = groupOpen(list, now);
    expect(groups.map((g) => [g.label, g.tasks.map((t) => t.id)])).toEqual([
      ['Süresi geçti', ['a', 'b']],
      ['Bugün', ['c']],
      ['Bu hafta', ['d']],
      ['Daha sonra', ['e']],
      ['Son zamanı yok', ['f']],
    ]);
    expect(openGroupOf(task({ dueAt: at(addDays(now, 7)) }), now)).toBe('week');
    expect(openGroupOf(task({ dueAt: at(addDays(now, 8)) }), now)).toBe('later');
  });

  it('tamamlananları güne göre gruplar; bugün, dün, tarih', () => {
    const groups = groupDone(list, now);
    expect(groups.map((g) => [g.label, g.tasks.map((t) => t.id)])).toEqual([
      ['Bugün', ['g']],
      ['Dün', ['h']],
      [expect.stringContaining('1 Ara'), ['i']],
    ]);
  });

  it('kişiye göre yük: geciken önde; şubeye verilenler ayrı satır', () => {
    expect(workload(list, now)).toEqual([
      { id: null, name: 'Şubedeki herkes', open: 4, overdue: 1, done7: 0, lateDone7: 0 },
      { id: 'm-1', name: 'Ayşe', open: 1, overdue: 1, done7: 1, lateDone7: 0 },
      { id: 'm-2', name: 'Can', open: 1, overdue: 0, done7: 1, lateDone7: 1 },
    ]);
  });

  it('süzgeç: kişi, şubeye verilen, başlık ve kontrol listesi araması', () => {
    const l = [
      task({ id: 'x', title: 'Kapanış', checklist: [{ text: 'Işıkları kapat', done: false }] }),
      task({ id: 'y', title: 'Vitrin', assigneeId: 'm-1', assigneeName: 'Ayşe' }),
    ];
    expect(filterTasks(l, { q: '', assignee: 'm-1' }).map((t) => t.id)).toEqual(['y']);
    expect(filterTasks(l, { q: '', assignee: 'TEAM' }).map((t) => t.id)).toEqual(['x']);
    expect(filterTasks(l, { q: 'IŞIK', assignee: '' }).map((t) => t.id)).toEqual(['x']);
    expect(filterTasks(l, { q: 'ayşe', assignee: '' }).map((t) => t.id)).toEqual(['y']);
    expect(assigneesOf(list)).toEqual([
      { id: 'm-1', name: 'Ayşe' },
      { id: 'm-2', name: 'Can' },
    ]);
  });

  it('tamamlanan satırı: kim ve gecikme', () => {
    expect(doneLine(list[6])).toBe('Ayşe tamamladı · zamanında');
    expect(doneLine(list[7])).toBe('Can tamamladı · son zamandan 1 gün sonra');
    expect(doneLine(list[8])).toBe('');
    expect(spanText(0)).toBe('1 saatten az');
    expect(spanText(5)).toBe('5 saat');
    expect(spanText(50)).toBe('2 gün');
  });
});

describe('Görevler ekranı', () => {
  const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

  it('kutucukları, son zamana göre grupları ve kişiye göre yükü gösterir', async () => {
    renderApp('/panel/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /tasks': [
          task({ id: 'a', title: 'Depo sayımı', dueAt: hoursFromNow(-30), assigneeId: 'm-1', assigneeName: 'Ayşe Yılmaz' }),
          task({ id: 'b', title: 'Kapanış', checklist: [{ text: 'Kasayı say', done: true }, { text: 'Işıkları kapat', done: false }] }),
          task({ id: 'c', title: 'Vitrin', status: 'DONE', dueAt: hoursFromNow(-50), completedAt: hoursFromNow(-2), completedByName: 'Can Demir' }),
        ],
      },
    });
    const tile = await screen.findByRole('region', { name: 'Süresi geçen' });
    expect(tile).toHaveTextContent('1');
    expect(tile).toHaveTextContent('en eskisi 1 gün gecikti');
    expect(screen.getByRole('region', { name: 'Son 7 günde biten' })).toHaveTextContent('%0 zamanında');
    expect(screen.getByRole('button', { name: 'Açık (2)' })).toBeInTheDocument();

    const late = screen.getByRole('region', { name: 'Süresi geçti (1)' });
    expect(within(late).getByRole('region', { name: 'Depo sayımı' })).toBeInTheDocument();
    expect(within(late).getByText('1 gün gecikti')).toBeInTheDocument();
    const noDue = screen.getByRole('region', { name: 'Son zamanı yok (1)' });
    expect(within(noDue).getByText('1/2 madde')).toBeInTheDocument();

    const table = screen.getByRole('table', { name: 'Kişiye göre görevler' });
    expect(within(table).getByText('Ayşe Yılmaz')).toBeInTheDocument();
    expect(within(table).getByText('Şubedeki herkes')).toBeInTheDocument();
  });

  it('kişiye ve aramaya göre süzer; yük tablosundan kişi kartına gider', async () => {
    renderApp('/panel/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /tasks': [
          task({ id: 'a', title: 'Depo sayımı', assigneeId: 'm-1', assigneeName: 'Ayşe Yılmaz' }),
          task({ id: 'b', title: 'Kapanış' }),
        ],
      },
    });
    await screen.findByRole('region', { name: 'Kapanış' });
    await userEvent.click(screen.getByLabelText('Kime'));
    await userEvent.click(await screen.findByRole('option', { name: 'Ayşe Yılmaz' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Kapanış' })).not.toBeInTheDocument());
    expect(screen.getByRole('region', { name: 'Depo sayımı' })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Görev ara'), 'zzz');
    expect(await screen.findByText('Bu süzgece uyan açık görev yok')).toBeInTheDocument();

    const table = screen.getByRole('table', { name: 'Kişiye göre görevler' });
    await userEvent.click(within(table).getByText('Ayşe Yılmaz'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m-1'));
  });

  it('tamamlananları güne göre, kim tamamladı ve gecikmeyle gösterir', async () => {
    const { api } = renderApp('/panel/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /tasks': (req: { query: URLSearchParams }) =>
          req.query.get('status') === 'DONE'
            ? [
                task({ id: 'c', title: 'Vitrin', status: 'DONE', dueAt: hoursFromNow(-5), completedAt: hoursFromNow(-0.01), completedByName: 'Can Demir' }),
                task({ id: 'd', title: 'Eski iş', status: 'DONE', completedAt: '2026-10-01T10:00:00Z', completedByName: 'Ayşe Yılmaz' }),
              ]
            : [],
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Tamamlanan' }));
    const today = await screen.findByRole('region', { name: 'Bugün tamamlanan (1)' });
    expect(today).toHaveTextContent('1 tanesi geç bitti');
    expect(within(today).getByText('Can Demir tamamladı · son zamandan 4 saat sonra')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /Eski iş/ })).toBeInTheDocument();
    expect(api.find('GET', '/tasks').some((c) => c.query.get('status') === 'DONE')).toBe(true);
  });

  it('telefonda açık görev kısa durur; adımlar ve tamamlama düğmeyle açılır', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query.includes('max-width') })) as typeof window.matchMedia;
    try {
      renderApp('/panel/gorevler', {
        ...signedIn,
        routes: { ...signedInRoutes(ownerAccess()), 'GET /tasks': [task({ description: 'Kapıyı aç' })] },
      });
      const card = await screen.findByRole('region', { name: 'Açılış kontrolü' });
      expect(within(card).queryByRole('button', { name: 'Tamamladım' })).toBeNull();
      expect(within(card).queryByText('Kapıyı aç')).toBeNull();
      await userEvent.click(within(card).getByRole('button', { name: 'Açılış kontrolü: ayrıntıyı aç' }));
      expect(within(card).getByRole('button', { name: 'Tamamladım' })).toBeInTheDocument();
      expect(within(card).getByText('Kapıyı aç')).toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });
});
