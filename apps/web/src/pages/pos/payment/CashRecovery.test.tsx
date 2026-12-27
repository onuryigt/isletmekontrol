import { IDBFactory } from 'fake-indexeddb';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ticket, TicketResult } from '../../../lib/pos';
import { OfflineProvider } from '../offline/OfflineContext';
import * as localPrint from '../offline/localPrint';
import { OfflineRuntime } from '../offline/runtime';
import type { CommandBody, PosApi } from '../posApi';
import { useTicket } from '../useTicket';

const ticket: Ticket = {
  id: 't1', number: 7, status: 'OPEN', version: 1, orderType: 'TAKEAWAY',
  openedAt: '2026-12-13T09:00:00Z', openedByName: 'Ayşe', closedAt: null, closedByName: null,
  terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 10000, taxTotal: 0, paidTotal: 3000,
  pendingTotal: 500, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [],
};
const pay = { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 2000 } as const;
const options = { queue: false, cashFallback: true };
afterEach(() => sessionStorage.clear());

function setup(idbFactory: IDBFactory | null = new IDBFactory(), initial = ticket) {
  const rt = new OfflineRuntime({
    idbFactory, apiBase: '/api', getDeviceToken: () => 'device', getSessionToken: () => 'staff',
    fetchImpl: async () => { throw new TypeError('offline'); },
  });
  rt.setTerminal('first');
  rt.staff = { membershipId: 'staff', name: 'Ayşe' };
  rt.policy = { ...rt.policy, enabled: true, allowCash: true };
  const command = vi.fn(async (_ticketId: string, _body: CommandBody): Promise<TicketResult> => { throw new TypeError('lost'); });
  const opStatus = vi.fn(async (_id: string) => { throw new TypeError('offline'); });
  const api = { command, opStatus } as unknown as PosApi;
  const { result } = renderHook(() => useTicket(api, new Map(), { retryDelays: [] }, undefined, initial), {
    wrapper: ({ children }: { children: ReactNode }) => <OfflineProvider rt={rt}>{children}</OfflineProvider>,
  });
  return { rt, command, opStatus, result };
}

