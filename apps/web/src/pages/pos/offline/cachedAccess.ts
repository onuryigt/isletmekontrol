import type { FloorTicket, FloorView } from '../../../lib/posFloor';

export type CachedAccess = 'all' | 'own' | 'expired' | 'denied';
export type Owner = { ownerMembershipId?: string | null; waiterMembershipId?: string | null; localOnly?: boolean; fromHub?: boolean };

export function mayReadCached(access: CachedAccess, member: string, row: Owner) {
  if (!member || access === 'denied') return false;
  if (access === 'all') return true;
  if (row.ownerMembershipId !== undefined) return row.ownerMembershipId === member || row.ownerMembershipId === null;
  // Eski sunucuda garsonsuz adisyon ortak. Köprüden gelen eski bir
  // kayıtta sahip hiç taşınmaz; bu durumda sahipsiz olduğunu varsayma.
  if (row.waiterMembershipId) return row.waiterMembershipId === member;
  return access === 'own' && row.waiterMembershipId === null && !row.localOnly && !row.fromHub;
}

export function cachedFloor(floor: FloorView, member: string, access: CachedAccess, partial = false, live?: FloorView | null): FloorView {
  const current = new Set(live ? [...live.quickTickets, ...live.areas.flatMap(a => a.tables.flatMap(t => t.tickets))].map(t => t.id) : []);
  const visible = (row: FloorTicket) => current.has(row.id) || mayReadCached(access, member, row);
  const filter = (row: FloorTicket): FloorTicket => {
    if (!visible(row)) return { ...row, hidden: true, amountUnknown: false, total: 0, itemCount: 0, customerLabel: null, customerName: null };
    if (partial && row.hidden) return { ...row, amountUnknown: true };
    return row;
  };
  return {
    ...floor,
    quickTickets: floor.quickTickets.filter(row => !row.hidden && visible(row)),
    areas: floor.areas.map(area => ({ ...area, tables: area.tables.map(table => ({
      ...table, tickets: table.tickets.map(filter),
    })) })),
  };
}
