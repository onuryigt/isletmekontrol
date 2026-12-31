/**
 * Personel kartının ortak parçaları: kişiyi yükleme, yetkilinin o kişi
 * üzerindeki yetkileri ve listede/kartta görünen biçim.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DepartureReason } from '@prisma/client';

import { Access, BranchRef } from '../access/access';
import { managesMember } from '../access/member-visibility';
import type { Tx } from '../db/prisma.service';
import { emailText, loginTypeOf } from '../members/login-type';
import { unitViews } from '../members/member-row';
import { memberVersion } from '../members/member-version';
import { dayIn } from '../workforce/dates';
import { activeBranches, coversPerson, expandUnits, WorkBranch } from '../workforce/workplace';
import { dayDate, isoDay, isRealDay, seniority, seniorityText } from './validators';
import { foldTr } from '../db/tr-search';
import { currentLanguage } from '../i18n/language';

export const DEFAULT_TZ = 'Europe/Istanbul';

/** Bugünün günü (hesapların ortak saat diliminde). */
export const todayDay = (now = new Date()) => dayIn(now, DEFAULT_TZ);

/** İşe giriş tarihi: gerçek bir gün, en geç bir yıl sonrası. */
export function assertHireDay(hiredOn: string, today: string): void {
  if (!isRealDay(hiredOn) || hiredOn < '1950-01-01') throw new BadRequestException('İşe giriş tarihi geçersiz.');
  const limit = isoDay(new Date(dayDate(today).getTime() + 366 * 86_400_000));
  if (hiredOn > limit) throw new BadRequestException('İşe giriş tarihi bir yıldan ileri olamaz.');
}

export const PERSON_INCLUDE = {
  user: { select: { id: true, fullName: true, email: true, phone: true, avatarUpdatedAt: true, tillAccountId: true } },
  role: { select: { id: true, name: true, isOwner: true } },
  units: { select: { businessId: true, branchId: true, branch: { select: { businessId: true, archivedAt: true } } } },
} as const;

export interface PersonRow {
  id: string;
  accountId: string;
  userId: string;
  roleId: string;
  status: 'ACTIVE' | 'DISABLED';
  hiredOn: Date | null;
  shiftEnabled: boolean;
  leftOn: Date | null;
  leaveReason: DepartureReason | null;
  leaveNote: string | null;
  departedAt: Date | null;
  departedById: string | null;
  createdAt: Date;
  user: { id: string; fullName: string; email: string | null; phone: string | null; avatarUpdatedAt?: Date | null; tillAccountId: string | null };
  role: { id: string; name: string; isOwner: boolean };
  units: { businessId: string | null; branchId: string | null; branch: { businessId: string; archivedAt: Date | null } | null }[];
}

export interface PersonCtx {
  member: PersonRow;
  units: ReturnType<typeof unitViews>;
  wp: { all: boolean; branches: WorkBranch[] };
  self: boolean;
  /** Kendi hakkındaki kayıtları yönetici gözüyle göremez ve yönetemez (hesap sahibi hariç). */
  selfBlocked: boolean;
}

export type PersonState = 'ACTIVE' | 'PASSIVE' | 'DEPARTED';

export function personState(m: { status: string; leftOn: Date | null }): PersonState {
  if (m.leftOn) return 'DEPARTED';
  return m.status === 'ACTIVE' ? 'ACTIVE' : 'PASSIVE';
}

export function personCtx(access: Access, member: PersonRow, branches: WorkBranch[]): PersonCtx {
  return { member, units: unitViews(access, member), wp: expandUnits(member.units, branches), self: member.id === access.membershipId, selfBlocked: access.isAbout(member.id) && !access.isOwner };
}

/** Kişiyi getirir; yoksa 404. Yetki ayrıca `covers` ile denetlenir. */
export async function loadPerson(tx: Tx, access: Access, membershipId: string, branches?: WorkBranch[]): Promise<PersonCtx> {
  const member = await tx.membership.findUnique({ where: { id: membershipId }, include: PERSON_INCLUDE });
  if (!member) throw new NotFoundException('Kişi bulunamadı.');
  return personCtx(access, member as PersonRow, branches ?? (await activeBranches(tx)));
}

/** Yetkili bu kişiyi verilen izinle kapsıyor mu? (Kişinin çalıştığı şubelerden biri kapsamdaysa.) */
export function covers(access: Access, permission: string, ctx: { wp: { all: boolean; branches: BranchRef[] } }): boolean {
  return coversPerson(access, permission, ctx.wp);
}

/**
 * İşten çıkış ve yeniden işe alma kişiyi bütün şubelerinden etkiler: pasife
 * almada olduğu gibi (`members.service`) yetkili, kişinin bağlı olduğu her
 * işletmeyi ve şubeyi kapsamalıdır. Kapatılmış şubeye bakılmaz. Birimi olmayan
 * (bütün hesapta çalışan) ya da açık birimi kalmayan kişiyi yalnız hesap
 * kapsamı kapsar.
 */
