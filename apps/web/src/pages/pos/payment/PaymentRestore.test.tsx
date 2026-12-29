import { ApiError } from '../../../api/client';
import { CommandQueue } from '../commandQueue';
import { useLayoutEffect } from 'react';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { type PaymentDeps, usePayments } from './usePayments';

function Sale({ deps, inspect }: { deps: PaymentDeps; inspect?: () => void }) {
  useLayoutEffect(() => { inspect?.(); }, [deps, inspect]);
  const payments = usePayments(deps);
  return <><button onClick={payments.openScreen}>Ödeme</button>{payments.layer}</>;
}

const before = {
  id: 'ticket', version: 5, status: 'OPEN', total: 5000, paidTotal: 0, remaining: 5000,
  lines: [{ id: 'l', name: 'Kahve', quantity: 1, total: 5000 }],
  payments: [{ id: 'p', paymentMethodId: 'cash', kind: 'CASH', name: 'Nakit', amount: 1000, status: 'VOIDED', tip: 100, source: 'MANUAL', createdAt: '2026-12-20T08:00:00Z' }],
} as unknown as Ticket;
const next: Ticket = { ...before, version: 6, paidTotal: 1000, remaining: 4000, payments: [{ ...before.payments[0], status: 'SUCCESS' }] };
const access = { takePayment: true, paymentVoid: true };
function start(ticket = before, flags = access) {
  const run = vi.fn().mockResolvedValue(next);
  const notify = vi.fn(), onPaid = vi.fn(), onRestored = vi.fn();
  const deps = {
    api: {}, methods: [{ id: 'cash', kind: 'CASH', name: 'Nakit' }],
    cashierId: 'a', ops: { can: flags }, staff: [], server: ticket, settings: {}, online: true, busy: false,
    readOnly: false, payAllowed: true, isDraft: () => false, run, adopt: vi.fn(), notify, onFatal: () => false, onPaid, onRestored,
  } as unknown as PaymentDeps;
  const { rerender } = render(<Sale deps={deps} />);
  fireEvent.click(screen.getByText('Ödeme'));
  return { run, notify, onPaid, onRestored, update: (patch: Partial<PaymentDeps>) => rerender(<Sale deps={{ ...deps, ...patch }} />) };
}
const action = () => screen.queryByRole('button', { name: /ödemesini geri al/ });
const confirm = () => screen.getByText('Kaydı geri al');

it('çift basışta tek geri alma gönderir, kalan hesap açık kalır', async () => {
  const { run, notify, onPaid, onRestored } = start();
  fireEvent.click(action()!);
  const button = confirm();
  await act(async () => { fireEvent.click(button); fireEvent.click(button); });
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith({ type: 'PAYMENT_RESTORE', paymentId: 'p' });
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'success' }));
  expect(onPaid).not.toHaveBeenCalled();
  expect(onRestored).not.toHaveBeenCalled();
});
it('kapanışı yeni ödeme gibi işletmez', async () => {
  const { run, onRestored, onPaid } = start({ ...before, total: 1000, remaining: 1000 });
  run.mockResolvedValue({ ...next, status: 'PAID', total: 1000, remaining: 0 });
  fireEvent.click(action()!); fireEvent.click(confirm());
  await waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
  expect(onPaid).not.toHaveBeenCalled();
});
it.each([{ takePayment: false, paymentVoid: true }, { takePayment: true, paymentVoid: false }])('tek yetkiyle görünmez %o', flags => {
  start(before, flags); expect(action()).toBeNull();
});
it.each([{ source: 'QR' }, { source: 'TERMINAL' }, { refundedAmount: 10 }, { kind: 'LOYALTY' }, { amount: 5001 }])('geri alınamayan ödeme %o', patch => {
  start({ ...before, payments: [{ ...before.payments[0], ...patch }] } as Ticket);
  expect(action()).toBeNull();
});
it.each([{ cashierId: 'b' }, { online: false }, { server: { ...before, version: 6 } }, { ops: null }, { readOnly: true }])('eski onayı düşürür %o', patch => {
  const { run, update } = start();
  fireEvent.click(action()!);
  update(patch); update({});
  expect(screen.queryByText('Kaydı geri al')).toBeNull();
  expect(run).not.toHaveBeenCalled();
});
it('farklı ödeme dönerse başarılı göstermez', async () => {
  const { run, notify } = start();
  run.mockResolvedValue({ ...next, payments: [{ ...next.payments[0], id: 'wrong' }] });
  fireEvent.click(action()!); fireEvent.click(confirm());
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning' })));
  expect(notify).not.toHaveBeenCalledWith(expect.objectContaining({ severity: 'success' }));
});

