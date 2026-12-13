/**
 * Görevin hedefi (43. aşama): ekip, bireysel ya da rol tabanlı. Hedefin
 * denetimi ve bildirim alıcılarının çözülmesi burada toplanır; tek seferlik
 * görevler ve tekrar kuralları aynı kuralları kullanır.
 *
 * Rol tabanlı hedef kişileri kaydetmez: rolü o an taşıyan ve o şubede
 * çalışan aktif kişiler her görev açılışında (ve her görüntülemede) yeniden
 * çözülür. Rolü sonradan alan kişi görevi görür, rolü bırakan görmez.
 */
import { BadRequestException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import type { TargetKind } from './task-model';
import { activeBranches, expandUnits } from './workplace';

export interface BranchPerson {
  id: string;
  userId: string;
  roleId: string;
  roleName: string;
  fullName: string;
}

/** Şubede çalışan aktif kişiler. */
export async function branchPeople(tx: Tx, branchId: string): Promise<BranchPerson[]> {
  const [branches, members] = await Promise.all([
    activeBranches(tx),
    tx.membership.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, userId: true, roleId: true, role: { select: { name: true } }, user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
    }),
  ]);
  return members
    .filter((m) => expandUnits(m.units, branches).branches.some((b) => b.id === branchId))
    .map((m) => ({ id: m.id, userId: m.userId, roleId: m.roleId, roleName: m.role.name, fullName: m.user.fullName }));
}

export interface TargetInput {
  targetKind?: TargetKind;
  /** Eski alan: tek kişi. */
  assigneeId?: string | null;
  assignees?: { membershipId: string; notify?: boolean }[];
  roles?: { roleId: string; notify?: boolean }[];
}

export interface ResolvedTarget {
  kind: TargetKind;
  assigneeIds: string[];
  roleIds: string[];
  /** Bildirim gitmeyecek kişi ve roller. */
  silentIds: string[];
}

/**
 * Hedefi denetler. Tür verilmezse girilen alanlardan çıkarılır: kişi
 * seçildiyse bireysel, rol seçildiyse rol tabanlı, hiçbiri yoksa ekip görevi.
 */
export async function resolveTarget(tx: Tx, branchId: string, input: TargetInput, people?: BranchPerson[]): Promise<ResolvedTarget> {
  const assignees = input.assignees?.length ? input.assignees : input.assigneeId ? [{ membershipId: input.assigneeId }] : [];
  const roles = input.roles ?? [];
  const kind: TargetKind = input.targetKind ?? (assignees.length ? 'PERSON' : roles.length ? 'ROLE' : 'TEAM');
  if (kind === 'TEAM') {
    if (assignees.length || roles.length) throw new BadRequestException('Ekip görevi şubedeki herkese açıktır; kişi ya da rol seçilmez.');
    return { kind, assigneeIds: [], roleIds: [], silentIds: [] };
  }
  if (kind === 'PERSON') {
    if (roles.length) throw new BadRequestException('Bireysel görevde rol seçilmez.');
    const ids = [...new Set(assignees.map((a) => a.membershipId))];
    if (ids.length === 0) throw new BadRequestException('Bireysel görev için en az bir kişi seçin.');
    const staff = people ?? (await branchPeople(tx, branchId));
    const known = new Set(staff.map((p) => p.id));
    if (ids.some((id) => !known.has(id))) {
      const members = await tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } });
      const missing = ids.some((id) => !members.some((m) => m.id === id && m.status === 'ACTIVE'));
      throw new BadRequestException(missing ? 'Seçilen kişilerden biri bulunamadı.' : 'Bu kişi bu şubede çalışmıyor.');
    }
    const silent = assignees.filter((a) => a.notify === false).map((a) => a.membershipId);
    return { kind, assigneeIds: ids, roleIds: [], silentIds: [...new Set(silent)] };
  }
  if (assignees.length) throw new BadRequestException('Rol tabanlı görevde kişi seçilmez.');
  const roleIds = [...new Set(roles.map((r) => r.roleId))];
  if (roleIds.length === 0) throw new BadRequestException('Rol tabanlı görev için en az bir rol seçin.');
  const found = await tx.role.findMany({ where: { id: { in: roleIds } }, select: { id: true } });
  if (found.length !== roleIds.length) throw new BadRequestException('Seçilen rollerden biri bulunamadı.');
  const silent = roles.filter((r) => r.notify === false).map((r) => r.roleId);
  return { kind, assigneeIds: [], roleIds, silentIds: [...new Set(silent)] };
}

/**
 * Hedefteki kişiler (üyelik kimlikleri). `honorSilent`: bildirim istemeyen
 * kişi ve roller çıkarılır (acil görevde çıkarılmaz).
 */
export function targetMembers(
  people: BranchPerson[],
  t: { kind: TargetKind; assigneeIds: string[]; roleIds: string[]; silentIds?: string[] },
  honorSilent = false,
): string[] {
  const silent = new Set(honorSilent ? (t.silentIds ?? []) : []);
  if (t.kind === 'PERSON') return t.assigneeIds.filter((id) => !silent.has(id));
  if (t.kind === 'ROLE') return people.filter((p) => t.roleIds.includes(p.roleId) && !silent.has(p.roleId)).map((p) => p.id);
  return people.map((p) => p.id);
}

/** Rol kimliklerinin adları (silinmiş rol atlanır). */
export async function roleNames(tx: Tx, roleIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(roleIds)];
  if (!ids.length) return new Map();
  const roles = await tx.role.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(roles.map((r) => [r.id, r.name]));
}
