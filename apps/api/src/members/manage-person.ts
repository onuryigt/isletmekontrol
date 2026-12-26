/**
 * Yetkilinin başka bir kişi üzerinde iş yapmasının ortak kapısı: oturumlarını
 * kapatma, telefona bağlama, gözünden görme. Kurallar tek kişilik üyelik
 * değişikliğiyle (`MembersService.update`) aynıdır:
 *
 *  - kişi kendisi olamaz (kendi oturumu Hesabım sayfasında yönetilir),
 *  - hesap sahibine yalnız hesap sahibi dokunur,
 *  - kişinin bütün (açık) birimleri MEMBER_MANAGE kapsamında olmalıdır,
 *  - kişinin yetkisi yetkilininkinden geniş olamaz (`assertMayChange`).
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';

import type { Access } from '../access/access';
import { managesMember } from '../access/member-visibility';
import { assertMayChange, type PersonChange } from '../access/person-rights';
import type { Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { coversWhole } from '../personnel/person';
import { loginTypeOf } from './login-type';

const INCLUDE = {
  role: { include: { permissions: true } },
  user: { select: { fullName: true, email: true, phone: true, tillAccountId: true } },
  units: { include: { branch: { select: { businessId: true, archivedAt: true } } } },
} as const;

export async function managedPerson(tx: Tx, access: Access, membershipId: string, change: PersonChange, opts: { lock?: boolean } = {}) {
  if (opts.lock) await lockRow(tx, 'memberships', membershipId);
  const target = await tx.membership.findUnique({ where: { id: membershipId }, include: INCLUDE });
  if (!target) throw new NotFoundException({ statusCode: 404, code: 'MEMBER_NOT_FOUND', message: 'Kişi bulunamadı.' });
  if (target.id === access.membershipId) {
    throw new ForbiddenException({ statusCode: 403, code: 'MEMBER_SELF', message: 'Bu işlem kendiniz için yapılamaz.' });
  }
  if (target.role.isOwner && !access.isOwner) {
    throw new ForbiddenException({ statusCode: 403, code: 'MEMBER_OWNER', message: 'Hesap sahibi üzerinde bu işlemi yalnızca hesap sahibi yapabilir.' });
  }
  if (!managesMember(access, target.units) && !coversWhole(access, 'MEMBER_MANAGE', target)) {
    throw new ForbiddenException({ statusCode: 403, code: 'MEMBER_NOT_COVERED', message: 'Bu kişiyi yönetme yetkiniz yok.' });
  }
  await assertMayChange(tx, access, target.id, change);
  return { ...target, loginType: loginTypeOf(target.user) };
}

export type ManagedPerson = Awaited<ReturnType<typeof managedPerson>>;

/** İşlemi yapanın adı (kayıt ve bildirimde görünür). */
export async function actorName(tx: Tx, access: Access): Promise<string | null> {
  const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
  return me?.user.fullName ?? null;
}
