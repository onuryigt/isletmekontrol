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
const ticket = {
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
  mount({ getTicket: vi.fn().mockRejectedValue(new ApiError(0, 'Bağlantı yok')), refundPreview: vi.fn().mockResolvedValue(full()), command });
  await screen.findByRole('button', { name: /^İade et ·/ });
  await userEvent.click(screen.getAllByRole('radio')[0]);
  await userEvent.click(screen.getByRole('button', { name: /^İade et ·/ }));
  expect(await screen.findByRole('button', { name: 'İade bekliyor' })).toBeDisabled();
});

it('listedeki hesap eskiyse güncel hesabı okuyup tutarı yeniden sorar', async () => {
  const getTicket = vi.fn().mockResolvedValue({ ...ticket, version: 8 });
  mount({ getTicket, refundPreview: vi.fn().mockResolvedValue(full(8)) });
  expect(await screen.findByRole('button', { name: 'İade et · ₺400,00 (puan dahil)' })).toBeEnabled();
  expect(getTicket).toHaveBeenCalledOnce();
});
