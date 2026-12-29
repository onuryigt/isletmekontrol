import { IDBFactory } from 'fake-indexeddb';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Ticket } from '../../lib/pos';
import { OfflineProvider } from './offline/OfflineContext';
import { OfflineRuntime } from './offline/runtime';
import type { PosApi } from './posApi';
import { useTicket } from './useTicket';

const ticket: Ticket = {
  id: 't1', number: 7, status: 'OPEN', version: 1, orderType: 'TAKEAWAY',
  openedAt: '2026-12-13T09:00:00Z', openedByName: 'Ayşe', closedAt: null, closedByName: null,
  terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 10000, taxTotal: 0, paidTotal: 3000,
  pendingTotal: 500, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [],
};
afterEach(() => sessionStorage.clear());

function setup() {
  const rt = new OfflineRuntime({
    idbFactory: new IDBFactory(), apiBase: '/api', getDeviceToken: () => 'device', getSessionToken: () => 'staff',
    fetchImpl: async () => { throw new TypeError('offline'); },
  });
  rt.setTerminal('first');
  rt.staff = { membershipId: 'staff', name: 'Ayşe' };
  rt.policy = { ...rt.policy, enabled: true, allowCash: true };
  const api = {} as PosApi;
  const { result } = renderHook(() => useTicket(api, new Map(), { retryDelays: [] }), {
    wrapper: ({ children }: { children: ReactNode }) => <OfflineProvider rt={rt}>{children}</OfflineProvider>,
  });
  return { rt, result };
}

it.each(['adisyon', 'boş satış'])('açılış yazılırken başka %s seçilirse ikinci ürün ilk hesaba gitmez', async kind => {
  const { rt, result } = setup();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const submit = vi.spyOn(rt, 'submit').mockImplementation(async entry => {
    if (entry.kind === 'OPEN') await gate;
    return { stored: { ...entry, seq: 1, state: 'queued', attempts: 0 },
      outcome: Promise.resolve({ status: 'queued', entry: undefined }) };
  });
  await act(async () => {
    const first = result.current.run({ type: 'ADD_ITEM', menuItemId: 'tea' });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    result.current.switchTo(kind === 'adisyon' ? ticket : null);
    const second = result.current.run({ type: 'ADD_ITEM', menuItemId: 'toast' });
    release();
    await Promise.all([first, second]);
  });
  const entries = submit.mock.calls.map(([e]) => e);
  const opens = entries.filter(e => e.kind === 'OPEN');
  const target = (item: string) => entries.find(e => e.cmd?.type === 'ADD_ITEM' && e.cmd.menuItemId === item)?.ticketId;
  expect(target('tea')).toBe(opens[0].ticketId);
  expect(target('toast')).not.toBe(opens[0].ticketId);
  expect(target('toast')).toBe(kind === 'adisyon' ? ticket.id : opens[1].ticketId);
});

it('kimlik beklenirken başka adisyona geçilirse geç gelen açılış ekranı geri almaz', async () => {
  const { rt, result } = setup();
  const prepare = rt.newOpenEntry.bind(rt);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const opening = vi.spyOn(rt, 'newOpenEntry').mockImplementation(async (...args) => {
    await gate;
    return prepare(...args);
  });
  vi.spyOn(rt, 'submit').mockImplementation(async entry => ({
    stored: { ...entry, seq: 1, state: 'queued', attempts: 0 },
    outcome: Promise.resolve({ status: 'queued', entry: undefined }),
  }));
  await act(async () => {
    const first = result.current.run({ type: 'ADD_ITEM', menuItemId: 'tea' });
    await vi.waitFor(() => expect(opening).toHaveBeenCalledTimes(1));
    result.current.switchTo(ticket);
    release();
    await first;
  });
  expect(result.current.server?.id).toBe(ticket.id);
});

it('açılış yazılamazsa bekleyen ürünler tek başına kaydedilmez', async () => {
  const { rt, result } = setup();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const submit = vi.spyOn(rt, 'submit').mockImplementation(async () => {
    await gate;
    throw new Error('yazılamadı');
  });
  await act(async () => {
    const first = result.current.run({ type: 'ADD_ITEM', menuItemId: 'tea' });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const second = result.current.run({ type: 'ADD_ITEM', menuItemId: 'toast' });
    release();
    const results = await Promise.allSettled([first, second]);
    expect(results.map(r => r.status)).toEqual(['rejected', 'rejected']);
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(result.current.server).toBeNull();
});

it('kimlik beklenirken geçilen hesaba dokunulan ürün o hesaba gider', async () => {
  for (const kind of ['adisyon', 'boş']) {
    const { rt, result } = setup();
    const prepare = rt.newOpenEntry.bind(rt);
    let release!: () => void; let n = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const opening = vi.spyOn(rt, 'newOpenEntry').mockImplementation(async (...args) => { if (!n++) await gate; return prepare(...args); });
    const submit = vi.spyOn(rt, 'submit').mockImplementation(async entry => ({
      stored: { ...entry, seq: 1, state: 'queued', attempts: 0 }, outcome: Promise.resolve({ status: 'queued', entry: undefined }) }));
    await act(async () => {
      const first = result.current.run({ type: 'ADD_ITEM', menuItemId: 'tea' });
      await vi.waitFor(() => expect(opening).toHaveBeenCalledTimes(1));
      result.current.switchTo(kind === 'adisyon' ? ticket : null);
      const second = kind === 'boş' ? result.current.run({ type: 'ADD_ITEM', menuItemId: 'toast' }) : null;
      release();
      await Promise.all([first, second]);
      if (kind === 'adisyon') await result.current.run({ type: 'ADD_ITEM', menuItemId: 'toast' });
    });
    const e = submit.mock.calls.map(([x]) => x);
    const t = (i: string) => e.find(x => x.cmd?.type === 'ADD_ITEM' && x.cmd.menuItemId === i)?.ticketId;
    expect(t('tea'), kind).not.toBe(t('toast'));
    if (kind === 'adisyon') expect(t('toast')).toBe(ticket.id);
  }
});

it('isimle açılış tek kuyruk kaydıdır, ikinci bir yazmaya ihtiyaç duymaz', async () => {
  const { rt, result } = setup();
  const submit = vi.spyOn(rt, 'submit').mockImplementation(async entry => ({
    stored: await rt.outbox.add(entry),
    outcome: Promise.resolve({ status: 'queued', entry: undefined }),
  }));
  await act(async () => { await result.current.run({ type: 'SET_INFO', customerName: 'Deniz' }); });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0]).toMatchObject({ kind: 'OPEN', open: { customerName: 'Deniz' } });
  expect(result.current.view?.customerName).toBe('Deniz');
});
