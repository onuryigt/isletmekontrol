import { act, waitFor, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import type { PosApi } from '../posApi';
import { PendingPayments } from './PendingPayments';
const refund = {
  id: 'iade-37', ticketId: 'adisyon-27', ticketNumber: 27, amount: 3500, byName: 'Kasiyer',
  createdAt: '2026-12-17T12:00:00Z',
  payments: [
    { name: 'Kart', paymentId: 'a', amount: 1000, deviceState: 'APPROVED' },
    { name: 'Kart', paymentId: 'b', amount: 2500, deviceState: 'SENT', failureCode: 'TIMEOUT' },
  ],
};

const row = { id: 'p', ticketId: 't', amount: 1500, ticketNumber: 46 };
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>(done => { resolve = done; });
  return { promise, resolve };
}

it('eski açılışın geciken listesi yeni ödeme ve iadelerin yerini alamaz', async () => {
  const old = deferred();
  const api = { pendingPayments: vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue({ payments: [row] }) } as unknown as PosApi;
  const view = (open: boolean) => <PendingPayments api={api} open={open} onClose={vi.fn()} />;
  const { rerender } = render(view(true));
  rerender(view(false));
  rerender(view(true));
  await screen.findByText(/#46/);
  await act(async () => old.resolve({ refunds: [refund], payments: [] }));
  expect(screen.queryByText(/iade-37/)).toBeNull();
  expect(screen.getByText(/#46/)).toBeVisible();
});

it('kapatıp tekrar açınca önceki cihaz yanıtını yeni satışta göstermez, işlem sürerken ikinci komutu engeller', async () => {
  const old = deferred();
  const pendingPayments = vi.fn().mockResolvedValueOnce([row]).mockResolvedValue([{ ...row, id: 'q', ticketNumber: 82 }]);
  const api = { pendingPayments, checkPayment: vi.fn(() => old.promise), cancelPayment: vi.fn() } as unknown as PosApi;
  const view = (open: boolean) => <PendingPayments api={api} open={open} onClose={vi.fn()} />;
  const { rerender } = render(view(true));
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  rerender(view(false));
  rerender(view(true));
  await screen.findByText(/#82/);
  expect(screen.getByRole('button', { name: 'İptal et' })).toBeDisabled();
  await act(async () => old.resolve({ ticket: { id: 't', payments: [{ id: 'p', status: 'SUCCESS' }] } }));
  expect(screen.queryByText(/cihazda onaylandı/)).toBeNull();
  expect(await screen.findByRole('button', { name: 'Kontrol et' })).toBeEnabled();
  expect(api.cancelPayment).not.toHaveBeenCalled();
});

it('iptal yanıtı kaybolduğunda güncel durumu sorgular, ikinci iptali engeller', async () => {
  const pendingPayments = vi.fn().mockResolvedValueOnce([row]).mockResolvedValue([{ ...row, status: 'PENDING_DEVICE_VOID' }]);
  const api = { pendingPayments, cancelPayment: vi.fn().mockRejectedValue(new TypeError('Network error')) } as unknown as PosApi;
  render(<PendingPayments api={api} open onClose={vi.fn()} />);
  await userEvent.click(await screen.findByRole('button', { name: 'İptal et' }));
  expect(await screen.findByText(/Cihaz iptali doğrulanmadı/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'İptal et' })).toBeNull();
  expect(api.cancelPayment).toHaveBeenCalledTimes(1);
});

it('başka adisyonun onayını bu ödemenin başarısı olarak göstermez', async () => {
  const api = { pendingPayments: vi.fn().mockResolvedValue([row]),
    checkPayment: vi.fn().mockResolvedValue({ ticket: { id: 'other', payments: [{ id: 'p', status: 'SUCCESS' }] } }) } as unknown as PosApi;
  render(<PendingPayments api={api} open onClose={vi.fn()} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Ödeme sonucu henüz doğrulanmadı.');
});

it('peş peşe yenilemede en son istek geçerlidir, önceki iade beklerken gizlenir', async () => {
  const slow = deferred();
  const pendingPayments = vi.fn().mockResolvedValueOnce({ refunds: [refund] }).mockReturnValueOnce(slow.promise).mockResolvedValueOnce([row]);
  const api = { pendingPayments } as unknown as PosApi;
  render(<PendingPayments api={api} open onClose={vi.fn()} onOpenTicket={vi.fn()} />);
  await screen.findByText(/iade-37/);
  const refresh = screen.getByRole('button', { name: 'Yenile' });
  await userEvent.click(refresh);
  expect(screen.queryByRole('button', { name: 'Adisyonu aç' })).toBeNull();
  await userEvent.click(refresh);
  await screen.findByText(/#46/);
  await act(async () => slow.resolve({ refunds: [refund] }));
  expect(screen.getByText(/#46/)).toBeVisible();
  expect(screen.queryByText(/iade-37/)).toBeNull();
});

it('kasa değiştiğinde eski sorgu yeni kasayı yenilemez ve hatasını taşımaz', async () => {
  const old = deferred();
  const api = { pendingPayments: vi.fn().mockResolvedValue([row]), checkPayment: vi.fn(() => old.promise) } as unknown as PosApi;
  const next = { pendingPayments: vi.fn().mockResolvedValue([]) } as unknown as PosApi;
  const { rerender } = render(<PendingPayments api={api} open onClose={vi.fn()} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  rerender(<PendingPayments api={next} open onClose={vi.fn()} />);
  await screen.findByText(/bekleyen ödeme veya iade yok/);
  await act(async () => old.resolve({ ticket: { id: 't', payments: [{ id: 'p', status: 'FAILED', failureMessage: 'Eski kasa' }] } }));
  expect(screen.queryByText(/Eski kasa/)).toBeNull();
  expect(next.pendingPayments).toHaveBeenCalledTimes(1);
});

it.each([null, {}, { payments: 'bozuk' }, { payments: [null] }, { payments: [{ ...row, amount: null }] }, { payments: [], refunds: [{}] }])('eksik yanıtı boş liste veya geçerli tutar gibi göstermez (%#)', async result => {
  const api = { pendingPayments: vi.fn().mockResolvedValue(result) } as unknown as PosApi;
  render(<PendingPayments api={api} open onClose={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Bekleyen işlemler doğrulanamadı');
  expect(screen.queryByText(/bekleyen ödeme veya iade yok/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'İptal et' })).toBeNull();
});

it.each([
  ['p', 'FAILED', 'Banka reddetti.'],
  ['other', 'SUCCESS', 'Ödeme sonucu henüz doğrulanmadı.'],
])('güncel işlem sonucunu eski adisyon satırıyla karıştırmaz (%s)', async (id, status, message) => {
  const api = { pendingPayments: vi.fn().mockResolvedValue([row]), checkPayment: vi.fn().mockResolvedValue({
    ticket: { id: 't', payments: [{ id: 'p', status: 'SUCCESS' }] },
    payment: { id, status, failureMessage: 'Banka reddetti.' },
  }) } as unknown as PosApi;
  render(<PendingPayments api={api} open onClose={vi.fn()} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
});

it('kontrol süresi dolunca listeyi yeniler, bankayı kendiliğinden sorgulamaz', async () => {
  const pendingPayments = vi.fn().mockResolvedValueOnce([{ ...row, canCheck: false, checkAfter: new Date(Date.now() + 450).toISOString() }])
    .mockResolvedValue([{ ...row, canCheck: true }]);
  const api = { pendingPayments, checkPayment: vi.fn() } as unknown as PosApi;
  render(<PendingPayments api={api} open onClose={vi.fn()} />);
  expect(await screen.findByRole('button', { name: 'Kontrol et' })).toBeDisabled();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Kontrol et' })).toBeEnabled());
  expect(api.checkPayment).not.toHaveBeenCalled();
});

it('ödeme izni olmayan kasada bekleyen adisyon görüntülenir ama tahsilata müdahale edilemez', async () => {
  const api = { pendingPayments: vi.fn().mockResolvedValue([{ ...row, canClose: true }]) } as unknown as PosApi;
  render(<PendingPayments api={api} open onClose={vi.fn()} onOpenTicket={vi.fn()} canOperate={false} />);
  expect(await screen.findByRole('button', { name: 'Adisyonu aç' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'İptal et' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Kontrol et' })).toBeNull();
});
