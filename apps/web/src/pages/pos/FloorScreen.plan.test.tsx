import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type FloorArea, type FloorTable, type FloorTicket } from '../../lib/posFloor';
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
  const plan = within(screen.getByRole('group', { name: 'Salon krokisi' }));
  expect(plan.getByText('Kasa')).toBeVisible();
  fireEvent.click(plan.getByRole('button', { name: /Teras 4, Boş, 4 kişilik/ }));
  expect(onTable).toHaveBeenCalledWith(table, area);
  fireEvent.click(screen.getByRole('button', { name: 'Liste' }));
  expect(screen.queryByRole('group', { name: 'Salon krokisi' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Teras 4, Boş, 4 kişilik/ }));
  expect(onTable).toHaveBeenCalledTimes(2);
  expect(onTable).toHaveBeenLastCalledWith(table, area);
});

it('mutfakta hazır kalemi olan masa ve masasız adisyon "Hazır" yazar, ötekiler yazmaz', () => {
  const at = new Date().toISOString();
  const ticket = { id: 'a1', number: 7, version: 1, tableId: 't', total: 1000, itemCount: 1, openedAt: at, lastOrderAt: at, lock: null, ready: true } as FloorTicket;
  const busy = { ...table, state: 'OPEN' as const, tickets: [ticket] };
  const waiting = { ...table, id: 't2', name: 'Teras 5', state: 'OPEN' as const, tickets: [{ ...ticket, id: 'a2', ready: false }] };
  render(<FloorScreen floor={{ areas: [{ ...area, showPlan: false, tables: [busy, waiting] }], quickTickets: [{ ...ticket, id: 'a3', tableId: null }], settingsVersion: '1', serverNow: at }}
    loading={false} error={null} now={Date.now} settings={DEFAULT_SETTINGS} membershipId="server"
    onRetry={vi.fn()} onTable={vi.fn()} onTicket={vi.fn()} onClean={vi.fn()} />);
  const card = screen.getByRole('button', { name: /^Teras 4, .*Hazır/ });
  expect(within(card).getByText('Hazır')).toBeVisible();
  const rows = screen.getAllByRole('button', { name: /^Adisyon/ });
  expect(rows).toHaveLength(3);
  for (const button of [...rows, screen.getByRole('button', { name: /^Teras 5/ })]) {
    const waits = /Teras 5/.test(button.getAttribute('aria-label')!);
    expect(/Hazır/.test(button.textContent!)).toBe(!waits);
    expect(/Hazır/.test(button.getAttribute('aria-label')!)).toBe(!waits);
  }
});
