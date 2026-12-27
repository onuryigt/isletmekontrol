/**
 * Üyelerin yetkisini toplu yükler (personel listesi, PIN ekranı). Tek kişi
 * için `AccessService.load` ile aynı kurallar: rol izinleri, birimler,
 * kişiye özel istisnalar ve hesabın açık modülleri.
 */
import { Access, type AccessInput } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { loginTypeOf } from '../members/login-type';
import { loadModuleState } from '../modules/module-state';
import { regionManagerBranches } from '../network/region-access';

export interface MemberAccess {
  membershipId: string;
  userId: string;
  fullName: string;
  access: Access;
  /**
   * Süreli geri almalar yok sayılmış yetki: süre dolunca izin kendiliğinden geri
   * gelir. Yalnız PIN kuralları buna bakar (PIN o gün de geçerli kalır); kişinin
   * şu an ne yapabildiğine `access` karar verir.
   */
  lasting: Access;
}

export interface MemberFilter {
  ids?: string[];
  roleId?: string;
  /** Pasif ve ayrılmış kişiler de gelir. */
  anyStatus?: boolean;
  /** Kapalı modülün izinleri de sayılır: modül açılınca yetki geri gelir. */
  everyModule?: boolean;
  /** Bölge sorumlusunun bölgesindeki şubeler de sayılır (panel yetkisi böyledir; kasada sayılmaz). */
  regions?: boolean;
}

export async function membersWithAccess(tx: Tx, accountId: string, where: MemberFilter = {}): Promise<MemberAccess[]> {
  const rows = await tx.membership.findMany({
    where: { ...(where.anyStatus ? {} : { status: 'ACTIVE' }), ...(where.ids ? { id: { in: where.ids } } : {}), ...(where.roleId ? { roleId: where.roleId } : {}) },
    include: {
      user: { select: { fullName: true, tillAccountId: true } },
      role: { include: { permissions: true } },
      units: { include: { branch: { select: { id: true, businessId: true } } } },
    },
  });
  if (!rows.length) return [];
  const modules = where.everyModule ? undefined : (await loadModuleState(tx, accountId)).active;
  const regions = new Map<string, { branchId: string; businessId: string }[]>();
  if (where.regions) for (const r of rows) if (loginTypeOf(r.user) === 'PANEL') regions.set(r.id, await regionManagerBranches(tx, r.id));
  const overrides = await tx.memberPermissionOverride.findMany({
    where: { membershipId: { in: rows.map((r) => r.id) }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { membershipId: true, permission: true, effect: true, scope: true, expiresAt: true },
  });
  return rows.map((m) => {
    const own = m.role.isOwner ? [] : overrides.filter((o) => o.membershipId === m.id);
    const kept = own.filter((o) => o.effect !== 'REVOKE' || !o.expiresAt);
    const input: AccessInput = {
      userId: m.userId,
      accountId,
      membershipId: m.id,
      roleId: m.roleId,
      isOwner: m.role.isOwner,
      permissions: m.role.permissions.map((p) => ({ permission: p.permission, scope: p.scope })),
      unitBusinessIds: m.units.filter((u) => u.businessId).map((u) => u.businessId!),
      unitBranches: [...m.units.filter((u) => u.branch).map((u) => ({ branchId: u.branch!.id, businessId: u.branch!.businessId })), ...(regions.get(m.id) ?? [])],
      modules,
      tillOnly: loginTypeOf(m.user) === 'TILL',
    };
    const withOverrides = (list: typeof own) =>
      new Access({ ...input, overrides: list.map((o) => ({ permission: o.permission, effect: o.effect === 'REVOKE' ? 'REVOKE' : 'GRANT', scope: o.scope })) });
    const access = withOverrides(own);
    return { membershipId: m.id, userId: m.userId, fullName: m.user.fullName, access, lasting: kept.length === own.length ? access : withOverrides(kept) };
  });
}

/** "Ayşe Yılmaz" → "AY" (PIN ekranındaki kişi kutusu). */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return `${first}${last}`.toLocaleUpperCase('tr-TR');
}
