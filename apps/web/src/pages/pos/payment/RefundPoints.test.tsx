import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { Ticket } from '../../../lib/pos';
import type { PosApi } from '../posApi';
import { translate } from '../terminalWords';
import { RefundDialog } from './RefundDialog';
import { ClosedTicketAction } from './usePayments';

afterEach(() => { cleanup(); localStorage.clear(); });

/** 300 + 100'lük hesap: 120 puan + 280 nakit. */
const ticket = { currency: 'TRY',
  id: 't', version: 7, number: 4, status: 'PAID', total: 40000, refundableTotal: 40000, refundedTotal: 0, refunds: [], refundAttempts: [],
  lines: [
    { id: 'k', name: 'Kebap', quantity: 1, total: 30000, refundable: { quantity: 1, amount: 30000, service: 0 } },
    { id: 'd', name: 'Tatlı', quantity: 1, total: 10000, refundable: { quantity: 1, amount: 10000, service: 0 } },
  ],
  payments: [
    { id: 'l', kind: 'LOYALTY', name: 'Sadakat', status: 'SUCCESS', amount: 12000 },
    { id: 'n', kind: 'CASH', name: 'Nakit', status: 'SUCCESS', amount: 28000 },
  ],
} as unknown as Ticket;
const quote = (kind: string, lines: [string, number][], points: number, cash: number, version = 7) => ({
  version, kind, amount: points + cash, service: 0, lines: lines.map(([lineId, amount]) => ({ lineId, amount, service: 0, quantity: 1 })),
  payments: [...(cash ? [{ paymentId: 'n', kind: 'CASH', amount: cash }] : []), ...(points ? [{ paymentId: 'l', kind: 'LOYALTY', amount: points }] : [])],
});
const full = (version?: number) => quote('FULL', [['k', 30000], ['d', 10000]], 12000, 28000, version);
const sweet = quote('PARTIAL', [['d', 10000]], 3000, 7000);
const split = () => screen.getByRole('region', { name: 'İade dağılımı' });

it('puanlı hesapta toplam puan dahil yazar; verilecek nakit yalnız nakit satırıdır', async () => {
  const load = vi.fn().mockResolvedValueOnce(full()).mockResolvedValueOnce(sweet);
  render(<RefundDialog ticket={ticket} reasons={['Hata']} loadPreview={load} onSubmit={vi.fn()} onClose={vi.fn()} />);
  expect(await screen.findByText('İade edilecek tutar (puan dahil)')).toBeVisible();
  expect(split()).toHaveTextContent('Puan olarak dönecek₺120,00');
  expect(split()).toHaveTextContent('Müşteriye verilecek nakit₺280,00');
  await userEvent.click(screen.getByRole('button', { name: 'Kalem seç' }));
  await userEvent.click(screen.getByRole('button', { name: 'Tatlı iade adedi artır' }));
  expect(await screen.findByRole('button', { name: 'İade et · ₺100,00 (puan dahil)' })).toBeVisible();
  expect(split()).toHaveTextContent('Puan olarak dönecek₺30,00');
  expect(split()).toHaveTextContent('Müşteriye verilecek nakit₺70,00');
});

it('tamamı puansa verilecek nakit sıfır yazar; puansız hesapta puan sözü geçmez', async () => {
  const only = { ...ticket, total: 12000, refundableTotal: 12000, payments: [ticket.payments[0]], lines: [{ ...ticket.lines[0], total: 12000 }] } as Ticket;
  const { unmount } = render(<RefundDialog ticket={only} reasons={[]} loadPreview={vi.fn().mockResolvedValue(quote('FULL', [['k', 12000]], 12000, 0))} onSubmit={vi.fn()} onClose={vi.fn()} />);
  await screen.findByText('İade edilecek tutar (puan dahil)');
  expect(split()).toHaveTextContent('Müşteriye verilecek nakit₺0,00');
  unmount();
  const cash = { ...only, payments: [{ ...ticket.payments[1], amount: 12000 }] } as Ticket;
  render(<RefundDialog ticket={cash} reasons={[]} loadPreview={vi.fn().mockResolvedValue(quote('FULL', [['k', 12000]], 0, 12000))} onSubmit={vi.fn()} onClose={vi.fn()} />);
  expect(await screen.findByText('İade edilecek tutar')).toBeVisible();
  expect(split()).toHaveTextContent('Nakit₺120,00');
  expect(screen.queryByText(/puan/i)).toBeNull();
});

