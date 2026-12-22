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

  // Birden fazla sekme veya kayıp yanıt aynı kişi için iki davete yol açmasın.
  // Süresi dolan davet kullanılamaz; yenisini engellemez.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'team-invite:' + access.accountId + ':' + dto.email}, 0))`;
  const existing = await tx.invitation.findFirst({
    where: { accountId: access.accountId, email: dto.email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true },
  });
  if (existing) throw new ConflictException({ code: 'INVITATION_PENDING', message: 'Bu kişi zaten hesapta.' });
}