export function coversWhole(access: Access, permission: string, m: Pick<PersonRow, 'units'>): boolean {
  if (access.scopeOf(permission) === 'ACCOUNT') return true;
  const open = m.units.filter((u) => !u.branch?.archivedAt);
  return open.length > 0 && open.every((u) => access.coversUnit(permission, u, u.branch?.businessId));
}

/**
 * Yetkilinin bu kişinin kartında yapabildikleri.
 *
 *  - Kimse kendi özlük dosyasını yönetici olarak değiştiremez, kendisi
 *    hakkındaki uyarı/ikaz kayıtlarını yönetici gözüyle göremez (hesap
 *    sahibi hariç); bunun yerine kendi dosyasından düzeltme gönderir.
 *  - Hesap sahibinin hesap bölümünü yalnızca hesap sahibi değiştirir.
 */
export function personRights(access: Access, ctx: PersonCtx) {
  const { selfBlocked } = ctx;
  const ownerBlocked = ctx.member.role.isOwner && !access.isOwner;
  const view = ctx.self || covers(access, 'MEMBER_VIEW', ctx);
  const manageAccount = covers(access, 'MEMBER_MANAGE', ctx) && !selfBlocked && !ownerBlocked;
  const fileView = covers(access, 'PERSONNEL_VIEW', ctx);
  const fileManage = covers(access, 'PERSONNEL_MANAGE', ctx) && !selfBlocked;
  return {
    view,
    manageAccount,
    /** Rol ve birim değişikliği: kişinin bütün birimleri kapsanmalı. */
    editMember: manageAccount && managesMember(access, ctx.member.units),
    /** İşten çıkış ve yeniden işe alma: kendisi için asla. */
    depart: manageAccount && !ctx.self && coversWhole(access, 'MEMBER_MANAGE', ctx.member),
    fileView,
    fileManage,
    /** Uyarı, ikaz, teşekkür ve notlar. */
    recordsView: fileView && !selfBlocked,
    sensitive: fileView && covers(access, 'PERSONNEL_SENSITIVE', ctx),
    sensitiveManage: fileManage && covers(access, 'PERSONNEL_SENSITIVE', ctx),
    /** Kasa personeli panele giremez: hesap sahibi olamaz. */
    transferOwnership: access.isOwner && !ctx.self && !ctx.member.role.isOwner && ctx.member.status === 'ACTIVE' && loginTypeOf(ctx.member.user) === 'PANEL',
  };
}

export function seniorityOf(m: { hiredOn: Date | null; leftOn: Date | null }, today: string) {
  if (!m.hiredOn) return null;
  const until = m.leftOn ? isoDay(m.leftOn) : today;
  const s = seniority(isoDay(m.hiredOn), until);
  return s ? { ...s, text: seniorityText(s, currentLanguage())! } : null;
}

export function personView(ctx: PersonCtx, today: string) {
  const m = ctx.member;
  const { tillAccountId: _till, ...user } = m.user;
  return {
    id: m.id,
    /** Değişiklik isteklerinde `expectedVersion` olarak geri gönderilir. */
    version: memberVersion(m),
    status: m.status,
    loginType: loginTypeOf(m.user),
    state: personState(m),
    user: { ...user, email: emailText(user.email) },
    role: m.role,
    units: ctx.units,
    /** Çalıştığı şubeler; birimi olmayan kişi hesabın tamamında çalışır. */
    allBranches: ctx.wp.all,
    branches: ctx.wp.all ? [] : ctx.wp.branches.map((b) => ({ id: b.id, name: b.name, businessName: b.businessName })),
    joinedAt: m.createdAt,
    hiredOn: m.hiredOn ? isoDay(m.hiredOn) : null,
    seniority: seniorityOf(m, today),
    shiftEnabled: m.shiftEnabled,
    leftOn: m.leftOn ? isoDay(m.leftOn) : null,
    leaveReason: m.leaveReason,
    leaveNote: m.leaveNote,
  };
}

/** Arama: ad, e-posta ve telefon içinde, ortak arama kuralıyla (`foldTr`). */
export function matchesQuery(m: { user: { fullName: string; email: string | null; phone: string | null } }, q: string): boolean {
  const needle = foldTr(q);
  if (!needle) return true;
  const digits = needle.replace(/\D+/g, '');
  return (
    foldTr(m.user.fullName).includes(needle) ||
    foldTr(emailText(m.user.email)).includes(needle) ||
    (digits.length >= 3 && !!m.user.phone && m.user.phone.replace(/\D+/g, '').includes(digits))
  );
}
