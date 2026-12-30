/**
 * POS-10a: masa planına kuyruktaki (sunucuya henüz ulaşmamış) açılışları
 * ekler: çevrimdışı açılan masa dolu, hızlı satış "Ç-2" olarak görünür.
 */
import type { Ticket } from '../../../lib/pos';
import type { FloorTicket, FloorView } from '../../../lib/posFloor';
import { withHubTickets } from './hub/adapt';
import type { HubTicket } from './hub/protocol';
import type { OutboxEntry } from './outbox';
import { withHubWaiter, withPendingWaiter } from './waiter';

type KnownTicket = (ticketId: string) => Pick<Ticket, 'status' | 'version'> | undefined;
type LocalTotal = (ticketId: string) => number | undefined;

function localFloorTicket(open: OutboxEntry, entries: OutboxEntry[], localTotal?: LocalTotal): FloorTicket {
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
    total: localTotal?.(open.ticketId) ?? 0,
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

/** Ödemesi kuyrukta olup cihazda kapanan adisyonlar. */
export const isPaymentConflict = (e: OutboxEntry) => e.state === 'conflict' && e.cmd?.type === 'PAY';

// Yalnız salon görünümü. Yeni tahsilatı engelleyen outbox.closedTickets
// çakışan kapanışları da korur.
const closedIds = (entries: OutboxEntry[]) => new Set(entries.filter((e) => e.closes && e.cmd?.type === 'PAY' && !isPaymentConflict(e)).map((e) => e.ticketId));

/** Kuyruktaki açılışları masa planına ekler (aynı kimlik zaten varsa dokunmaz). */
export function withLocalTickets(
  floor: FloorView | null,
  entries: OutboxEntry[],
  hub: readonly HubTicket[] = [],
  knownTicket?: KnownTicket,
  localTotal?: LocalTotal,
): FloorView | null {
  if (!floor) return null;
  const pending = closedIds(entries);
  const closed = new Set(pending);
  // Eşitleme kapanış yanıtını kuyruğu silmeden önce saklar. Ana kasanın
  // sürümü yerel işlemleri de sayar, bu yüzden eski plan satırını önce çıkar.
  if (knownTicket) {
    const check = (ticket: FloorTicket) => {
      const known = knownTicket(ticket.id);
      if (!known || known.status === 'OPEN') return;
      if (ticket.fromHub || ticket.version <= known.version) closed.add(ticket.id);
    };
    floor.quickTickets.forEach(check);
    floor.areas.forEach(area => area.tables.forEach(table => table.tickets.forEach(check)));
  }
  // Ana kasanın geciken kopyası, bu cihazda kapanmış adisyonu yeniden açmasın.
  const current = hub.filter(t => {
    const known = knownTicket?.(t.id);
    if (pending.has(t.id)) return false;
    if (!known || known.status === 'OPEN') return true;
    // Yalnız görünürlük: kuyruktaki işlemleri sayan version tek başına
    // yeniden açılış kanıtı değildir. Tahsilatın doğrulaması değişmez.
    return (known.status === 'PAID' || known.status === 'MERGED') && typeof t.serverVersion === 'number' &&
      Number.isSafeInteger(t.serverVersion) && t.serverVersion > known.version && t.serverVersion <= t.version;
  });
  const plan = pendingWaiters(pendingMoves(withHubTickets(localPlan(freshAmounts(floor, entries, current, localTotal, knownTicket), entries, closed, localTotal), current), entries), entries);
  const conflicts = new Set(entries.filter(isPaymentConflict).map(e => e.ticketId));
  if (!plan || !conflicts.size) return plan;
  const mark = (t: FloorTicket) => conflicts.has(t.id) ? { ...t, paymentConflict: true } : t;
  return {
    ...plan,
    quickTickets: plan.quickTickets.map(mark),
    areas: plan.areas.map(area => ({ ...area, tables: area.tables.map(table => ({
      ...table, tickets: table.tickets.map(mark),
    })) })),
  };
}

/**
 * Sunucudan bilinen masanın tutarı kesintide eskir. Ana kasanın kuyruğunda işlem varsa ya da sunucunun daha yeni sürümünü biliyorsa
 * onun toplamı, yoksa bu cihazın kendi kuyruğuyla hesabı yazılır. Gizli tutar gizli kalır.
 */
function freshAmounts(floor: FloorView, entries: OutboxEntry[], hub: readonly HubTicket[], localTotal?: LocalTotal, knownTicket?: KnownTicket): FloorView {
  const mirror = new Map(hub.map(h => [h.id, h.serverVersion]));
  const ahead = new Map(hub.filter(h => typeof h.serverVersion === 'number' && !h.priceIncomplete).map(h => [h.id, h]));
  const waiters = new Map(hub.map(h => [h.id, h]));
  const own = new Set(entries.filter(e => e.kind === 'COMMAND').map(e => e.ticketId));
  if (!hub.length && !own.size) return floor;
  const fresh = (row: FloorTicket): FloorTicket => {
    const t = withHubWaiter(row, waiters.get(row.id));
    if (t.hidden) return t;
    const h = ahead.get(t.id);
    // Kuyruğu boşalan ana kasanın yayınında bekleyen işlem yoktur, sunucu sürümü planınkinden yenidir.
    if (h && (h.serverVersion! > t.version || (h.serverVersion === t.version && h.version > h.serverVersion))) return { ...t, total: h.net ?? h.total, itemCount: h.lines.reduce((n, l) => n + l.quantity, 0) };
    // Eldeki kopya planın gerisindeyse hesabı öbür kasaların eklediğini bilmez; plandaki tutar kalır.
    if ((knownTicket?.(t.id)?.version ?? mirror.get(t.id) ?? t.version) < t.version) return t;
    const total = own.has(t.id) ? localTotal?.(t.id) : undefined;
    return total === undefined ? t : { ...t, total };
  };
  return {
    ...floor,
    quickTickets: floor.quickTickets.map(fresh),
    areas: floor.areas.map(a => ({ ...a, tables: a.tables.map(t => t.tickets.length ? { ...t, tickets: t.tickets.map(fresh) } : t) })),
  };
}

function localPlan(floor: FloorView, entries: OutboxEntry[], closed: ReadonlySet<string>, localTotal?: LocalTotal): FloorView {
  floor = removeClosed(floor, closed);
  const opens = entries.filter((e) => e.kind === 'OPEN' && e.open && !closed.has(e.ticketId));
  if (!opens.length) return floor;
  const known = new Set([...floor.quickTickets.map((t) => t.id), ...floor.areas.flatMap((a) => a.tables.flatMap((t) => t.tickets.map((x) => x.id)))]);
  const fresh = opens.filter((e) => !known.has(e.ticketId));
  if (!fresh.length) return floor;
  const byTable = new Map<string, FloorTicket[]>();
  const quick: FloorTicket[] = [];
  for (const e of fresh) {
    const t = localFloorTicket(e, entries, localTotal);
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

/**
 * POS-10b: ödemesi kuyrukta olup cihazda kapanan adisyonlar masa planından
 * çıkar; masada başka adisyon kalmadıysa masa boş görünür (sunucu ödemeyi
 * alınca masa kuralı — temizlenecek ya da boş — sunucudan gelir).
 */
export function withoutClosed(floor: FloorView, entries: OutboxEntry[]): FloorView {
  return removeClosed(floor, closedIds(entries));
}

function removeClosed(floor: FloorView, closed: ReadonlySet<string>): FloorView {
  if (!closed.size) return floor;
  return {
    ...floor,
    quickTickets: floor.quickTickets.filter((t) => !closed.has(t.id)),
    areas: floor.areas.map((a) => ({
      ...a,
      tables: a.tables.map((t) => {
        if (!t.tickets.some((x) => closed.has(x.id))) return t;
        const tickets = t.tickets.filter((x) => !closed.has(x.id));
        return tickets.length ? { ...t, tickets } : { ...t, tickets, state: 'EMPTY' as const, minutesOpen: null };
      }),
    })),
  };
}

function pendingWaiters(plan: FloorView | null, entries: OutboxEntry[]): FloorView | null {
  if (!plan || !entries.some(e => e.cmd?.type === 'SET_WAITER')) return plan;
  const seen = (t: FloorTicket) => withPendingWaiter(t, entries);
  return { ...plan, quickTickets: plan.quickTickets.map(seen), areas: plan.areas.map(a => ({ ...a, tables: a.tables.map(t => ({ ...t, tickets: t.tickets.map(seen) })) })) };
}

// Önce salon ve ana kasa görünümünü birleştir. Kaynak değişmişse eski taşıma
// başka kasanın kararını geçersiz kılmasın. Görünmeyen hedefe adisyon gizleme.
function pendingMoves(plan: FloorView | null, entries: OutboxEntry[]): FloorView | null {
  if (!plan || !entries.some(e => e.offline && e.cmd?.type === 'MOVE_TABLE')) return plan;
  const tables = new Map(plan.areas.flatMap(a => a.tables.map(t => [t.id, t] as const)));
  let quick = plan.quickTickets;
  const stateOf = (tickets: FloorTicket[]) => tickets.some(t => t.payingAt) ? 'PAYING' : tickets.some(t => t.billRequestedAt) ? 'BILL'
    : tickets.some(t => t.itemCount > 0) ? 'OPEN' : 'WAITING';
  const blocked = new Set<string>();
  for (const e of entries) {
    const cmd = e.cmd;
    if (!e.offline || cmd?.type !== 'MOVE_TABLE' || blocked.has(e.ticketId)) continue;
    const source = cmd.fromTableId === null ? null : tables.get(cmd.fromTableId ?? '');
    const dest = tables.get(cmd.tableId);
    const rows = source === null ? quick : source?.tickets;
    const ticket = rows?.find(t => t.id === e.ticketId);
    if (e.state === 'conflict' || !dest || cmd.fromTableId === undefined) {
      blocked.add(e.ticketId);
      continue;
    }
    // Yayın bir veya birkaç kuyruk kaydının önünde olabilir.
    if (!rows || !ticket || ticket.hidden && !ticket.amountUnknown || ticket.tableId !== cmd.fromTableId || source === dest || dest.tickets.some(t => t.id === ticket.id)) continue;
    const left = rows.filter(t => t.id !== ticket.id);
    if (source) tables.set(source.id, left.length ? { ...source, tickets: left, state: stateOf(left) }
      : { ...source, tickets: [], state: 'EMPTY', minutesOpen: null });
    else quick = left;
    // Hızlı satışta kampanya ve servis ücreti değişebilir. Eski tutarı taşımayın.
    const moved = { ...ticket, tableId: dest.id, ...(!source ? { hidden: true, amountUnknown: true, total: 0 } : {}) };
    const tickets = [...dest.tickets, moved];
    tables.set(dest.id, {
      ...dest, tickets, dirtyAt: null, minutesOpen: dest.minutesOpen ?? source?.minutesOpen ?? 0,
      state: stateOf(tickets),
    });
  }
  return { ...plan, quickTickets: quick, areas: plan.areas.map(a => ({ ...a, tables: a.tables.map(t => tables.get(t.id)!) })) };
}
