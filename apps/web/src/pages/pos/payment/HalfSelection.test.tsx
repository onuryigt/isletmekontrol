import { ThemeProvider } from '@mui/material/styles';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { makeTheme } from '../../../theme';
import { PaymentScreen } from './PaymentScreen';
import { type Method, paySettings } from './paymentModel';

it.each([
  { cut: true, amount: 7500 }, { cut: true, amount: 8000 },
  { cut: false, amount: 8000 }, { cut: false, amount: 7000 }, { cut: false, amount: 7500 },
])('yarım pay eski seçimle ödenemez (%j)', async ({ cut, amount }) => {
  const actor = userEvent.setup();
  const choose = vi.fn();
  const cash: Method = { id: 'cash', name: 'Nakit', kind: 'CASH' };
  const card: Method = { id: 'card', name: 'Kredi kartı', kind: 'CARD' };
  function view(online: boolean, total = 7500, version = 1) {
    const ticket = {
      id: 'ticket', status: 'OPEN', number: 1, version,
      total, remaining: total, paidTotal: 0, pendingTotal: 0, payments: [],
      lines: [{ id: 'line', name: 'Tost', kind: 'ITEM', quantity: 1, children: [], total, displayTotal: total, unitPrice: total }],
    } as unknown as Ticket;
    return <ThemeProvider theme={makeTheme('dark')}>
      <PaymentScreen open ticket={ticket} methods={[cash, card].map(method => ({ method, disabled: null }))}
        settings={paySettings({ defaultPaymentAmount: 'REMAINING' })} fKeys={new Map([['F8',cash],['F9',card]])}
        busy={false} online={online} suspended={false} blocked={null} onChoose={choose} onCloseTicket={vi.fn()}
        onSplit={vi.fn()} onSplitGroups={vi.fn()} onVoid={vi.fn()} onEdit={vi.fn()} onWait={vi.fn()} onClose={vi.fn()} />
    </ThemeProvider>;
  }
  const { rerender } = render(view(true));
  const selectHalf = async () => {
    await actor.click(screen.getByRole('checkbox', { name: /^Tost,/ }));
    await actor.click(screen.getByRole('button', { name: /^Tost · 1\/2/ }));
  };
  await selectHalf();
  if (cut) {
    rerender(view(false));
    await actor.keyboard('{F8}{F9}');
  }
  rerender(view(true, amount, cut && amount === 7500 ? 1 : 2));
  await actor.keyboard('{F8}{F9}');
  expect(choose).not.toHaveBeenCalled();
  await actor.click(screen.getByRole('button', { name: 'Kalem seçimini kaldır' }));
  await selectHalf();
  await actor.keyboard('{F8}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(cash, expect.objectContaining({ amount: amount / 2, mode: 'ITEMS' }), 0);
});
