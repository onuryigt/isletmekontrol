import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import type { PosLanguage } from '../../../lib/posFloor';
import { PaidScreen } from '../PaymentDialog';
import { LanguageScope } from '../terminalLanguage';

const payment = { id: 'a', name: 'Cash', status: 'SUCCESS', kind: 'CASH', amount: 1500, tendered: 2000,
  change: 500, tip: 0, createdAt: '2026-12-29T15:30:00Z' };
const paid = { number: 8, total: 1500, paidTotal: 1500, changeGiven: 500, payments: [payment] } as unknown as Ticket;
function show(language: PosLanguage, ticket: Ticket, persistent = true) {
  return <LanguageScope.Provider value={{ id: 'paid', languages: [language] }}>
    <PaidScreen ticket={ticket} currency="EUR" persistent={persistent} onNew={vi.fn()} onRefund={vi.fn()} onReopen={vi.fn()} />
  </LanguageScope.Provider>;
}

it.each([
  ['en', 'Payment received'], ['nl', 'Betaling ontvangen'], ['ru', 'Оплата получена'],
  ['uz', 'To‘lov qabul qilindi'], ['pl', 'Przyjęto płatność'], ['ro', 'Plată încasată'], ['sr', 'Uplata primljena'],
] as const)('%s dilinde tahsilat, kuyruk, ikram ve sıfır hesap birbirinden ayrılır', async (language, title) => {
  const { rerender } = render(show(language, paid));
  await act(async () => {});
  expect(screen.getByRole('dialog')).toHaveAccessibleName(title);
  expect(screen.getByRole('dialog')).toHaveTextContent('#8');
  expect(screen.getByRole('dialog')).not.toHaveTextContent(/Fiş|Alınan|PARA ÜSTÜ|Yeni satış|Yeniden aç|İade/);
  expect(screen.getByRole('dialog').querySelector('[aria-live="polite"]')).toHaveTextContent('€5,00');
  const queued = { ...paid, queuedClose: true as const };
  rerender(show(language, queued));
  const stored = screen.getByRole('status').textContent;
  expect(stored).not.toMatch(/Kapandı|cihazda/);
  rerender(show(language, queued, false));
  expect(screen.getByRole('status').textContent).not.toEqual(stored);
  expect(screen.getByRole('status')).not.toHaveTextContent(/bellekte|kapatmayın/);
  const empty = { ...paid, paidTotal: 0, total: 0, changeGiven: 0, payments: [] };
  rerender(show(language, empty));
  const closed = screen.getByRole('heading').textContent;
  expect(closed).not.toMatch(/Adisyon kapatıldı/);
  expect(closed).not.toBe(title);
  rerender(show(language, { ...empty, treatTotal: 1500 }));
  expect(screen.getByRole('heading').textContent).not.toBe(closed);
  expect(screen.getByRole('heading')).not.toHaveTextContent(/İkram/);
  expect(screen.getAllByRole('button')).toHaveLength(2);
});

it('iki tahsilatta yalnız son para üstünü okur ve iade ile yeniden açmayı ayırır', async () => {
  const onRefund = vi.fn(), onReopen = vi.fn();
  const ticket = { ...paid, payments: [...paid.payments, { ...paid.payments[0], id: 'b', change: 100, tendered: 1600 }],
    total: 3000, paidTotal: 3000, changeGiven: 600 };
  render(<LanguageScope.Provider value={{ id: 'paid', languages: ['en'] }}>
    <PaidScreen ticket={ticket} currency="EUR" onNew={vi.fn()} onRefund={onRefund} onReopen={onReopen} />
  </LanguageScope.Provider>);
  await act(async () => {});
  expect(screen.getByLabelText('Change due')).toHaveTextContent('€1,00');
  expect(screen.getByRole('list', { name: 'Payments' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Refund' }));
  expect(onRefund).toHaveBeenCalledWith(ticket);
  expect(onReopen).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
  expect(onReopen).toHaveBeenCalledWith(ticket);
});