it('yanıt kaybında aynı numarayı kullanır ve kasiyer değişirse tekrar göndermez', async () => {
  for (const changed of [true, false]) {
    let active = true;
    const send = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValue({ ticket: next, duplicate: true });
    const queue = new CommandQueue(before, { open: vi.fn(), send, sleep: async () => { active = !changed; } });
    const result = queue.run({ type: 'PAYMENT_RESTORE', paymentId: 'p' }, 'op', () => {
      if (!active) throw new Error('Kasiyer değişti');
    });
    if (changed) await expect(result).rejects.toThrow('Kasiyer değişti');
    else await expect(result).resolves.toEqual(next);
    expect(send).toHaveBeenCalledTimes(changed ? 1 : 2);
    for (const [, body] of send.mock.calls) expect(body.clientOpId).toBe('op');
  }
});
it('yanlış tutarı adisyona işlemez ve olmayan hesap açmaz', async () => {
  const open = vi.fn(), onTicket = vi.fn();
  const send = vi.fn().mockResolvedValue({ ticket: { ...next, paidTotal: 3000 }, duplicate: false });
  for (const initial of [before, null]) {
    const queue = new CommandQueue(initial, { open, send, onTicket });
    await expect(queue.run({ type: 'PAYMENT_RESTORE', paymentId: 'p' })).rejects.toThrow();
    expect(queue.ticket).toBe(initial);
  }
  expect(open).not.toHaveBeenCalled();
  expect(onTicket).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([false, true])('geç gelen geri alma yanıtı yeni adisyon sürümünü ezmez (çatışma %s)', async conflict => {
  const latest = { ...before, version: 7, total: 7000, remaining: 7000 };
  const onTicket = vi.fn(), onResult = vi.fn();
  const send = vi.fn(async () => {
    queue.adopt(latest);
    if (conflict) throw new ApiError(409, 'Değişti', 'TICKET_VERSION', { ticket: next });
    return { ticket: next, duplicate: false };
  });
  const queue = new CommandQueue(before, { open: vi.fn(), send, onTicket, onResult });
  const result = queue.run({ type: 'PAYMENT_RESTORE', paymentId: 'p' }, 'restore');
  await expect(result).rejects.toThrow();
  expect(queue.ticket).toBe(latest);
  expect(onTicket).toHaveBeenCalledTimes(1);
  expect(onResult).not.toHaveBeenCalled();
});

it('geri alma düğmesi ve onayı ana para biriminde, alınan döviz kendi biriminde gösterilir', () => {
  const { update } = start({ ...before, payments: [{ ...before.payments[0], foreign: { code: 'EUR', amount: 1000, rate: 1.25 }, tendered: 1250, change: 150 }] });
  update({ currency: 'USD' });
  expect(action()).toHaveAccessibleName(/\$10,00/);
  fireEvent.click(action()!);
  const dialog = screen.getByRole('dialog', { name: 'Silinen ödemeyi geri al' });
  expect(dialog).toHaveTextContent('$10,00');
  expect(dialog).toHaveTextContent('$1,00');
  expect(dialog).toHaveTextContent('€10,00');
  expect(dialog).toHaveTextContent('$1,50');
  expect(dialog).not.toHaveTextContent('₺');
});

it('işletme para birimi değişince eski geri alma onayı kapanır', () => {
  const { update, run } = start();
  update({ currency: 'USD' });
  fireEvent.click(action()!);
  update({ currency: 'TRY' });
  expect(screen.queryByText('Kaydı geri al')).toBeNull();
  expect(run).not.toHaveBeenCalled();
});

const euro = { code: 'EUR', amount: 1000, rate: 1.25 };
const euroCash = { foreign: euro, tendered: 1250, change: 150 };
it.each([
  { foreign: { ...euro, amount: 1001 } },
  { foreign: { ...euro, rate: 1.26 } },
  { foreign: { ...euro, code: 'GBP' } },
  { foreign: null },
  { tendered: 1251 },
  { change: 149 },
])('geri alınan nakit ayrıntısı farklıysa başarı göstermez %#', async patch => {
  const { run, notify } = start({ ...before, payments: [{ ...before.payments[0], ...euroCash }] });
  run.mockResolvedValue({ ...next, payments: [{ ...next.payments[0], ...euroCash, ...patch }] });
  fireEvent.click(action()!); fireEvent.click(confirm());
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning' })));
  expect(run).toHaveBeenCalledTimes(1);
});

it('aynı döviz ve para üstü ile geri alınan ödemeyi doğrular', async () => {
  const { run, notify } = start({ ...before, payments: [{ ...before.payments[0], ...euroCash }] });
  run.mockResolvedValue({ ...next, payments: [{ ...next.payments[0], ...euroCash }] });
  fireEvent.click(action()!); fireEvent.click(confirm());
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'success' })));
  expect(run).toHaveBeenCalledExactlyOnceWith({ type: 'PAYMENT_RESTORE', paymentId: 'p' });
});
