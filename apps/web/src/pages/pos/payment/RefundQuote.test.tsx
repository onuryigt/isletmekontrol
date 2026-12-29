import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { Ticket } from '../../../lib/pos';
import type { PosApi } from '../posApi';
import { ClosedTicketAction } from './usePayments';
import { RefundDialog } from './RefundDialog';
import { readQuote } from './useRefundQuote';

const ticket = { currency: 'TRY',
  id: 't', version: 7, number: 1, total: 48200, refundableTotal: 46200,
  lines: [
    { id: 'a', name: 'Pide', quantity: 2, total: 42000, refundable: { quantity: 2, amount: 42000, service: 4200 } },
    { id: 'b', name: 'Su', quantity: 1, total: 2000, refundable: { quantity: 1, amount: 0, service: 0 } },
  ],
  payments: [
    { id: 'c', kind: 'CARD', status: 'SUCCESS', amount: 26200, cardLast4: '1234' },
    { id: 'n', kind: 'CASH', status: 'SUCCESS', amount: 20000 },
  ],
} as unknown as Ticket;

const quote = (quantity = 2, kind = 'FULL') => ({
  version: 7, kind, amount: 23100 * quantity, service: 2100 * quantity,
  lines: [{ lineId: 'a', amount: 21000 * quantity, service: 2100 * quantity, quantity }],
  payments: [{ paymentId: 'n', kind: 'CASH', amount: 20000 }, { paymentId: 'c', kind: 'CARD', amount: 23100 * quantity - 20000 }],
});

const button = (name: string) => screen.getByRole('button', { name });
const props = { ticket, reasons: ['Hata'], onSubmit: vi.fn(), onClose: vi.fn() };

it('servis dahil tutarı, bölünmüş ödemeyi ve kalan tüm ürünleri sunucudan alır', async () => {
  const load = vi.fn().mockResolvedValueOnce(quote()).mockResolvedValueOnce(quote(1, 'PARTIAL')).mockResolvedValueOnce(quote(2, 'PARTIAL'));
  render(<RefundDialog {...props} loadPreview={load} />);
  await screen.findByText('İade et · ₺462,00');
  expect(load).toHaveBeenCalledWith('t', {});
  await userEvent.click(button('Kalem seç'));
  expect(screen.queryByText('Su')).toBeNull();
  await userEvent.click(button('Pide iade adedi artır'));
  expect(load).toHaveBeenLastCalledWith('t', { lines: [{ lineId: 'a', quantity: 1 }] });
  expect(screen.getByRole('region', { name: 'İade dağılımı' })).toHaveTextContent('Nakit₺200,00Kart •••• 1234₺31,00');
  expect(screen.getByText('₺21,00')).toBeVisible();
  expect(button('İade et · ₺231,00')).toBeEnabled();
  await userEvent.click(button('Pide iade adedi artır'));
  await userEvent.click(screen.getByRole('radio', { name: 'Hata' }));
  await userEvent.click(button('İade et · ₺462,00'));
  expect(props.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ lines: [{ lineId: 'a', quantity: 2 }] }), ticket.refundableTotal);
});

it.each(['Adisyon bulunamadı.', 'Not Found', 'Cannot POST /api/pos/tickets/baska/refund-preview'])('404 ile adisyon doğrulanamazsa önceki iade tutarını göstermez: %s', async message => {
  const load = vi.fn().mockRejectedValueOnce(new ApiError(404, message, undefined, { statusCode: 404, message }))
    .mockResolvedValueOnce(quote());
  render(<RefundDialog {...props} loadPreview={load} />);
  await screen.findByText('Tekrar dene');
  expect(button('İade et')).toBeDisabled();
  expect(screen.queryByText('İade et · ₺462,00')).toBeNull();
  await userEvent.click(button('Tekrar dene'));
  expect(await screen.findByText('İade et · ₺462,00')).toBeEnabled();
});

it.each(['/api', ''])('geç yanıtı atar, sürüm değişince tekrar sorar ve yalnız önizleme yolu yoksa eski hesaba döner (%s)', async prefix => {
  let finish!: (v: unknown) => void;
  const load = vi.fn().mockReturnValueOnce(new Promise(r => { finish = r; })).mockRejectedValueOnce(new ApiError(500, 'Hata')).mockRejectedValueOnce(new ApiError(404, 'Cannot POST ' + prefix + '/pos/tickets/t/refund-preview'));
  const view = render(<RefundDialog {...props} loadPreview={load} />);
  expect(button('Hesaplanıyor…')).toBeDisabled();
  view.rerender(<RefundDialog {...props} ticket={{ ...ticket, version: 8 }} loadPreview={load} />);
  await screen.findByText('Tekrar dene');
  await act(async () => finish(quote()));
  expect(button('İade et')).toBeDisabled();
  await userEvent.click(button('Tekrar dene'));
  expect(button('İade et · ₺462,00')).toBeEnabled();
  expect(load).toHaveBeenCalledTimes(3);
});