describe('Yanıtı kaybolan nakit ödeme', () => {
  it('yanıt kaybından sonra aynı terminalde eşit payı, bahşişi ve alınan nakdi korur', async () => {
    const idb = new IDBFactory();
    const split = { mode: 'EQUAL' as const, parts: 2, paidParts: 0, nextShare: 3500 };
    const initial = { ...ticket, pendingTotal: 0, split };
    const first = setup(idb, initial);
    await act(async () => {
      await expect(first.result.current.runPay({ ...pay, mode: 'SPLIT', amount: 3500, tip: 50, tendered: 4000 }, options))
        .rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    });
    expect(first.rt.outbox.size).toBe(0);
    sessionStorage.clear();
    const { rt } = setup(idb, initial);
    await act(async () => {
      await rt.db.ready;
      const [entry] = await rt.printReviews.interrupted('first');
      expect(entry).toMatchObject({ opId: first.command.mock.calls[0][1].clientOpId, expectedRemaining: 7000,
        amount: 3500, tip: 50, tendered: 4000, cashShare: { parts: 2, paidParts: 0, nextShare: 3500 } });
      expect(rt.canRecoverCash(entry, 'staff')).toBe(true);
    });
  });

  it('canlı güncelleme gelse de ilk bakiyeyi ve işlem kimliğini korur', async () => {
    const { rt, command, opStatus, result } = setup();
    const submit = vi.spyOn(rt, 'submit').mockImplementation(async entry => ({
      stored: { ...entry, seq: 1, state: 'queued', attempts: 0 },
      outcome: Promise.resolve({ status: 'queued', entry: undefined }),
    }));
    let fail!: () => void;
    opStatus.mockImplementationOnce(() => new Promise<never>((_, reject) => { fail = () => reject(new TypeError('offline')); }));
    let pending!: ReturnType<typeof result.current.runPay>;
    await act(async () => { pending = result.current.runPay(pay, options); });
    await act(async () => { await vi.waitFor(() => expect(opStatus).toHaveBeenCalledTimes(1)); });
    act(() => result.current.adopt({ ...ticket, version: 2, remaining: 4000 }));
    await act(async () => {
      fail();
      await expect(pending).resolves.toMatchObject({ queued: true });
    });
    const opId = command.mock.calls[0][1].clientOpId;
    expect(opStatus).toHaveBeenCalledWith(opId);
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      opId, ticketId: ticket.id, cmd: { ...pay, expectedRemaining: 6500 },
    }));
  });

  it('kuyruk da yazılamazsa eski anahtarı saklar ve ikinci tahsilatı engeller', async () => {
    const { rt, command, result } = setup();
    vi.spyOn(rt, 'submit').mockRejectedValue(new Error('quota'));
    const remember = vi.spyOn(rt, 'rememberLostOp');
    await act(async () => {
      await expect(result.current.runPay(pay, options)).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
      await expect(result.current.runPay(pay, options)).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    });
    expect(command).toHaveBeenCalledTimes(1);
    expect(remember).toHaveBeenCalledWith(expect.objectContaining({
      opId: command.mock.calls[0][1].clientOpId, ticketId: ticket.id, membershipId: 'staff',
    }));
  });

  it.each(['SPLIT', 'ITEMS'] as const)('yanıtı kaybolan %s tahsilatını düz tutara dönüştürmez', async mode => {
    const { rt, command, result } = setup();
    const submit = vi.spyOn(rt, 'submit');
    const remember = vi.spyOn(rt, 'rememberLostOp');
    const cmd = { ...pay, mode, ...(mode === 'ITEMS' ? { lines: [{ lineId: 'item', quantity: 1 }] } : {}) };
    await act(async () => {
      await expect(result.current.runPay(cmd, options)).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
      await expect(result.current.runPay(cmd, options)).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    });
    expect(submit).not.toHaveBeenCalled();
    expect(command).toHaveBeenCalledTimes(1);
    expect(remember).toHaveBeenCalledWith(expect.objectContaining({
      opId: command.mock.calls[0][1].clientOpId, ticketId: ticket.id, membershipId: 'staff',
    }));
  });
});

