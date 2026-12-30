import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Leave, Task } from '../../api/types';
import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, branch, type FakeRequest, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { detailRoutes, ID } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';
import { groupOpen, isOverdue, taskStats } from './taskInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const base = { ...signedInRoutes(ownerAccess()), 'GET /branches': [branch], 'GET /branches/:id/staff': [] };
const day = { day: dayKey(new Date()), today: dayKey(new Date()), isToday: true, roles: [], summary: {}, tasks: [], acceptsApproval: true };

function task(over: Partial<Task> = {}): Task {
  return {
    id: 't1', branchId: BRANCH_ID, branchName: branch.name, assigneeId: null, assigneeName: null, title: 'Vitrin düzeni', description: null, checklist: [],
    dueAt: null, status: 'OPEN', completedAt: null, completedByName: null, createdAt: new Date().toISOString(), canManage: true, canComplete: true, photoRequired: false, photos: [],
    recurrenceId: null, occurrenceDate: null, recurrenceLabel: null, plannedStartAt: null, startedAt: null, startedByName: null, plannedMinutes: null, actualMinutes: null, durationDifferenceMinutes: null,
    approvalRequired: false, awaitingApproval: false, returned: null, canApprove: false, canWithdraw: false, canSetApproval: true, ...over,
  };
}
const waiting = (over: Partial<Task> = {}) =>
  task({ approvalRequired: true, awaitingApproval: true, canComplete: false, canApprove: true, submittedByName: 'Ali', submittedAt: '2026-12-01T10:00:00Z', dueAt: '2026-12-01T09:00:00Z', ...over });

