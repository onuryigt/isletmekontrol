import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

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

describe('bekleyen terminal işlemleri', () => {
  it('kısmen onaylanan iadeyi ve mutabakat bilgisini yeni cihaz işlemi sunmadan gösterir', async () => {
    const openTicket = vi.fn();
    const api = { pendingPayments: vi.fn().mockResolvedValue({ payments: [], refunds: [refund] }) } as unknown as PosApi;
    render(<PendingPayments api={api} open onClose={vi.fn()} onOpenTicket={openTicket} />);
    expect(await screen.findByRole('heading', { name: 'Bekleyen iadeler' })).toBeInTheDocument();
    expect(screen.getByText(/Cihaz onayladı/)).toBeInTheDocument();
    expect(screen.getByText(/TIMEOUT/)).toBeInTheDocument();
    expect(screen.getByText(/iade-37/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'İptal et' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Adisyonu aç' }));
    expect(openTicket).toHaveBeenCalledWith('adisyon-27');
  });

  it('bekleyen cihaz iptalinde yeniden iptal veya çekim sorgusu sunmaz', async () => {
    const api = { pendingPayments: vi.fn().mockResolvedValue({
      payments: [{ id: 'p', ticketId: 't', amount: 1500, status: 'PENDING_DEVICE_VOID' }],
    }) } as unknown as PosApi;
    render(<PendingPayments api={api} open onClose={vi.fn()} />);
    expect(await screen.findByText(/Cihaz iptali doğrulanmadı/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'İptal et' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kontrol et' })).not.toBeInTheDocument();
  });
});
