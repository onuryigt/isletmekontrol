import { expect, it } from 'vitest';
import type { TerminalOps } from '../../../lib/posTicketOps';
import { dailyLimitReason, dailyUsage, operationHint, type UsageScope } from './opsUsage';

const now = Date.parse('2026-12-30T21:45:00Z');
const usage = { day: '2026-12-31', treatAmount: 1250, voidCount: 2, voidAmount: 2400 };
const ops = { usage, limit: { maxTreatDaily: 2000, maxVoidCountDaily: 5, maxVoidAmountDaily: 3000 },
  can: { treat: true, void: true, waste: true, approve: false }, rules: [] } as unknown as TerminalOps;
const scope: UsageScope = { timezone: 'Europe/Istanbul', membershipId: 'm', pending: [] };
const entry = (type: 'TREAT' | 'VOID_LINE' | 'WASTE_LINE', offlineAmount: number, lineIds = ['a']) => ({
  opId: type, createdAt: '2026-12-30T21:30:00Z', membershipId: 'm', offline: true,
  cmd: { type, lineIds, offlineAmount },
});

it('iptal ve zayi tek sayaçta, ikram ayrı, aynı kayıt bir kez', () => {
  const t = entry('TREAT', 100);
  const pending = [t, t, entry('VOID_LINE', 125), entry('WASTE_LINE', 275, ['a', 'b']),
    { ...t, membershipId: 'other', opId: 'else' }, { ...t, offline: false, opId: 'online' }];
  expect(dailyUsage(usage, { ...scope, pending }, now)).toEqual({ ...usage, treatAmount: 1350, voidCount: 5, voidAmount: 2800 });
  expect(dailyLimitReason(ops, 'LINE_VOID', 1, 1, { ...scope, pending }, now)).toBe('COUNT');
  expect(dailyLimitReason(ops, 'TREAT', 650, 1, { ...scope, pending }, now)).toBeNull();
  expect(dailyLimitReason(ops, 'TREAT', 651, 1, { ...scope, pending }, now)).toBe('TREAT');
});

it('şube günü değişince önceki günün sayacı ve gece yarısından önceki güncel işlem taşınmaz', () => {
  const pending = [{ ...entry('TREAT', 200), createdAt: '2026-12-30T20:59:59Z' }, entry('WASTE_LINE', 25)];
  expect(dailyUsage({ ...usage, day: '2026-12-30' }, { ...scope, pending }, now)).toEqual({
    day: usage.day, treatAmount: 0, voidAmount: 25, voidCount: 1,
  });
});

it('12 saati aşan işlem gönderileceği günden sayılır', () => {
  const pending = [{ ...entry('TREAT', 200), createdAt: '2026-12-30T09:44:59Z' }];
  expect(dailyUsage(usage, { ...scope, pending }, now)?.treatAmount).toBe(1450);
});

it.each(['LINE_VOID', 'WASTE', 'TICKET_CANCEL'] as const)('%s adedi ve kuruş sınırı eşitken izin verir', action => {
  expect(dailyLimitReason(ops, action, 600, 3, scope, now)).toBeNull();
  expect(dailyLimitReason(ops, action, 601, 3, scope, now)).toBe('AMOUNT');
  expect(dailyLimitReason(ops, action, 1, 4, scope, now)).toBe('COUNT');
});

it('eksik kullanım, bilinmeyen saat ve geçersiz tutar sıfıra çevrilmez', () => {
  expect(dailyLimitReason({ ...ops, usage: undefined }, 'TREAT', 1, 1, scope, now)).toBe('UNKNOWN');
  expect(dailyUsage(usage, { ...scope, timezone: 'unknown' }, now)).toBeNull();
  expect(dailyUsage(usage, { ...scope, pending: [entry('WASTE_LINE', -1)] }, now)).toBeNull();
  expect(dailyUsage(usage, scope, now - 3600_000)).toBeNull();
});

it('onaycı limiti aşabilir, işlem yetkisi olmadan onaycı da uyarılır', () => {
  const manager = { ...ops, can: { ...ops.can, approve: true } };
  expect(dailyLimitReason(manager, 'TREAT', 5000, 1, scope, now)).toBeNull();
  expect(operationHint({ ...manager, can: { ...manager.can, treat: false } }, 'TREAT', 1, 1, scope)).toContain('Yetkiniz yok');
});