describe('Ödeme komutu gönderilmeden önce', () => {
  it.each(['masa', 'kasiyer', 'terminal', 'kalan', 'sürüm'] as const)('eşitlemede %s değişirse eski tahsilatı göndermez', async change => {
    const { rt, result, command, opStatus } = setup();
    const submit = vi.spyOn(rt, 'submit');
    let finish!: () => void;
    let started!: () => void;
    const waiting = new Promise<void>(resolve => { started = resolve; });
    // Yazdırma ve ödeme kontrolleri aynı kuyruğu okur. Kayıt eşitleme tamamlanana kadar kalır.
    let queued = true;
    vi.spyOn(rt.outbox, 'forTicket').mockImplementation(id =>
      queued && id === ticket.id ? [{} as ReturnType<typeof rt.outbox.forTicket>[number]] : []);
    vi.spyOn(rt.engine, 'drain').mockImplementationOnce(() => new Promise<void>(resolve => {
      finish = () => { queued = false; resolve(); };
      started();
    }));
    let pending!: ReturnType<typeof result.current.runPay>;
    await act(async () => {
      pending = result.current.runPay(pay, options);
      await waiting;
    });
    act(() => {
      if (change === 'masa') result.current.switchTo({ ...ticket, id: 't2' });
      else if (change === 'terminal') rt.terminalId = 'second';
      else if (change === 'kasiyer') rt.staff = { membershipId: 'other', name: 'Can' };
      else result.current.adopt({ ...ticket, version: 2, paidTotal: change === 'kalan' ? 5000 : ticket.paidTotal });
    });
    await act(async () => {
      finish();
      await expect(pending).rejects.toMatchObject({ code: 'POS_PAY_CHANGED' });
    });
    expect(command).not.toHaveBeenCalled();
    expect(opStatus).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('önceki işlem sorgulanırken başka kasadan ödeme gelirse yeniden tahsil etmez', async () => {
    const { rt, command, result } = setup();
    let finish!: () => void;
    vi.spyOn(rt, 'verifyBeforePayment').mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    let pending!: ReturnType<typeof result.current.runPay>;
    await act(async () => { pending = result.current.runPay(pay, options); });
    await act(async () => { await vi.waitFor(() => expect(finish).toBeTypeOf('function')); });
    act(() => result.current.adopt({ ...ticket, version: 2, paidTotal: 5000 }));
    await act(async () => {
      finish();
      await expect(pending).rejects.toMatchObject({ code: 'POS_PAY_CHANGED' });
    });
    expect(command).not.toHaveBeenCalled();
  });
});

describe('Kesintide cihazdan çekilmiş kart', () => {
  const saved = { ...pay, paymentMethodId: 'card', matchLater: true, expectedRemaining: ticket.total - ticket.paidTotal - (ticket.pendingTotal ?? 0) };
  it('bağlantı dönünce ikinci çekim yapmadan çevrimdışı kaydı eşlemeye gönderir', async () => {
    const { rt, result, command } = setup();
    rt.policy = { ...rt.policy, cardLater: true };
    vi.spyOn(rt, 'offline', 'get').mockReturnValue(false);
    const submit = vi.spyOn(rt, 'submit').mockImplementation(async entry => ({
      stored: { ...entry, seq: 1, state: 'queued', attempts: 0 },
      outcome: Promise.resolve({ status: 'queued', entry: undefined }),
    }));
    await act(async () => { await result.current.runPay(saved, { queue: true }); });
    expect(submit).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ offline: true, ticketId: ticket.id, cmd: expect.objectContaining(saved) }));
    expect(command).not.toHaveBeenCalled();
  });
  it('önceki 4500 bakiyesi ile 6500 kalan adisyona kart eklemez', async () => {
    const { rt, result, command } = setup();
    rt.policy = { ...rt.policy, cardLater: true };
    const submit = vi.spyOn(rt, 'submit');
    await act(async () => {
      await expect(result.current.runPay({ ...saved, expectedRemaining: 4500 }, { queue: true }))
        .rejects.toMatchObject({ code: 'POS_HUB_PAY_STALE' });
    });
    expect(submit).not.toHaveBeenCalled();
    expect(command).not.toHaveBeenCalled();
  });
  it.each(['izin', 'bakiye'])('son kontrolde %s değişirse kaydetmez', async kind => {
    const { rt, result, command } = setup();
    rt.policy = { ...rt.policy, cardLater: true };
    const submit = vi.spyOn(rt, 'submit');
    let finish!: () => void;
    vi.spyOn(rt, 'verifyBeforePayment').mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    let pending!: ReturnType<typeof result.current.runPay>;
    await act(async () => { pending = result.current.runPay(saved, { queue: true }); });
    await act(async () => { await vi.waitFor(() => expect(finish).toBeTypeOf('function')); });
    if (kind === 'izin') rt.policy = { ...rt.policy, cardLater: false };
    else act(() => result.current.adopt({ ...ticket, version: 2, remaining: 100 }));
    await act(async () => {
      finish();
      await expect(pending).rejects.toMatchObject({ code: 'POS_PAY_CHANGED' });
    });
    expect(submit).not.toHaveBeenCalled();
    expect(command).not.toHaveBeenCalled();
  });
});

it.each([true, false])('ilk beklemede yenilenen sayfa aynı ödemeyi göndermez (kuyruk %s)', async queue => {
  const first = setup();
  let finish!: () => void;
  vi.spyOn(first.rt, 'verifyBeforePayment').mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  let pending!: ReturnType<typeof first.result.current.runPay>;
  act(() => { pending = first.result.current.runPay(pay, { queue }); });
  const reopened = setup();
  await act(async () => {
    await expect(reopened.result.current.runPay(pay, { queue })).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
    const [review] = await reopened.rt.printReviews.interrupted('first');
    expect(review).toMatchObject({ ticketId: ticket.id, amount: pay.amount, membershipId: 'staff', confirmation: true });
    expect(reopened.command).not.toHaveBeenCalled();
    expect(reopened.rt.outbox.entries()).toHaveLength(0);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  });
  first.rt.staff = null;
  await act(async () => {
    finish();
    await expect(pending).rejects.toMatchObject({ code: 'POS_PAY_CHANGED' });
  });
  expect(first.command).not.toHaveBeenCalled();
});

