/**
 * Yerel merkez: `HubTicket` ↔ ekran adisyonu dönüşümünün TEK yeri.
 *
 * - Ana kasa: kendi bildiği adisyondan (sunucu hali + kuyruktaki işlemler)
 *   yayına giden `HubTicket` ve `base` denetimi için kalem durumu.
 * - İstemci: yayındaki `HubTicket`'tan ekran adisyonu ve masa planı kaydı.
 *   İstemcinin kendi bekleyen işlemleri yayının ÜZERİNE uygulanır; yayında
 *   istemcinin kendi kuyruğundan gelen geçici kalemler atlanır (iki kez görünmesin).
 */
import { lineTotal, type SaleItem, type SaleOptionGroup, type Ticket, type TicketCommand, type TicketLine } from '../../../../lib/pos';
import type { FloorTicket, FloorView } from '../../../../lib/posFloor';
import { mergeUnits } from '../../../../lib/posOptions';
import type { PriceRules } from '../../automaticPricing';
import { applyOptimistic, vatOf } from '../../ticketModel';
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
/** Ana kasanın kendi menü paketi (başka cihazın eklediği kalemi tamamlamak için). */
export interface HubMenu {
  /** Servis ve kampanya kuralları (son bilinen). */
  rules?: PriceRules | null;
  items: ReadonlyMap<string, SaleItem>;
  groups: ReadonlyMap<string, SaleOptionGroup>;
}

const scaled = (l: HubLine, quantity: number): HubLine =>
  l.unitPrice !== undefined ? { ...l, quantity, total: lineTotal(l.unitPrice, quantity) } : l.total !== undefined && l.quantity ? { ...l, quantity, total: Math.round((l.total / l.quantity) * quantity) } : { ...l, quantity };

/**
 * Ana kasadaki adisyon adı: masa adı (aktarılan açılışta ana kasanın kendi masa planından,
 * `localTicket`), yoksa sunucu numarası; masasız (paket, hızlı satış) geçici adisyonda
 * başka cihazınki ise "<cihaz> · Ç-n".
 */
export function hubLabel(base: { tableName?: string | null; number?: number; tempNumber?: number | null; terminalName?: string | null }): string {
  if (base.tableName) return base.tableName;
  if (base.number) return `#${base.number}`;
  if (base.tempNumber) return base.terminalName ? `${base.terminalName} · Ç-${base.tempNumber}` : `Ç-${base.tempNumber}`;
  return base.terminalName ? `${base.terminalName} · Adisyon` : 'Adisyon';
}

/**
 * Kuyruktaki eklemenin kalemleri. Ürün ana kasanın menüsündeyse ekranla aynı
 * hesap (ad, seçenekler, fiyat, KDV; adet dağıtımında `tmp-<op>-<k>`); yoksa
 * yalın kalem, `incomplete` işaretli. Bunlar yayındır, imzaya girmez.
 */
function addedLines(e: OutboxEntry, a: AddItem, itemName: (id: string) => string | undefined, menu?: HubMenu): HubLine[] {
  const item = a.menuItemId ? menu?.items.get(a.menuItemId) : undefined;
  if (item && menu) {
    const v = applyOptimistic(null, [{ opId: e.opId, cmd: a, queued: true }], menu.items, menu.groups);
    if (v?.lines.length) {
      return v.lines.map((l) => ({
        id: l.id, name: l.name, quantity: l.quantity, note: l.note, total: l.displayTotal ?? l.total,
        menuItemId: l.menuItemId, unitPrice: l.displayUnitPrice ?? l.unitPrice, taxRateBp: l.taxRateBp,
        ...(l.children?.length ? { options: l.children.map((c) => c.name) } : {}),
      }));
    }
  }
  const name = (a.menuItemId && itemName(a.menuItemId)) || 'Ürün';
  const base = { name, note: a.note?.trim() || null, menuItemId: a.menuItemId ?? null, incomplete: true as const };
  if (a.units?.length) return mergeUnits(a.units).map(({ unit, quantity }, k) => ({ ...base, id: `${pendingLineId(e.opId)}-${k}`, quantity, note: unit.note?.trim() || null }));
  return [{ ...base, id: pendingLineId(e.opId), quantity: a.quantity ?? 1 }];
}

