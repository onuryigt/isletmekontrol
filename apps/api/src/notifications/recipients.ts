/**
 * Bildirim alıcılarını bulma: bir izinle bir kişiyi (ya da şubeyi)
 * kapsayan aktif üyeler. Yetki kuralları uçlarla aynıdır (`Access`).
 */
import { Access, BranchRef } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { loginTypeOf } from '../members/login-type';
import { activeBranches, coversPerson, expandUnits, WorkBranch } from '../workforce/workplace';

/** Aktif üyelerin yetkisi; kişiye özel verilen ve kaldırılan izin her zaman sayılır. */
export async function memberAccesses(tx: Tx, accountId: string): Promise<Access[]> {
  const rows = await tx.membership.findMany({
    where: { accountId, status: 'ACTIVE' },
    include: {
      role: { include: { permissions: true } },
      units: { include: { branch: { select: { id: true, businessId: true } } } },
      user: { select: { tillAccountId: true } },
    },
  });
  const overrides = await tx.memberPermissionOverride.findMany({
    where: { accountId, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { membershipId: true, permission: true, effect: true, scope: true },
  });
  const byMember = new Map<string, typeof overrides>();
  for (const o of overrides) {
    const current = byMember.get(o.membershipId);
    if (current) current.push(o);
    else byMember.set(o.membershipId, [o]);
  }
  return rows.map(
    (m) =>
      new Access({
        userId: m.userId,
        accountId,
        membershipId: m.id,
        roleId: m.roleId,
        isOwner: m.role.isOwner,
        tillOnly: loginTypeOf(m.user) === 'TILL',
        overrides: byMember.get(m.id)?.map((o) => ({ ...o, effect: o.effect === 'GRANT' ? 'GRANT' : 'REVOKE' })),
        permissions: m.role.permissions.map((p) => ({ permission: p.permission, scope: p.scope })),
        unitBusinessIds: m.units.filter((u) => u.businessId).map((u) => u.businessId!),
        unitBranches: m.units.filter((u) => u.branch).map((u) => ({ branchId: u.branch!.id, businessId: u.branch!.businessId })),
      }),
  );
}

/** Bu kişiyi (üyeliği) verilen izinle kapsayan üyelikler; kişiye özel verilen ve kaldırılan izin de sayılır. */
export async function membersCoveringPerson(
  tx: Tx,
  accountId: string,
  permission: string,
  membershipId: string,
  branches?: WorkBranch[],
): Promise<string[]> {
  const units = await tx.membershipUnit.findMany({ where: { membershipId }, select: { businessId: true, branchId: true } });
  const wp = expandUnits(units, branches ?? (await activeBranches(tx)));
  const all = await memberAccesses(tx, accountId);
  return all.filter((a) => coversPerson(a, permission, wp)).map((a) => a.membershipId);
}

/** Bu şubeyi verilen izinle kapsayan üyelikler; kişiye özel verilen ve kaldırılan izin de sayılır. */
export async function membersCoveringBranch(tx: Tx, accountId: string, permission: string, branch: BranchRef): Promise<string[]> {
  const all = await memberAccesses(tx, accountId);
  return all.filter((a) => a.coversBranch(permission, branch)).map((a) => a.membershipId);
}

/** Bu şubede çalışıp vardiya görebilen herkes (açık vardiyayı görenler). */
export async function openShiftAudience(tx: Tx, accountId: string, branchId: string): Promise<string[]> {
  const branches = await activeBranches(tx);
  const units = await tx.membershipUnit.findMany({ select: { membershipId: true, businessId: true, branchId: true } });
  const byMember = new Map<string, { businessId: string | null; branchId: string | null }[]>();
  for (const u of units) byMember.set(u.membershipId, [...(byMember.get(u.membershipId) ?? []), u]);
  const accesses = await memberAccesses(tx, accountId);
  return accesses
    .filter((a) => a.scopeOf('SHIFT_VIEW'))
    .filter((a) => expandUnits(byMember.get(a.membershipId) ?? [], branches).branches.some((b) => b.id === branchId))
    .map((a) => a.membershipId);
}
