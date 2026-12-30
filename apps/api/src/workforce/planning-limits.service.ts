/**
 * Kişi ve rol planlama sınırları uçları (56. aşama).
 *
 * Kişi sınırını, o kişiyi vardiya yönetimi yetkisiyle kapsayan yönetici
 * görür ve değiştirir; kişi kendi sınırlarını salt okunur görür. Rol
 * sınırları bütün hesabı etkilediği için yalnızca hesap genelinde vardiya
 * yönetimi yetkisi olan değiştirir.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { PlanningLimitDto } from './phase56.dto';
import {
  BusinessLimits,
  businessLimitsOf,
  effectiveLimits,
  EffectiveLimits,
  isEmptyLimits,
  LimitValues,
  rowValues,
  validateLimits,
  WORK_MODE_LABEL,
} from './planning-limits';
import { activeBranches, coversPerson, expandUnits } from './workplace';
import { labelText } from '../i18n/label-text';

type Row = NonNullable<Awaited<ReturnType<Tx['planningLimit']['findUnique']>>>;

const view = (r: Row | null) =>
  r
    ? {
        id: r.id,
        workMode: r.workMode,
        workModeLabel: r.workMode ? labelText(WORK_MODE_LABEL[r.workMode]) : null,
        weeklyTargetMinutes: r.weeklyTargetMinutes,
        weeklyMaxMinutes: r.weeklyMaxMinutes,
        dailyMaxMinutes: r.dailyMaxMinutes,
        minRestHours: r.minRestHours,
        maxConsecutiveDays: r.maxConsecutiveDays,
        workDays: r.workDays,
        stationIds: r.stationIds,
        note: r.note,
        updatedAt: r.updatedAt,
      }
    : null;

const effectiveView = (e: EffectiveLimits) => ({
  workMode: e.workMode,
  weeklyTargetMinutes: e.weeklyTargetMinutes,
  weeklyMaxMinutes: e.weeklyMaxMinutes,
  dailyMaxMinutes: e.dailyMaxMinutes,
  workDays: e.workDays,
  stationIds: e.stationIds,
  minRestHours: { value: e.rules.minRestHours, source: e.minRestSource },
  maxConsecutiveDays: { value: e.rules.maxConsecutiveDays, source: e.consecutiveSource },
});

function values(dto: PlanningLimitDto): LimitValues & { note: string | null } {
  return {
    workMode: dto.workMode ?? null,
    weeklyTargetMinutes: dto.weeklyTargetMinutes ?? null,
    weeklyMaxMinutes: dto.weeklyMaxMinutes ?? null,
    dailyMaxMinutes: dto.dailyMaxMinutes ?? null,
    minRestHours: dto.minRestHours ?? null,
    maxConsecutiveDays: dto.maxConsecutiveDays ?? null,
    workDays: [...new Set(dto.workDays ?? [])].sort((a, b) => a - b),
    stationIds: dto.stationIds ?? [],
    note: dto.note?.trim() || null,
  };
}

@Injectable()
export class PlanningLimitsService {
  constructor(private readonly db: PrismaService) {}

  /** Kişinin çalıştığı işletmeler (adı ve kuralları). */
  private async personBusinesses(tx: Tx, membershipId: string) {
    const branches = await activeBranches(tx);
    const units = await tx.membershipUnit.findMany({ where: { membershipId }, select: { businessId: true, branchId: true } });
    const wp = expandUnits(units, branches);
    const ids = [...new Set(wp.branches.map((b) => b.businessId))];
    const list: { id: string; name: string; limits: BusinessLimits }[] = [];
    for (const id of ids) {
      const name = wp.branches.find((b) => b.businessId === id)!.businessName;
      list.push({ id, name, limits: await businessLimitsOf(tx, id) });
    }
    return { wp, businesses: list };
  }

  private async assertStations(tx: Tx, stationIds: string[], businessIds: string[] | null) {
    if (!stationIds.length) return;
    const found = await tx.station.findMany({ where: { id: { in: stationIds }, archivedAt: null, ...(businessIds ? { businessId: { in: businessIds } } : {}) }, select: { id: true } });
    if (found.length !== stationIds.length) throw new BadRequestException('Seçilen istasyonlardan biri bulunamadı ya da kişinin işletmesinde değil.');
  }

  /** En dar işletme kuralı (görünüm için): kişi birden çok işletmede çalışıyorsa. */
  private narrowest(list: { limits: BusinessLimits }[]): BusinessLimits {
    if (!list.length) return { weeklyLimitMinutes: null, rules: { minRestHours: 0, restMode: 'WARN', maxConsecutiveDays: null, consecutiveMode: 'WARN', weeklyMode: 'WARN', dailyMode: 'WARN' } };
    const weekly = list.map((b) => b.limits.weeklyLimitMinutes).filter((v): v is number => v !== null);
    const consecutive = list.map((b) => b.limits.rules.maxConsecutiveDays).filter((v): v is number => v !== null);
    const base = list[0].limits.rules;
    return {
      weeklyLimitMinutes: weekly.length ? Math.min(...weekly) : null,
      rules: {
        ...base,
        minRestHours: Math.max(...list.map((b) => b.limits.rules.minRestHours)),
        maxConsecutiveDays: consecutive.length ? Math.min(...consecutive) : null,
      },
    };
  }

  async person(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const m = await tx.membership.findUnique({ where: { id: membershipId }, select: { id: true, roleId: true, status: true, role: { select: { name: true } }, user: { select: { fullName: true } } } });
      if (!m) throw new NotFoundException('Kişi bulunamadı.');
      const { wp, businesses } = await this.personBusinesses(tx, membershipId);
      const canEdit = coversPerson(access, 'SHIFT_MANAGE', wp);
      if (!canEdit && access.membershipId !== membershipId) throw new NotFoundException('Kişi bulunamadı.');
      const [own, role] = await Promise.all([tx.planningLimit.findUnique({ where: { membershipId } }), tx.planningLimit.findUnique({ where: { roleId: m.roleId } })]);
      const business = this.narrowest(businesses);
      const stations = await tx.station.findMany({
        where: { businessId: { in: businesses.map((b) => b.id) }, archivedAt: null },
        select: { id: true, name: true, businessId: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      return {
        membershipId,
        personName: m.user.fullName,
        roleId: m.roleId,
        roleName: m.role.name,
        canEdit,
        person: view(own),
        role: view(role),
        business: { weeklyLimitMinutes: business.weeklyLimitMinutes, minRestHours: business.rules.minRestHours, maxConsecutiveDays: business.rules.maxConsecutiveDays, businesses: businesses.map((b) => b.name) },
        effective: effectiveView(effectiveLimits(rowValues(own), rowValues(role), business)),
        stations,
      };
    });
  }

  async updatePerson(access: Access, membershipId: string, dto: PlanningLimitDto) {
    const v = values(dto);
    await this.db.run(access, async (tx) => {
      const m = await tx.membership.findUnique({ where: { id: membershipId }, select: { id: true, status: true } });
      if (!m || m.status !== 'ACTIVE') throw new NotFoundException('Kişi bulunamadı.');
      const { wp, businesses } = await this.personBusinesses(tx, membershipId);
      if (!coversPerson(access, 'SHIFT_MANAGE', wp)) throw new ForbiddenException('Bu kişinin planlama sınırlarını düzenleme yetkiniz yok.');
      const errors = validateLimits(v, businesses);
      if (errors.length) throw new BadRequestException({ statusCode: 400, code: 'PLANNING_LIMIT_INVALID', message: errors.join(' '), errors });
      await this.assertStations(tx, v.stationIds, businesses.map((b) => b.id));
      const before = await tx.planningLimit.findUnique({ where: { membershipId } });
      if (isEmptyLimits(v)) {
        if (before) await tx.planningLimit.delete({ where: { id: before.id } });
      } else {
        await tx.planningLimit.upsert({
          where: { membershipId },
          create: { accountId: access.accountId, membershipId, ...v, updatedById: access.userId },
          update: { ...v, updatedById: access.userId },
        });
      }
      await audit(tx, access, { action: 'planning_limit.updated', entityType: 'MEMBERSHIP', entityId: membershipId, meta: { level: 'PERSON', before: view(before), after: isEmptyLimits(v) ? null : v } });
    });
    return this.person(access, membershipId);
  }

  async roles(access: Access) {
    if (!access.has('SHIFT_MANAGE')) throw new ForbiddenException('Vardiya yönetimi yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const [roles, rows, stations] = await Promise.all([
        tx.role.findMany({ select: { id: true, name: true, isOwner: true, _count: { select: { memberships: { where: { status: 'ACTIVE' } } } } }, orderBy: { name: 'asc' } }),
        tx.planningLimit.findMany({ where: { roleId: { not: null } } }),
        tx.station.findMany({ where: { archivedAt: null }, select: { id: true, name: true, businessId: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      ]);
      const byRole = new Map(rows.map((r) => [r.roleId!, r]));
      return {
        canEdit: access.scopeOf('SHIFT_MANAGE') === 'ACCOUNT',
        roles: roles.map((r) => ({ id: r.id, name: r.name, isOwner: r.isOwner, members: r._count.memberships, limits: view(byRole.get(r.id) ?? null) })),
        stations,
      };
    });
  }

  async updateRole(access: Access, roleId: string, dto: PlanningLimitDto) {
    if (access.scopeOf('SHIFT_MANAGE') !== 'ACCOUNT') throw new ForbiddenException('Rol planlama sınırları bütün hesabı etkiler; hesap genelinde vardiya yönetimi yetkisi gerekir.');
    const v = values(dto);
    await this.db.run(access, async (tx) => {
      const role = await tx.role.findUnique({ where: { id: roleId }, select: { id: true, name: true } });
      if (!role) throw new NotFoundException('Rol bulunamadı.');
      const businesses = await tx.business.findMany({ where: { archivedAt: null }, select: { id: true, name: true } });
      const withLimits = [];
      for (const b of businesses) withLimits.push({ name: b.name, limits: await businessLimitsOf(tx, b.id) });
      const errors = validateLimits(v, withLimits);
      if (errors.length) throw new BadRequestException({ statusCode: 400, code: 'PLANNING_LIMIT_INVALID', message: errors.join(' '), errors });
      await this.assertStations(tx, v.stationIds, null);
      const before = await tx.planningLimit.findUnique({ where: { roleId } });
      if (isEmptyLimits(v)) {
        if (before) await tx.planningLimit.delete({ where: { id: before.id } });
      } else {
        await tx.planningLimit.upsert({
          where: { roleId },
          create: { accountId: access.accountId, roleId, ...v, updatedById: access.userId },
          update: { ...v, updatedById: access.userId },
        });
      }
      await audit(tx, access, { action: 'planning_limit.updated', entityType: 'ROLE', entityId: roleId, meta: { level: 'ROLE', role: role.name, before: view(before), after: isEmptyLimits(v) ? null : v } });
    });
    return this.roles(access);
  }
}