it('kalıcı kayıt yoksa belirsiz nakdi sessizce belleğe yazmaz ve yenilemede aynı ödemeyi engeller', async () => {
  const { rt, command, result } = setup(null);
  const submit = vi.spyOn(rt, 'submit');
  await act(async () => {
    await expect(result.current.runPay(pay, options)).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
  });
  expect(submit).not.toHaveBeenCalled();
  const reopened = setup(null);
  await act(async () => {
    expect(await reopened.rt.printReviews.interrupted('first')).toMatchObject([{ opId: command.mock.calls[0][1].clientOpId }]);
  });
  await act(async () => {
    await expect(reopened.result.current.runPay(pay, options)).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  });
  expect(reopened.command).not.toHaveBeenCalled();
});

it.each(['missing', 'method', 'amount', 'status', 'id', 'diff', 'abandoned', 'type', 'duplicate'])(
  'kayıp nakit yanıtının çelişkili kanıtı (%s) ikinci tahsilata izin vermez', async kind => {
    const { command, opStatus, result } = setup();
    const payment = { id: 'mine', amount: pay.amount, status: 'SUCCESS', paymentMethodId: pay.paymentMethodId };
    const item = { ...payment, ...({ method: { paymentMethodId: 'other' }, amount: { amount: 1 },
      status: { status: 'FAILED' }, id: { id: 'other' } } as Record<string, object>)[kind] };
    opStatus.mockImplementation(async clientOpId => ({
      clientOpId, applied: true, type: kind === 'type' ? 'ADD_ITEM' : 'PAY',
      ticket: { ...ticket, payments: kind === 'duplicate' ? [item, item] : [item] },
      payment: kind === 'missing' ? null : payment,
      cashDiff: kind === 'diff' ? { amount: 1 } : null,
      abandoned: kind === 'abandoned' ? { at: 'now' } : undefined,
    } as never));
    await act(async () => {
      await expect(result.current.runPay(pay, options)).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
      await expect(result.current.runPay(pay, options)).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    });
    expect(command).toHaveBeenCalledTimes(1);
  });

it('aynı tutar ve yöntem kanıtlanınca ilk nakit işlemini bulur, ikinci komut üretmez', async () => {
  const { command, opStatus, result, rt } = setup();
  const payment = { id: 'mine', amount: pay.amount, status: 'SUCCESS', paymentMethodId: pay.paymentMethodId, tip: 0 };
  opStatus.mockImplementation(async clientOpId => ({ clientOpId, applied: true, type: 'PAY', ticketId: ticket.id,
    ticket: { ...ticket, version: 2, payments: [payment] }, payment } as never));
  await act(async () => {
    await expect(result.current.runPay(pay, options)).resolves.toMatchObject({ paymentId: 'mine', queued: false });
  });
  expect(command).toHaveBeenCalledTimes(1);
  expect(await rt.printReviews.interrupted('first')).toEqual([]);
});

it('arka plan sorgusu da başka yöntemle ödenen tutarı kayıp nakit sayamaz', async () => {
  const { rt, result, command, opStatus } = setup();
  const payment = { id: 'mine', amount: pay.amount, status: 'SUCCESS', paymentMethodId: 'card' };
  opStatus.mockImplementation(async clientOpId => ({ clientOpId, applied: true,
    ticket: { ...ticket, payments: [payment] }, payment } as never));
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus } as unknown as PosApi);
  await act(async () => {
    await expect(result.current.runPay(pay, options)).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    const [entry] = await rt.printReviews.interrupted('first');
    expect(await rt.inspectPaymentReview(entry, 'staff')).toBe('unknown');
    await rt.checkLostOps();
    expect(rt.hasLostPayment(ticket.id)).toBe(true);
    await expect(result.current.runPay(pay, options)).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
  });
  expect(command).toHaveBeenCalledTimes(1);
});

