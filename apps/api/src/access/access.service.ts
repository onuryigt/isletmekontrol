import { Injectable } from '@nestjs/common';

import { PrismaService } from '../db/prisma.service';
import { effectiveAccountState } from '../billing/account-state';
import { enabledModules } from '../modules/modules';
import { Access } from './access';

export type AccessLoadResult =
  | { ok: true; access: Access; accountStatus: string; statusReason?: string }
  | { ok: false; reason: 'NOT_MEMBER' };

/** Bir kullanıcının seçtiği hesaptaki yetkisini yükler. */
@Injectable()
export class AccessService {
  constructor(private readonly db: PrismaService) {}

  async load(userId: string, accountId: string): Promise<AccessLoadResult> {
    return this.db.run({ userId, accountId }, async (tx) => {
      const membership = await tx.membership.findFirst({
        where: { userId, status: 'ACTIVE' },
        include: {
          account: { select: { status: true, trialEndsAt: true, accessEndsAt: true, trialDeniedReason: true, deletionScheduledFor: true } },
          role: { include: { permissions: true } },
          units: { include: { branch: { select: { id: true, businessId: true } } } },
        },
      });
      if (!membership) return { ok: false, reason: 'NOT_MEMBER' } as const;
      const moduleRows = await tx.accountModule.findMany({ select: { module: true, enabled: true } });
      const access = new Access({
        userId,
        accountId,
        membershipId: membership.id,
        roleId: membership.roleId,
        isOwner: membership.role.isOwner,
        permissions: membership.role.permissions.map((p) => ({
          permission: p.permission,
          scope: p.scope,
        })),
        unitBusinessIds: membership.units.filter((u) => u.businessId).map((u) => u.businessId!),
        unitBranches: membership.units
          .filter((u) => u.branch)
          .map((u) => ({ branchId: u.branch!.id, businessId: u.branch!.businessId })),
        modules: enabledModules(moduleRows),
      });
      // Deneme ya da ödenmiş dönem bittiyse saklanan durum ne olursa olsun salt okunur.
      const state = effectiveAccountState(membership.account);
      return { ok: true, access, accountStatus: state.status, statusReason: state.reason } as const;
    });
  }
}
