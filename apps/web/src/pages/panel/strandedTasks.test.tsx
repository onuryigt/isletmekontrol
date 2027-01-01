/** Sahibi bugün olmayan görevler: neden, tek dokunuşla devretme, geri alma. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import type { StrandedTask } from './StrandedTasks';

const row = (id: string, x: Partial<StrandedTask> = {}): StrandedTask => ({
  id, title: `Görev ${id}`, urgent: false, dueAt: new Date(Date.now() + 3_600_000).toISOString(), branchId: BRANCH_ID, branchName: 'Kadıköy',
  owner: { membershipId: 'ayse', personName: 'Ayşe' }, reason: { kind: 'OFF' },
  takeovers: [{ membershipId: 'berk', personName: 'Berk', presence: 'HERE', startsAt: null, openTasks: 0 }], ...x,
});
const open = (list: () => unknown, extra: object = {}) =>
  renderApp('/panel/gorevler', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), 'GET /tasks': [], 'GET /tasks/stranded': list, ...extra } });

describe('sahibi bugün olmayan görevler', () => {
  it('nedeni yazar, tek dokunuşla devreder ve geri alır', async () => {
    let items = [row('1', { reason: { kind: 'LEAVE', until: '2027-01-03' } }), row('2', { reason: { kind: 'OUT', at: new Date().toISOString() }, takeovers: [] })];
    const { api } = open(() => ({ items }), { 'PATCH /tasks/1': () => { items = items.filter((i) => i.id !== '1'); return {}; } });
    const box = await screen.findByRole('region', { name: 'Sahibi bugün burada olmayan 2 görev' });
    expect(box).toHaveTextContent('Ayşe izinli, son izin günü 3 Oca 2027.');
    expect(within(box).getByText('Şu an içeride devredilecek kimse yok.')).toBeInTheDocument();
    await userEvent.click(within(box).getByRole('button', { name: '"Görev 1" görevini devret: Berk' }));
    expect(await screen.findByText('"Görev 1" devredildi: Berk.')).toBeInTheDocument();
    expect(api.find('PATCH', '/tasks/1')[0].body).toEqual({ assigneeId: 'berk', fromAssigneeId: 'ayse' });
    await waitFor(() => expect(screen.getByRole('region', { name: 'Sahibi bugün burada olmayan 1 görev' })).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('PATCH', '/tasks/1').at(-1)?.body).toEqual({ assigneeId: 'ayse', fromAssigneeId: 'berk' }));
    await waitFor(() => expect(screen.queryByText(/devredildi/)).not.toBeInTheDocument());
  });

  it('görev bu arada bitmişse söyler ve listeyi yeniler; üçten fazlası açılır', async () => {
    let items = ['1', '2', '3', '4'].map((id) => row(id));
    const { api } = open(() => ({ items }), { 'PATCH /tasks/1': () => { items = items.slice(1); return reply(409, { code: 'TASK_MOVED', message: 'Görev bu arada bitmiş ya da başkasına verilmiş.' }); } });
    await screen.findByRole('region', { name: 'Sahibi bugün burada olmayan 4 görev' });
    expect(screen.queryByText('Görev 4')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hepsini göster (4)' }));
    expect(screen.getByText('Görev 4')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '"Görev 1" görevini devret: Berk' }));
    expect(await screen.findByText('Görev bu arada bitmiş ya da başkasına verilmiş.')).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Sahibi bugün burada olmayan 3 görev' })).toBeInTheDocument();
    expect(api.find('PATCH', '/tasks/1')).toHaveLength(1);
  });

  it.each([404, 400])('sunucu eskiyse (%i) bölüm çizilmez', async (status) => {
    const { api } = open(() => reply(status, { message: 'Cannot GET /tasks/stranded' }));
    await waitFor(() => expect(api.find('GET', '/tasks/stranded')).toHaveLength(1));
    expect(await screen.findByRole('heading', { name: 'Görevler' })).toBeInTheDocument();
    expect(screen.queryByText(/Sahibi/)).not.toBeInTheDocument();
  });
});
