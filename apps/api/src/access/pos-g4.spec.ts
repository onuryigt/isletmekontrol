import { canHandover } from '../stock/stock-transfers.service';
import { Access } from './access';
import { acceptsNotice } from './notice-access';
import { ROLE_TEMPLATES } from './role-templates';
import { pinVersion } from '../pos/pin';
import { evaluateShift } from '../workforce/shift-issues';
import { policyView } from '../workforce/break-policy.service';
import { BreaksService } from '../workforce/breaks.service';
import type { Tx } from '../db/prisma.service';
import { freeItemPlan, freeItemsToday } from '../pos/staff-points';
import { evaluateTiers } from '../bonus/bonus';
import { joinScope, joinToken } from '../pos/loyalty-join.controller';
import { MemoryRateLimiter } from '../common/rate-limit';

const branch = { id: 's', businessId: 'i' };
const member = (keys: string[]) => new Access({
  userId: 'u', accountId: 'a', membershipId: 'm', roleId: 'r', isOwner: false,
  permissions: keys.map((permission) => ({ permission, scope: 'BRANCH' })),
  unitBusinessIds: [], unitBranches: [{ businessId: 'i', branchId: 's' }],
});

it('A·P-129/04 yenilenen PIN eski oturum sürümüyle eşleşmez', () => {
  expect(pinVersion('ilk özet')).not.toEqual(pinVersion('yeni özet'));
});

it.each(['POS_ORDER_NOTIFY', 'POS_PAYMENT_NOTIFY', 'STOCK_CRITICAL_NOTIFY'] as const)('X-09/21,22,28 %s yalnız aynı hesap ve şubeye gider', (key) => {
  const a = member([key, 'STOCK_VIEW']);
  expect(acceptsNotice(a, 'a', branch, key)).toBe(true);
  expect(acceptsNotice(a, 'b', branch, key)).toBe(false);
  expect(acceptsNotice(a, 'a', { ...branch, id: 'diğer' }, key)).toBe(false);
  expect(acceptsNotice(member(['STOCK_VIEW']), 'a', branch, key)).toBe(false);
  if (key === 'STOCK_CRITICAL_NOTIFY') expect(acceptsNotice(member([key]), 'a', branch, key)).toBe(false);
});

it.each(['BOSS_VIEW', 'PANO_VIEW', 'STOCK_HANDOVER'] as const)('X-09/23,26,29 %s yöneticide açık, personelde kapalı', (key) => {
  for (const role of ROLE_TEMPLATES) {
    expect(role.permissions.some(([p]) => p === key)).toBe(['OWNER', 'BUSINESS_MANAGER', 'BRANCH_MANAGER'].includes(role.key));
  }
});

it.each(['APP', 'QR', 'CODE'] as const)('X-08/05 kapatılan işletmede %s ile mola başlamaz', async (method) => {
  expect(policyView(null).breaksEnabled).toBe(true);
  const findFirst = jest.fn().mockResolvedValue({ breaksEnabled: false });
  const now = new Date('2026-12-14T08:00:00Z');
  const tx = {
    attendanceRecord: { findFirst: async () => ({ clockInAt: now, clockOutAt: null, branch }) },
    attendancePolicy: { findFirst },
  } as unknown as Tx;
  await expect(new BreaksService(null!, null!).startIn(tx, member([]), {}, { method, now })).rejects.toMatchObject({ response: { code: 'BREAK_DISABLED' } });
  expect(findFirst).toHaveBeenCalledWith({ where: { businessId: 'i' } });
});