it.each(['başka masa', 'yeni satış', 'başka görevli', 'başka terminal', 'aynı hesap'])('kapanış öncesi kuyruk boşalırken %s seçiminde yalnız aynı hedefe gönderir', async change => {
  const { rt, result, command } = setup(new IDBFactory(), { ...ticket, paidTotal: ticket.total, pendingTotal: 0 });
  try {
    let release!: () => void;
    const pause = new Promise<void>(resolve => { release = resolve; });
    const entry = await act(async () => rt.outbox.add({ opId: crypto.randomUUID(), terminalId: 'first',
      ticketId: ticket.id, kind: 'COMMAND', cmd: { type: 'SET_STAGE', stage: 'PAYING' },
      membershipId: 'staff', staffName: 'Ayşe', createdAt: new Date().toISOString(), offline: true }));
    const drain = vi.spyOn(rt.engine, 'drain').mockImplementationOnce(async () => {
      await pause;
      await rt.outbox.remove(entry.seq);
    });
    const closing = result.current.run({ type: 'CLOSE' }).catch(error => error);
    expect(drain).toHaveBeenCalledOnce();
    act(() => {
      if (change === 'başka görevli') rt.staff = { membershipId: 'other', name: 'Ali' };
      else if (change === 'başka terminal') rt.setTerminal('second');
      else if (change !== 'aynı hesap') result.current.switchTo(change === 'başka masa' ? { ...ticket, id: 'other' } : null);
    });
    const error = await act(async () => { release(); return await closing; });
    if (change === 'aynı hesap') {
      expect(command).toHaveBeenCalledOnce();
      expect(command).toHaveBeenCalledWith(ticket.id, expect.objectContaining({ type: 'CLOSE' }));
    } else {
      expect(command).not.toHaveBeenCalled();
      expect(error).toMatchObject({ status: 409, code: 'POS_PAY_CHANGED' });
    }
  } finally { rt.stop(); }
});

it('yanıt kaybolup işlem sorgulanırken masa değişirse eski ödeme yeni masaya yazılmaz', async () => {
  const { rt, result, command, opStatus } = setup();
  try {
    let started!: () => void;
    let release!: () => void;
    const querying = new Promise<void>(resolve => { started = resolve; });
    const pause = new Promise<void>(resolve => { release = resolve; });
    opStatus.mockImplementationOnce(async () => { started(); await pause; throw new TypeError('offline'); });
    let pending!: ReturnType<typeof result.current.runPay>;
    await act(async () => {
      pending = result.current.runPay(pay, options);
      await querying;
    });
    act(() => result.current.switchTo({ ...ticket, id: 't2' }));
    await act(async () => {
      release();
      await expect(pending).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    });
    const id = command.mock.calls[0][1].clientOpId;
    expect(command).toHaveBeenCalledOnce();
    expect(opStatus).toHaveBeenCalledWith(id);
    expect(rt.outbox.size).toBe(0);
    expect(await rt.printReviews.interrupted('first')).toMatchObject([{ ticketId: 't1', opId: id }]);
    expect(result.current.server?.id).toBe('t2');
    await expect(rt.verifyBeforePayment('t2')).resolves.toBeUndefined();
  } finally { rt.stop(); }
});

it('masa taşımasını geri alırken aynı anda açılan hedef hesaba komut yollar', async () => {
  const { rt, result, command } = setup();
  try {
    const target = { ...ticket, id: 'other', version: 5 };
    command.mockResolvedValueOnce({ ticket: { ...target, version: 6 }, duplicate: false });
    await act(async () => {
      result.current.switchTo(target);
      await result.current.run({ type: 'UNDO_MOVE', eventId: 'move' });
    });
    expect(command).toHaveBeenCalledOnce();
    expect(command).toHaveBeenCalledWith(target.id, expect.objectContaining({ type: 'UNDO_MOVE', eventId: 'move' }));
    expect(result.current.server).toMatchObject({ id: target.id, version: 6 });
  } finally { rt.stop(); }
});

