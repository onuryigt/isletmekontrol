/**
 * Yerel merkez testleri için ortak sahteler: bellek içi adisyon modeli ve
 * kuyruk (runtime'ın yerine), sahte saat. Yalnız testlerde kullanılır.
 */
import { memoryDb, type PosDb } from '../idb';
import { OutboxFullError } from '../outbox';
import type { HubEntry, HubTicket, RelayedOutboxEntry } from './protocol';
import { HubServer, otherTillTotal, type HubServerDeps, type HubTicketView, idbRelayLog, type RelayLog } from './server';

export const uuid = () => crypto.randomUUID();

export interface FakeHub {
  server: HubServer;
  queue: RelayedOutboxEntry[];
  tickets: Map<string, HubTicketView>;
  clock: { t: number };
  db: PosDb;
  limit: { n: number };
}

/** Ana kasa: `db` paylaşılırsa yeniden başlama sınanır (kuyruk ve günlük kalır). */
export function fakeHub(o: { moveTable?: HubServerDeps['moveTable']; cloudPayment?: HubServerDeps['cloudPayment']; db?: PosDb; queue?: RelayedOutboxEntry[]; tickets?: Map<string, HubTicketView>; clock?: { t: number }; boot?: string; relayLog?: RelayLog; limit?: number } = {}): FakeHub {
  const db = o.db ?? memoryDb();
  const queue = o.queue ?? [];
  const tickets = o.tickets ?? new Map<string, HubTicketView>();
  const clock = o.clock ?? { t: Date.parse('2026-12-20T10:00:00Z') };
  const limit = { n: o.limit ?? 500 };
  let temp = 0;
  const server = new HubServer({
    cloudPayment: o.cloudPayment,
    terminalId: 'hub-1',
    name: 'Ana kasa',
    app: 'test',
    boot: o.boot ?? uuid(),
    now: () => clock.t,
    relayLog: o.relayLog ?? idbRelayLog(db),
    moveTable: o.moveTable,
    ticket: (id) => tickets.get(id) ?? null,
    tableTicket: (tableId) => [...tickets.values()].find((v) => v.open && v.ticket.tableId === tableId)?.ticket.id ?? null,
    queued: (opId) => queue.some((q) => q.opId === opId),
    otherPayments: (id, terminalId) => otherTillTotal(queue.filter(q => q.ticketId === id), terminalId),
    enqueue: async (e) => {
      if (queue.length >= limit.n) throw new OutboxFullError();
      queue.push(e);
      applyToModel(tickets, e);
    },
    assignTempNumber: async () => ++temp,
  });
  return { server, queue, tickets, clock, db, limit };
}

function applyToModel(tickets: Map<string, HubTicketView>, e: RelayedOutboxEntry) {
  if (e.kind === 'OPEN') {
    const ticket: HubTicket = { id: e.ticketId, tableId: e.open?.tableId ?? null, label: `Ç-${e.open?.tempNumber}`, tempNumber: e.open?.tempNumber, version: 0, lines: [], total: 0, lockedBy: null };
    tickets.set(e.ticketId, { ticket, open: true, lines: [] });
    return;
  }
  const v = tickets.get(e.ticketId);
  if (!v || !e.cmd) return;
  if (e.cmd.type === 'MOVE_TABLE') {
    v.ticket = { ...v.ticket, tableId: e.cmd.tableId, version: v.ticket.version + 1 };
  }
  if (e.cmd.type === 'ADD_ITEM') {
    const line = { id: `tmp-${e.opId}`, name: e.cmd.menuItemId ?? '?', quantity: e.cmd.quantity ?? 1, note: e.cmd.note ?? null, sent: false };
    v.lines = [...v.lines, line];
    v.ticket = { ...v.ticket, lines: [...v.ticket.lines, line], version: v.ticket.version + 1 };
  }
  if (e.cmd.type === 'SET_QUANTITY') {
    const { lineId, quantity } = e.cmd;
    v.lines = v.lines.map((l) => (l.id === lineId ? { ...l, quantity } : l));
    v.ticket = { ...v.ticket, lines: v.ticket.lines.map((l) => (l.id === lineId ? { ...l, quantity } : l)), version: v.ticket.version + 1 };
  }
}

export function openEntry(o: { ticketId?: string; tableId?: string; terminalId?: string; tempNumber?: number } = {}): HubEntry {
  const ticketId = o.ticketId ?? uuid();
  return {
    opId: uuid(),
    ticketId,
    kind: 'OPEN',
    open: { id: ticketId, ...(o.tableId ? { tableId: o.tableId } : {}), ...(o.tempNumber ? { tempNumber: o.tempNumber } : {}) },
    membershipId: 'm-ayse',
    staffName: 'Ayşe',
    createdAt: '2026-12-20T10:00:00.000Z',
    origin: { terminalId: o.terminalId ?? 'kasa-2', deviceTime: '2026-12-20T10:00:00.000Z' },
  };
}

export function cmdEntry(ticketId: string, cmd: HubEntry['cmd'], over: Partial<HubEntry> = {}): HubEntry {
  return {
    opId: uuid(),
    ticketId,
    kind: 'COMMAND',
    cmd,
    membershipId: 'm-ayse',
    staffName: 'Ayşe',
    createdAt: '2026-12-20T10:00:01.000Z',
    origin: { terminalId: 'kasa-2', deviceTime: '2026-12-20T10:00:01.000Z' },
    ...over,
  };
}

export const req = (entry: HubEntry, requestId: string = uuid()) => ({ v: 1, app: 'test', requestId, entry });

/** `localStorage` yerine (isteğe bağlı kota ile). */
export function memStore(quota = Infinity) {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const size = [...m.entries()].reduce((n, [kk, vv]) => n + (kk === k ? 0 : vv.length), 0) + v.length;
      if (size > quota) throw new DOMException('dolu', 'QuotaExceededError');
      m.set(k, v);
    },
    removeItem: (k: string) => {
      m.delete(k);
    },
  };
}
