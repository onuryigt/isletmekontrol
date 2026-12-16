import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { TicketPanel } from './TicketPanel';
import type { TicketView, ViewLine } from './ticketModel';

const line = { id: 'cay', name: 'Çay', quantity: 2, unitPrice: 1000, total: 2000, sent: false } as ViewLine;
const ticket = { id: 'adisyon', number: 4, status: 'OPEN', itemCount: 2, total: 2000, taxTotal: 180, lines: [line] } as TicketView;
const methods: Parameters<typeof TicketPanel>[0]['methods'] = [
  { id: 'cash', kind: 'CASH', name: 'Nakit' },
  { id: 'card', kind: 'CARD', name: 'Kredi kartı' },
  { id: 'meal', kind: 'MEAL_CARD', name: 'Yemek kartı' },
] as Parameters<typeof TicketPanel>[0]['methods'];

function panel() {
  const onQuantity = vi.fn(), onRemove = vi.fn(), onPay = vi.fn(), onSend = vi.fn(), onPayScreen = vi.fn();
  render(<TicketPanel ticket={ticket} methods={methods} selectedLineId={line.id} onSelectLine={vi.fn()}
    onQuantity={onQuantity} onRemove={onRemove} onPay={onPay} onPayScreen={onPayScreen}
    onCustomer={vi.fn()} onSend={onSend} onHold={vi.fn()} onClear={vi.fn()} busy={false} />);
  return { onQuantity, onRemove, onPay, onSend, onPayScreen, panel: within(screen.getByRole('complementary', { name: 'Adisyon' })) };
}

describe('adisyonun ana işlemleri', () => {
  it('gönderme, ödeme ekranı, nakit ve kart araç menüsü açılmadan çalışır', async () => {
    const user = userEvent.setup();
    const p = panel();
    expect(p.panel.getByRole('button', { name: 'Sepet araçları' })).toHaveAttribute('aria-expanded', 'false');
    expect(p.panel.queryByRole('button', { name: 'Müşteri ekle' })).not.toBeInTheDocument();
    expect(p.panel.queryByRole('button', { name: 'Yemek kartı ile öde' })).not.toBeInTheDocument();

    const order = p.panel.getByRole('button', { name: 'Adisyona ekle' });
    expect(order).toHaveTextContent('Siparişi gönder');
    await user.click(order);
    const checkout = p.panel.getByRole('button', { name: 'Ödeme ekranı' });
    expect(checkout).toHaveTextContent('Ödeme al');
    expect(checkout).toHaveAttribute('aria-keyshortcuts', 'F7');
    await user.click(checkout);
    await user.click(p.panel.getByRole('button', { name: 'Nakit ile öde' }));
    await user.click(p.panel.getByRole('button', { name: 'Kredi kartı ile öde' }));
    expect(p.onSend).toHaveBeenCalledOnce();
    expect(p.onPayScreen).toHaveBeenCalledOnce();
    expect(p.onPay.mock.calls.map(([method]) => method.id)).toEqual(['cash', 'card']);
  });

  it('adet düzenleme doğrudan, kalem silme ve diğer yöntemler kendi araçlarında erişilir', async () => {
    const user = userEvent.setup();
    const p = panel();
    const row = within(p.panel.getByRole('listitem'));
    await user.click(row.getByRole('button', { name: 'Çay adedini artır' }));
    expect(p.onQuantity).toHaveBeenCalledWith(line, 1);
    expect(row.queryByRole('button', { name: 'Çay kalemini sil' })).not.toBeInTheDocument();
    await user.click(row.getByRole('button', { name: 'Çay araçları' }));
    await user.click(row.getByRole('button', { name: 'Çay kalemini sil' }));
    expect(p.onRemove).toHaveBeenCalledWith(line);

    const tools = p.panel.getByRole('button', { name: 'Sepet araçları' });
    act(() => tools.focus());
    await user.keyboard('{Enter}');
    expect(tools).toHaveAttribute('aria-expanded', 'true');
    await user.click(p.panel.getByRole('button', { name: 'Yemek kartı ile öde' }));
    expect(p.onPay).toHaveBeenCalledWith(methods[2]);
    await user.click(p.panel.getByRole('button', { name: 'Toplam dökümü' }));
    expect(p.panel.getByRole('definition', { name: 'KDV' })).toBeVisible();
  });
});
