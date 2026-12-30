import { ThemeProvider } from '@mui/material/styles';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { makeTheme } from '../../../theme';
import { PaymentScreen, type PaymentScreenProps } from './PaymentScreen';
import { type Method, paySettings } from './paymentModel';

function mount(extraItem = false) {
  const actor = userEvent.setup();
  const choose = vi.fn();
  const cash: Method = { id: 'cash', name: 'Nakit', kind: 'CASH' };
  const card: Method = { id: 'card', name: 'Kredi kartı', kind: 'CARD', allowTip: true };
  function view(online: boolean, total = 7500, version = 1, gross = total, confirmedItem?: PaymentScreenProps['confirmedItem'], paymentId?: string) {
    const toast = extraItem ? 6000 : total;
    const ticket = {
      id: 'ticket', status: 'OPEN', number: 1, version,
      total: paymentId ? 7500 : total, remaining: total, paidTotal: paymentId ? 7500 - total : 0, pendingTotal: 0,
      payments: paymentId ? [{ id: paymentId, amount: 7500 - total, status: 'SUCCESS', mode: 'ITEMS', name: 'Nakit', createdAt: '2026-01-01T10:00:00Z' }] : [],
      lines: [{ id: 'line', name: 'Tost', kind: 'ITEM', quantity: 1, children: [], total: extraItem ? toast : gross, displayTotal: extraItem ? toast : gross, unitPrice: extraItem ? toast : gross, netTotal: toast },
        ...(extraItem ? [{ id: 'tea', name: 'Çay', kind: 'ITEM', quantity: 1, children: [], total: total - toast, displayTotal: total - toast, unitPrice: total - toast, netTotal: total - toast }] : [])],
    } as unknown as Ticket;
    return <ThemeProvider theme={makeTheme('dark')}>
      <PaymentScreen open confirmedItem={confirmedItem} ticket={ticket} methods={[cash, card].map(method => ({ method, disabled: null }))}
        settings={paySettings({ defaultPaymentAmount: 'REMAINING', tipsEnabled: true, tipPresets: [10] })} fKeys={new Map([['F8',cash],['F9',card]])}
        busy={false} online={online} suspended={false} blocked={null} onChoose={choose} onCloseTicket={vi.fn()}
        onSplit={vi.fn()} onSplitGroups={vi.fn()} onVoid={vi.fn()} onEdit={vi.fn()} onWait={vi.fn()} onClose={vi.fn()} />
    </ThemeProvider>;
  }
  const { rerender } = render(view(true));
  const selectHalf = async () => {
    await actor.click(screen.getByRole('checkbox', { name: /^Tost,/ }));
    await actor.click(screen.getByRole('button', { name: /^Tost · 1\/2/ }));
  };
  return { actor, choose, cash, card, selectHalf, rerender, view };
}

it('indirimli tutarın yarısında bahşişi yalnız o pay üzerinden hesaplar', async () => {
  const { actor, choose, card, selectHalf, rerender, view } = mount();
  rerender(view(true, 6001, 2, 7500));
  await selectHalf();
  await actor.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
  await actor.keyboard('{F9}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(card, expect.objectContaining({
    amount: 3001, mode: 'ITEMS', lines: [{ lineId: 'line', quantity: 0.5 }],
  }), 300);
});

it.each(['yüzde', 'sabit'])('yarım payın bahşişini tam ürüne aktarmıyor (%s)', async kind => {
  const { actor, choose, card, selectHalf } = mount();
  await selectHalf();
  if (kind === 'yüzde') await actor.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
  else await actor.type(screen.getByLabelText('Serbest bahşiş'), '5');
  await actor.click(screen.getByRole('button', { name: 'Tost · 1 · ₺75,00' }));
  await actor.keyboard('{F9}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(card, expect.objectContaining({ amount: 7500 }), 0);
});

it('aynı yarım paya yeniden dokununca bahşişi korur', async () => {
  const { actor, choose, card, selectHalf } = mount();
  await selectHalf();
  await actor.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
  await actor.click(screen.getByRole('button', { name: 'Tost · 1/2 · ₺37,50' }));
  await actor.keyboard('{F9}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(card, expect.objectContaining({ amount: 3750 }), 375);
});

it.each([
  { cut: true, amount: 7500 }, { cut: true, amount: 8000 },
  { cut: false, amount: 8000 }, { cut: false, amount: 7000 }, { cut: false, amount: 7500 },
])('yarım pay eski seçimle ödenemez (%j)', async ({ cut, amount }) => {
  const { actor, choose, cash, selectHalf, rerender, view } = mount();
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

const confirmed = { ticketId: 'ticket', paymentId: 'mine', remaining: 3750, version: 2 };

it.each(['önce', 'sonra'])('kendi tahsilat onayı güncel adisyondan %s gelince kalan açılır', async order => {
  const { actor, choose, cash, selectHalf, rerender, view } = mount();
  await selectHalf();
  rerender(order === 'önce' ? view(true, 7500, 1, 7500, confirmed) : view(true, 3750, 2, 7500, undefined, 'mine'));
  rerender(view(true, 3750, 2, 7500, confirmed, 'mine'));
  await actor.keyboard('{F8}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(cash, { mode: 'FULL', amount: 3750 }, 0);
});

it.each([
  { ...confirmed, ticketId: 'other' }, { ...confirmed, paymentId: 'other' },
  { ...confirmed, remaining: 3700 }, { ...confirmed, version: 1 }, undefined,
])('aynı tutarda ödeme tek başına yarım pay kilidini açmaz (%j)', async proof => {
  const { actor, choose, selectHalf, rerender, view } = mount();
  await selectHalf();
  rerender(view(true, 3750, 2, 7500, proof, 'mine'));
  await actor.keyboard('{F8}{F9}');
  expect(choose).not.toHaveBeenCalled();
});

it.each([true, false])('tam kalem seçimi değişen bakiyenin tamamına dönüşmez (kesinti %s)', async cut => {
  const { actor, choose, cash, rerender, view } = mount(true);
  const select = () => actor.click(screen.getByRole('checkbox', { name: /^Tost,/ }));
  await select();
  if (cut) rerender(view(false));
  rerender(view(true, 8000, 2));
  await actor.keyboard('{F8}{F9}');
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(choose).not.toHaveBeenCalled();
  await select();
  await actor.keyboard('{F8}');
  expect(choose).toHaveBeenCalledExactlyOnceWith(cash, expect.objectContaining({
    mode: 'ITEMS', amount: 6000, lines: [{ lineId: 'line', quantity: 1 }],
  }), 0);
});