it('fiş yazdırmayı bekleyen mutfak komutu masa değişse de ilk hesaba bir kez gider', async () => {
  const { rt, result, command } = setup();
  try {
    rt.policy = { ...rt.policy, enabled: false };
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const printing = new Promise<void>(resolve => { started = resolve; });
    command.mockImplementationOnce(async () => {
      started();
      await wait;
      return { ticket: { ...ticket, version: 2 }, duplicate: false };
    }).mockResolvedValueOnce({ ticket: { ...ticket, version: 3 }, duplicate: false });
    await act(async () => {
      const print = result.current.run({ type: 'PRINT_BILL' });
      await printing;
      const send = result.current.run({ type: 'SEND' });
      result.current.switchTo({ ...ticket, id: 'other' });
      release();
      await Promise.all([print, send]);
    });
    expect(command.mock.calls.map(([id, body]) => [id, body.type])).toEqual([[ticket.id, 'PRINT_BILL'], [ticket.id, 'SEND']]);
    expect(result.current.server?.id).toBe('other');
  } finally { rt.stop(); }
});

it.each(['kısmi ödeme', 'yalnız devir', 'yalnız masa taşıma', 'yalnız ürün değişimi', 'kapalı hesap', 'başka görevliye devir ve ödeme', 'sahibi belirsiz eski kayıt'])('diğer sekmede %s kaydedildiyse eski bakiye kesintide tahsil edilmez', async change => {
  const factory = new IDBFactory();
  const initial = { ...ticket, ownerMembershipId: 'staff', paidTotal: 0, pendingTotal: 0 };
  const { rt, result, command } = setup(factory, initial);
  const other = new OfflineRuntime({ idbFactory: factory, apiBase: '/api', getDeviceToken: () => 'device',
    getSessionToken: () => 'staff', fetchImpl: vi.fn() });
  const print = vi.spyOn(localPrint, 'printLocally');
  try {
    await act(async () => { await rt.snapshots.ticket(ticket.id); });
    const latest: Ticket = change === 'kapalı hesap'
      ? { ...initial, version: 2, status: 'PAID', paidTotal: 10000 }
      : { ...initial, version: 2, paidTotal: 3500 };
    const unknown = change === 'sahibi belirsiz eski kayıt';
    if (change.startsWith('yalnız')) latest.paidTotal = 0;
    if (change === 'yalnız masa taşıma') latest.tableId = 'table-b';
    if (change === 'yalnız ürün değişimi') latest.lines = [{ id: 'new', name: 'Yeni ürün', total: 10000, quantity: 1 } as Ticket['lines'][number]];
    const hidden = unknown || change === 'yalnız devir' || change === 'başka görevliye devir ve ödeme';
    if (unknown) {
      delete latest.ownerMembershipId;
      delete latest.waiterMembershipId;
    } else if (hidden) {
      latest.ownerMembershipId = 'other';
      await rt.snapshots.saveOps('first', 'staff', { can: { viewAllTickets: false } } as never);
    }
    await other.snapshots.saveTicket(latest);
    vi.spyOn(rt, 'offline', 'get').mockReturnValue(true);
    const submit = vi.spyOn(rt, 'submit').mockImplementation(async entry => ({
      stored: { ...entry, seq: 1, state: 'queued', attempts: 0 },
      outcome: Promise.resolve({ status: 'queued', entry: undefined }),
    }));
    await act(async () => {
      await expect(result.current.runPay({ ...pay, amount: 10000, expectedRemaining: 10000 },
        { queue: true, cash: true })).rejects.toMatchObject({ code: 'POS_HUB_PAY_STALE' });
    });
    expect(print).not.toHaveBeenCalled();
    expect(command).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(rt.outbox.size).toBe(0);
    expect(await rt.printReviews.interrupted('first')).toEqual([]);
    const fresh = await rt.latestCachedTicket(ticket.id, initial);
    expect(fresh).toMatchObject(latest);
    if (hidden) {
      expect(result.current.server).toMatchObject(initial);
      return;
    }
    expect(result.current.server).toMatchObject(latest);
    if (fresh?.status === 'OPEN') {
      const remaining = latest.total - latest.paidTotal;
      await act(async () => {
        await result.current.runPay({ ...pay, amount: remaining, expectedRemaining: remaining }, { queue: true, cash: true });
      });
      expect(submit).toHaveBeenCalledOnce();
      expect(submit).toHaveBeenCalledWith(expect.objectContaining({ ticketId: ticket.id,
        cmd: expect.objectContaining({ amount: remaining, expectedRemaining: remaining }) }));
    }
  } finally { print.mockRestore(); act(() => { rt.stop(); other.stop(); }); }
});

