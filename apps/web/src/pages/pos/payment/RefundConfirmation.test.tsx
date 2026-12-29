import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { RefundDialog } from './RefundDialog';

const ticket = { currency: 'TRY', number: 12, total: 1500, refundableTotal: 0, lines: [], refunds: [] } as unknown as Ticket;

it('kısmi iadede yönetici onayına adisyon toplamı yerine seçilen kalemin net tutarını aktarır', async () => {
  const submit = vi.fn();
  const lines = [{ id: 'a', name: 'Çay', quantity: 2, total: 1500, netAfterDiscounts: 1200 }] as Ticket['lines'];
  render(<RefundDialog ticket={{ ...ticket, lines, total: 1200, refundableTotal: 1200 }}
    reasons={['Hata']} onSubmit={submit} onClose={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: 'Kalem seç' }));
  await userEvent.click(screen.getByRole('button', { name: 'Çay iade adedi artır' }));
  await userEvent.click(screen.getByRole('radio', { name: 'Hata' }));
  await userEvent.click(screen.getByRole('button', { name: 'İade et · ₺6,00' }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ lines: [{ lineId: 'a', quantity: 1 }] }), 600);
});

it('stok seçeneğindeki Enter iade başlatmaz ve işlem beklerken onaylanan bilgiler değişmez', async () => {
  const submit = vi.fn(() => new Promise<void>(() => {}));
  render(<RefundDialog ticket={{ ...ticket, refundableTotal: 1500 }} reasons={['Hata', 'Diğer']} onSubmit={submit} onClose={() => {}} />);
  await userEvent.click(screen.getByRole('radio', { name: 'Hata' }));
  const restock = screen.getByRole('checkbox');
  act(() => restock.focus());
  expect(restock).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  expect(submit).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: /İade et/ }));
  expect(submit).toHaveBeenCalledOnce();
  expect(restock).toBeDisabled();
  expect(screen.getByRole('radio', { name: 'Diğer' })).toBeDisabled();
  expect(screen.getByRole('textbox')).toBeDisabled();
});
