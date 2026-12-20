/**
 * Yerel merkez: `HubTicket` ↔ ekran adisyonu dönüşümünün TEK yeri.
 *
 * - Ana kasa: kendi bildiği adisyondan (sunucu hali + kuyruktaki işlemler)
 *   yayına giden `HubTicket` ve `base` denetimi için kalem durumu.
 * - İstemci: yayındaki `HubTicket`'tan ekran adisyonu ve masa planı kaydı.
 *   İstemcinin kendi bekleyen işlemleri yayının ÜZERİNE uygulanır; yayında
 *   istemcinin kendi kuyruğundan gelen geçici kalemler atlanır (iki kez görünmesin).
 */
import type { FloorTicket, FloorView } from '../../../../lib/posFloor';
import type { Ticket, TicketCommand, TicketLine } from '../../../../lib/pos';
import { isTmpLine, type OutboxEntry, tmpOwner } from '../outbox';
import type { HubLine, HubTicket } from './protocol';
import type { HubTicketView } from './server';

// ------------------------------------------------------------ ana kasa → yayın

type AddItem = Extract<TicketCommand, { type: 'ADD_ITEM' }>;

/** Kuyruktaki eklemenin ana kasada görünen geçici kalem kimliği. */
export const pendingLineId = (opId: string) => `tmp-${opId}`;

/**
 * Ana kasanın bildiği adisyon. `base`: sunucudan son bilinen hal ya da kuyruktaki
 * açılıştan yerel adisyon; `entries`: bu adisyonun kuyruktaki kayıtları (sırayla).
 */
export function hubView(base: Ticket & { tempNumber?: number }, entries: OutboxEntry[], itemName: (id: string) => string | undefined): HubTicketView {
  let lines: HubLine[] = base.lines.map((l) => ({ id: l.id, name: l.name, quantity: l.quantity, note: l.note, ...(l.sent ? { sent: true } : {}), total: l.displayTotal ?? l.total }));
  let open = base.status === 'OPEN';
  for (const e of entries) {
    const c = e.cmd;
    if (!c) continue;
    if (c.type === 'ADD_ITEM') {
      const a = c as AddItem;
      const qty = a.units?.length ?? a.quantity ?? 1;
      lines = [...lines, { id: pendingLineId(e.opId), name: (a.menuItemId && itemName(a.menuItemId)) || 'Ürün', quantity: qty, note: a.note?.trim() || null }];
    } else if (c.type === 'SET_QUANTITY' && 'lineId' in c) {
      lines = lines.map((l) => (l.id === c.lineId ? { ...l, quantity: c.quantity } : l));
    } else if (c.type === 'REMOVE_LINE' && 'lineId' in c) {
      lines = lines.filter((l) => l.id !== c.lineId);
    } else if (c.type === 'SET_NOTE' && 'lineId' in c) {
      lines = lines.map((l) => (l.id === c.lineId ? { ...l, note: c.note?.trim() || null } : l));
    } else if (c.type === 'SEND') {
      lines = lines.map((l) => ({ ...l, sent: true }));
    } else if (c.type === 'PAY' && e.closes) {
      open = false;
    }
  }
  const label = base.tableName ? base.tableName : base.number ? `#${base.number}` : base.tempNumber ? `Ç-${base.tempNumber}` : 'Adisyon';
  const ticket: HubTicket = {
    id: base.id,
    tableId: base.tableId ?? null,
    label,
    ...(base.tempNumber ? { tempNumber: base.tempNumber } : {}),
    ...(base.number ? { number: base.number } : {}),
    version: base.version + entries.length,
    lines,
    total: lines.reduce((n, l) => n + (l.total ?? 0), 0),
    lockedBy: null,
  };
  return {
    ticket,
    open,
    lines: lines.map((l) => ({ id: l.id, quantity: l.quantity, note: l.note, sent: l.sent })),
  };
}

// ------------------------------------------------------------ yayın → istemci

/** Ekrandaki adisyon (yerel sayılır: `localOnly`; sunucu hali gelince yerini alır). */
export type HubLocalTicket = Ticket & { localOnly: true; tempNumber?: number; fromHub: true };

/**
 * Yayındaki adisyon → ekran adisyonu. `ownOps`: istemcinin kendi kuyruğundaki
 * işlem kimlikleri (bu işlemlerin ana kasadaki geçici kalemleri atlanır; ekran
 * onları kendi kuyruğundan gösterir).
 */
