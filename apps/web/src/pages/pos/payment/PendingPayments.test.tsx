import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { PosApi } from '../posApi';
import { ApiError } from '../../../api/client';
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

  const satir = { id: 'p', ticketId: 't', amount: 1500, ticketNumber: 9 };
  const ciz = (api: object) => render(<PendingPayments api={api as unknown as PosApi} open onClose={vi.fn()} />);

  it.each([
    ['ağ hatası', new TypeError('Failed to fetch')], ['bağlantı yok', new ApiError(0, 'Sunucuya ulaşılamadı.')],
    ['sunucu hatası', new ApiError(502, 'Bad gateway')], ['zaman aşımı', new ApiError(408, 'Timeout')],
  ])('iptal yanıtı kaybolursa sonuç belli değil der ve listeyi yeniler · %s', async (_, hata) => {
    const pendingPayments = vi.fn().mockResolvedValue({ payments: [satir], refunds: [] });
    const cancelPayment = vi.fn().mockRejectedValue(hata);
    ciz({ pendingPayments, cancelPayment });
    await userEvent.click(await screen.findByRole('button', { name: 'İptal et' }));
    const uyari = await screen.findByRole('alert');
    expect(uyari).toHaveTextContent('İptal sonucu belli değil. Listeye bakın.');
    expect(uyari).not.toHaveTextContent(/yeniden deneyin/i);
    expect(cancelPayment).toHaveBeenCalledOnce();
    expect(pendingPayments).toHaveBeenCalledTimes(2);
  });

  it('sunucu iptali açıkça reddederse kendi nedenini gösterir', async () => {
    ciz({ pendingPayments: vi.fn().mockResolvedValue({ payments: [satir], refunds: [] }), cancelPayment: vi.fn().mockRejectedValue(new ApiError(409, 'Ödeme zaten onaylandı.', 'X')) });
    await userEvent.click(await screen.findByRole('button', { name: 'İptal et' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ödeme zaten onaylandı.');
  });

  it.each([['boş nesne', {}], ['ödeme dizisi yok', { refunds: [] }], ['iade dizisi yok', { payments: [] }], ['boş yanıt', null]])('eksik yanıtta "bekleyen yok" demez · %s', async (_, yanit) => {
    ciz({ pendingPayments: vi.fn().mockResolvedValue(yanit) });
    expect(await screen.findByRole('alert')).toHaveTextContent(/okunamadı/);
    expect(screen.queryByText(/bekleyen ödeme veya iade yok/)).toBeNull();
  });

  it('eksik yanıtta gelen kayıtları saklamaz, listenin eksik olduğunu söyler', async () => {
    ciz({ pendingPayments: vi.fn().mockResolvedValue({ payments: [satir] }) });
    expect(await screen.findByRole('button', { name: 'İptal et' })).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent(/okunamadı/);
  });

  it('iki dizi de boşsa bekleyen yok der', async () => {
    ciz({ pendingPayments: vi.fn().mockResolvedValue({ payments: [], refunds: [] }) });
    expect(await screen.findByText(/bekleyen ödeme veya iade yok/)).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
