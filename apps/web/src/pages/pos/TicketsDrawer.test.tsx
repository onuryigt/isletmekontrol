import type { LocalTicket } from './offline/runtime';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../lib/pos';
import { TicketsDrawer } from './TicketsDrawer';

const base: Ticket = {
  id: 'a', number: 12, status: 'OPEN', version: 1, orderType: 'DINE_IN',
  openedAt: '2026-01-01T12:00:00Z', openedByName: 'Işıl', closedAt: null, closedByName: null,
  terminalName: null, businessDate: null, total: 5500, taxTotal: 0, paidTotal: 0, changeGiven: 0,
  itemCount: 1, customerLabel: null, hasSale: true, lines: [], payments: [],
};
const tickets: LocalTicket[] = [
  { ...base, tableName: 'Masa 6', areaName: 'Bahçe', customerLabel: 'Çağrı', customerName: 'Özgür', waiterName: 'Şükrü' },
  { ...base, id: 'b', number: 123, openedAt: '2026-01-01T10:00:00Z', total: 2500 },
  { ...base, id: 'c', number: 0, localOnly: true, tempNumber: 2, terminalName: 'Kasa 4', total: 7600 },
  { ...base, id: 'active', number: 9 },
];
const props = { tickets, loading: false, error: null, activeId: 'active', now: new Date('2026-01-01T13:00:00Z'), onClose: vi.fn(), onResume: vi.fn() };
const search = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });
const buttons = () => screen.getAllByRole('button', { name: /devam et/ });

it('yalnız görünür alanlarda arar, etkin adisyonu dışarıda tutar ve doğru kaydı açar', () => {
  render(<TicketsDrawer {...props} mode="OPEN" />);
  expect(buttons()).toHaveLength(3);
  search('#12');
  expect(buttons()).toHaveLength(1);
  expect(screen.getByText('Çağrı · Özgür')).toBeVisible();
  search('bahce masa 6 CAGRI sukru ISIL ozgur');
  expect(buttons()).toHaveLength(1);
  fireEvent.click(buttons()[0]);
  expect(props.onResume).toHaveBeenLastCalledWith(tickets[0]);
  search('c-2 kasa');
  expect(buttons()).toHaveLength(1);
  fireEvent.click(buttons()[0]);
  expect(props.onResume).toHaveBeenLastCalledWith(tickets[2]);
  search('#9');
  expect(screen.getByText('Eşleşen adisyon yok.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Temizle' }));
  expect(buttons()).toHaveLength(3);
});

it('sıralama kaynak listeyi değiştirmez, çekmece yeniden açılınca arama ve sıra sıfırlanır', async () => {
  const { rerender } = render(<TicketsDrawer {...props} mode="OPEN" />);
  for (const [label, expected] of [['En uzun bekleyen', '#123'], ['En yüksek tutar', 'Ç-2'], ['En yeni', '#12']]) {
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: label }));
    expect(buttons()[0].getAttribute('aria-label')).toContain(expected);
  }
  expect(tickets.map(t => t.id)).toEqual(['a', 'b', 'c', 'active']);
  search('#123');
  rerender(<TicketsDrawer {...props} mode={null} />);
  rerender(<TicketsDrawer {...props} mode="OPEN" />);
  expect(screen.getByRole('textbox')).toHaveValue('');
  expect(screen.getByRole('combobox')).toHaveTextContent('Varsayılan sıra');
  expect(buttons()).toHaveLength(3);
  rerender(<TicketsDrawer {...props} mode="RECENT" />);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
});
