/**
 * Bildirim alıcılarını bulma: bir izinle bir kişiyi (ya da şubeyi)
 * kapsayan aktif üyeler. Yetki kuralları uçlarla aynıdır (`Access`).
 */
import { Access, BranchRef } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { activeBranches, coversPerson, expandUnits, WorkBranch } from '../workforce/workplace';

export async function memberAccesses(tx: Tx, accountId: string): Promise<Access[]> {
  const rows = await tx.membership.findMany({
    where: { status: 'ACTIVE' },
    include: {
      role: { include: { permissions: true } },
      units: { include: { branch: { select: { id: true, businessId: true } } } },
    },
  });
  return rows.map(
    (m) =>
      new Access({
        userId: m.userId,
        accountId,
        membershipId: m.id,
        roleId: m.roleId,
        isOwner: m.role.isOwner,
        permissions: m.role.permissions.map((p) => ({ permission: p.permission, scope: p.scope })),
        unitBusinessIds: m.units.filter((u) => u.businessId).map((u) => u.businessId!),
        unitBranches: m.units.filter((u) => u.branch).map((u) => ({ branchId: u.branch!.id, businessId: u.branch!.businessId })),
      }),
  );
}

/** Bu kişiyi (üyeliği) verilen izinle kapsayan üyelikler. */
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

/** Bu şubeyi verilen izinle kapsayan üyelikler. */
export async function membersCoveringBranch(tx: Tx, accountId: string, permission: string, branch: BranchRef): Promise<string[]> {
  const all = await memberAccesses(tx, accountId);
  return all.filter((a) => a.coversBranch(permission, branch)).map((a) => a.membershipId);
}
