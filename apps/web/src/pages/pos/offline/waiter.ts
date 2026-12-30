/** Kesintide garson değiştirme (docs/sozlesme/kesintide-garson-degistirme.md). */
import type { Ticket } from '../../../lib/pos';
import type { TerminalOps } from '../../../lib/posTicketOps';
import type { HubTicket } from './hub/protocol';
import type { OutboxEntry } from './outbox';

/** İşlem bu kasada açık mı. İkinci kasa yalnız bu işlemi tanıyan ve yanıt veren ana kasa üzerinden yapar. */
export function offlineWaiterRoute({ ops, hub, enabled }: {
  ops?: Pick<TerminalOps, 'offlineOps'> | null; hub: { role: string; shellCode?: unknown; route?: unknown; light?: unknown; setWaiter?: true }; enabled: boolean;
}): 'local' | 'hub' | null {
  if (!enabled || ops?.offlineOps?.setWaiter !== true || hub.shellCode) return null;
  if (hub.role === 'none' || hub.role === 'hub') return 'local';
  return hub.role === 'client' && hub.route === 'hub' && hub.light === 'green' && hub.setWaiter === true ? 'hub' : null;
}

/** Yalnız kendi adisyonlarını gören kişi hesabı devrederse ödemesini tamamlayamaz: kesintide yalnız kendini seçer. */
export const waiterChoices = <T extends { membershipId: string }>(staff: readonly T[], member: string, canAssign: boolean, viewAll?: boolean): T[] =>
  staff.filter(s => s.membershipId === member || (canAssign && viewAll === true));

type Waiting = { waiterMembershipId?: string | null; ownerMembershipId?: string | null; waiterName?: string | null };

export const assigned = <T extends Waiting>(t: T, membershipId: string | null, name?: string | null): T =>
  ({ ...t, waiterMembershipId: membershipId, ownerMembershipId: membershipId, waiterName: name ?? null });

/** Garson ana kasada değiştiyse bu cihazın bildiği adisyona da yazılır; yayın eldekinden eskiyse yazılmaz. */
export function withHubWaiter<T extends Waiting & { id: string; version: number }>(t: T, h: HubTicket | undefined): T {
  if (!h || h.id !== t.id || h.ownerMembershipId === undefined || !(typeof h.serverVersion === 'number' && h.serverVersion >= t.version)) return t;
  const mine = t.ownerMembershipId !== undefined ? t.ownerMembershipId : t.waiterMembershipId ?? undefined;
  return h.ownerMembershipId === mine ? t : assigned(t, h.ownerMembershipId, h.waiterName);
}

/** Kuyruktaki son seçim, gösterim ve görünürlük için. */
export function withPendingWaiter<T extends Waiting & { id: string }>(t: T, entries: readonly OutboxEntry[]): T {
  const last = entries.filter(e => e.ticketId === t.id && e.cmd?.type === 'SET_WAITER' && e.state !== 'conflict').at(-1);
  return last?.cmd?.type === 'SET_WAITER' ? assigned(t, last.cmd.membershipId, last.waiterName) : t;
}

export const waiterDropText = (ticket: Ticket, reason: string) =>
  `#${ticket.number} garsonu değiştirilemedi. ${reason}${ticket.waiterName ? ` · Garson: ${ticket.waiterName}` : ''}`;
