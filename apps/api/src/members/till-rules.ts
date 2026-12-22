/**
 * Kasa personelinin ekleme, düzenleme ve yeniden işe almada ortak kuralları:
 * hangi rol verilebilir, hangi şubeye kim ekleyebilir, şubede kaç kişi olur
 * ve kaydı olan kişi neden silinmez.
 */
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';

import type { Access, BranchRef } from '../access/access';
import { getPermission } from '../access/permissions';
import { tillRoleProblem, type ScopedPermission } from '../access/till-permissions';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { moduleDisabled } from '../modules/errors';
import { lockAccountPins } from '../pos/pin-assign';

/** Bir şubedeki en çok etkin kasa personeli: PIN karşılaştırması kişi sayısıyla uzar. */
export const TILL_STAFF_LIMIT = 100;
/** Bir kasa personelinin bağlanabileceği en çok şube. */
export const TILL_MAX_BRANCHES = 20;

export type TillBlockedReason = 'NO_SELL' | 'NOT_TILL_PERMISSION' | 'ABOVE_YOUR_RIGHTS';

/** Rolü bu yetkili kasa personeline verebilir mi? Birden çok engel varsa sıradaki ilki döner. */
export function tillRoleCheck(access: Access, role: { isOwner: boolean; permissions: ScopedPermission[] }) {
  const problem = tillRoleProblem(role);
  const blockedReason: TillBlockedReason | null = problem?.blockedReason ?? (access.canGrant(role.permissions) ? null : 'ABOVE_YOUR_RIGHTS');
  return {
    allowed: !blockedReason,
    blockedReason,
    blockedPermissions: (problem?.blockedPermissions ?? []).map((p) => ({ ...p, label: getPermission(p.permission)?.label ?? p.permission })),
  };
}

export function assertTillRole(access: Access, role: { isOwner: boolean; permissions: ScopedPermission[] }): void {
  const { allowed, blockedReason, blockedPermissions } = tillRoleCheck(access, role);
  if (allowed) return;
  throw new BadRequestException({
    statusCode: 400,
    code: 'TILL_ROLE_NOT_ALLOWED',
    blockedReason,
    blockedPermissions,
    message:
      blockedReason === 'ABOVE_YOUR_RIGHTS'
        ? tmsg('Kendi yetkinizden geniş bir rol veremezsiniz.')
        : tmsg('Bu rol kasa personeline verilemez. Yalnız kasada kullanılan izinleri olan bir rol seçin.'),
  });
}

/** Şubeye kasa personeli eklemek hem kişi hem PIN yönetme yetkisi ister. */
export const canAddTillStaff = (access: Access, branch: BranchRef) => access.coversBranch('MEMBER_MANAGE', branch) && access.coversBranch('POS_MANAGE', branch);

export function assertTillBranches(access: Access, branches: BranchRef[]): void {
  if (access.blockedByModule('POS_MANAGE')) throw moduleDisabled('POS');
  if (!branches.every((b) => canAddTillStaff(access, b))) {
    throw new ForbiddenException({ statusCode: 403, code: 'TILL_BRANCH_FORBIDDEN', message: 'Bu şubede kasa personeli ekleme yetkiniz yok.' });
  }
}

/** Şube → etkin kasa personeli sayısı. */
export async function activeTillStaff(tx: Tx, branchIds: string[], exceptMembershipId?: string): Promise<Map<string, number>> {
  const rows = await tx.membershipUnit.findMany({
    where: {
      branchId: { in: branchIds },
      ...(exceptMembershipId ? { membershipId: { not: exceptMembershipId } } : {}),
      membership: { status: 'ACTIVE', user: { tillAccountId: { not: null } } },
    },
    select: { branchId: true, membershipId: true },
    distinct: ['branchId', 'membershipId'],
  });
  const counts = new Map<string, number>(branchIds.map((id) => [id, 0]));
  for (const r of rows) counts.set(r.branchId!, counts.get(r.branchId!)! + 1);
  return counts;
}

/** Şubelerde bir kişilik yer var mı? Aynı anda gelen istekler sınırı aşmasın diye önce hesabın PIN kilidini alır. */
export async function assertTillRoom(tx: Tx, accountId: string, branchIds: string[], exceptMembershipId?: string): Promise<void> {
  if (!branchIds.length) return;
  await lockAccountPins(tx, accountId);
  const counts = await activeTillStaff(tx, branchIds, exceptMembershipId);
  const full = branchIds.find((id) => counts.get(id)! >= TILL_STAFF_LIMIT);
  if (!full) return;
  const branch = await tx.branch.findUnique({ where: { id: full }, select: { name: true } });
  throw new ConflictException({
    statusCode: 409,
    code: 'TILL_STAFF_LIMIT',
    branchId: full,
    branchName: branch?.name ?? '',
    limit: TILL_STAFF_LIMIT,
    message: tmsg('Bu şubede en çok {sinir} etkin kasa personeli olabilir.', { sinir: TILL_STAFF_LIMIT }),
  });
}

/** Kişinin satış, mesai, ödeme ya da sayım kaydı var mı? Varsa silinmez, ayrılışı kaydedilir. */
export async function hasTillHistory(tx: Tx, id: string): Promise<boolean> {
  const select = { id: true } as const;
  const checks = [
    () => tx.attendanceRecord.findFirst({ where: { membershipId: id }, select }),
    () => tx.staffLedgerEntry.findFirst({ where: { membershipId: id }, select }),
    () => tx.bonusPayout.findFirst({ where: { membershipId: id }, select }),
    () => tx.sale.findFirst({ where: { staffMembershipId: id }, select }),
    () => tx.saleItem.findFirst({ where: { staffMembershipId: id }, select }),
    () => tx.countSession.findFirst({ where: { countedById: id }, select }),
    () => tx.posTicketEvent.findFirst({ where: { membershipId: id }, select }),
    () => tx.posDrawerSession.findFirst({ where: { cashierId: id }, select }),
    () => tx.posCashMovement.findFirst({ where: { memberId: id }, select }),
    () => tx.posTicket.findFirst({ where: { OR: [{ openedByMembershipId: id }, { waiterMembershipId: id }] }, select }),
    () => tx.posTicketPayment.findFirst({ where: { OR: [{ takenByMembershipId: id }, { staffMembershipId: id }] }, select }),
    () => tx.posStaffPurchase.findFirst({ where: { membershipId: id }, select }),
  ];
  for (const check of checks) if (await check()) return true;
  return false;
}
