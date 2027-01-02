import { ThemeProvider } from '@mui/material';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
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
  ['sarı masada mürekkep', null, brandColors.ink],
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

it.each([true, false])('rezervasyon şube saatine göre, gecikme ve son bilinen kayıt ayrı gösterilir (plan %s)', (plan) => {
  if (plan) choosePlan();
  const startsAt = '2026-12-28T15:00:00Z';
  const reservation = { id: 'r', name: 'Özel İsim', partySize: 3, startsAt, minutesUntil: 25, late: false };
  const onTable = vi.fn();
  const view = (minute: number, cached = false, row: FloorTable = { ...table, reservation }) =>
    <FloorScreen floor={{ areas: [{ ...area, tables: [row] }], quickTickets: [], settingsVersion: '1', serverNow: startsAt }}
      timeZone="Europe/Istanbul" reservationsCached={cached} now={() => Date.parse(startsAt) + minute * 60000}
      loading={false} error={null} settings={DEFAULT_SETTINGS} membershipId="server"
      onRetry={vi.fn()} onTable={onTable} onTicket={vi.fn()} onClean={vi.fn()} />;
  const { rerender, container } = render(view(-25));
  const card = () => screen.getByRole('button', { name: /Teras 4/ });
  expect(card()).toHaveAccessibleName(/Rezervasyon · 18:00 · 3 kişi · 25 dk kaldı/);
  expect(container.innerHTML).not.toContain(reservation.name);
  fireEvent.click(card());
  expect(onTable).toHaveBeenCalledTimes(1);
  rerender(view(14));
  expect(card()).toHaveTextContent('Rezervasyon · 18:00 · 3 kişi');
  expect(card()).not.toHaveTextContent('Gecikti');
  rerender(view(15));
  expect(card()).toHaveTextContent('Gecikti · 15 dk');
  rerender(view(16, true));
  expect(card()).toHaveTextContent('Son bilinen rezervasyon');
  expect(card()).not.toHaveTextContent('Gecikti');
  rerender(view(16, false, { ...table, reservation: null }));
  expect(card()).not.toHaveTextContent(/rezervasyon/i);
  rerender(view(16, false, table));
  expect(card()).not.toHaveTextContent(/rezervasyon/i);
});

it('yeniden veri çekmeden sunucu saatiyle geri sayar ve şube saatini korur', () => {
  const language = localStorage.getItem('ik.pos.language');
  localStorage.setItem('ik.pos.language', 'en');
  vi.useFakeTimers();
  try {
    const received = Date.now();
    const serverNow = '2026-12-28T20:58:30Z';
    const reservation = { id: 'r', name: 'Özel İsim', partySize: 2, startsAt: '2026-12-28T21:00:00Z', minutesUntil: 2, late: false };
    render(<FloorScreen floor={{ areas: [{ ...area, tables: [{ ...table, reservation }] }], quickTickets: [], settingsVersion: '1', serverNow }}
      timeZone="Europe/Istanbul" now={() => Date.parse(serverNow) + (Date.now() - received)}
      loading={false} error={null} settings={DEFAULT_SETTINGS} membershipId="server"
      onRetry={vi.fn()} onTable={vi.fn()} onTicket={vi.fn()} onClean={vi.fn()} />);
    expect(screen.getByText('Reservation · 00:00 · 2 guests · 2 min left')).toBeVisible();
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(screen.getByText('Reservation · 00:00 · 2 guests · 1 min left')).toBeVisible();
  } finally {
    vi.useRealTimers();
    if (language === null) localStorage.removeItem('ik.pos.language');
    else localStorage.setItem('ik.pos.language', language);
  }
});

it('salon planında rezervasyon bilgisi tek oturtma hedefidir, masa açma ayrı kalır', () => {
  choosePlan();
  const startsAt = '2026-12-28T15:00:00Z';
  const reservation = { id: 'r', name: 'Özel İsim', partySize: 3, startsAt, minutesUntil: 25, late: false };
  const onSeat = vi.fn(), onTable = vi.fn();
  const reserved = { ...table, reservation };
  render(<FloorScreen floor={{ areas: [{ ...area, tables: [reserved] }], quickTickets: [], settingsVersion: '1', serverNow: startsAt }}
    timeZone="Europe/Istanbul" now={() => Date.parse(startsAt) - 25 * 60000}
    loading={false} error={null} settings={DEFAULT_SETTINGS} membershipId="server"
    onRetry={vi.fn()} onSeat={onSeat} onTable={onTable} onTicket={vi.fn()} onClean={vi.fn()} />);
  const seat = screen.getByRole('button', { name: 'Teras 4 · Misafiri oturt' });
  expect(within(seat).getByText(/18:00 · 3 kişi/)).toBeVisible();
  expect(seat).toHaveTextContent('25 dk kaldı');
  const open = screen.getByRole('button', { name: /Teras 4, Boş.*Rezervasyon/ });
  expect(open).not.toHaveTextContent('25 dk kaldı');
  fireEvent.click(seat);
  expect(onSeat).toHaveBeenCalledWith(reserved);
  expect(onTable).not.toHaveBeenCalled();
  fireEvent.click(open);
  expect(onTable).toHaveBeenCalledTimes(1);
  expect(onSeat).toHaveBeenCalledTimes(1);
});

it('mesaiden çıkan garsonun açık masası plan üstünde uyarı verir', async () => {
  const at = new Date().toISOString();
  const busy = { ...table, state: 'OPEN' as const, tickets: [{ id: 't1', number: 4, version: 1, tableId: table.id, total: 12000, itemCount: 2, waiterMembershipId: 'a', waiterName: 'Ayşe', openedAt: at, lastOrderAt: at }] } as unknown as typeof table;
  const view = (who: string) => <FloorScreen floor={{ areas: [{ ...area, tables: [{ ...busy, tickets: [{ ...busy.tickets[0], waiterMembershipId: who }] }] }], quickTickets: [], settingsVersion: '1', serverNow: at, leftWaiters: who === 'a' ? [{ membershipId: 'a', at }] : [] }}
    handover={{ staff: [{ membershipId: 'b', name: 'Bora', locked: false }], online: true, transfer: vi.fn().mockResolvedValue(undefined), refresh: vi.fn() }}
    loading={false} error={null} now={Date.now} settings={DEFAULT_SETTINGS} membershipId="b" onRetry={vi.fn()} onTable={vi.fn()} onTicket={vi.fn()} onClean={vi.fn()} />;
  const ui = render(view('a'));
  fireEvent.click(screen.getByRole('button', { name: 'Ayşe çıkış yaptı · 1 açık adisyon' }));
  expect(screen.getByRole('checkbox', { name: new RegExp('#4 · ' + table.name) })).toBeChecked();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Devralan' }));
  fireEvent.click(within(screen.getByRole('listbox')).getByText('Bora'));
  fireEvent.click(screen.getByRole('button', { name: 'Devret' }));
  await screen.findByText('1 adisyon devredildi.');
  // Plan yenilenip uyarı kalkınca sonuç ekranda kalır.
  ui.rerender(view('b'));
  expect(screen.getByText('1 adisyon devredildi.')).toBeVisible();
  expect(screen.queryByRole('button', { name: /çıkış yaptı/, hidden: true })).toBeNull();
});