describe('görev akışı', () => {
  it('onay bekleyen görev gecikmiş sayılmaz ve kendi grubunda durur', () => {
    const t = waiting();
    expect(isOverdue(t)).toBe(false);
    expect(taskStats([t]).overdue).toBe(0);
    expect(groupOpen([t]).map((g) => g.key)).toEqual(['waiting']);
  });

  it('göreve başlanır, başlama geri alınır', async () => {
    let t = task();
    const { api } = renderApp('/panel/gorevler', {
      ...signedIn,
      routes: {
        ...base,
        'GET /tasks': () => [t],
        'POST /tasks/t1/start': (req: FakeRequest) => (t = { ...t, startedAt: req.body.started === false ? null : new Date().toISOString(), startedByName: 'Ayşe' }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Vitrin düzeni: göreve başla' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Vitrin düzeni: başlamayı geri al' }));
    await screen.findByRole('button', { name: 'Vitrin düzeni: göreve başla' });
    expect(api.find('POST', '/tasks/t1/start').map((c) => c.body)).toEqual([{}, { started: false }]);
  });

  it('eski sunucuda başlama düğmesi çıkmaz', async () => {
    const { startedAt: _s, ...old } = task();
    renderApp('/panel/gorevler', { ...signedIn, routes: { ...base, 'GET /tasks': [old] } });
    await screen.findByRole('button', { name: 'Tamamladım' });
    expect(screen.queryByRole('button', { name: /göreve başla/ })).not.toBeInTheDocument();
  });

  it('merkez kuyruktan onaylar ya da nedeniyle geri gönderir', async () => {
    let list = [waiting(), waiting({ id: 't2', title: 'Kasa sayımı' })];
    const { api } = renderApp('/panel/gorevler?durum=onay', {
      ...signedIn,
      routes: {
        ...base,
        'GET /tasks': [],
        'GET /tasks/approval-queue': () => ({ count: list.length, tasks: list }),
        'POST /tasks/t1/approve': () => ((list = list.filter((t) => t.id !== 't1')), task({ status: 'DONE' })),
        'POST /tasks/t2/return': () => ((list = []), task({ id: 't2' })),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Vitrin düzeni: onayla' }));
    await waitFor(() => expect(screen.queryByText('Vitrin düzeni')).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Kasa sayımı: geri gönder' }));
    const dialog = await screen.findByRole('dialog');
    const send = within(dialog).getByRole('button', { name: 'Geri gönder' });
    expect(send).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Eksik olan ne/), 'Etiket yok');
    await userEvent.click(send);
    expect(await screen.findByText('Onay bekleyen görev yok')).toBeInTheDocument();
    expect(api.find('POST', '/tasks/t2/return')[0].body).toEqual({ reason: 'Etiket yok' });
  });

  it('kendi gönderdiği işte yalnız geri çekme vardır; geri gönderilen iş nedeniyle görünür', async () => {
    renderApp('/panel/gorevler', {
      ...signedIn,
      routes: {
        ...base,
        'GET /tasks': [
          waiting({ canApprove: false, canWithdraw: true }),
          task({ id: 't2', title: 'Kasa sayımı', approvalRequired: true, returned: { reason: 'Fotoğraf bulanık', at: '2026-12-01T10:00:00Z', byName: 'Yeliz' } }),
        ],
      },
    });
    const sent = await screen.findByRole('region', { name: 'Vitrin düzeni' });
    expect(within(sent).getByRole('button', { name: 'Vitrin düzeni: onaydan geri çek' })).toBeInTheDocument();
    expect(within(sent).queryByRole('button', { name: 'Vitrin düzeni: onayla' })).not.toBeInTheDocument();
    const back = screen.getByRole('region', { name: 'Kasa sayımı' });
    expect(back).toHaveTextContent('Merkez geri gönderdi: Fotoğraf bulanık');
    expect(within(back).getByRole('button', { name: 'Onaya gönder' })).toBeInTheDocument();
  });

  it('yeni görev merkez onayıyla açılır', async () => {
    const { api } = renderApp('/panel/gorevler', { ...signedIn, routes: { ...base, 'GET /tasks': [], 'GET /tasks/day': day, 'POST /tasks': task() } });
    await userEvent.click(await screen.findByRole('button', { name: 'Görev ekle' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Başlık/), 'Vitrin düzeni');
    await userEvent.click(await within(dialog).findByRole('switch', { name: 'Bitince merkez onaylasın' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/tasks')).toHaveLength(1));
    expect(api.find('POST', '/tasks')[0].body).toMatchObject({ title: 'Vitrin düzeni', approvalRequired: true });
  });

  it('şube müdürü merkez onaylı görevde yalnız kişi ve aciliyet gönderir', async () => {
    const { api } = renderApp('/panel/gorevler', { ...signedIn, routes: { ...base, 'GET /tasks': [task({ approvalRequired: true, canSetApproval: false })], 'PATCH /tasks/t1': task() } });
    await userEvent.click(await screen.findByRole('button', { name: 'Vitrin düzeni düzenle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText(/Başlık/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/tasks/t1')).toHaveLength(1));
    expect(Object.keys(api.find('PATCH', '/tasks/t1')[0].body).sort()).toEqual(['assigneeId', 'urgent']);
  });

  it('kişi kartı haftayı değiştirirken yalnız karttaki kişinin görevlerini ister', async () => {
    const monday = dayKey(startOfWeek(new Date()));
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=gorevler&kisi=baska&sube=baska`, {
      ...signedIn,
      routes: {
        ...detailRoutes(ownerAccess()),
        'GET /tasks': [],
        'GET /tasks/calendar': ({ query }: FakeRequest) => {
          const from = query.get('from')!;
          return {
            from, to: query.get('to'), truncated: false,
            summary: { total: 1, open: 1, inProgress: 0, done: 0, plannedMinutes: 90, actualMinutes: 0 },
            items: [{ ...task({ assigneeId: from === monday ? ID : 'baska', title: from === monday ? 'Vitrin' : 'Başka görev' }), day: from }],
          };
        },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Takvim' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Vitrin, Açık' }));
    expect(await screen.findByRole('dialog', { name: 'Vitrin' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sonraki hafta' }));
    expect(await screen.findByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
    expect(screen.queryByText('Başka görev')).not.toBeInTheDocument();
    expect(screen.queryByText('Toplam görev')).not.toBeInTheDocument();
    const calls = api.find('GET', '/tasks/calendar');
    expect(new Set(calls.map(c => c.query.get('from'))).size).toBe(2);
    for (const { query } of calls) {
      expect(query.get('membershipId')).toBe(ID);
      expect(query.has('branchId')).toBe(false);
    }
    await userEvent.click(screen.getByRole('button', { name: 'Liste' }));
    expect(await screen.findByText('Açık görev yok')).toBeInTheDocument();
  });

  it('doğrudan görev takvimine gelince önceki haftanın verisini ve listeyi açmaz', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=gorevler&gorevGorunumu=takvim&hafta=2026-12-21`, {
      ...signedIn,
      routes: {
        ...detailRoutes(ownerAccess()),
        'GET /tasks/calendar': {
          from: '2026-12-14', to: '2026-12-20', truncated: false,
          summary: { total: 1, open: 1, inProgress: 0, done: 0, plannedMinutes: 90, actualMinutes: 0 },
          items: [{ ...task({ assigneeId: ID }), day: '2026-12-14' }],
        },
      },
    });
    expect(await screen.findByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
    expect(api.find('GET', '/tasks/calendar')[0].query.get('from')).toBe('2026-12-21');
    expect(api.find('GET', '/tasks')).toHaveLength(0);
    expect(screen.queryByText('Toplam görev')).not.toBeInTheDocument();
  });

  it('takvim görevi gününde gösterir, haftayı değiştirir', async () => {
    const monday = dayKey(startOfWeek(new Date()));
    const { api } = renderApp('/panel/gorevler/takvim', {
      ...signedIn,
      routes: {
        ...base,
        'GET /tasks/calendar': {
          from: monday, to: dayKey(addDays(new Date(`${monday}T12:00:00`), 6)), truncated: false,
          summary: { total: 1, open: 1, inProgress: 0, done: 0, plannedMinutes: 90, actualMinutes: 0 },
          items: [{ ...task({ plannedMinutes: 90 }), day: monday }],
        },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Vitrin düzeni, Açık' }));
    expect(await screen.findByRole('dialog', { name: 'Vitrin düzeni' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sonraki hafta' }));
    expect(await screen.findByRole('button', { name: 'Bu haftaya dön' })).toBeInTheDocument();
    expect(new Set(api.find('GET', '/tasks/calendar').map((c) => c.query.toString())).size).toBe(2);
  });
});

describe('planlama kuralları ve izin reddi', () => {
  const values = { minRestHours: 11, restMode: 'WARN', maxConsecutiveDays: null, consecutiveMode: 'WARN' };
  const rules = { ...values, weeklyMode: 'WARN', businessId: BUSINESS_ID, saved: true, canManage: true, defaults: values };

  it('haftalık sınır engele çevrilir', async () => {
    const { api } = renderApp('/panel/planlama-ayarlari?sekme=kurallar', { ...signedIn, routes: { ...base, 'GET /planning/rules': rules, 'PUT /planning/rules': rules } });
    const group = await screen.findByRole('radiogroup', { name: 'Haftalık sınır aşılınca' });
    await userEvent.click(within(group).getByRole('radio', { name: /Engelle/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Kuralları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/planning/rules')).toHaveLength(1));
    expect(api.find('PUT', '/planning/rules')[0].body).toMatchObject({ weeklyMode: 'BLOCK' });
  });

  it('günlük sınır engele çevrilir; eski sunucuda seçim yerine bilgi durur', async () => {
    const { api, unmount } = renderApp('/panel/planlama-ayarlari?sekme=kurallar', { ...signedIn, routes: { ...base, 'GET /planning/rules': { ...rules, dailyMode: 'WARN' }, 'PUT /planning/rules': rules } });
    const group = await screen.findByRole('radiogroup', { name: 'Günlük sınır aşılınca' });
    expect(screen.queryByText('Günlük saat sınırı · Uyar')).not.toBeInTheDocument();
    await userEvent.click(within(group).getByRole('radio', { name: /Engelle/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Kuralları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/planning/rules')).toHaveLength(1));
    expect(api.find('PUT', '/planning/rules')[0].body).toMatchObject({ weeklyMode: 'WARN', dailyMode: 'BLOCK' });
    unmount();
    renderApp('/panel/planlama-ayarlari?sekme=kurallar', { ...signedIn, routes: { ...base, 'GET /planning/rules': rules } });
    expect(await screen.findByText('Günlük saat sınırı · Uyar')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Günlük sınır aşılınca' })).not.toBeInTheDocument();
  });

  it('sık kullanılan saat hazır vardiya olur', async () => {
    const { api } = renderApp('/panel/planlama-ayarlari?sekme=hazir-vardiyalar', {
      ...signedIn,
      routes: {
        ...base,
        'GET /planning/rules': rules,
        'GET /planning/quick-shifts': [],
        'GET /planning/stations': [],
        'GET /planning/quick-shifts/suggestions': { businessId: BUSINESS_ID, weeks: 8, since: '2026-11-09', items: [{ startMinute: 1080, endMinute: 120, start: '18:00', end: '02:00', overnight: true, durationMinutes: 480, count: 14 }] },
        'POST /planning/quick-shifts': {},
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: '18:00–02:00 · 14 kez' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Ad/), 'Akşam');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/planning/quick-shifts')).toHaveLength(1));
    expect(api.find('POST', '/planning/quick-shifts')[0].body).toMatchObject({ name: 'Akşam', startMinute: 1080, endMinute: 120 });
  });

  it.each([true, false])('izin reddinde neden zorunlu: %s', async (required) => {
    const leave = { id: 'l1', membershipId: 'm1', personName: 'Ece', type: 'ANNUAL', startDate: '2027-01-04', endDate: '2027-01-05', days: 2, note: null, status: 'PENDING', decidedAt: null, decisionNote: null, createdAt: '2026-12-01T10:00:00Z', canDecide: true, rejectReasonRequired: required } as unknown as Leave;
    const { api } = renderApp('/panel/izinler', { ...signedIn, routes: { ...base, 'GET /leaves': [leave], 'POST /leaves/l1/decide': reply(200, {}) } });
    await userEvent.click(await screen.findByRole('button', { name: /Reddet/ }));
    const dialog = await screen.findByRole('dialog');
    const send = within(dialog).getByRole('button', { name: 'Reddet' });
    if (required) {
      expect(send).toBeDisabled();
      await userEvent.type(within(dialog).getByLabelText(/^Neden/), 'Ekip eksik');
    }
    await userEvent.click(send);
    await waitFor(() => expect(api.find('POST', '/leaves/l1/decide')).toHaveLength(1));
    expect(api.find('POST', '/leaves/l1/decide')[0].body).toEqual(required ? { decision: 'REJECTED', note: 'Ekip eksik' } : { decision: 'REJECTED' });
  });
});