it('X-21/05 dinlenme, ardışık gün, günlük ve haftalık saat birlikte uyarır', () => {
  const issues = evaluateShift({
    start: new Date('2026-12-15T05:00:00Z'), end: new Date('2026-12-15T13:00:00Z'), timeZone: 'UTC',
    others: [{ id: 'v', branchId: 's', branchName: 'Şube', startsAt: new Date('2026-12-14T16:00:00Z'), endsAt: new Date('2026-12-14T23:00:00Z') }],
    leaves: [], weeklyLimitMinutes: 600, limits: { dailyMaxMinutes: 400, workDays: [], weeklySource: 'ROLE' },
    rules: { minRestHours: 10, restMode: 'WARN', maxConsecutiveDays: 1, consecutiveMode: 'WARN', weeklyMode: 'WARN', dailyMode: 'WARN' },
  });
  expect(issues.filter((i) => i.severity === 'WARN').map((i) => i.kind).sort()).toEqual(['CONSECUTIVE_DAYS', 'DAILY_HOURS', 'REST', 'WEEKLY_HOURS']);
});

it('X-08/13 ürün sınırı aynı ürünü satırlar arasında sayar, gün değişince yenilenir', () => {
  const wallet = { drinkItemId: 'ürün', freeItemLimit: 3, freeItemUsed: 1, drinkDate: new Date('2026-01-02T00:00:00Z'), dailyDate: null, dailyUsed: 0, dailyPoints: 1, balance: 100 };
  const line = { menuItemId: 'ürün', quantity: 1, pointsEach: 3, points: 3 };
  expect(freeItemPlan(wallet, '2026-01-02', [line, { ...line, menuItemId: 'başka' }, { ...line, quantity: 2, points: 6 }]))
    .toMatchObject({ count: 2, cuts: [3, 0, 3], required: 6, used: 3 });
  expect(freeItemsToday(wallet, '2026-01-03').freeItemLeft).toBe(3);
  expect(freeItemPlan({ ...wallet, freeItemLimit: 0 }, '2026-01-02', [line]).required).toBe(3);
});

it('X-08/14 prim yüzdesi yalnız kademedeki ciro matrahına uygulanır', () => {
  expect(evaluateTiers('REVENUE', [{ min: 50, max: 100, rate: 2.5, fixed: 0 }], 150)).toMatchObject({ countedValue: 100, amount: 250 });
});

it('X-L03/13 basılı davetin hesabı veya işletmesi değiştirilemez', () => {
  const before = process.env.JWT_SECRET;
  try {
    process.env.JWT_SECRET = 'x'.repeat(40);
    const token = joinToken('hesap', 'işletme');
    expect(joinScope(token)).toEqual({ accountId: 'hesap', businessId: 'işletme' });
    for (const part of ['hesap', 'işletme']) expect(() => joinScope(token.replace(part, 'diğer'))).toThrow('geçersiz');
  } finally {
    if (before === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = before;
  }
});

it('X-A01/02 kalan hakkı okumak istek tüketmez, sayaçlar bağımsız yenilenir', () => {
  const limiter = new MemoryRateLimiter();
  limiter.hit('api-key:a', 10, 60_000, 100);
  expect(limiter.remaining('api-key:a', 10, 101)).toBe(9);
  expect(limiter.remaining('api-key:a', 10, 102)).toBe(9);
  expect(limiter.remaining('api-key:b', 10, 103)).toBe(10);
  expect(limiter.remaining('api-key:a', 10, 60100)).toBe(10);
});

it('X-09/29 teslim formunda görünür şube ile form izni aynı hesaba ve aynı uca ait olmalı', () => {
  const a = member(['STOCK_HANDOVER']);
  const transfer = { accountId: 'a', sourceBranchId: 's', targetBranchId: 't', sourceBusinessId: 'i', targetBusinessId: 'i', status: 'IN_TRANSIT' as const };
  const seen = new Set(['s']);
  expect(canHandover(a, transfer, seen)).toBe(true);
  expect(canHandover(a, transfer, new Set(['t']))).toBe(false);
  expect(canHandover(member(['STOCK_VIEW']), transfer, seen)).toBe(false);
  expect(canHandover(a, { ...transfer, accountId: 'b' }, seen)).toBe(false);
  expect(canHandover(a, { ...transfer, status: 'CANCELLED' }, seen)).toBe(false);
});
