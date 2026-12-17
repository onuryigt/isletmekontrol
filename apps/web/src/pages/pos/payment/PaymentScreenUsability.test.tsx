/**
 * Ödeme seçimi için ekran düzeyinde kabul ölçütleri.
 * Yalnız niyet ve geri bildirim sınanır. Gerçek bir tahsilat yapılmaz.
 */
import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { Ticket } from '../../../lib/pos';
import { makeTheme } from '../../../theme';
import { PaymentScreen } from './PaymentScreen';
import { type Method, paySettings } from './paymentModel';

const methods: Method[] = [
  { id: 'cash', name: 'Nakit', kind: 'CASH' },
  { id: 'card', name: 'Kredi kartı', kind: 'CARD' },
  { id: 'meal', name: 'Yemek kartı', kind: 'MEAL_CARD' },
  { id: 'account', name: 'Cari hesap', kind: 'ACCOUNT' },
  { id: 'other', name: 'Diğer', kind: 'OTHER' },
];

function mount(paid = false, disableCash = false) {
  const actor = userEvent.setup();
  const choose = vi.fn();
  const closeTicket = vi.fn().mockRejectedValue(new Error('Adisyon sunucuda değişti.'));
  const ticket: Ticket = {
    id: 'test', number: 12, status: 'OPEN', total: 7500, paidTotal: paid ? 7500 : 0,
    pendingTotal: 0, remaining: paid ? 0 : 7500, canClose: paid, payments: [],
    version: 1, orderType: 'DINE_IN', openedAt: '2026-01-01T10:00:00Z', openedByName: 'Test',
    closedAt: null, closedByName: null, terminalName: 'Kasa', businessDate: '2026-01-01',
    taxTotal: 682, changeGiven: 0, itemCount: 1, customerLabel: null, hasSale: false,
    lines: [{
      id: 'line', name: 'Tost', menuItemId: 'tost', code: null, categoryName: null, quantity: 1,
      unitPrice: 7500, total: 7500, taxRateBp: 1000, addedByName: 'Test', kind: 'ITEM',
      note: null, configKey: null, children: [], displayUnitPrice: 7500, displayTotal: 7500, unpaidNet: paid ? 0 : 7500,
    }],
  };
  render(
    <ThemeProvider theme={makeTheme('dark')}>
      <PaymentScreen open ticket={ticket} methods={methods.map(method => ({ method, disabled: disableCash && method.kind === 'CASH' ? 'Kapalı' : null }))}
        settings={paySettings({ defaultPaymentAmount: 'REMAINING' })}
        fKeys={new Map([['F8', methods[0]], ['F9', methods[1]]])}
        busy={false} online suspended={false} blocked={null}
        onChoose={choose} onCloseTicket={closeTicket} onSplit={vi.fn()} onSplitGroups={vi.fn()}
        onVoid={vi.fn()} onEdit={vi.fn()} onWait={vi.fn()} onClose={vi.fn()} />
    </ThemeProvider>,
  );
  return { actor, choose, closeTicket };
}

async function menu() {
  const test = mount();
  const amount = screen.getByLabelText('Ödenecek tutar');
  await test.actor.click(screen.getByRole('button', { name: 'Diğer ödemeler' }));
  const item = within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Cari hesap' });
  item.focus();
  return { ...test, item, amount };
}

describe('Ödeme ekranı · seçim güvenliği', () => {
  it('nakit kapalıyken Enter kartı kendiliğinden seçmez', async () => {
    const { actor, choose } = mount(false, true);
    await actor.keyboard('{Enter}');
    expect(choose).not.toHaveBeenCalled();
    await actor.click(screen.getByRole('button', { name: 'Kredi kartı ile öde' }));
    expect(choose).toHaveBeenCalledTimes(1);
  });

  it('menüde fareyle seçilen cari hesap tam tutarda tek seçim üretir', async () => {
    const { actor, choose, item, amount } = await menu();
    expect(amount).toHaveTextContent('₺75');
    expect(item).toHaveFocus();
    await actor.click(item);
    expect(choose).toHaveBeenCalledExactlyOnceWith(methods[3], { mode: 'FULL', amount: 7500 }, 0);
  });

  it('menü kapalıyken F9 kartı bir kez seçer', async () => {
    const { actor, choose } = mount();
    await actor.keyboard('{F9}');
    expect(choose).toHaveBeenCalledExactlyOnceWith(methods[1], { mode: 'FULL', amount: 7500 }, 0);
  });

  it('menüde Enter yalnız odaktaki yöntemi seçmeli', async () => {
    const { actor, choose } = await menu();
    await actor.keyboard('{Enter}');
    expect(choose.mock.calls.map(([method]) => method.id)).toEqual(['account']);
  });

  it('menü açıkken F9 arka planda kartı seçmemeli', async () => {
    const { actor, choose } = await menu();
    await actor.keyboard('{F9}');
    expect(choose).not.toHaveBeenCalled();
  });

  it('menü açıkken 5 tuşu arkadaki 75 TL tutarı değiştirmemeli', async () => {
    const { actor, amount } = await menu();
    await actor.keyboard('5');
    expect(amount).toHaveTextContent('₺75');
  });

  it('ekranda 1 ve 2 seçildikten sonra fiziksel Enter son rakamı tekrarlamamalı', async () => {
    const { actor, choose } = mount();
    await actor.click(screen.getByRole('button', { name: '1' }));
    await actor.click(screen.getByRole('button', { name: '2' }));
    await actor.keyboard('{Enter}');
    expect(screen.getByLabelText('Ödenecek tutar')).toHaveTextContent(/^₺12$/);
    expect(choose).toHaveBeenCalledExactlyOnceWith(methods[0], expect.objectContaining({ amount: 1200 }), 0);
  });

  it('Tab ile seçilen rakam Enter ile girilir, ödeme yöntemi seçilmez', async () => {
    const { actor, choose } = mount();
    act(() => screen.getByRole('button', { name: '1' }).focus());
    await actor.tab();
    await actor.keyboard('{Enter}');
    expect(screen.getByLabelText('Ödenecek tutar')).toHaveTextContent(/^₺2$/);
    expect(choose).not.toHaveBeenCalled();
  });

  it('bakiyesi sıfır olan adisyon kapatılamazsa hata görünmeli', async () => {
    const { actor, closeTicket } = mount(true);
    await actor.click(screen.getByRole('button', { name: 'Adisyonu kapat' }));
    expect(closeTicket).toHaveBeenCalledOnce();
    expect(await screen.findByText('Adisyon sunucuda değişti.')).toBeVisible();
  });
});
