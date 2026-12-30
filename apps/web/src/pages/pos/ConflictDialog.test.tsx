import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ConflictDialog } from './ConflictDialog';

const off = vi.hoisted(() => ({
  conflictsOpen: true, conflicts: [] as object[], entries: [] as object[],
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

it('aynı tutar başka birimde gelirse eski iade onayı geçmez, birimsiz tutara lira eklenmez', () => {
  const row = (paymentCurrency?: string) => ({
    seq: 2, opId: 'second', ticketId: 't', cmd: { type: 'PAY', amount: 7500 }, paymentCurrency,
    staffName: 'Ayşe', createdAt: '2026-12-01T12:00:00Z',
    conflict: { kind: 'payment', options: ['pay_part_refunded'], at: '2026-12-01T12:00:01Z',
      pay: { amount: 7500, remaining: 1500, expectedRemaining: 7500, closed: false } },
  });
  off.conflicts = [row('EUR')];
  const view = render(<ConflictDialog />);
  expect(screen.getByRole('note')).toHaveTextContent('€75,00');
  fireEvent.click(screen.getByRole('button', { name: /^Kalanı .*€15,00.*€60,00/ }));
  off.conflicts = [row('USD')];
  view.rerender(<ConflictDialog />);
  fireEvent.click(screen.getByRole('button', { name: /^Kalanı .*\$60,00/ }));
  expect(off.rt.engine.resolve).not.toHaveBeenCalled();
  const legacy = row();
  off.conflicts = [{ ...legacy, conflict: { ...legacy.conflict, message: 'Ödeme işlenemedi: sunucuda kalan ₺15,00, bu cihazda ₺75,00 görünüyordu.' } }];
  view.rerender(<ConflictDialog />);
  expect(screen.getByRole('dialog')).not.toHaveTextContent('₺');
  expect(screen.getByRole('note')).toHaveTextContent('75,00');
});

it('ödeme farkı gösterilirken başarısız taşımanın nedeni kaybolmaz', () => {
  off.conflicts = [{
    seq: 3, opId: 'cash', ticketId: 't', cmd: { type: 'PAY', amount: 5000 },
    staffName: 'Ayşe', createdAt: '2026-12-01T12:00:00Z',
    moveNotice: '#12 taşınamadı. Hedef dolu · Masa 4',
    conflict: { kind: 'payment', options: ['pay_part_refunded'], message: 'Ödeme tutarı değişti.',
      pay: { amount: 5000, remaining: 4000, expectedRemaining: 5000, closed: false } },
  }];
  render(<ConflictDialog />);
  expect(screen.getByText('Ödeme tutarı değişti.')).toBeVisible();
  expect(screen.getByText('#12 taşınamadı. Hedef dolu · Masa 4')).toBeVisible();
});

it('bulunamayan adisyonda vazgeçilecek işlemleri doğru sayar ve değişince baştan onay ister', () => {
  const first = {
    seq: 1, opId: 'a', ticketId: 'one', kind: 'COMMAND', cmd: {type:'ADD_ITEM',menuItemId:'tea'},
    staffName: 'Ayşe', createdAt: '2026-12-01T12:00:00Z',
    conflict: {kind:'rejected', status:404, options:['discard'], at:'2026-12-01T12:00:10Z'},
  };
  const second = { ...first, seq: 2, opId: 'b', cmd: { type: 'ADD_ITEM', menuItemId: 'toast' } };
  off.rt.engine.resolve.mockClear();
  off.conflicts = [first];
  off.entries = [first, second, {...second,ticketId:'two'}, { ...first, seq: 3, opId: 'cash', cmd: { type: 'PAY' } }];
  const view = render(<ConflictDialog />);
  const click = () => fireEvent.click(screen.getByRole('button', {name:/^Vazgeç/}));
  click();
  expect(screen.getByText(/^2 işlem gönderilmeyecek/)).toBeVisible();
  expect(screen.getByText('Ödeme kayıtları silinmeyecek.')).toBeVisible();
  off.entries = [first, { ...second, opId: 'c' }];
  view.rerender(<ConflictDialog />);
  click();
  expect(off.rt.engine.resolve).not.toHaveBeenCalled();
  expect(screen.getByText(/^2 işlem gönderilmeyecek/)).toBeVisible();
});