export function fromHubTicket(h: HubTicket, ownOps: ReadonlySet<string> = new Set()): HubLocalTicket {
  const lines: TicketLine[] = h.lines
    .filter((l) => !(isTmpLine(l.id) && ownOps.has(tmpOwner(l.id) ?? '')))
    .map((l) => {
      const total = l.total ?? 0;
      const unit = l.quantity ? Math.round(total / l.quantity) : 0;
      return {
        id: l.id, menuItemId: null, name: l.name, code: null, categoryName: null, unitPrice: unit, quantity: l.quantity, total, taxRateBp: 0,
        addedByName: '', kind: 'ITEM', note: l.note, configKey: null, children: [], displayUnitPrice: unit, displayTotal: total, sent: !!l.sent,
      };
    });
  const at = new Date(0).toISOString();
  return {
    id: h.id,
    number: h.number ?? 0,
    ...(h.tempNumber ? { tempNumber: h.tempNumber } : {}),
    localOnly: true,
    fromHub: true,
    status: 'OPEN',
    version: 0,
    orderType: h.tableId ? 'DINE_IN' : 'TAKEAWAY',
    openedAt: at,
    openedByName: '',
    closedAt: null,
    closedByName: null,
    terminalName: null,
    businessDate: null,
    total: lines.reduce((n, l) => n + l.total, 0),
    taxTotal: 0,
    paidTotal: 0,
    changeGiven: 0,
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    customerLabel: null,
    hasSale: false,
    lines,
    payments: [],
    tableId: h.tableId,
    tableName: h.tableId ? h.label : null,
    areaName: null,
    guestCount: null,
    customerName: null,
    waiterMembershipId: null,
    waiterName: h.lockedBy?.staffName ?? null,
    billRequestedAt: null,
    payingAt: null,
    lastOrderAt: null,
    lock: null,
  };
}

function floorTicket(h: HubTicket): FloorTicket {
  return {
    id: h.id,
    number: h.number ?? 0,
    ...(h.tempNumber ? { tempNumber: h.tempNumber } : {}),
    version: 0,
    tableId: h.tableId,
    total: h.total,
    itemCount: h.lines.reduce((n, l) => n + l.quantity, 0),
    guestCount: null,
    customerName: null,
    customerLabel: null,
    waiterMembershipId: null,
    waiterName: h.lockedBy?.staffName ?? null,
    openedAt: new Date(0).toISOString(),
    openedByName: '',
    lastOrderAt: null,
    billRequestedAt: null,
    payingAt: null,
    lock: null,
  };
}

/** Masa planına ana kasanın bildiği (bu cihazın görmediği) adisyonları ekler. */
export function withHubTickets(floor: FloorView | null, hub: readonly HubTicket[]): FloorView | null {
  if (!floor || !hub.length) return floor;
  const known = new Set([...floor.quickTickets.map((t) => t.id), ...floor.areas.flatMap((a) => a.tables.flatMap((t) => t.tickets.map((x) => x.id)))]);
  const fresh = hub.filter((h) => !known.has(h.id));
  if (!fresh.length) return floor;
  const byTable = new Map<string, FloorTicket[]>();
  const quick: FloorTicket[] = [];
  for (const h of fresh) {
    const t = floorTicket(h);
    if (h.tableId) byTable.set(h.tableId, [...(byTable.get(h.tableId) ?? []), t]);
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
        return { ...t, tickets: [...t.tickets, ...add], state: t.state === 'EMPTY' || t.state === 'DIRTY' ? (add.some((x) => x.itemCount > 0) ? 'OPEN' : 'WAITING') : t.state, minutesOpen: t.minutesOpen ?? 0 };
      }),
    })),
  };
}

/**
 * İmza bulutun doğruladığı gövdeyle aynı olsun diye açılışın yalnız sunucuya
 * giden alanları (`hub.sign.ts`: id, tableId, guestCount, customerName).
 */
export function signedOpen(o: NonNullable<OutboxEntry['open']>): NonNullable<OutboxEntry['open']> {
  return {
    id: o.id,
    ...(o.tableId ? { tableId: o.tableId } : {}),
    ...(o.guestCount ? { guestCount: o.guestCount } : {}),
    ...(o.customerName ? { customerName: o.customerName } : {}),
  };
}
