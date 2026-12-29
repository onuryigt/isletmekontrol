import { branchBlocks } from '../modules/branch-policy';
import { Injectable } from '@nestjs/common';

import { memberSessionGate, type UsedSession } from '../account/member-session-gate';
import { PrismaService } from '../db/prisma.service';
import { effectiveAccountState } from '../billing/account-state';
import { loadModuleState } from '../modules/module-state';
import { loginTypeOf } from '../members/login-type';
import { Access } from './access';
import { regionManagerBranches } from '../network/region-access';

export type AccessLoadResult =
  | { ok: true; access: Access; accountStatus: string; statusReason?: string; /** u-merkez G10: rol iki adımlı doğrulamayı zorunlu kılıyor mu? */ twoFactorRequired?: boolean }
  | { ok: false; reason: 'NOT_MEMBER' | 'SESSION_ENDED' | 'APP_STOPPED' };

/** Bir kullanıcının seçtiği hesaptaki yetkisini yükler. */
@Injectable()
export class AccessService {
  constructor(private readonly db: PrismaService) {}

  /** `session` verilirse (panel isteği) oturumun bu hesapta kapatılmadığı da denetlenir. */
  async load(userId: string, accountId: string, session?: UsedSession): Promise<AccessLoadResult> {
    return this.db.run({ userId, accountId }, async (tx) => {
      const membership = await tx.membership.findFirst({
        where: { userId, status: 'ACTIVE' },
        include: {
          account: { select: { status: true, trialEndsAt: true, accessEndsAt: true, freeAccessFrom: true, freeAccessUntil: true, trialDeniedReason: true, deletionScheduledFor: true } },
          role: { include: { permissions: true } },
          units: { include: { branch: { select: { id: true, businessId: true } } } },
          user: { select: { tillAccountId: true } },
        },
      });
      if (!membership) return { ok: false, reason: 'NOT_MEMBER' } as const;
      if (session) {
        const gate = await memberSessionGate(tx, { accountId, membershipId: membership.id }, session, { touch: true });
        if (gate !== 'OPEN') return { ok: false, reason: gate === 'ENDED' ? 'SESSION_ENDED' : gate } as const;
      }
      const moduleState = await loadModuleState(tx, accountId);
      // Kişiye özel izin istisnaları (54. aşama); süresi dolanlar sayılmaz.
      const overrides = membership.role.isOwner
        ? []
        : await tx.memberPermissionOverride.findMany({
            where: { membershipId: membership.id, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
            select: { permission: true, effect: true, scope: true },
          });
      // Bölge sorumlusu (k-ag): sorumlu olduğu bölgenin (ve altındaki alanların)
      // şubeleri kişinin şubeleri sayılır; şube kapsamlı izinler bu şubeleri kapsar,
      // başka bölgenin şubesini kapsamaz. Hesap ya da işletme kapsamlı rolde değişiklik yok.
      // Kasa personeli yalnız kendi şubelerinde çalışır: bölge şubeleri eklenmez.
      const tillOnly = loginTypeOf(membership.user) === 'TILL';
      const regionBranches = tillOnly ? [] : await regionManagerBranches(tx, membership.id);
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
        unitBranches: [
          ...membership.units
            .filter((u) => u.branch)
            .map((u) => ({ branchId: u.branch!.id, businessId: u.branch!.businessId })),
          ...regionBranches,
        ],
        modules: moduleState.active,
        branchBlocks: await branchBlocks(tx,accountId),
        tillOnly,
        overrides: overrides.map((o) => ({ permission: o.permission, effect: o.effect === 'REVOKE' ? 'REVOKE' : 'GRANT', scope: o.scope })),
      });
      // Deneme ya da ödenmiş dönem bittiyse saklanan durum ne olursa olsun salt okunur.
      const state = effectiveAccountState(membership.account);
      return { ok: true, access, accountStatus: state.status, statusReason: state.reason, twoFactorRequired: membership.role.requireTwoFactor } as const;
    });
  }
}
