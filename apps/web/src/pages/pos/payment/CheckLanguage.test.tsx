import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import type { PosApi } from '../posApi';
import { LanguageScope } from '../terminalLanguage';
import { PendingPayments } from './PendingPayments';
import { CHECK_AFTER_MS, TerminalWait } from './TerminalWait';

afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

const payment = { id: 'p', kind: 'CARD', name: 'Kart', amount: 6000, tip: 0, status: 'PENDING', createdAt: '2026-12-31T10:00:00Z' };
const german = (node: React.ReactNode) => {
  localStorage.setItem('ik.pos.language', 'de');
  return render(<LanguageScope.Provider value={{ id: '', languages: ['tr', 'de'] }}>{node}</LanguageScope.Provider>);
};

it('kart sonucunu soran düğme "çek" diye çevrilmez (bekleyen ödemeler)', async () => {
  german(<PendingPayments open onClose={vi.fn()} api={{ pendingPayments: vi.fn().mockResolvedValue({ payments: [{ ...payment, ticketId: 't' }] }) } as unknown as PosApi} />);
  expect(await screen.findByRole('button', { name: 'Status prüfen' })).toBeVisible();
  expect(screen.queryByText('Scheck')).toBeNull();
});

it('kart sonucunu soran düğme "çek" diye çevrilmez (terminal beklenirken)', () => {
  vi.useFakeTimers();
  const ticket = { id: 't', version: 1, status: 'OPEN', total: 6000, paidTotal: 0, pendingTotal: 6000, lines: [], payments: [payment] } as unknown as Ticket;
  german(<TerminalWait api={{} as PosApi} ticket={ticket} paymentId="p" onTicket={vi.fn()} onClose={vi.fn()} onDone={vi.fn()} onOther={vi.fn()} />);
  expect(screen.getByText('Ohne Antwort erscheint „Status prüfen“ nach 10 Sekunden.')).toBeVisible();
  act(() => vi.advanceTimersByTime(CHECK_AFTER_MS + 1000));
  expect(screen.getByRole('button', { name: 'Status prüfen' })).toBeVisible();
});
