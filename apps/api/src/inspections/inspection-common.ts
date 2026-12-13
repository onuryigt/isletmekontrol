/**
 * Operasyon denetimi: yetki kuralları ve ortak yardımcılar.
 *
 * - Soru bankası ve formlar hesap geneldir. Okumak için herhangi bir denetim
 *   izni yeter; değiştirmek için INSPECTION_MANAGE işletme ya da hesap
 *   kapsamında olmalıdır (şube müdürü kendi şubesini puanlayan soruları
 *   değiştiremez).
 * - Şube işleri (zamanlama, planlama, iptal, düzeltici görev):
 *   INSPECTION_MANAGE şubeyi kapsamalıdır.
 * - Denetim yapmak: INSPECTION_PERFORM şubeyi kapsamalı ya da denetim kişiye
 *   atanmış olmalı (kendi kapsamı). Yöneticiler de denetim yapabilir.
 * - Sonuçları görmek: INSPECTION_VIEW şubeyi kapsamalı; denetimi yapabilen
 *   kişi de görür.
 * - Tamamlanmış denetimi yeniden açmak ya da arşivlemek sonucu değiştirir:
 *   yalnızca işletme ya da hesap kapsamındaki yönetici yapabilir.
 */
import { ForbiddenException } from '@nestjs/common';

import { Access, BranchRef } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { activeBranches, WorkBranch } from '../workforce/workplace';

export const MANAGE = 'INSPECTION_MANAGE';
export const PERFORM = 'INSPECTION_PERFORM';
export const VIEW = 'INSPECTION_VIEW';
export const ANY = [MANAGE, PERFORM, VIEW];

export function hasAny(access: Access): boolean {
  return ANY.some((p) => access.has(p));
}

export function requireAny(access: Access) {
  if (!hasAny(access)) throw new ForbiddenException('Operasyon denetimlerini görme yetkiniz yok.');
}

/** Soru bankasını ve formları düzenleyebilir mi? */
export function canEditLibrary(access: Access): boolean {
  const s = access.scopeOf(MANAGE);
  return s === 'ACCOUNT' || s === 'BUSINESS';
}

export function requireLibrary(access: Access) {
  if (!canEditLibrary(access)) {
    throw new ForbiddenException('Soru bankasını ve denetim formlarını yalnızca işletme ya da hesap düzeyindeki yöneticiler değiştirebilir.');
  }
}

export function canManageBranch(access: Access, b: BranchRef): boolean {
  return access.coversBranch(MANAGE, b);
}

/** Sonucu değiştiren işler (yeniden açma, tamamlanmışı arşivleme): işletme/hesap kapsamındaki yönetici. */
export function canOversee(access: Access, b: BranchRef): boolean {
  return canEditLibrary(access) && access.coversBranch(MANAGE, b);
}

/** Bu şubede yeni denetim başlatabilir mi (kendisi yapmak üzere)? */
export function canStartAt(access: Access, b: BranchRef): boolean {
  return canManageBranch(access, b) || access.coversBranch(PERFORM, b);
}

export function canPerform(access: Access, insp: { auditorId: string | null }, b: BranchRef): boolean {
  if (canStartAt(access, b)) return true;
  return access.has(PERFORM) && insp.auditorId === access.membershipId;
}

export function canSee(access: Access, insp: { auditorId: string | null }, b: BranchRef): boolean {
  return canPerform(access, insp, b) || access.coversBranch(VIEW, b);
}

/** Sonuçları (rapor, liste) görebildiği şubeler. */
export function seesResults(access: Access, b: BranchRef): boolean {
  return access.coversBranch(VIEW, b) || canStartAt(access, b);
}

export interface ScopedBranch extends WorkBranch {
  canManage: boolean;
  canStart: boolean;
  canView: boolean;
}

/** Etkin şubeler ve kişinin her birindeki yetkisi. */
export async function scopedBranches(tx: Tx, access: Access): Promise<ScopedBranch[]> {
  const all = await activeBranches(tx);
  return all
    .map((b) => ({ ...b, canManage: canManageBranch(access, b), canStart: canStartAt(access, b), canView: seesResults(access, b) }))
    .filter((b) => b.canManage || b.canStart || b.canView);
}

/** Arşivdekiler dahil bütün şubelerin adı (eski kayıtların gösterimi için). */
export async function branchNames(tx: Tx): Promise<Map<string, { name: string; businessId: string; businessName: string; archived: boolean }>> {
  const rows = await tx.branch.findMany({ select: { id: true, name: true, businessId: true, archivedAt: true, business: { select: { name: true, archivedAt: true } } } });
  return new Map(rows.map((b) => [b.id, { name: b.name, businessId: b.businessId, businessName: b.business.name, archived: !!(b.archivedAt || b.business.archivedAt) }]));
}

export async function memberNames(tx: Tx, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return new Map();
  const rows = await tx.membership.findMany({ where: { id: { in: uniq } }, select: { id: true, user: { select: { fullName: true } } } });
  return new Map(rows.map((m) => [m.id, m.user.fullName]));
}

export const fmtDayTr = (day: string) => new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${day}T00:00:00Z`));

export const dayOf = (d: Date) => d.toISOString().slice(0, 10);
