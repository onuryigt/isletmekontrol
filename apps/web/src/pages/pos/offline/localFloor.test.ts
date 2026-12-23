import { describe, expect, it } from 'vitest';

import type { FloorView } from '../../../lib/posFloor';
import { withLocalTickets } from './localFloor';
import type { OutboxEntry } from './outbox';

const entry = (over: Partial<OutboxEntry>) => ({ opId: `${over.kind}-${over.ticketId}`, membershipId: 'm1', staffName: 'Ayşe', createdAt: '2026-12-23T09:00:00.000Z', ...over }) as OutboxEntry;
const open = (ticketId: string, tableId?: string) => entry({ kind: 'OPEN', ticketId, open: { tempNumber: 1, tableId } as OutboxEntry['open'] });
const pay = (ticketId: string, closes: boolean) => entry({ kind: 'COMMAND', ticketId, closes, cmd: { type: 'PAY', paymentMethodId: 'n', amount: 1000 } as OutboxEntry['cmd'] });
const floor = { quickTickets: [], areas: [{ id: 'a', tables: [{ id: 'm1', state: 'EMPTY', tickets: [], minutesOpen: null }] }] } as unknown as FloorView;

describe('masa planında kuyruktaki adisyonlar', () => {
  it('çevrimdışı açılıp ödenen satış listeye geri dönmez, masası boş kalır', () => {
    const view = withLocalTickets(floor, [open('h1'), pay('h1', true), open('h2', 'm1'), pay('h2', true)])!;
    expect(view.quickTickets).toEqual([]);
    expect(view.areas[0].tables[0]).toMatchObject({ state: 'EMPTY', tickets: [] });
  });

  it('ödenmemiş ya da kısmi ödenmiş çevrimdışı satış listede kalır', () => {
    const view = withLocalTickets(floor, [open('h1'), open('h2'), pay('h2', false)])!;
    expect(view.quickTickets.map((t) => t.id)).toEqual(['h1', 'h2']);
  });
});