export function hubView(base: Ticket & { tempNumber?: number }, entries: OutboxEntry[], itemName: (id: string) => string | undefined, menu?: HubMenu): HubTicketView {
  let lines: HubLine[] = base.lines.map((l) => ({
    id: l.id, name: l.name, quantity: l.quantity, note: l.note, ...(l.sent ? { sent: true } : {}), total: l.displayTotal ?? l.total,
    menuItemId: l.menuItemId, unitPrice: l.displayUnitPrice ?? l.unitPrice, taxRateBp: l.taxRateBp,
    ...(l.children?.length ? { options: l.children.map((c) => c.name) } : {}),
  }));
  let open = base.status === 'OPEN';
  // §24: ödenen = sunucuda ödenen + bekleyen + kuyruktaki nakit ödemeler.
  let paid = (base.paidTotal ?? 0) + (base.pendingTotal ?? 0);
  const paidOps: Record<string, number> = {};
  for (const e of entries) {
    const c = e.cmd;
    if (!c) continue;
    if (c.type === 'ADD_ITEM') {
      lines = [...lines, ...addedLines(e, c as AddItem, itemName, menu)];
    } else if (c.type === 'SET_QUANTITY' && 'lineId' in c) {
      lines = c.quantity <= 0 ? lines.filter((l) => l.id !== c.lineId) : lines.map((l) => (l.id === c.lineId ? scaled(l, c.quantity) : l));
    } else if (c.type === 'UPDATE_LINE' && 'lineId' in c) {
      lines = lines.map((l) => {
        if (l.id !== c.lineId) return l;
        const next = c.quantity !== undefined ? scaled(l, c.quantity) : l;
        // Seçim değişikliği: yeni fiyatı ana kasa bilemez (sunucu hesaplar).
        return { ...next, ...(c.note !== undefined ? { note: c.note?.trim() || null } : {}), ...(c.options || c.components ? { incomplete: true as const } : {}) };
      });
    } else if (c.type === 'REMOVE_LINE' && 'lineId' in c) {
      lines = lines.filter((l) => l.id !== c.lineId);
    } else if (c.type === 'SET_NOTE' && 'lineId' in c) {
      lines = lines.map((l) => (l.id === c.lineId ? { ...l, note: c.note?.trim() || null } : l));
    } else if (c.type === 'SEND') {
      const only = c.lineIds?.length ? new Set(c.lineIds) : null;
      lines = lines.map((l) => (!only || only.has(l.id) ? { ...l, sent: true } : l));
    } else if (c.type === 'PAY') {
      const amount = typeof c.amount === 'number' ? c.amount : 0;
      paid += amount;
      paidOps[e.opId] = amount;
      if (e.closes) open = false;
    }
  }
  const label = hubLabel(base);
  // Kalan ana kasanın kendi ekranındaki tutardan: servis, indirim ve kampanya dahil.
  const ops = entries.flatMap((e) => (e.cmd ? [{ opId: e.opId, cmd: e.cmd, createdAt: e.createdAt, queued: true, outbox: true, closes: false }] : []));
  const priced = menu && !lines.some((l) => l.incomplete) ? applyOptimistic(base, ops, menu.items, menu.groups, menu.rules) : base;
  const adjusted = !!priced && (!!priced.localPriceIssue || !!priced.serviceCharge?.value || !!priced.discount || !!priced.promoTotal || priced.lines.some((l) => l.treat || l.discount));
  const ticket: HubTicket = {
    id: base.id,
    tableId: base.tableId ?? null,
    label,
    ...(base.tempNumber ? { tempNumber: base.tempNumber } : {}),
    ...(base.number ? { number: base.number } : {}),
    version: base.version + entries.length,
    lines,
    total: adjusted ? priced.total : lines.reduce((n, l) => n + (l.total ?? 0), 0),
    ...(adjusted ? { priceIncomplete: true as const } : {}),
    paid,
    ...(Object.keys(paidOps).length ? { paidOps } : {}),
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
/** Yayındaki ödenen, cihazın kendi kuyruğundaki ödemeler hariç (ekran onları kendi kuyruğundan sayar). */
function paidSeen(h: HubTicket, ownOps: ReadonlySet<string>): number {
  if (typeof h.paid !== 'number') return 0;
  let own = 0;
  for (const [opId, amount] of Object.entries(h.paidOps ?? {})) if (ownOps.has(opId) && typeof amount === 'number') own += amount;
  return Math.max(0, h.paid - own);
}

export function fromHubTicket(h: HubTicket, ownOps: ReadonlySet<string> = new Set()): HubLocalTicket {
  const lines: TicketLine[] = h.lines
    .filter((l) => !(isTmpLine(l.id) && ownOps.has(tmpOwner(l.id) ?? '')))
    .map((l): TicketLine & { incomplete?: true } => {
      const total = typeof l.total === 'number' ? l.total : 0;
      const unit = typeof l.unitPrice === 'number' ? l.unitPrice : l.quantity ? Math.round(total / l.quantity) : 0;
      const opts = Array.isArray(l.options) ? l.options.filter((x): x is string => typeof x === 'string') : [];
      // Ana kasa ürünü kendi menüsünde bulamadıysa kalem yalın gösterilir ve işaretlenir.
      const incomplete = l.incomplete === true || typeof l.total !== 'number';
      return {
        id: l.id, menuItemId: typeof l.menuItemId === 'string' ? l.menuItemId : null,
        name: `${l.name}${opts.length ? ` (${opts.join(', ')})` : ''}${incomplete ? ' · eksik bilgi' : ''}`,
        code: null, categoryName: null, unitPrice: unit, quantity: l.quantity, total, taxRateBp: typeof l.taxRateBp === 'number' ? l.taxRateBp : 0,
        addedByName: '', kind: 'ITEM', note: l.note, configKey: null, children: [], displayUnitPrice: unit, displayTotal: total, sent: !!l.sent,
        ...(incomplete ? { incomplete: true as const } : {}),
      };
    });
  const at = new Date(0).toISOString();
  return {
    id: h.id,
    number: h.number ?? 0,
    ...(h.tempNumber ? { tempNumber: h.tempNumber } : {}),
    localOnly: true,
    fromHub: true,
    ...(h.priceIncomplete ? { localPriceIssue: 'INCOMPLETE' as const } : {}),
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
    taxTotal: lines.reduce((n, l) => n + vatOf(l.total, l.taxRateBp), 0),
    // §24: ana kasanın bildirdiği ödenen; kalan buna göre (ikinci kasa nakit alırken `expectedRemaining`).
    paidTotal: paidSeen(h, ownOps),
    ...(typeof h.paid === 'number' ? { remaining: Math.max(0, lines.reduce((n, l) => n + l.total, 0) - paidSeen(h, ownOps)) } : {}),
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
