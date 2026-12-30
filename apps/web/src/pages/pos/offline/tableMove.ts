import { lockedByOther, type FloorView } from '../../../lib/posFloor';
import type { TerminalOps } from '../../../lib/posTicketOps';
import type { Ticket, TicketCommand } from '../../../lib/pos';
import type { HubSnapshot } from './hub/link';

export function moveDropText(ticket: Ticket, reason: string) {
  return `#${ticket.number} taşınamadı. ${reason} · ${ticket.tableName || (ticket.tableId ? 'Masayı kontrol edin' : 'Masasız satış')}`;
}

export type MoveRoute = Pick<HubSnapshot, 'role' | 'route' | 'light' | 'shellCode'> & { moveTable?: true };
type MoveAccess = {
  ops?: Pick<TerminalOps, 'offlineOps' | 'can' | 'rules'> | null;
  hub: MoveRoute;
  enabled: boolean;
};

// Yolu seçimde ve kaydetmeden hemen önce güncel yetkiyle yeniden denetle.
// Ana kasaya bağlı cihaz eski bir yetenek duyurusuyla tek başına karar veremez.
export function offlineMoveRoute({ ops, hub, enabled }: MoveAccess) {
  if (!enabled || ops?.offlineOps?.moveTable !== true || ops.can?.moveTable !== true) return null;
  if (!Array.isArray(ops.rules) || (!ops.can.approve && ops.rules.some(r => r.action === 'MOVE_TABLE'))) return null;
  if (hub.shellCode) return null;
  if (hub.role === 'none') return ops.offlineOps.soleTerminal === true ? 'local' : null;
  if (hub.role === 'hub') return 'local';
  return hub.role === 'client' && hub.route === 'hub' && hub.light === 'green' && hub.moveTable === true ? 'hub' : null;
}

export type PendingMove = Extract<TicketCommand, { type: 'MOVE_TABLE' }> & { fromTableId: string | null };

export function checkOfflineMove(
  floor: FloorView | null, move: PendingMove, ticketId: string, member: string, now: number, multiTicket: boolean,
) {
  if (!floor || floor.dayClosed || !member) return 'UNAVAILABLE';
  const tables = floor.areas.flatMap(a => a.tables);
  const target = tables.find(t => t.id === move.tableId);
  if (!target) return 'UNKNOWN_TABLE';
  if (move.fromTableId === move.tableId) return 'POS_TABLE_SAME';
  const source = move.fromTableId === null ? floor.quickTickets : tables.find(t => t.id === move.fromTableId)?.tickets;
  const ticket = source?.find(t => t.id === ticketId);
  if (!ticket || ticket.tableId !== move.fromTableId) return 'POS_TABLE_MOVED';
  if (ticket.hidden || ticket.paymentConflict || ticket.payingAt || lockedByOther(ticket.lock, member, now)) return 'UNAVAILABLE';
  if (target.tickets.some(t => t.id === ticketId || t.hidden || t.paymentConflict)) return 'UNAVAILABLE';
  if (target.tickets.length && multiTicket !== true) return 'TABLE_OCCUPIED';
  return null;
}

/** Yalnız gösterim için. Açılışın asıl masası fiyatlama ve eşitlemede korunur. */
export function pendingTableId(initial: string | null | undefined, entries: readonly import('./outbox').OutboxEntry[]) {
  let tableId = initial ?? null;
  for (const e of entries) {
    if (!e.offline || e.cmd?.type !== 'MOVE_TABLE') continue;
    if (e.state === 'conflict' || e.cmd.fromTableId === undefined) break;
    if (e.cmd.fromTableId === tableId) tableId = e.cmd.tableId;
  }
  return tableId;
}
