import { ThemeProvider } from '@mui/material';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { makeTheme } from '../../../theme';
import type { PosApi } from '../posApi';
import { PendingPayments } from './PendingPayments';
import { TerminalWait } from './TerminalWait';
import { type PaymentDeps, usePayments } from './usePayments';

const theme = makeTheme('dark');
const payment = {
  id: 'p', name: 'Eski banka', kind: 'CARD', status: 'PENDING', mode: 'FULL', paymentMethodId: 'bank', amount: 6000, tip: 0, source: 'TERMINAL',
  createdAt: '2026-10-01T12:00:00Z', takenByName: 'Kasiyer',
};
const pending = {
  id: 't', number: 4, version: 1, status: 'OPEN', total: 6000, remaining: 0, pendingTotal: 6000, paidTotal: 0,
  lines: [{ id: 'l', name: 'Tost', total: 6000, unitPrice: 6000, quantity: 1 }], payments: [payment],
} as unknown as Ticket;
const failed = {
  ...pending, remaining: 6000, pendingTotal: 0, version: 2,
  payments: [{ ...pending.payments[0], status: 'FAILED' as const, failureMessage: 'Banka reddetti.' }],
};
afterEach(() => { vi.useRealTimers(); });

describe('Kart güvenliği · sahte cihaz', () => {
  it('ikinci kontrol dokunuşunu engeller, sorgu sürerken 90. saniyede kapatma ve iptal düğmelerini kilitler', () => {
    vi.useFakeTimers();
    const checkPayment = vi.fn(() => new Promise(() => {}));
    const onDone = vi.fn(), onClose = vi.fn(), onTicket = vi.fn();
    const view = (ticket: Ticket) => (
      <ThemeProvider theme={theme}>
        <TerminalWait api={{ checkPayment } as unknown as PosApi} ticket={ticket} paymentId="p"
          onTicket={onTicket} onClose={onClose} onDone={onDone} onRetry={vi.fn()} onOther={vi.fn()} />
      </ThemeProvider>
    );
    const { rerender } = render(view(pending));
    act(() => vi.advanceTimersByTime(10000));
    const check = screen.getByRole('button', { name: 'Kontrol et' });
    fireEvent.click(check);
    fireEvent.click(check);
    act(() => vi.advanceTimersByTime(80000));
    expect(checkPayment).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'İptal et' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Kapat/ })).toBeDisabled();
    expect(onDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    const approved = {
      ...pending, status: 'PAID' as const, pendingTotal: 0, paidTotal: 6000,
      payments: [{ ...pending.payments[0], status: 'SUCCESS' as const }],
    };
    rerender(view(approved));
    rerender(view({ ...approved }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('bekleyen işlemde banka reddini başarı olarak işaretlemez', async () => {
    const api = {
      pendingPayments: vi.fn().mockResolvedValue({ payments: [{ ...payment, ticketId: 't' }] }),
      checkPayment: vi.fn().mockResolvedValue({ ticket: failed }),
    } as unknown as PosApi;
    render(<ThemeProvider theme={theme}><PendingPayments api={api} open onClose={vi.fn()} /></ThemeProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Banka reddetti.');
    expect(alert).not.toHaveClass('MuiAlert-colorSuccess');
  });

  it.each([
    { label: 'kaldırılan yöntem', methodId: 'other', canRetry: false },
    { label: 'aynı kimlik, yeni ad', methodId: 'bank', canRetry: true },
  ])('geçmişte bekleyen kartta yeniden deneme · $label', async ({ methodId, canRetry }) => {
    const run = vi.fn().mockResolvedValue(failed);
    const deps = {
      api: {}, methods: [
        { id: 'cash', kind: 'CASH', name: 'Nakit' },
        { id: methodId, kind: 'CARD', name: 'Yeni banka', terminalType: 'CARD' },
      ], ops: null, staff: { name: 'Kasiyer' },
      online: true, busy: false, readOnly: false, payAllowed: true, isDraft: () => false,
      run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(), onReopened: vi.fn(),
    } as unknown as PaymentDeps;
    function App({ ticket }: { ticket: Ticket }) {
      const payments = usePayments({ ...deps, server: ticket });
      return <><button onClick={payments.openScreen}>Ödemeler</button>{payments.layer}</>;
    }
    const view = (ticket: Ticket) => <ThemeProvider theme={theme}><App ticket={ticket} /></ThemeProvider>;
    const { rerender } = render(view(pending));
    fireEvent.click(screen.getByText('Ödemeler'));
    fireEvent.click(await screen.findByRole('button', { name: 'Terminal durumu' }));
    rerender(view(failed));
    const dialog = await screen.findByRole('dialog', { name: 'Ödeme geçmedi' });
    const retry = within(dialog).queryByRole('button', { name: 'Yeniden dene' });
    if (canRetry) {
      expect(retry).toBeEnabled();
      await act(async () => { fireEvent.click(retry!); });
      expect(run).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'PAY', paymentMethodId: 'bank', amount: 6000, mode: 'FULL' }));
    } else {
      expect(retry).toBeNull();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Ödeme ekranına dön' }));
      expect(run).not.toHaveBeenCalled();
    }
    expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'PAY', paymentMethodId: 'cash' }));
  });
});
