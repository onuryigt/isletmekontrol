import { CARD_TERMINAL } from './card-terminal';
import { PosOpsService } from './ops-admin.service';
import { PosPanelTicketsController } from './panel-tickets.controller';
import { PosPanelTicketsService } from './panel-tickets.service';
import { PosPaymentReportsService } from './payment-reports.service';
import type { StaffCtx } from './pos-auth.service';
import { POS_CONTROLLERS, POS_PROVIDERS } from './pos.parts';
import { MyStaffPointsController, PosPaymentExtrasTerminalController, PosStaffAccountReportsController, PosStaffPointsAdminController } from './staff-points.controller';
import * as ops from './ticket-ops';

afterEach(() => jest.restoreAllMocks());

it('terminalde cari ayarı, ödeme sebepleri, yerinde onaycı ve şubenin öncelikli kuralı birlikte döner', async () => {
  const ctx = {
    accountId: 'hesap', businessId: 'işletme', branchId: 'şube', membershipId: 'kasa',
    access: { roleId: 'rol', coversBranch: () => false },
  } as unknown as StaffCtx;
  const manager = {
    membershipId: 'yetkili', fullName: 'Onaycı',
    access: { coversBranch: (p: string) => ['POS_APPROVE', 'POS_PAYMENT_EDIT'].includes(p) },
  };
  const pins = jest.spyOn(ops, 'pinHolders').mockResolvedValue([manager, { ...manager, membershipId: ctx.membershipId }] as never);
  const rule = { action: 'PAYMENT_EDIT', enabled: true };
  const reason = { id: 'sebep', name: 'Deneme düzeltmesi', needsNote: true };
  const tx = {
    posOpsPolicy: { findUnique: jest.fn().mockResolvedValue({ accountsEnabled: true, onlyDefinedDiscounts: true }) },
    posDiscount: { findMany: async () => [] },
    posTicketLine: { findMany: async () => [] },
    posPromotion: { findMany: async () => [] },
    branch: { findUnique: async () => ({ timezone: 'Europe/Istanbul' }) },
    posPaymentMethod: { findMany: async () => [] }, posApprovalRule: { findMany: async () => [{ ...rule, branchId: null, threshold: 100 }, { ...rule, branchId: ctx.branchId, threshold: 50 }] },
    posRemotePolicy: { findUnique: jest.fn().mockResolvedValue({ settings: { rules: [{ ...rule, threshold: 10 }] } }) },
    posTicketEvent: { findMany: async () => [] },
    posSettings: { findUnique: jest.fn().mockResolvedValue({ offline: { enabled: true, moveTable: true } }) },
    posTerminal: { findMany: async () => [{ profile: { role: 'KDS', archivedAt: null } }] },
    posRoleLimit: { findUnique: async () => null },
    posMemberLimit: { findUnique: async () => null },
    posCashLimit: { findMany: async () => [] },
    stockWasteReason: { findMany: async () => [], count: async () => 1 },
    posReason: { findMany: async ({ where }: { where: { kind: string } }) => where.kind === 'PAYMENT_VOID' ? [reason] : [] },
  };
  const db = { run: jest.fn((_scope, read) => read(tx)) };
  const result = await new PosOpsService(db as never, null as never).terminalOps(ctx);
  expect(db.run).toHaveBeenCalledWith({ accountId: ctx.accountId }, expect.any(Function));
  expect(pins).toHaveBeenCalledWith(tx, ctx.accountId);
  expect(tx.posOpsPolicy.findUnique).toHaveBeenCalledWith({ where: { businessId: ctx.businessId } });
  expect(tx.posRemotePolicy.findUnique).toHaveBeenCalledWith({ where: { branchId: ctx.branchId } });
  expect(result.policy).toMatchObject({ accountsEnabled: true, onlyDefinedDiscounts: true });
  expect(result).not.toHaveProperty('cashLimit');
  expect(tx.posSettings.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { businessId: ctx.businessId } }));
  // Mutfak ekranı satış yapmaz: tek satış kasası bu terminaldir.
  expect(result.offlineOps).toEqual({ moveTable: true, setWaiter: true, soleTerminal: true, allowed: false });
  expect(result.rules).toEqual([{ action: rule.action, threshold: 10, scope: 'BRANCH' }]);
  expect(result.local.PAYMENT_EDIT).toEqual([{ membershipId: 'yetkili', name: 'Onaycı' }]);
  expect(result.local.PAYMENT_DELETE).toEqual([]);
  expect(result.reasons.PAYMENT_VOID).toEqual([reason]);
  expect(result.reasons.PAYMENT_EDIT).toEqual(result.reasons.PAYMENT_VOID);
});

it('POS-5 sağlayıcıları ve denetleyicileri kayıtlıdır, özel raporlar genel rapor yolundan önce eşleşir', () => {
  expect(POS_PROVIDERS).toEqual(expect.arrayContaining([
    PosPanelTicketsService, PosPaymentReportsService, expect.objectContaining({ provide: CARD_TERMINAL, useFactory: expect.any(Function) }),
  ]));
  const controllers: readonly unknown[] = POS_CONTROLLERS;
  expect(controllers).toEqual(expect.arrayContaining([
    PosPanelTicketsController, PosPaymentExtrasTerminalController, MyStaffPointsController, PosStaffPointsAdminController, PosStaffAccountReportsController,
  ]));
  expect(controllers.indexOf(PosStaffAccountReportsController)).toBeLessThan(controllers.indexOf(PosPanelTicketsController));
});
