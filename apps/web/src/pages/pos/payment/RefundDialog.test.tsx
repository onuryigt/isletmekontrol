import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { RefundDialog } from './RefundDialog';

const ticket = { number: 12, total: 1500, refundableTotal: 0, lines: [], refunds: [] } as unknown as Ticket;

describe('kısmi iadede servis ücreti', () => {
  const line = (id: string, over: object = {}) => ({ id, name: id, quantity: 2, total: 2000, netTotal: 2000, refundedQuantity: 0, ...over });
  const pick = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name: 'Kalem seç' }));
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`${name} iade adedi.*(artır|ekle)`, 'i') }));
  };
  const show = (over: object) => render(<RefundDialog ticket={{ ...ticket, total: 4400, refundableTotal: 4400, serviceChargeTotal: 400, ...over } as Ticket} reasons={['Hata']} onSubmit={vi.fn()} onClose={() => {}} />);

  it('servis geri verilmiyorsa tek cümleyle söyler; tam iadede söylemez', async () => {
    show({ lines: [line('Çay'), line('Kek')] });
    expect(screen.queryByText('Bu iadede servis ücreti geri verilmez.')).not.toBeInTheDocument();
    await pick('Çay');
    expect(screen.getByText('Bu iadede servis ücreti geri verilmez.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /İade et/ })).toHaveTextContent('₺10,00');
  });

  it('servis payı dönüyorsa tutara eklenir, cümle çıkmaz', async () => {
    show({ refundableService: 400, lines: [line('Çay', { refundable: { quantity: 2, amount: 2000, service: 200 } }), line('Kek', { refundable: { quantity: 2, amount: 2000, service: 200 } })] });
    await pick('Çay');
    expect(screen.getByRole('button', { name: /İade et/ })).toHaveTextContent('₺11,00');
    expect(screen.queryByText('Bu iadede servis ücreti geri verilmez.')).not.toBeInTheDocument();
  });

  it('servis ücreti olmayan adisyonda cümle çıkmaz', async () => {
    show({ total: 4000, refundableTotal: 4000, serviceChargeTotal: 0, lines: [line('Çay'), line('Kek')] });
    await pick('Çay');
    expect(screen.queryByText('Bu iadede servis ücreti geri verilmez.')).not.toBeInTheDocument();
  });
});

describe('iade denemeleri', () => {
  it('bekleyen cihaz iadesinin tutarını gösterir ve tekrar göndermeyi engeller', async () => {
    const submit = vi.fn();
    render(<RefundDialog ticket={{ ...ticket, refundAttempts: [{ id: 'a', seq: 1, amount: 1500, status: 'PENDING' }] }} reasons={['Hata']} onSubmit={submit} onClose={() => {}} />);
    expect(screen.getByText(/iade işlemi bekliyor/)).toHaveTextContent('₺15,00');
    expect(screen.getByText(/Tekrar göndermeyin/)).toHaveTextContent('cihazı kontrol edin');
    expect(screen.queryByText('İade edilecek tutar')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Hata' }));
    expect(screen.getByRole('button', { name: 'İade bekliyor' })).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('reddedilen denemeyi tutarıyla açıklar', () => {
    render(<RefundDialog ticket={{ ...ticket, refundableTotal: 1500, refundAttempts: [{ id: 'a', seq: 1, amount: 1500, status: 'FAILED' }] }} reasons={[]} onSubmit={vi.fn()} onClose={() => {}} />);
    expect(screen.getByText(/iade cihaz tarafından reddedildi/)).toHaveTextContent('₺15,00');
    expect(screen.getByRole('button', { name: /İade et/ })).toBeEnabled();
  });
});