it('ortak adisyon başka sekmenin açık listesinden düştüğünde eski ödeme penceresi nakit alamaz', async () => {
  const factory = new IDBFactory();
  const initial = { ...ticket, ownerMembershipId: null, paidTotal: 0, pendingTotal: 0 };
  const { rt, result, command } = setup(factory, initial);
  const other = new OfflineRuntime({ idbFactory: factory, apiBase: '/api', getDeviceToken: () => 'device',
    getSessionToken: () => 'staff', fetchImpl: vi.fn() });
  try {
    await act(async () => { expect(await rt.snapshots.ticket(ticket.id)).toMatchObject({ id: ticket.id }); });
    await other.snapshots.saveOpenTickets([], 'staff');
    expect(await rt.snapshots.ticket(ticket.id)).toBeNull();
    vi.spyOn(rt, 'offline', 'get').mockReturnValue(true);
    const submit = vi.spyOn(rt, 'submit').mockImplementation(async entry => ({
      stored: { ...entry, seq: 1, state: 'queued', attempts: 0 },
      outcome: Promise.resolve({ status: 'queued', entry: undefined }),
    }));
    await act(async () => {
      await expect(result.current.runPay({ ...pay, amount: 10000, expectedRemaining: 10000 },
        { queue: true, cash: true })).rejects.toMatchObject({ code: 'POS_HUB_PAY_STALE' });
    });
    expect(command).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(rt.outbox.size).toBe(0);
    expect(await rt.printReviews.interrupted('first')).toEqual([]);
  } finally { other.stop(); rt.stop(); }
});

it('fiş hazırlığı sırasında başka sekme tahsilat yaparsa yazıcı ve çekmeceye iş gitmez', async () => {
  const factory = new IDBFactory();
  const initial = { ...ticket, ownerMembershipId: 'staff', paidTotal: 0, pendingTotal: 0 };
  const { rt, result } = setup(factory, initial);
  const other = new OfflineRuntime({ idbFactory: factory, apiBase: '/api', getDeviceToken: () => 'device',
    getSessionToken: () => 'staff', fetchImpl: vi.fn() });
  const dispatched = vi.fn();
  const print = vi.spyOn(localPrint, 'printLocally').mockImplementation(async (_op, _ticket, _staff, _payment, opts) => {
    await opts?.beforePayment?.();
    dispatched();
    return { marks: [], error: null, kitchen: [], jobs: 1 };
  });
  try {
    await act(async () => { await rt.snapshots.ticket(ticket.id); });
    vi.spyOn(rt, 'offline', 'get').mockReturnValue(true);
    vi.spyOn(rt, 'running', 'get').mockReturnValue(true);
    const begin = rt.printReviews.begin.bind(rt.printReviews);
    const pause = vi.spyOn(rt.printReviews, 'begin').mockImplementation(async row => {
      await begin(row);
      await other.snapshots.saveTicket({ ...initial, version: 2, paidTotal: 3500 });
    });
    const submit = vi.spyOn(rt, 'submit').mockImplementation(async entry => ({
      stored: { ...entry, seq: 1, state: 'queued', attempts: 0 },
      outcome: Promise.resolve({ status: 'queued', entry: undefined }),
    }));
    await act(async () => {
      await expect(result.current.runPay({ ...pay, amount: 10000, expectedRemaining: 10000 },
        { queue: true, cash: true })).rejects.toMatchObject({ code: 'POS_HUB_PAY_STALE' });
    });
    expect(pause).toHaveBeenCalledOnce();
    expect(dispatched).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(await rt.printReviews.interrupted('first')).toEqual([]);
    pause.mockRestore();
    await act(async () => {
      await result.current.runPay({ ...pay, amount: 6500, expectedRemaining: 6500 }, { queue: true, cash: true });
    });
    expect(dispatched).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ cmd: expect.objectContaining({ amount: 6500 }) }));
    expect(await rt.printReviews.interrupted('first')).toEqual([]);
  } finally { print.mockRestore(); act(() => { rt.stop(); other.stop(); }); }
});

