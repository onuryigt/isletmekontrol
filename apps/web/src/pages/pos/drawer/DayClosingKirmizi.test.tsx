import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { PosApi } from '../posApi';
import { translate } from '../terminalWords';
import { ClosingResult, Drawer, type DrawerView } from './Drawer';
import { Result } from './Report';
import type { Count, State } from './types';

const today = '2026-01-02', yesterday = '2026-01-01';
const queue = { terminalId: 'k2', name: 'Bahçe tableti', payments: 2, amount: 4500, reportedAt: null };
const offline = (queues = [] as typeof queue[]) => ({ queues, payments: { count: 0, amount: 0 }, unmatched: { count: 0, amount: 0 }, diffs: { count: 0, kept: 0, refunded: 0 } });
const control = { open: [], pending: 0, pendingVoid: 0, approvals: 0, couriers: 0, issues: 0, manual: 0, offline: offline() };
const checks = { pending: 0, pendingVoid: 0, couriers: 0, offline: { queues: [] as typeof queue[] }, lateOffline: { count: 0, cash: 0 } };
const till = { id: 's', opening: 1000, cashierId: 'u', cashier: 'Ayşe' };
const row = (countedToday: number, open = false) => ({ id: 'd', name: 'Ana kasa', countedToday,
  session: open ? { id: 's', cashier: 'Ayşe', openedAt: '2026-01-02T08:00:00Z', businessDate: today, overdue: false } : null });
/** Kasası açık gün: PR 225 sunucusunun bütün alanlarıyla. */
const opened: State = {
  id: 'd', day: today, from: '2026-01-01T21:00:00Z', to: '2026-01-02T21:00:00Z', timezone: 'Europe/Istanbul', currency: 'TRY',
  session: till, closed: false, suggested: null, canReport: true, canApprove: false, canOpenDrawer: false, people: [], terminals: [],
  expenses: [], categories: [], denominations: [], timeline: [], control,
  canCloseTill: true, canFinalizeDay: true, canFinishDay: false, finishBlock: 'TILLS_OPEN', unfinishedDays: [], tills: [row(0, true)], tillControl: checks,
};
/** Kasa sayılmış, gün açık. */
const counted: State = { ...opened, session: null, suggested: 3000, canCloseTill: false, canFinishDay: true, finishBlock: null, tills: [row(1)] };
const zero = { cash: 0, card: 0, mobile: 0 };
const result: Count = { ...zero, totalDiff: 0, diff: zero, banks: [], system: { ...zero, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 0, refund: 0 } };
const refuse = (code: string, message: string) => new ApiError(409, message, code);

function show(initial: DrawerView, first: State) {
  const server = { state: first };
  const get = vi.fn(async () => structuredClone(server.state));
  const post = vi.fn().mockResolvedValue(result);
  const lock = vi.fn(), dismiss = vi.fn();
  const onDayEnd = vi.fn(async (request: Promise<Count>, _staffEnded?: boolean) => {
    const data = await request;
    view.rerender(<ClosingResult data={data} dismiss={lock}/>);
  });
  const view = render(<Drawer api={{ drawer: { get, post } } as unknown as PosApi} memberId="u" initial={initial} dismiss={dismiss} lock={lock} onDayEnd={onDayEnd}/>);
  return { server, get, post, onDayEnd };
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const prompt = async (name: string) => within(await screen.findByRole('dialog', { name }));
const typeCash = (value: string) => {
  fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
  fireEvent.change(screen.getByLabelText('Nakit (₺)'), { target: { value } });
};
/** İkinci dokunuş, ekran yenilenmeden ulaşır. */
const twice = (target: HTMLElement) => act(() => { target.click(); target.click(); });
const todayButton = /^Günü bitir · 2 Oca 2026$/, pastButton = /^1 Oca 2026 · Günü bitir$/;

afterEach(() => localStorage.clear());

describe('k230 kırmızı', () => {
  it('unutulan gün, cihaz kuyruğu bilerek kabul edilince biter', async () => {
    const queued = { ...opened, unfinishedDays: [yesterday], control: { ...control, offline: offline([queue]) }, tillControl: { ...checks, offline: { queues: [queue] } } };
    const { post } = show('close', queued);
    fireEvent.click(await screen.findByLabelText('Bekleyemiyorum, bilerek kapat'));
    fireEvent.click(await button(pastButton));
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/day-end/finish', expect.objectContaining({ businessDate: yesterday, offlineQueueAck: true })));
  });
  it('kasası sayılmış günde kuyruk bilerek kabul edilebilir', async () => {
    show('close', { ...counted, control: { ...control, offline: offline([queue]) }, tillControl: { ...checks, offline: { queues: [queue] } } });
    fireEvent.click(await screen.findByLabelText('Bekleyemiyorum, bilerek kapat'));
    expect(await button(todayButton)).toBeEnabled();
  });
  it('kuyruk bilerek kabul edilince yalnız kasa da kapanabilir', async () => {
    show('close', { ...opened, control: { ...control, offline: offline([queue]) }, tillControl: { ...checks, offline: { queues: [queue] } } });
    fireEvent.click(await screen.findByLabelText('Bekleyemiyorum, bilerek kapat'));
    expect(await button('Sayımı kaydet ve Z al')).toBeEnabled();
    expect(await button('Yalnız kasayı kapat')).toBeEnabled();
  });
  it('sayımdan sonra girilen gider gün sonucunda ayrı satırdır', () => {
    render(<Result data={{ ...result, currency: 'TRY', cash: 10000, totalDiff: 700, diff: { ...zero, cash: 700 }, unassignedExpenses: 700,
      system: { ...result.system, cash: 9300, expenses: 700 }, tills: [{ name: 'Ana kasa', cashier: 'Ayşe', sessionId: 's', share: { total: 10000, currencyTotals: [] } }] } as Count}/>);
    expect(screen.getByText(/(sayımdan sonra|kasaya yazılmayan).*₺7,00/i)).toBeVisible();
  });
  it('günü bitiren düğme altı dilde Türkçe kalmaz', () => {
    for (const lang of ['nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const)
      expect(translate(lang, 'Sayımı kaydet ve Z al', 'Save count and close'), lang).not.toBe('Sayımı kaydet ve Z al');
  });
});
