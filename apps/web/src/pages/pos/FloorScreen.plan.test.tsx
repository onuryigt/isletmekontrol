import { ThemeProvider } from '@mui/material';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { brandColors, darkTokens, registerTokens } from '../../design/tokens';
import { DEFAULT_SETTINGS, type FloorArea, type FloorTable } from '../../lib/posFloor';
import { makeTheme } from '../../theme';
import { FloorScreen } from './FloorScreen';
import { floorTracks } from './FloorFurniture';

const table: FloorTable = {
  id: 't', name: 'Teras 4', shape: 'ROUND', seats: 4, x: 0, y: 0, w: 1, h: 1, rotation: 0,
  state: 'EMPTY', minutesOpen: null, dirtyAt: null, tickets: [],
};
const area: FloorArea = {
  id: 's', name: 'Salon', gridCols: 3, gridRows: 3, colorRules: [], showPlan: true,
  fixtures: [{ id: 'cash', kind: 'CASHIER', x: 2, y: 0, w: 1, h: 1, rotation: 0 }],
  tables: [table],
};

/** Plan isteyenindir: "Görünüm" bölümündeki seçim cihazda durur. */
const choosePlan = () => localStorage.setItem('ik.pos.floorView', 'plan');

afterEach(() => localStorage.removeItem('ik.pos.floorView'));

it('keeps aisles between tables and fixtures and respects rotation', () => {
  expect(floorTracks(area, true).minimum).toBe(148 + 16 + 76);
  const turned = { ...area, tables: [{ ...table, h: 2, rotation: 90 }] };
  expect(floorTracks(turned, true).minimum).toBe(148 + 76);
  expect(floorTracks(turned, false).minimum).toBe(144 + 16 + 16);
});

it('opens the same table from its plan and list, keeping capacity and fixture labels', () => {
  const onTable = vi.fn();
  render(<FloorScreen floor={{ areas: [area], quickTickets: [], settingsVersion: '1', serverNow: new Date().toISOString() }}
    loading={false} error={null} now={Date.now} settings={DEFAULT_SETTINGS} membershipId="server"
    onRetry={vi.fn()} onTable={onTable} onTicket={vi.fn()} onClean={vi.fn()} />);
  // Varsayılan düzen sıradır.
  expect(screen.queryByRole('group', { name: 'Salon krokisi' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Görünüm ve filtreler' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salon planı' }));
  expect(localStorage.getItem('ik.pos.floorView')).toBe('plan');
  const plan = within(screen.getByRole('group', { name: 'Salon krokisi' }));
  expect(plan.getByText('Kasa')).toBeVisible();
  fireEvent.click(plan.getByRole('button', { name: /Teras 4, Boş, 4 kişilik/ }));
  expect(onTable).toHaveBeenCalledWith(table, area);
  fireEvent.click(screen.getByRole('button', { name: 'Sırayla' }));
  expect(screen.queryByRole('group', { name: 'Salon krokisi' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Teras 4, Boş, 4 kişilik/ }));
  expect(onTable).toHaveBeenCalledTimes(2);
  expect(onTable).toHaveBeenLastCalledWith(table, area);
});

it.each([
  ['safran masada mürekkep', null, brandColors.ink],
  ['hesap basılınca nötr zeminde açık renk', new Date().toISOString(), darkTokens.ink],
])('koyu görünümde hesap isteyen masanın yazısı okunur: %s', (_, billPrintedAt, color) => {
  choosePlan();
  const now = new Date().toISOString();
  const bill = { ...table, state: 'BILL', tickets: [{ id: 'a', number: 5, openedAt: now, total: 204050, itemCount: 2, guestCount: 4, billRequestedAt: now, billPrintedAt, payingAt: null, lastOrderAt: now, waiterName: null, lock: null }] } as unknown as FloorTable;
  render(<ThemeProvider theme={makeTheme('dark', registerTokens('dark'))}>
    <FloorScreen floor={{ areas: [{ ...area, tables: [bill] }], quickTickets: [], settingsVersion: '1', serverNow: now }}
      loading={false} error={null} now={Date.now} settings={DEFAULT_SETTINGS} membershipId="server"
      onRetry={vi.fn()} onTable={vi.fn()} onTicket={vi.fn()} onClean={vi.fn()} />
  </ThemeProvider>);
  const card = within(within(screen.getByRole('group', { name: 'Salon krokisi' })).getByRole('button', { name: /Teras 4/ }));
  for (const text of [card.getByText('Teras 4'), card.getByText(/2\.040,50/)]) expect(text).toHaveStyle({ color });
  // Renk tek işaret değildir: durum yazıyla da durur.
  expect(card.getByText(billPrintedAt ? 'Hesap basıldı' : 'Hesap istedi')).toBeVisible();
});

it('sorun renkli kenarla değil yazıyla söylenir; bekleyen, kilitli ve çok adisyonlu masa', () => {
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const ticket = { number: 1, total: 5000, itemCount: 1, guestCount: 3, billRequestedAt: null, billPrintedAt: null, payingAt: null, waiterName: null };
  const busy = {
    ...table, state: 'OPEN', minutesOpen: 80,
    tickets: [
      { ...ticket, id: 'a', openedAt: at(80), lastOrderAt: at(72), lock: { membershipId: 'x', name: 'Ali', terminalName: null, expiresAt: at(-5) } },
      { ...ticket, id: 'b', openedAt: at(80), lastOrderAt: at(72), lock: null },
    ],
  } as unknown as FloorTable;
  render(<FloorScreen floor={{ areas: [{ ...area, colorBase: 'LAST_ORDER', colorRules: [{ minutes: 60, color: '#E6A700' }], tables: [busy] }], quickTickets: [], settingsVersion: '1', serverNow: at(0) }}
    loading={false} error={null} now={Date.now} settings={DEFAULT_SETTINGS} membershipId="server"
    onRetry={vi.fn()} onTable={vi.fn()} onTicket={vi.fn()} onClean={vi.fn()} />);
  const button = within(screen.getByRole('list', { name: 'Masalar' })).getByRole('button', { name: /^Teras 4/ });
  const card = within(button);
  for (const text of ['1 sa 12 dk sipariş yok', 'Ali düzenliyor', '2 adisyon']) expect(card.getByText(text)).toBeVisible();
  expect(button).toHaveAttribute('data-fill', 'busy');
  expect(getComputedStyle(button).boxShadow).toMatch(/^(none|)$/);
  expect(button.querySelector('svg')).toBeNull();
});
