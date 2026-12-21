/**
 * Bir kişinin çalıştığı şubeler ve bir yetkilinin kimleri/neleri kapsadığı.
 *
 * Kural: Üyenin birimleri (doğrudan şube ya da bir işletmenin bütün
 * şubeleri) çalıştığı yerlerdir. Hiç birimi olmayan üye hesabın tamamında
 * çalışıyor sayılır (örneğin hesap sahibi).
 */
import { tmsg } from '../i18n/msg';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';

import { Access, BranchRef } from '../access/access';
import type { Tx } from '../db/prisma.service';

export interface WorkBranch extends BranchRef {
  name: string;
  businessName: string;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number | null;
  timezone: string;
}

export interface Workplaces {
  /** Birimi yok: hesabın bütün şubelerinde çalışır. */
  all: boolean;
  branches: WorkBranch[];
}

type UnitRow = { businessId: string | null; branchId: string | null };

/** Birimleri şube listesine açar (saf mantık). */
export function expandUnits<B extends BranchRef>(units: UnitRow[], allBranches: B[]): { all: boolean; branches: B[] } {
  if (units.length === 0) return { all: true, branches: allBranches };
  const branchIds = new Set(units.filter((u) => u.branchId).map((u) => u.branchId!));
  const businessIds = new Set(units.filter((u) => u.businessId).map((u) => u.businessId!));
  return { all: false, branches: allBranches.filter((b) => branchIds.has(b.id) || businessIds.has(b.businessId)) };
}

/**
 * Yetkili, bu kişiyi verilen izinle kapsıyor mu? Kişinin çalıştığı
 * şubelerden biri kapsamdaysa evet. Bütün hesapta çalışan (birimsiz) kişiyi
 * yalnızca hesap kapsamındaki yetkili kapsar.
 */
export function coversPerson(access: Access, permission: string, wp: { all: boolean; branches: BranchRef[] }): boolean {
  if (access.scopeOf(permission) === 'ACCOUNT') return true;
  if (wp.all) return false;
  return wp.branches.some((b) => access.coversBranch(permission, b));
}

export async function activeBranches(tx: Tx): Promise<WorkBranch[]> {
  const rows = await tx.branch.findMany({
    where: { archivedAt: null, business: { archivedAt: null } },
    include: { business: { select: { name: true, timezone: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((b) => ({
    id: b.id,
    businessId: b.businessId,
    name: b.name,
    businessName: b.business.name,
    latitude: b.latitude,
    longitude: b.longitude,
    geofenceRadiusM: b.geofenceRadiusM,
    timezone: b.timezone ?? b.business.timezone,
  }));
}

/** Bir üyeliğin çalıştığı şubeler. */
export async function workplacesOf(tx: Tx, membershipId: string, branches?: WorkBranch[]): Promise<Workplaces> {
  const units = await tx.membershipUnit.findMany({
    where: { membershipId },
    select: { businessId: true, branchId: true },
  });
  return expandUnits(units, branches ?? (await activeBranches(tx)));
}

export function worksAt(wp: Workplaces, branchId: string): boolean {
  return wp.branches.some((b) => b.id === branchId);
}

/** Aktif bir üyeliği ve çalıştığı yerleri getirir; yoksa 400 yerine 404. */
export async function loadActiveMember(tx: Tx, membershipId: string) {
  const m = await tx.membership.findUnique({
    where: { id: membershipId },
    include: { user: { select: { fullName: true } } },
  });
  if (!m || m.status !== 'ACTIVE') throw new NotFoundException('Kişi bulunamadı.');
  return m;
}

/**
 * Vardiyaya yazılacak kişi: aktif olmalı ve kartında mesaisi açık olmalı
 * (39. aşama). Mesaisi kapalı kişiye yeni vardiya yazılamaz; var olan
 * vardiyaları ve giriş-çıkışı etkilenmez.
 */
export async function loadShiftMember(tx: Tx, membershipId: string) {
  const m = await loadActiveMember(tx, membershipId);
  if (!m.shiftEnabled) {
    throw new BadRequestException({
      statusCode: 400,
      code: 'SHIFT_DISABLED',
      message: tmsg('{ad} için mesai kapalı. Vardiya yazmak için kişi kartından mesaiyi açın.', { ad: m.user.fullName }),
    });
  }
  return m;
}

/**
 * Şubeyi getirir; işletmesinin adını ve saat dilimini de verir.
 * `active`: arşivlenmiş şube (ya da işletmesi) bulunamadı sayılır.
 */
export async function loadBranch(tx: Tx, branchId: string, opts: { active?: boolean } = {}) {
  const b = await tx.branch.findUnique({
    where: { id: branchId },
    include: { business: { select: { name: true, timezone: true, archivedAt: true } } },
  });
  if (!b || (opts.active && (b.archivedAt || b.business.archivedAt))) throw new NotFoundException('Şube bulunamadı.');
  return b;
}

/** Şubenin geçerli saat dilimi (şubede yoksa işletmeninki). */
export const branchTimeZone = (b: { timezone: string | null; business: { timezone: string } }) =>
  b.timezone ?? b.business.timezone;

export function assertCoversBranch(access: Access, permission: string, branch: BranchRef, message: string) {
  if (!access.coversBranch(permission, branch)) throw new ForbiddenException(message);
}

export type Visibility =
  | { kind: 'none' }
  | { kind: 'own' }
  | { kind: 'branches'; branchIds: string[] | 'ALL' };

/** Liste uçları için: kişi bu izinle neleri görebilir? */
export async function visibility(tx: Tx, access: Access, permission: string): Promise<Visibility> {
  const scope = access.scopeOf(permission);
  if (!scope) return { kind: 'none' };
  if (scope === 'OWN') return { kind: 'own' };
  if (scope === 'ACCOUNT') return { kind: 'branches', branchIds: 'ALL' };
  const where = access.branchWhere(permission)!;
  const rows = await tx.branch.findMany({ where, select: { id: true } });
  return { kind: 'branches', branchIds: rows.map((r) => r.id) };
}

/** Görünürlüğü bir `branchId` filtresine çevirir (own için null). */
export function branchFilter(vis: Visibility): Record<string, unknown> | null {
  if (vis.kind !== 'branches') return null;
  return vis.branchIds === 'ALL' ? {} : { branchId: { in: vis.branchIds } };
}

export const personName = (m: { user: { fullName: string } }) => m.user.fullName;
