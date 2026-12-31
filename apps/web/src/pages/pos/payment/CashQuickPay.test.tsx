import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PaymentDialog } from '../PaymentDialog';
import type { Method } from './paymentModel';
import { paySettings } from './paymentModel';
import type { Ticket } from '../../../lib/pos';
import { usePayments, type PaymentDeps } from './usePayments';

afterEach(() => localStorage.clear());

const cash = { id: 'cash', kind: 'CASH', name: 'Nakit' } as Method;
type Props = Partial<Parameters<typeof PaymentDialog>[0]>;
function open(props: Props = {}, method: Method = cash) {
  const onConfirm = vi.fn().mockResolvedValue(undefined);
  render(<PaymentDialog quickCash step={{ method, amount: 6500, mode: 'FULL', remaining: 6500, tip: 0 }} onClose={vi.fn()} onConfirm={onConfirm} {...props} />);
  return onConfirm;
}
const banknote = (name = '₺100,00 alındı') => screen.getByRole('button', { name });

it('hazır tutara dokununca ödeme, alınan tutarla bir kez alınır', async () => {
  let done!: () => void;
  const onConfirm = vi.fn(() => new Promise<void>(resolve => { done = resolve; }));
  open({ onConfirm });
  act(() => { banknote().click(); banknote().click(); });
  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ amount: 6500, tendered: 10000, mode: 'FULL', tip: 0 }));
  fireEvent.click(banknote('₺200,00 alındı'));
  await act(async () => { done(); });
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('tam tutar da tek dokunuştur', async () => {
  const onConfirm = open();
  fireEvent.click(banknote('Tam tutar ₺65,00'));
  await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ tendered: 6500 })));
});

it('ayar kapalıyken hazır tutar yalnız alanı doldurur', async () => {
  const onConfirm = open({ quickCash: false });
  fireEvent.click(banknote());
  await act(async () => undefined);
  expect(screen.getByLabelText('Alınan nakit', { selector: 'input' })).toHaveValue('100');
  expect(onConfirm).not.toHaveBeenCalled();
});

it.each<[string, Props, Method]>([
  ['zorunlu not boşken', {}, { ...cash, noteMode: 'REQUIRED' } as Method],
  ['nakit sınırı aşılınca', { cashRoom: { mode: 'BLOCK', limit: 1000, remaining: 1000 } as Props['cashRoom'] }, cash],
  ['sınır onayı beklerken', { cashRoom: { mode: 'WARN', limit: 1000, remaining: 1000 } as Props['cashRoom'] }, cash],
  ['adisyon değiştiyse', { warning: 'Adisyon değişti' }, cash],
  ['hesap eşitlenirken', { checking: true }, cash],
])('%s ödeme alınmaz ve engel kalkınca kendiliğinden başlamaz', async (_, props, method) => {
  const onConfirm = open(props, method);
  const button = screen.queryByRole('button', { name: '₺100,00 alındı' });
  if (button) fireEvent.click(button);
  await act(async () => undefined);
  expect(onConfirm).not.toHaveBeenCalled();
});

it('engel kalkınca eski dokunuş ödemeyi başlatmaz', async () => {
  const onConfirm = vi.fn().mockResolvedValue(undefined);
  const props = { quickCash: true, step: { method: cash, amount: 6500, mode: 'FULL' as const, remaining: 6500, tip: 0 }, onClose: vi.fn(), onConfirm };
  const { rerender } = render(<PaymentDialog {...props} checking />);
  fireEvent.click(banknote());
  rerender(<PaymentDialog {...props} />);
  await act(async () => undefined);
  expect(onConfirm).not.toHaveBeenCalled();
});

it('eski sunucuda ayar kapalıdır', () => {
  expect(paySettings({}).cashQuickPay).toBe(false);
  expect(paySettings({ cashQuickPay: true }).cashQuickPay).toBe(true);
});

/** Satış ekranındaki "Nakit" düğmesi. */
function Sale({ deps }: { deps: PaymentDeps }) {
  const p = usePayments(deps);
  return <><button onClick={() => p.quick(cash)}>Nakit</button>{p.layer}</>;
}
it.each([true, false])('hesap açık kalsa da verilecek para üstü ekranda kalır (kalan %s)', async partly => {
  const ticket = { id: 'a', version: 5, status: 'OPEN', total: 6500, paidTotal: 0, lines: [{ id: 'l', name: 'Pide', quantity: 1, total: 6500 }], payments: [] } as unknown as Ticket;
  const runPay = vi.fn().mockResolvedValue({ ticket: { ...ticket, version: 6, total: partly ? 9000 : 6500, paidTotal: 6500, remaining: partly ? 2500 : 0,
    payments: [{ id: 'p', kind: 'CASH', paymentMethodId: 'cash', amount: 6500, tendered: 10000, change: 3500, status: 'SUCCESS' }] }, paymentId: 'p', queued: false });
  const deps = { api: { drawer: { get: vi.fn().mockResolvedValue({ open: true }) } }, cashierId: 'm1', methods: [cash], ops: null, staff: { name: 'K' }, server: ticket,
    settings: { cashQuickPay: true }, online: true, busy: false, readOnly: false, payAllowed: true, isDraft: () => false, run: vi.fn(), runPay, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  render(<Sale deps={deps} />);
  fireEvent.click(screen.getByText('Nakit'));
  fireEvent.click(await screen.findByRole('button', { name: '₺100,00 alındı' }));
  await waitFor(() => expect(runPay).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ sticky: true, text: expect.stringContaining('Para üstü ₺35,00') })));
});

it('ödeme kuyruğa yazıldığında ve hesap açık kaldığında para üstü bildirimde yazar', async () => {
  const ticket = { id: 'a', version: 5, status: 'OPEN', total: 9000, paidTotal: 0, lines: [{ id: 'l', name: 'Pide', quantity: 1, total: 9000 }], payments: [] } as unknown as Ticket;
  const runPay = vi.fn().mockResolvedValue({ ticket: { ...ticket, version: 6, paidTotal: 9000, remaining: 0 }, queued: true });
  const deps = { api: { drawer: { get: vi.fn().mockResolvedValue({ open: true }) } }, cashierId: 'm1', methods: [{ ...cash, offline: true }], ops: null, staff: { name: 'K' }, server: ticket, view: ticket,
    queue: { active: true, allowCash: true }, settings: { cashQuickPay: true }, online: false, busy: false, readOnly: false, payAllowed: true, isDraft: () => false, run: vi.fn(), runPay, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  render(<Sale deps={deps} />);
  fireEvent.click(screen.getByText('Nakit'));
  fireEvent.click(await screen.findByRole('button', { name: '₺100,00 alındı' }));
  await waitFor(() => expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'success', sticky: true, text: expect.stringContaining('Para üstü ₺10,00') })));
});
