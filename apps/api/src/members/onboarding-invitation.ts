import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';

import type { Access } from '../access/access';
import { ROLE_TEMPLATES } from '../access/role-templates';
import type { Tx } from '../db/prisma.service';
import type { CreateInvitationDto } from './dto';

const staff = ROLE_TEMPLATES.find((role) => role.key === 'STAFF')!;

type InviteRole = {
  templateKey: string | null;
  isOwner: boolean;
  permissions: { permission: string; scope: string }[];
};

/** Değiştirilebilir rol adını değil, kayıt anındaki izinleri denetler. */
export function isOnboardingStaff(role: InviteRole) {
  return !role.isOwner && (role.templateKey === null || role.templateKey === 'STAFF') &&
    role.permissions.every((p) => staff.permissions.some(([permission, scope]) =>
      p.permission === permission && p.scope === scope && (scope === 'BRANCH' || scope === 'OWN')));
}

/** Kurulumda kullanıcı sadece ilk şubeyi görür. Bu daraltma normal
 * Kişiler ekranının yönetici davetlerini veya izin kontrollerini değiştirmez. */
export async function checkOnboardingInvitation(
  tx: Tx, access: Pick<Access, 'accountId' | 'isOwner'>, dto: CreateInvitationDto, role: InviteRole,
) {
  if (!access.isOwner) throw new ForbiddenException('Bu işlemi yalnızca hesap sahibi yapabilir.');
  if (dto.posPin || !isOnboardingStaff(role)) throw new ForbiddenException('Bu işlem için yetkiniz yok.');
  if (dto.units.length !== 1 || !dto.units[0]?.branchId || dto.units[0].businessId) {
    throw new BadRequestException('Şube seçin.');
  }
  const business = await tx.business.findFirst({
    where: { accountId: access.accountId, archivedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true },
  });
  const branch = business && await tx.branch.findFirst({
    where: { businessId: business.id, archivedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true },
  });
  if (branch?.id !== dto.units[0].branchId) throw new ForbiddenException('Yetkiniz dışındaki bir birime davet gönderemezsiniz.');
}

/** Aynı adrese giden davetleri sıraya koyar. Birden fazla sekme veya kayıp
 * yanıt aynı kişi için iki davete yol açmasın. Adres küçük harfle saklanır. */
export async function lockInvitee(tx: Tx, accountId: string, email: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'team-invite:' + accountId + ':' + email}, 0))`;
}

/** Süresi dolan, iptal veya kabul edilen davet yenisini engellemez. Önce `lockInvitee` çağrılır. */
export async function hasPendingInvitation(tx: Tx, accountId: string, email: string, now = new Date()) {
  return !!(await tx.invitation.findFirst({
    where: { accountId, email, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }, select: { id: true },
  }));
}

/** Davet eden, bekleyen daveti yönetemiyor olabilir: rolü, birimi veya kimin gönderdiği söylenmez. */
export function invitationPending() {
  return new ConflictException({ statusCode: 409, code: 'INVITATION_PENDING', message: 'Bu e-posta adresi için yanıt bekleyen bir davet var.' });
}
