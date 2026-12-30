import { expect, it } from 'vitest';
import type { FloorView } from '../../../lib/posFloor';
import type { TerminalOps } from '../../../lib/posTicketOps';
import { checkOfflineMove, offlineMoveRoute, type MoveRoute, type PendingMove } from './tableMove';

const ops = { can: { moveTable: true, approve: false }, rules: [], offlineOps: { moveTable: true, soleTerminal: false } } as unknown as TerminalOps;
const hub: MoveRoute = { role: 'client', light: 'green', route: 'hub', moveTable: true, shellCode: null };
const access = { ops, enabled: true, hub };

it('ana kasa desteği, bağlantı ve şube ayarı birlikte gerekir', () => {
  expect(offlineMoveRoute(access)).toBe('hub');
  expect(offlineMoveRoute({ ...access, enabled: false })).toBeNull();
  expect(offlineMoveRoute({ ...access, ops: { ...ops, offlineOps: undefined } })).toBeNull();
  expect(offlineMoveRoute({ ...access, ops: { ...ops, can: { ...ops.can, moveTable: false } } })).toBeNull();
  expect(offlineMoveRoute({ ...access, ops: { ...ops, rules: [{ action: 'MOVE_TABLE', threshold: 0 }] } })).toBeNull();
  for (const change of [{ moveTable: undefined }, { light: 'red' }, { route: 'local' }, { shellCode: 'BUSY' }] as const) {
    expect(offlineMoveRoute({ ...access, hub: { ...hub, ...change } })).toBeNull();
  }
});

it('ana kasasız yalnız sunucunun tek terminal olarak doğruladığı cihaz taşıyabilir', () => {
  const none = { ...hub, role: 'none' as const, route: null, light: null };
  expect(offlineMoveRoute({ ...access, hub: none })).toBeNull();
  expect(offlineMoveRoute({ ...access, hub: none, ops: { ...ops, offlineOps: { moveTable: true, soleTerminal: true } } })).toBe('local');
  expect(offlineMoveRoute({ ...access, hub: { ...none, shellCode: 'HUB_EPOCH' }, ops: { ...ops, offlineOps: { moveTable: true, soleTerminal: true } } })).toBeNull();
  expect(offlineMoveRoute({ ...access, hub: { ...none, role: 'hub' } })).toBe('local');
});

it('kaydetmeden önce güncel kaynak, hedef ve adisyon kilidi denetlenir', () => {
  const source = { id: 'a', tableId: '1' };
  const floor = (change = {}, occupied = false) => ({ areas: [{ tables: [
    { id: '1', tickets: [{ ...source, ...change }] }, { id: '2', tickets: occupied ? [{ id: 'b' }] : [] },
  ] }], quickTickets: [] }) as unknown as FloorView;
  const move: PendingMove = { type: 'MOVE_TABLE', tableId: '2', fromTableId: '1' };
  const check = (view: FloorView, multi = false, cmd = move) => checkOfflineMove(view, cmd, 'a', 'u', 0, multi);
  expect(check(floor())).toBeNull();
  expect(check(floor({}, true))).toBe('TABLE_OCCUPIED');
  expect(check(floor({}, true), true)).toBeNull();
  expect(check(floor(), false, { ...move, fromTableId: null })).toBe('POS_TABLE_MOVED');
  expect(check(floor(), false, { ...move, tableId: '1' })).toBe('POS_TABLE_SAME');
  expect(check(floor(), false, { ...move, tableId: '3' })).toBe('UNKNOWN_TABLE');
  for (const change of [{ hidden: true }, { paymentConflict: true }, { payingAt: 'now' }, { lock: { membershipId: 'v', expiresAt: '2026-12-30T01:00:00Z' } }]) {
    expect(check(floor(change))).toBe('UNAVAILABLE');
  }
});
