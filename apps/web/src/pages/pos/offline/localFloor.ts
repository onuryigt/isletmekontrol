/**
 * POS-10a: masa planına kuyruktaki (sunucuya henüz ulaşmamış) açılışları
 * ekler: çevrimdışı açılan masa dolu, hızlı satış "Ç-2" olarak görünür.
 */
import type { FloorTicket, FloorView } from '../../../lib/posFloor';
import type { OutboxEntry } from './outbox';

function localFloorTicket(open: OutboxEntry, entries: OutboxEntry[]): FloorTicket {
  const o = open.open!;
  const itemCount = entries
    .filter((e) => e.ticketId === open.ticketId && e.cmd?.type === 'ADD_ITEM')
    .reduce((n, e) => {
      const c = e.cmd as Extract<OutboxEntry['cmd'], { type: 'ADD_ITEM' }>;
      return n + (c.units?.length ?? c.quantity ?? 1);
    }, 0);
  return {
    id: open.ticketId,
    number: 0,
    tempNumber: o.tempNumber,
    version: 0,
    tableId: o.tableId ?? null,
    total: 0,
    itemCount,
    guestCount: o.guestCount ?? null,
    customerName: o.customerName ?? null,
    customerLabel: null,
    waiterMembershipId: open.membershipId,
    waiterName: open.staffName,
    openedAt: open.createdAt,
    openedByName: open.staffName,
    lastOrderAt: itemCount ? open.createdAt : null,
    billRequestedAt: null,
    payingAt: null,
    lock: null,
  };
}

/** Kuyruktaki açılışları masa planına ekler (aynı kimlik zaten varsa dokunmaz). */
export function withLocalTickets(floor: FloorView | null, entries: OutboxEntry[]): FloorView | null {
  if (!floor) return floor;
  const opens = entries.filter((e) => e.kind === 'OPEN' && e.open);
  if (!opens.length) return floor;
  const known = new Set([...floor.quickTickets.map((t) => t.id), ...floor.areas.flatMap((a) => a.tables.flatMap((t) => t.tickets.map((x) => x.id)))]);
  const fresh = opens.filter((e) => !known.has(e.ticketId));
  if (!fresh.length) return floor;
  const byTable = new Map<string, FloorTicket[]>();
  const quick: FloorTicket[] = [];
  for (const e of fresh) {
    const t = localFloorTicket(e, entries);
    if (t.tableId) byTable.set(t.tableId, [...(byTable.get(t.tableId) ?? []), t]);
    else quick.push(t);
  }
  return {
    ...floor,
    quickTickets: [...floor.quickTickets, ...quick],
    areas: floor.areas.map((a) => ({
      ...a,
      tables: a.tables.map((t) => {
        const add = byTable.get(t.id);
        if (!add) return t;
        const tickets = [...t.tickets, ...add];
        return { ...t, tickets, state: t.state === 'EMPTY' || t.state === 'DIRTY' ? (add.some((x) => x.itemCount > 0) ? 'OPEN' : 'WAITING') : t.state, minutesOpen: t.minutesOpen ?? 0 };
      }),
    })),
  };
}
