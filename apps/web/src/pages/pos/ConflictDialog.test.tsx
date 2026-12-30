import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConflictDialog } from './ConflictDialog';
import { LanguageScope } from './terminalLanguage';

const off = vi.hoisted(() => ({
  conflictsOpen: true, conflicts: [] as object[], entries: [] as object[],
  rt: { ticketName: () => 'Masa 4', describe: () => 'Nakit', engine: { resolve: vi.fn() } },
}));
vi.mock('./offline/OfflineContext', () => ({ useOffline: () => off }));
afterEach(() => { off.rt.engine.resolve.mockClear(); localStorage.removeItem('ik.pos.language'); });

it('güncel tutarı ayrı onaylatır, aynı anda gelen yeni fiyat eski kararı devralmaz', async () => {

  const row = (amount: number) => ({
    seq: 8, opId: 'treat-1', kind: 'COMMAND', offline: true, ticketId: 't', paymentCurrency: 'TRY',
    cmd: { type: 'TREAT', lineId: 'tea', offlineAmount: 1500 }, staffName: 'Ayşe', createdAt: '2026-12-01T12:00:00Z',
    conflict: { kind: 'rejected', code: 'POS_OFFLINE_AMOUNT_CHANGED', status: 409, options: ['apply_amount', 'discard'],
      at: '2026-12-01T12:00:01Z', quote: { expectedAmount: 1500, amount } },
  });
  off.conflicts = [row(2000)];
  const view = render(<ConflictDialog />);
  const button = () => screen.getByRole('button', { name: /Güncel tutarla uygula/ });
  expect(button()).toHaveTextContent(/15,00.*20,00/);
  fireEvent.click(button());
  expect(screen.getByRole('alert')).not.toHaveTextContent('kasa farkı');
  const latest = row(2100);
  off.conflicts = [latest];
  view.rerender(<ConflictDialog />);
  fireEvent.click(button());
  expect(off.rt.engine.resolve).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('21,00');
  await act(async () => { fireEvent.click(button()); });
  expect(off.rt.engine.resolve).toHaveBeenCalledExactlyOnceWith(8, 'apply_amount', latest);
});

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

it('kayıtta Türkçe duran neden ve seçenekler terminalin dilinde açılır', () => {
  off.conflicts = [{
    seq: 3, opId: 'op', ticketId: 't', cmd: { type: 'PAY', amount: 12000 }, paymentCurrency: 'TRY',
    staffName: 'Ayşe', createdAt: '2026-12-01T12:00:00Z',
    conflict: { kind: 'payment', options: ['pay_part_refunded', 'pay_diff_kept'], at: '2026-12-01T12:00:01Z',
      message: 'Ödeme işlenemedi: adisyonun kalanı bu arada başka cihazda ödendi.',
      pay: { amount: 12000, remaining: 8000, expectedRemaining: 12000, closed: false } },
  }];
  localStorage.setItem('ik.pos.language', 'de');
  render(<LanguageScope.Provider value={{ id: '', languages: ['tr', 'de'] }}><ConflictDialog /></LanguageScope.Provider>);
  expect(screen.getByText('Zahlung nicht gebucht: Der offene Betrag wurde auf einem anderen Gerät bezahlt.')).toBeVisible();
  expect(screen.getByRole('button', { name: /^Offenen Betrag \(.*80,00.*\) buchen, Überschuss \(.*40,00.*\) erstatten/ })).toBeVisible();
  expect(document.body.textContent).not.toMatch(/Ödeme|Kalan|Vazgeç|müşteri/);
});
