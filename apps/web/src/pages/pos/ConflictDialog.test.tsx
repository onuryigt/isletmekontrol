import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ConflictDialog } from './ConflictDialog';

const off = vi.hoisted(() => ({
  conflictsOpen: true, conflicts: [] as object[], entries: [],
  rt: { ticketName: () => 'Masa 4', describe: () => 'Nakit', engine: { resolve: vi.fn() } },
}));
vi.mock('./offline/OfflineContext', () => ({ useOffline: () => off }));

it('başka ekranda kalan tutar değiştiğinde önceki iade onayı geçmez', () => {
  const row = (remaining: number) => ({
    seq: 1, opId: 'op', ticketId: 't', cmd: { type: 'PAY', amount: 7500 },
    staffName: 'Ayşe', createdAt: '2026-12-01T12:00:00Z',
    conflict: { kind: 'payment', options: ['pay_part_refunded'], at: '2026-12-01T12:00:01Z',
      pay: { amount: 7500, remaining, expectedRemaining: 7500, closed: false } },
  });
  off.conflicts = [row(1500)];
  const view = render(<ConflictDialog />);
  fireEvent.click(screen.getByRole('button', { name: /^Kalanı .*60,00/ }));
  expect(screen.getByRole('button', { name: /^Kalanı .*onayla/ })).toBeVisible();
  off.conflicts = [row(2500)];
  view.rerender(<ConflictDialog />);
  fireEvent.click(screen.getByRole('button', { name: /^Kalanı .*50,00/ }));
  expect(off.rt.engine.resolve).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /^Kalanı .*50,00.*onayla/ })).toBeVisible();
});

it.each(['POS_OP_APPLIED', 'POS_PAYMENT_HELD_RESOLVED'])('eski iade seçenekleriyle bile %s yalnız sorguya izin verir', code => {
  const entry = {
    seq: 2, opId: 'op', ticketId: 't', kind: 'COMMAND', cmd: { type: 'PAY', amount: 7500 },
    staffName: 'Ayşe', createdAt: '2026-12-01T12:00:00Z',
    conflict: {
      kind: 'payment', code, options: ['pay_part_refunded', 'pay_diff_refunded', 'pay_diff_kept'],
      at: '2026-12-01T12:00:01Z', pay: { amount: 7500, remaining: 1500, expectedRemaining: 7500, closed: false },
    },
  };
  off.rt.engine.resolve.mockClear();
  off.conflicts = [entry];
  render(<ConflictDialog />);
  expect(screen.queryByRole('button', { name: /geri verildi|kasa farkı|onayla|Kalanı/i })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Ödeme sonucunu kontrol et/ }));
  expect(off.rt.engine.resolve).toHaveBeenCalledTimes(1);
  expect(off.rt.engine.resolve).toHaveBeenCalledWith(2, 'verify_payment', entry);
});
