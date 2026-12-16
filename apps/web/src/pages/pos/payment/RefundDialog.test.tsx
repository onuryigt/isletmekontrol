import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { RefundDialog } from './RefundDialog';

const ticket = { number: 12, total: 1500, refundableTotal: 0, lines: [], refunds: [] } as unknown as Ticket;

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