it.each([{ version: 6 }, { service: 10 }, { payments: [] }, { payments: [{ paymentId: 'x', kind: 'CARD', amount: 46200 }] }])('uyuşmayan önizlemeyi reddeder %j', bad => {
  expect(() => readQuote({ ...quote(), ...bad }, ticket)).toThrow();
});

it('önceki önizlemenin bekleyen hesap okuması yeni kısmi iadeyi geri almaz', async () => {
  let release!: (value: Ticket) => void;
  const first = new Promise<Ticket>(resolve => { release = resolve; });
  const getTicket = vi.fn().mockReturnValueOnce(first).mockResolvedValue({ ...ticket, version: 9 });
  const refundPreview = vi.fn().mockResolvedValueOnce({ ...quote(), version: 8 })
    .mockResolvedValue({ ...quote(1, 'PARTIAL'), version: 9 });
  const api = { getTicket, refundPreview } as unknown as PosApi;
  render(<ClosedTicketAction action={{ kind: 'refund', ticket }} api={api} ops={null}
    can={{ refund: true, reopen: false }} onClose={vi.fn()} onReopened={vi.fn()} notify={vi.fn()} />);
  await waitFor(() => expect(getTicket).toHaveBeenCalledTimes(1));
  await userEvent.click(button('Kalem seç'));
  await userEvent.click(button('Pide iade adedi artır'));
  await screen.findByRole('button', { name: 'İade et · ₺231,00' });
  expect(getTicket).toHaveBeenCalledTimes(2);
  const requests = refundPreview.mock.calls.length;
  await act(async () => {
    release({ ...ticket, version: 8 });
    await first;
  });
  expect(button('İade et · ₺231,00')).toBeEnabled();
  expect(refundPreview).toHaveBeenCalledTimes(requests);
  expect(getTicket).toHaveBeenCalledTimes(2);
});

it('daha eski hesapla tekrar önizleme başlatmaz', async () => {
  const getTicket = vi.fn().mockResolvedValue({ ...ticket, version: 6 });
  const refundPreview = vi.fn().mockResolvedValue({ ...quote(), version: 6 });
  const api = { getTicket, refundPreview } as unknown as PosApi;
  render(<ClosedTicketAction action={{ kind: 'refund', ticket }} api={api} ops={null}
    can={{ refund: true, reopen: false }} onClose={vi.fn()} onReopened={vi.fn()} notify={vi.fn()} />);
  await screen.findByText('Tekrar dene');
  expect(button('İade et')).toBeDisabled();
  expect(refundPreview).toHaveBeenCalledTimes(1);
  expect(getTicket).toHaveBeenCalledTimes(1);
});

it('tartılı iadede birim azaltınca önizlemeye yalnız kalan gramı yollar, sıfırın altına inmez', async () => {
  const load = vi.fn().mockRejectedValue(new ApiError(503, 'Kesinti'));
  const food = { ...ticket.lines[0], quantity: 1.1, refundable: { quantity: 1.1, amount: 42000, service: 4200 } };
  render(<RefundDialog {...props} ticket={{ ...ticket, lines: [food] }} loadPreview={load} />);
  await userEvent.click(button('Kalem seç'));
  const add = button('Pide iade adedi artır');
  const remove = button('Pide iade adedi azalt');
  await userEvent.click(add);
  await userEvent.click(add);
  expect(load).toHaveBeenLastCalledWith('t', { lines: [{ lineId: 'a', quantity: 1.1 }] });
  await userEvent.click(remove);
  expect(load).toHaveBeenLastCalledWith('t', { lines: [{ lineId: 'a', quantity: 0.1 }] });
  const calls = load.mock.calls.length;
  await userEvent.click(remove);
  expect(screen.getByRole('status', { name: 'Pide iade adedi: 0' })).toBeVisible();
  expect(remove).toBeDisabled();
  expect(load).toHaveBeenCalledTimes(calls);
  expect(screen.getByRole('button', { name: /İade et/ })).toBeDisabled();
});

it('önceki iadeden kalan 100 gramı sunucunun tutarıyla onaylar', async () => {
  const food = { id: 'a', name: 'Pide', quantity: 1.1, refundedQuantity: 1, total: 11000 } as Ticket['lines'][number];
  const load = vi.fn().mockImplementation(async (_id: string, body: { lines?: unknown }) => ({
    version: 7, kind: body.lines ? 'PARTIAL' : 'FULL', amount: 1000, service: 0,
    lines: [{ lineId: 'a', quantity: 0.1, amount: 1000, service: 0 }],
    payments: [{ paymentId: 'n', kind: 'CASH', amount: 1000 }],
  }));
  const submit = vi.fn();
  render(<RefundDialog {...props} ticket={{ ...ticket, total: 11000, refundableTotal: 1000, refundedTotal: 10000, lines: [food] }}
    loadPreview={load} onSubmit={submit} />);
  await userEvent.click(button('Kalem seç'));
  await userEvent.click(button('Pide iade adedi artır'));
  expect(button('Pide iade adedi artır')).toBeDisabled();
  await userEvent.click(screen.getByRole('radio', { name: 'Hata' }));
  await userEvent.click(button('İade et · ₺10,00'));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ lines: [{ lineId: 'a', quantity: 0.1 }] }), 1000);
});