it('puan yazıları kasanın bütün dillerinde var', () => {
  for (const [tr, en] of [
    ['İade edilecek tutar', 'Amount to refund'], ['İade edilecek tutar (puan dahil)', 'Amount to refund (points included)'], ['puan dahil', 'points included'],
    ['Puan olarak dönecek', 'Returned as points'], ['Müşteriye verilecek nakit', 'Cash to give the customer'], ['İade dağılımı', 'Refund breakdown'],
  ]) for (const l of ['nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const) expect(translate(l, tr, en), `${l}: ${tr}`).not.toBe(tr);
});

const can = { refund: true, reopen: true };
const mount = (api: Partial<PosApi>, notify = vi.fn()) => {
  render(<ClosedTicketAction action={{ kind: 'refund', ticket }} api={api as PosApi} retryDelays={[]} ops={null} can={can} onClose={vi.fn()} onReopened={vi.fn()} notify={notify} />);
  return notify;
};

it('iade bitince verilecek nakit bildirimde ayrı yazar', async () => {
  const done = { ...ticket, version: 8, refundedTotal: 40000, refunds: [{ id: 'r', seq: 1, amount: 40000, lines: [], payments: full().payments }] } as unknown as Ticket;
  const notify = mount({ getTicket: vi.fn().mockResolvedValue(ticket), refundPreview: vi.fn().mockResolvedValue(full()), command: vi.fn().mockResolvedValue({ ticket: done }) });
  await userEvent.click(await screen.findByRole('button', { name: 'İade et · ₺400,00 (puan dahil)' }));
  await userEvent.click(screen.getAllByRole('radio')[0]);
  await userEvent.click(screen.getByRole('button', { name: /^İade et ·/ }));
  await waitFor(() => expect(notify).toHaveBeenCalledWith({ severity: 'success', text: 'Adisyon #4: iade alındı (₺400,00, puan dahil). Müşteriye verilecek nakit: ₺280,00.' }));
});

it('sonucu bekleyen iadede hesabı yeniden okur, ikinci iadeyi önermez', async () => {
  const waiting = { ...ticket, version: 8, refundAttempts: [{ id: 'a', seq: 1, amount: 40000, status: 'PENDING' as const }] };
  const getTicket = vi.fn().mockResolvedValueOnce(ticket).mockResolvedValue(waiting);
  const command = vi.fn().mockRejectedValue(new ApiError(409, 'Cihaz iadesi henüz tamamlanmadı.', 'POS_REFUND_PENDING'));
  mount({ getTicket, refundPreview: vi.fn().mockResolvedValue(full()), command });
  await screen.findByRole('button', { name: /^İade et ·/ });
  await userEvent.click(screen.getAllByRole('radio')[0]);
  await userEvent.click(screen.getByRole('button', { name: /^İade et ·/ }));
  expect(await screen.findByText(/iade işlemi bekliyor/)).toHaveTextContent('₺400,00');
  expect(screen.getByRole('button', { name: 'İade bekliyor' })).toBeDisabled();
  expect(command).toHaveBeenCalledOnce();
});

it('bekleyen iadede hesap okunamazsa da düğme kapalı kalır', async () => {
  const command = vi.fn().mockRejectedValue(new ApiError(409, 'Cihaz iadesi henüz tamamlanmadı.', 'POS_REFUND_PENDING'));
  mount({ getTicket: vi.fn().mockResolvedValueOnce(ticket).mockRejectedValue(new ApiError(0, 'Bağlantı yok')), refundPreview: vi.fn().mockResolvedValue(full()), command });
  await screen.findByRole('button', { name: /^İade et ·/ });
  await userEvent.click(screen.getAllByRole('radio')[0]);
  await userEvent.click(screen.getByRole('button', { name: /^İade et ·/ }));
  expect(await screen.findByRole('button', { name: 'İade bekliyor' })).toBeDisabled();
  expect(command).toHaveBeenCalledOnce();
});

it('listedeki hesap eskiyse güncel hesabı okuyup tutarı yeniden sorar', async () => {
  const getTicket = vi.fn().mockResolvedValue({ ...ticket, version: 8 });
  mount({ getTicket, refundPreview: vi.fn().mockResolvedValue(full(8)) });
  expect(await screen.findByRole('button', { name: 'İade et · ₺400,00 (puan dahil)' })).toBeEnabled();
  expect(getTicket).toHaveBeenCalledOnce();
});

const other = { ...ticket, version: 8, refundedTotal: 10000, refundableTotal: 30000,
  lines: [ticket.lines[0], { ...ticket.lines[1], refundedQuantity: 1, refundable: { quantity: 0, amount: 0, service: 0 } }],
  payments: [{ ...ticket.payments[0], refundedAmount: 3000 }, { ...ticket.payments[1], refundedAmount: 7000 }] } as unknown as Ticket;

it('onaydan önce başka kasa iade yaptıysa eski tutarla göndermez, yeni tutarı yeniden sorar', async () => {
  const command = vi.fn();
  const refundPreview = vi.fn().mockResolvedValueOnce(full()).mockResolvedValue(quote('FULL', [['k', 30000]], 9000, 21000, 8));
  mount({ getTicket: vi.fn().mockResolvedValue(other), refundPreview, command });
  await screen.findByRole('button', { name: 'İade et · ₺400,00 (puan dahil)' });
  await userEvent.click(screen.getAllByRole('radio')[0]);
  await userEvent.click(screen.getByRole('button', { name: /^İade et ·/ }));
  expect(await screen.findByRole('button', { name: 'İade et · ₺300,00 (puan dahil)' })).toBeEnabled();
  expect(screen.getByText(/Adisyon bu sırada değişti/)).toBeVisible();
  expect(command).not.toHaveBeenCalled();
});

it('seçili kalem başka kasada iade edildiyse seçimden düşer, pencere kilitlenmez', async () => {
  const command = vi.fn();
  const refundPreview = vi.fn().mockImplementation(async (_id, body) => body.lines
    ? body.lines.some((l: { lineId: string }) => l.lineId === 'd') && getTicket.mock.calls.length ? Promise.reject(new ApiError(400, 'olmaz')) : quote('PARTIAL', body.lines.map((l: { lineId: string }) => [l.lineId, l.lineId === 'k' ? 30000 : 10000]), 3000 * (body.lines[0].lineId === 'k' ? 3 : 1), 7000 * (body.lines[0].lineId === 'k' ? 3 : 1), getTicket.mock.calls.length ? 8 : 7)
    : full());
  const getTicket = vi.fn().mockResolvedValue(other);
  mount({ getTicket, refundPreview, command });
  await screen.findByRole('button', { name: /^İade et ·/ });
  await userEvent.click(screen.getByRole('button', { name: 'Kalem seç' }));
  await userEvent.click(screen.getByRole('button', { name: 'Tatlı iade adedi artır' }));
  await screen.findByRole('button', { name: 'İade et · ₺100,00 (puan dahil)' });
  await userEvent.click(screen.getAllByRole('radio')[0]);
  await userEvent.click(screen.getByRole('button', { name: /^İade et ·/ }));
  await screen.findByText(/Adisyon bu sırada değişti/);
  expect(screen.queryByText(/İade tutarı doğrulanamadı/)).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Kebap iade adedi artır' }));
  expect(await screen.findByRole('button', { name: 'İade et · ₺300,00 (puan dahil)' })).toBeEnabled();
  expect(command).not.toHaveBeenCalled();
});

it('bekleyen iadede eski hesap dönerse de düğme kapalı kalır', async () => {
  const command = vi.fn().mockRejectedValue(new ApiError(409, 'Cihaz iadesi henüz tamamlanmadı.', 'POS_REFUND_PENDING'));
  mount({ getTicket: vi.fn().mockResolvedValueOnce(ticket).mockResolvedValue({ ...ticket }), refundPreview: vi.fn().mockResolvedValue(full()), command });
  await screen.findByRole('button', { name: /^İade et ·/ });
  await userEvent.click(screen.getAllByRole('radio')[0]);
  await userEvent.click(screen.getByRole('button', { name: /^İade et ·/ }));
  expect(await screen.findByRole('button', { name: 'İade bekliyor' })).toBeDisabled();
  expect(command).toHaveBeenCalledOnce();
});

it.each([true, false])('yanıtı kaybolan kısmi iade ikinci kez işlenmez (ilk istek işlendi: %s)', async applied => {
  const sale = { ...ticket, lines: [
    { ...ticket.lines[1], quantity: 4, total: 40000, refundable: { quantity: 4, amount: 40000, service: 0 } },
  ] } as Ticket;
  const after = { ...sale, version: 8, refundedTotal: 10000, refundableTotal: 30000, lines: [
    { ...sale.lines[0], refundedQuantity: 1, refundable: { quantity: 3, amount: 30000, service: 0 } },
  ] } as Ticket;
  const command = vi.fn().mockRejectedValueOnce(new ApiError(0, 'Yanıt kayboldu')).mockResolvedValue({ ticket: after });
  const getTicket = vi.fn().mockResolvedValueOnce(sale).mockResolvedValue(applied ? after : sale);
  const api = { getTicket, command } as unknown as PosApi;
  render(<ClosedTicketAction action={{ kind: 'refund', ticket: sale }} api={api} retryDelays={[]} ops={null}
    can={can} onClose={vi.fn()} onReopened={vi.fn()} notify={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Kalem seç' }));
  await userEvent.click(screen.getByRole('button', { name: 'Tatlı iade adedi artır' }));
  await userEvent.click(screen.getAllByRole('radio')[0]);
  const submit = () => screen.getByRole('button', { name: /^İade et · ₺100,00/ });
  await userEvent.click(submit());
  expect(command).toHaveBeenCalledOnce();
  await userEvent.click(submit());
  if (applied) {
    expect(await screen.findByRole('button', { name: 'İade bekliyor' })).toBeDisabled();
    screen.getByRole('button', { name: 'İade bekliyor' }).click();
    expect(command).toHaveBeenCalledOnce();
  } else {
    expect(command).toHaveBeenCalledTimes(2);
    expect(command.mock.calls[1][1]).toEqual(command.mock.calls[0][1]);
  }
});

it.each(['refund', 'reopen'] as const)('aynı kimlikli ödeme varsa kapalı hesapta %s işlemi başlamaz', async kind => {
  const command = vi.fn();
  const refundPreview = vi.fn().mockResolvedValue(full());
  const onClose = vi.fn();
  const repeated = { ...ticket, payments: ticket.payments.map(p => ({ ...p, id: 'n' })) };
  render(<ClosedTicketAction action={{ kind, ticket: repeated }} api={{ command, refundPreview } as unknown as PosApi}
    ops={null} can={can} onClose={onClose} onReopened={vi.fn()} notify={vi.fn()} />);
  expect(screen.getByRole('alert')).toHaveTextContent('adisyonu ve ödemeleri kontrol edin');
  await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(refundPreview).not.toHaveBeenCalled();
  expect(command).not.toHaveBeenCalled();
});
