import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import type { PayButton } from '../../../lib/posFloor';
import { CommandQueue } from '../commandQueue';
import { payButtonRun, validSequence } from './payButtonRun';

const ticket = { id: 'table', version: 1, status: 'OPEN', total: 5000, paidTotal: 1000,
  payments: [{ id: 'old', amount: 1000 }] } as Ticket;
const button: PayButton = { name: 'Öğle', steps: [
  { type: 'DISCOUNT', discountId: 'meal' }, { type: 'SERVICE_CHARGE', action: 'REMOVE' },
  { type: 'CONFIRM', text: 'Onay?' }, { type: 'PAY', paymentMethodId: 'cash' },
  { type: 'PRINT' }, { type: 'DRAWER' }, { type: 'GO', to: 'TABLES' },
] };
const success = { id: 'new', amount: 4000, paymentMethodId: 'cash', status: 'SUCCESS' } as const;
const paid = { ...ticket, version: 4, status: 'PAID', paidTotal: 5000, payments: [...ticket.payments, success] } as Ticket;
function actions() {
  return {
    current: vi.fn(() => true), before: vi.fn(async () => ticket),
    pay: vi.fn(async () => ({ ticket: paid, paymentId: 'new', queued: false })),
    after: vi.fn(async () => true),
  };
}

it('yanıt kaybında komut kuyruğu yalnız aynı ödemeyi yineler, ikinci tıklama yeni ödeme yaratmaz', async () => {
  const send = vi.fn().mockRejectedValueOnce(new TypeError('kesinti')).mockResolvedValue({ ticket: paid, duplicate: true });
  const queue = new CommandQueue(ticket, { open: vi.fn(), send, retryDelays: [0] });
  const a = actions();
  a.pay.mockImplementation(async () => ({
    ticket: await queue.run({ type: 'PAY', paymentMethodId: 'cash', amount: 4000 }, 'same-op'),
    paymentId: 'new', queued: false,
  }));
  const run = payButtonRun(button, ticket, a);
  expect(await Promise.all([run(), run()])).toEqual(['done', 'already-started']);
  expect(a.before).toHaveBeenCalledTimes(3);
  expect(a.pay).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  expect(send.mock.calls[1][1]).toMatchObject({ clientOpId: 'same-op', amount: 4000, version: 1 });
  expect(a.after.mock.calls).toEqual(button.steps.slice(4).map(step => [step, 'table', 'new']));
});

it.each([
  { queued: true }, { paymentId: '' }, { paymentId: 'old' }, { ticket: { ...paid, id: 'other' } },
  { ticket: { ...paid, version: 1 } }, { ticket: { ...paid, paidTotal: 4900 } },
  ...[{ amount: 3999 }, { paymentMethodId: 'card' }, { status: 'PENDING' }, { status: 'VOIDED' }]
    .map(p => ({ ticket: { ...paid, payments: [{ ...success, ...p }] } })),
])('ödeme doğrulanmadan fiş, çekmece ve yönlendirme yok (%#)', async patch => {
  const a = actions();
  a.pay.mockResolvedValue({ ticket: paid, paymentId: 'new', queued: false, ...patch } as Awaited<ReturnType<typeof a.pay>>);
  expect(await payButtonRun(button, ticket, a)()).toBe('unverified');
  expect(a.after).not.toHaveBeenCalled();
});

it('fiş yanıtı kaybolunca çekmece açılmaz ve aynı onay tekrar kullanılamaz', async () => {
  const a = actions();
  a.after.mockRejectedValueOnce(new TypeError('fiş'));
  const run = payButtonRun(button, ticket, a);
  await expect(run()).rejects.toThrow('fiş');
  expect(await run()).toBe('already-started');
  expect(a.after).toHaveBeenCalledTimes(1);
  expect(a.pay).toHaveBeenCalledTimes(1);
});

it('işlem sürerken kasiyer değişirse devam edilmez', async () => {
  const a = actions();
  a.current.mockReturnValueOnce(true).mockReturnValue(false);
  expect(await payButtonRun(button, ticket, a)()).toBe('changed');
  expect(a.pay).not.toHaveBeenCalled();
});

it('eksik, tekrarlı veya yanlış sıralı adım ilk indirimden önce durur', () => {
  const [discount, , , pay, print, , go] = button.steps;
  for (const steps of [[discount], [discount, pay, pay], [pay, discount], [print, pay], [pay, go, print]]) {
    expect(validSequence(steps)).toBe(false);
  }
});

it.each([{ pendingTotal: 500 }, { remaining: 1000 }, { payments: [{ ...success, status: 'PENDING' as const }] }])(
  'bekleyen veya tutarsız bakiyede ilk indirim bile uygulanmaz (%#)', async patch => {
    const a = actions();
    expect(await payButtonRun(button, { ...ticket, ...patch } as Ticket, a)()).toBe('invalid');
    expect(a.before).not.toHaveBeenCalled();
    expect(a.pay).not.toHaveBeenCalled();
  },
);
