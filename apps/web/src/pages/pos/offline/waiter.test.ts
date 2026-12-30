import { expect, it } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import type { FloorView } from '../../../lib/posFloor';
import type { TerminalOps } from '../../../lib/posTicketOps';
import { applyOptimistic } from '../ticketModel';
import { fromHubTicket, hubView, seenAtHub } from './hub/adapt';
import { withLocalTickets } from './localFloor';
import type { OutboxEntry } from './outbox';
import { offlineWaiterRoute, waiterChoices, withHubWaiter, withPendingWaiter } from './waiter';

const ops = { can: { viewAllTickets: true }, offlineOps: { moveTable: false, soleTerminal: false, setWaiter: true } } as unknown as TerminalOps;
const hub = { role: 'client', light: 'green', route: 'hub', setWaiter: true as const, shellCode: null };
const entry = (over: Partial<OutboxEntry> = {}) => ({ seq: 1, opId: 'op', ticketId: 't', kind: 'COMMAND', state: 'queued', offline: true,
  membershipId: 'm-ali', staffName: 'Ali Demir', createdAt: '2026-12-30T10:00:00.000Z', terminalId: 'k', attempts: 0,
  cmd: { type: 'SET_WAITER', membershipId: 'm-ayse' }, waiterName: 'Ayşe Yılmaz', ...over }) as OutboxEntry;
const ticket = { id: 't', number: 7, status: 'OPEN', version: 3, tableId: 'a', tableName: 'Masa 1', orderType: 'DINE_IN', openedAt: '2026-12-30T09:00:00.000Z',
  lines: [], payments: [], total: 0, taxTotal: 0, paidTotal: 0, itemCount: 0, waiterMembershipId: 'm-ali', ownerMembershipId: 'm-ali', waiterName: 'Ali Demir' } as unknown as Ticket;
const moved = { waiterMembershipId: 'm-ayse', ownerMembershipId: 'm-ayse', waiterName: 'Ayşe Yılmaz' };

it('sunucu bildirmeden, çevrimdışı satış kapalıyken ya da işlemi tanımayan ana kasada kapalıdır', () => {
  expect(offlineWaiterRoute({ ops, hub, enabled: true })).toBe('hub');
  expect(offlineWaiterRoute({ ops, hub: { ...hub, role: 'none', route: null, light: null }, enabled: true })).toBe('local');
  expect(offlineWaiterRoute({ ops, hub: { ...hub, role: 'hub' }, enabled: true })).toBe('local');
  expect(offlineWaiterRoute({ ops, hub, enabled: false })).toBeNull();
  expect(offlineWaiterRoute({ ops: { ...ops, offlineOps: { moveTable: true, soleTerminal: true } }, hub, enabled: true })).toBeNull();
  expect(offlineWaiterRoute({ ops: null, hub, enabled: true })).toBeNull();
  for (const x of [{ setWaiter: undefined }, { light: 'red' }, { route: 'local' }, { shellCode: 'BUSY' }]) expect(offlineWaiterRoute({ ops, hub: { ...hub, ...x }, enabled: true })).toBeNull();
});

it('başkasını seçmek atama ve bütün adisyonları görme yetkisi ister: devreden kişi hesabı kaybedip ödemeyi takmasın', () => {
  const staff = [{ membershipId: 'm-ali' }, { membershipId: 'm-ayse' }];
  const ids = (assign: boolean, all?: boolean) => waiterChoices(staff, 'm-ali', assign, all).map(s => s.membershipId);
  expect(ids(true, true)).toEqual(['m-ali', 'm-ayse']);
  expect(ids(false, true)).toEqual(['m-ali']);
  expect(ids(true, false)).toEqual(['m-ali']);
  expect(ids(true)).toEqual(['m-ali']);
});

it('kuyruktaki son seçim adisyonda, masa planında ve ana kasanın yayınında görünür', () => {
  const back = entry({ opId: 'op2', seq: 2, cmd: { type: 'SET_WAITER', membershipId: 'm-ali' }, waiterName: 'Ali Demir' });
  expect(withPendingWaiter(ticket, [entry()])).toMatchObject(moved);
  expect(withPendingWaiter(ticket, [entry({ ticketId: 'baska' })])).toBe(ticket);
  expect(withPendingWaiter(ticket, [entry(), back])).toMatchObject({ waiterMembershipId: 'm-ali', waiterName: 'Ali Demir' });
  const view = applyOptimistic(ticket, [{ opId: 'op', cmd: entry().cmd!, waiterName: 'Ayşe Yılmaz', queued: true, outbox: true }], new Map());
  expect(view).toMatchObject({ ...moved, total: 0, tableId: 'a' });
  const floor = { dayClosed: false, quickTickets: [], areas: [{ id: 'x', name: 'Salon', tables: [{ id: 'a', name: 'Masa 1', state: 'OPEN', tickets: [{ ...ticket, lines: undefined }] }] }] } as unknown as FloorView;
  expect(withLocalTickets(floor, [entry()])!.areas[0].tables[0].tickets[0]).toMatchObject(moved);
  const published = hubView(ticket, [entry()], () => undefined);
  expect(published.ticket).toMatchObject({ ownerMembershipId: 'm-ayse', version: 4 });
  expect(fromHubTicket(published.ticket).ownerMembershipId).toBe('m-ayse');
});

it('ana kasada değişen garson, ikinci kasanın önceden bildiği adisyonda ve masa planında görünür', () => {
  const h = hubView(ticket, [entry()], () => undefined).ticket;
  const row = { ...ticket, lines: undefined };
  const floor = (version = 3) => ({ dayClosed: false, quickTickets: [], areas: [{ id: 'x', name: 'Salon', tables: [{ id: 'a', name: 'Masa 1', state: 'OPEN', tickets: [{ ...row, version }] }] }] }) as unknown as FloorView;
  const seen = (version?: number, list: OutboxEntry[] = []) => withLocalTickets(floor(version), list, [h])!.areas[0].tables[0].tickets[0];
  expect(seen()).toMatchObject(moved);
  expect(seenAtHub(ticket, h, new Set())).toMatchObject(moved);
  expect(withHubWaiter(ticket, h)).toMatchObject(moved);
  // Bu kasanın kendi seçimi yayından sonradır; daha yeni sunucu kaydına eski yayın yazılmaz.
  expect(seen(3, [entry({ cmd: { type: 'SET_WAITER', membershipId: 'm-can' }, waiterName: 'Can' })])).toMatchObject({ ownerMembershipId: 'm-can', waiterName: 'Can' });
  expect(seen(4)).toMatchObject({ ownerMembershipId: 'm-ali', waiterName: 'Ali Demir' });
  // Garson değişmediyse ya da ana kasa bildirmiyorsa satır aynı kalır.
  expect(withHubWaiter(ticket, hubView(ticket, [], () => undefined).ticket)).toBe(ticket);
  expect(withHubWaiter(ticket, { ...h, ownerMembershipId: undefined })).toBe(ticket);
  // Adı bildirmeyen eski ana kasada eski garsonun adı kalmaz.
  expect(withHubWaiter(ticket, { ...h, waiterName: undefined })).toMatchObject({ ownerMembershipId: 'm-ayse', waiterName: null });
});
