/**
 * Kasa personelinin ekleme, düzenleme ve yeniden işe almada ortak kuralları:
 * hangi rol verilebilir, hangi şubeye kim ekleyebilir, şubede kaç kişi olur
 * ve kaydı olan kişi neden silinmez.
 */
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';

import type { Access, BranchRef } from '../access/access';
import { permissionLabel } from '../access/role-text';
import { tillRoleProblem, type ScopedPermission } from '../access/till-permissions';
import type { Tx } from '../db/prisma.service';
import type { Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { moduleDisabled } from '../modules/errors';

/** Bir şubedeki en çok etkin kasa personeli: PIN karşılaştırması kişi sayısıyla uzar. */
export const TILL_STAFF_LIMIT = 100;
/** Bir kasa personelinin bağlanabileceği en çok şube. */
export const TILL_MAX_BRANCHES = 20;

export type TillBlockedReason = 'NO_SELL' | 'NOT_TILL_PERMISSION' | 'ABOVE_YOUR_RIGHTS';

/** Rolü bu yetkili kasa personeline verebilir mi? Birden çok engel varsa sıradaki ilki döner. İzin adları `lang` dilindedir. */
export function tillRoleCheck(access: Access, role: { isOwner: boolean; permissions: ScopedPermission[] }, lang: Lang) {
  const problem = tillRoleProblem(role);
  const blockedReason: TillBlockedReason | null = problem?.blockedReason ?? (access.canGrant(role.permissions) ? null : 'ABOVE_YOUR_RIGHTS');
  return {
    allowed: !blockedReason,
    blockedReason,
    blockedPermissions: (problem?.blockedPermissions ?? []).map((p) => ({ ...p, label: permissionLabel(p.permission, lang) })),
  };
}

export function assertTillRole(access: Access, role: { isOwner: boolean; permissions: ScopedPermission[] }, lang: Lang): void {
  const { allowed, blockedReason, blockedPermissions } = tillRoleCheck(access, role, lang);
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

/**
 * Kasa personelini şubeden çıkarmak orada PIN yönetme yetkisi ister: kişi o
 * şubenin kasasına giremez olur. Kapatılmış şubede böyle bir iş kalmamıştır;
 * satış ekranı yalnız o şubede kapatıldıysa da kişi orada kilitli kalmasın.
 */
export const canRemoveTillStaff = (access: Access, branch: BranchRef & { archivedAt: Date | null }) =>
  !!branch.archivedAt || access.scopeCoversBranch('POS_MANAGE', branch);

export const tillBranchInvalid = () => new BadRequestException({ statusCode: 400, code: 'TILL_BRANCH_INVALID', message: 'Şube bulunamadı ya da kapatılmış.' });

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

/**
 * Şubelerde bir kişilik yer var mı? Aynı anda gelen istekler sınırı aşmasın
 * diye çağıran hesabın PIN kilidini almış, kişiyi de ondan sonra okumuş olmalı.
 */
export async function assertTillRoom(tx: Tx, branchIds: string[], exceptMembershipId?: string): Promise<void> {
  if (!branchIds.length) return;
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

/**
 * Kişinin kaydı var mı? Varsa silinmez, ayrılışı kaydedilir. WORK: satış,
 * mesai, ödeme ya da sayım; PERSONNEL: yöneticinin kişi için tuttuğu izin,
 * ücret, belge gibi kayıtlar (bir kısmı üyelikle birlikte sessizce silinirdi,
 * bir kısmı sahipsiz kalırdı). Vardiya planı, özlük bilgisi, çalışma koşulu ve
 * bildirim gibi yalnız kişinin kendisini anlatan ayarlar kayıt sayılmaz.
 */
export async function tillHistory(tx: Tx, id: string): Promise<'WORK' | 'PERSONNEL' | null> {
  const select = { id: true } as const;
  const byMember = { where: { membershipId: id }, select };
  const work = [
    () => tx.attendanceRecord.findFirst(byMember),
    () => tx.overtimeRecord.findFirst(byMember),
    () => tx.staffLedgerEntry.findFirst(byMember),
    () => tx.bonusPayout.findFirst(byMember),
    () => tx.bonusShareLine.findFirst(byMember),
    () => tx.sale.findFirst({ where: { staffMembershipId: id }, select }),
    () => tx.saleItem.findFirst({ where: { staffMembershipId: id }, select }),
    () => tx.countSession.findFirst({ where: { countedById: id }, select }),
    () => tx.posTicketEvent.findFirst(byMember),
    () => tx.posDrawerSession.findFirst({ where: { cashierId: id }, select }),
    () => tx.posCashMovement.findFirst({ where: { memberId: id }, select }),
    () => tx.posCashDiff.findFirst(byMember),
    () => tx.posTicket.findFirst({ where: { OR: [{ openedByMembershipId: id }, { waiterMembershipId: id }] }, select }),
    () => tx.posTicketPayment.findFirst({ where: { OR: [{ takenByMembershipId: id }, { staffMembershipId: id }] }, select }),
    () => tx.posStaffPurchase.findFirst(byMember),
    () => tx.posStaffPointTx.findFirst(byMember),
    () => tx.posApproval.findFirst({ where: { OR: [{ requestedByMembershipId: id }, { approverMembershipId: id }] }, select }),
    () => tx.posCourierShift.findFirst(byMember),
    () => tx.shift.findFirst({ where: { membershipId: id, startsAt: { lte: new Date() } }, select }),
  ];
  for (const check of work) if (await check()) return 'WORK';
  const personnel = [
    () => tx.leaveRequest.findFirst(byMember),
    () => tx.leaveBalanceAdjustment.findFirst(byMember),
    () => tx.memberPayRate.findFirst(byMember),
    () => tx.memberDocument.findFirst(byMember),
    () => tx.memberRecord.findFirst(byMember),
    () => tx.bonusPointAdjustment.findFirst(byMember),
    () => tx.fixedAssetAssignment.findFirst(byMember),
    () => tx.trainingSessionAttendee.findFirst(byMember),
    () => tx.task.findFirst({ where: { assigneeId: id }, select }),
  ];
  for (const check of personnel) if (await check()) return 'PERSONNEL';
  return null;
}

/**
 * Bu üyelik kimliği daha önce kullanıldı mı? Silinen kişinin kimliği işlem
 * kaydında ve yabancı anahtarı olmayan kasa tablolarında kalır. Kullanılan
 * PIN'e denk gelen ekleme denemesi sayılmaz: form aynı kimlikle yeniden gelir.
 */
export async function hasMemberTrace(tx: Tx, id: string): Promise<boolean> {
  const checks = [
    () => tx.posTicketEvent.findFirst({ where: { membershipId: id }, select: { id: true } }),
    () => tx.posStaffLogin.findFirst({ where: { membershipId: id }, select: { membershipId: true } }),
    () => tx.auditLog.findFirst({ where: { entityId: id, action: { not: 'pos.pin_taken' } }, select: { id: true } }),
    () => tx.posTicket.findFirst({ where: { OR: [{ openedByMembershipId: id }, { waiterMembershipId: id }, { lockMembershipId: id }] }, select: { id: true } }),
  ];
  for (const check of checks) if (await check()) return true;
  return false;
}