it.each(['baskı öncesi', 'baskı sırasında', 'kuyruğa girdikten sonra', 'yazıcı yokken', 'kısmi tahsilattan sonra'])('iki sekmede aynı nakit %s ikinci fişi ve çekmeceyi tetiklemez', async when => {
  const factory = new IDBFactory();
  const initial = { ...ticket, ownerMembershipId: 'staff', paidTotal: 0, pendingTotal: 0 };
  const first = setup(factory, initial);
  const second = setup(factory, initial);
  const cash = () => ({ ...pay, amount: 10000, expectedRemaining: 10000 });
  const dispatched: string[] = [];
  const partial = when === 'kısmi tahsilattan sonra';
  const queued = partial || when === 'kuyruğa girdikten sonra' || when === 'yazıcı yokken';
  let attempted = false;
  // Sekmelerin oturum bilgileri ayrı, kalıcı kasa veritabanı ortak.
  const trySecond = async () => {
    attempted = true;
    const state = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => state.get(key) ?? null,
      setItem: (key: string, value: string) => { state.set(key, value); },
      removeItem: (key: string) => { state.delete(key); },
    });
    try {
      await expect(second.result.current.runPay(cash(), { queue: true, cash: true })).rejects.toMatchObject({
        code: queued ? 'POS_PAY_CHANGED' : 'POS_PAY_REVIEW',
      });
    } finally { vi.unstubAllGlobals(); }
  };
  const print = vi.spyOn(localPrint, 'printLocally').mockImplementation(async (op, _ticket, _staff, _payment, opts) => {
    if (when === 'yazıcı yokken') return { marks: [], error: null, kitchen: [], jobs: 0 };
    if (when === 'baskı öncesi' && !attempted) await trySecond();
    await opts?.beforePayment?.();
    dispatched.push(op);
    if (when === 'baskı sırasında' && dispatched.length === 1) await trySecond();
    return { marks: ['DRAWER'], error: null, kitchen: [], jobs: 1 };
  });
  try {
    for (const { rt } of [first, second]) {
      await act(async () => { await rt.snapshots.ticket(ticket.id); });
      vi.spyOn(rt, 'offline', 'get').mockReturnValue(true);
      vi.spyOn(rt, 'running', 'get').mockReturnValue(true);
      vi.spyOn(rt, 'submit').mockImplementation(async entry => ({
        stored: await rt.outbox.add(entry), outcome: Promise.resolve({ status: 'queued', entry: undefined }),
      }));
    }
    await act(async () => {
      await first.result.current.runPay({ ...cash(), amount: partial ? 3500 : 10000 }, { queue: true, cash: true });
      if (queued) await trySecond();
    });
    const saved = first.rt.outbox.entries();
    expect(saved).toHaveLength(1);
    expect(attempted).toBe(true);
    expect(print).toHaveBeenCalledOnce();
    expect(dispatched).toEqual(when === 'yazıcı yokken' ? [] : [saved[0].opId]);
    await act(async () => { await second.rt.outbox.reload(); });
    expect(second.rt.outbox.entries()).toMatchObject([{ opId: saved[0].opId, cmd: { type: 'PAY', amount: partial ? 3500 : 10000 } }]);
    expect(second.rt.submit).not.toHaveBeenCalled();
    if (partial) {
      await act(async () => {
        await second.result.current.runPay({ ...cash(), amount: 6500, expectedRemaining: 6500 }, { queue: true, cash: true });
      });
      const rows = second.rt.outbox.entries();
      expect(rows).toMatchObject([{ cmd: { amount: 3500 } }, { cmd: { amount: 6500 } }]);
      expect(dispatched).toEqual(rows.map(row => row.opId));
    }
    expect(await first.rt.printReviews.interrupted('first')).toEqual([]);
  } finally {
    print.mockRestore();
    act(() => { first.rt.stop(); second.rt.stop(); });
  }
});
