/**
 * Mola hakkı kuralları, günlük toplam mola hakkı ve giriş-çıkış kuralları
 * (41. aşama).
 *
 * - Kurallar ve işletme/rol düzeyindeki haklar işletmeyi düzenleme yetkisiyle
 *   (BUSINESS_UPDATE) değişir; mesai kayıtlarını görebilen herkes okur.
 * - Kişiye özel hakkı, o kişinin mesaisini düzeltebilen yönetici de
 *   (ATTENDANCE_MANAGE, kişiyi kapsıyorsa) tanımlar.
 * - Mola bitince ve zamanlayıcı her çalıştığında günlük toplam hesaplanır;
 *   aşımda çalışana ve onu kapsayan yöneticilere kademeli bildirim gider.
 */
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringPerson } from '../notifications/recipients';
import { dayStartIn } from '../reports/period';
import {
  ALLOWANCE_SOURCE_LABEL,
  alertLevelFor,
  AllowanceUsage,
  allowanceUsage,
  resolveAllowance,
  rulesOverlap,
} from './break-allowance';
import { breakMinutes } from './breaks';
import { DAY, dayIn } from './dates';
import { hoursText } from './shift-issues';
import { coversPerson, workplacesOf } from './workplace';
import { labelText } from '../i18n/label-text';

export const MAX_ENTITLEMENT_RULES = 12;

export const DEFAULT_ATTENDANCE_POLICY = {
  breaksEnabled: true,
  breakNotifyEnabled: true,
  forgottenBreakMinutes: 120,
  breakBlockOnExhausted: false,
  secondConfirmEnabled: false,
  earlyCheckInMinutes: 30,
  lateCheckOutMinutes: 30,
  earlyCheckOutMinutes: 15,
  codeEntryEnabled: true,
  codeMaxAttempts: 5,
  codeLockSeconds: 60,
};
export type AttendancePolicyValue = typeof DEFAULT_ATTENDANCE_POLICY;
const POLICY_KEYS = Object.keys(DEFAULT_ATTENDANCE_POLICY) as (keyof AttendancePolicyValue)[];

export function policyView(row: Partial<AttendancePolicyValue> | null): AttendancePolicyValue {
  const out = { ...DEFAULT_ATTENDANCE_POLICY } as Record<string, unknown>;
  if (row) for (const k of POLICY_KEYS) if (row[k] !== undefined && row[k] !== null) out[k] = row[k];
  return out as AttendancePolicyValue;
}

export async function policyOf(tx: Tx, businessId: string): Promise<AttendancePolicyValue> {
  return policyView(await tx.attendancePolicy.findFirst({ where: { businessId } }));
}

type RuleRow = { id: string; businessId: string; minShiftMinutes: number; maxShiftMinutes: number | null; breakMinutes: number; maxBreaks: number | null; archivedAt: Date | null };

export function ruleView(r: RuleRow) {
  return {
    id: r.id,
    businessId: r.businessId,
    minShiftMinutes: r.minShiftMinutes,
    maxShiftMinutes: r.maxShiftMinutes,
    breakMinutes: r.breakMinutes,
    maxBreaks: r.maxBreaks,
    archived: r.archivedAt !== null,
    /** "4 saat – 8 saat arası vardiya" */
    rangeLabel: r.maxShiftMinutes === null ? `${hoursText(r.minShiftMinutes)} ve üzeri vardiya` : `${hoursText(r.minShiftMinutes)} – ${hoursText(r.maxShiftMinutes)} arası vardiya`,
  };
}

export interface RuleInput {
  businessId: string;
  minShiftMinutes: number;
  maxShiftMinutes?: number | null;
  breakMinutes: number;
  maxBreaks?: number | null;
}

export interface AllowanceInput {
  businessId: string;
  target: 'BUSINESS' | 'ROLE' | 'MEMBER';
  roleId?: string;
  membershipId?: string;
  dailyMinutes: number;
  maxBreaks?: number | null;
}

/** Bir kaydın gününe ait mola hakkı için gereken bilgi. */
export interface AllowanceContext {
  membershipId: string;
  roleId: string;
  businessId: string;
  timeZone: string;
  /** Kaydın giriş anı: gün ve o günün vardiyası buna göre bulunur. */
  clockInAt: Date;
}

@Injectable()
export class BreakPolicyService {
  private readonly logger = new Logger('BreakPolicy');

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Kurallar (vardiya uzunluğu aralığı → mola süresi ve adedi)
  // ---------------------------------------------------------------------------

  private visibleBusiness(access: Access, businessId: string): boolean {
    const visible = access.visibleBusinessIds('ATTENDANCE_VIEW');
    return !!visible && (visible === 'ALL' || visible.includes(businessId));
  }

  /** `message`: yetki yoksa verilecek ileti. */
  private assertBusinessManager(access: Access, businessId: string, message: string) {
    if (!access.coversBusiness('BUSINESS_UPDATE', businessId)) throw new ForbiddenException(message);
  }

  private async loadBusiness(tx: Tx, businessId: string) {
    const business = await tx.business.findUnique({ where: { id: businessId } });
    if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return business;
  }

  async listRules(access: Access, businessId: string, archived = false) {
    if (!this.visibleBusiness(access, businessId)) return [];
    return this.db.run(access, async (tx) => {
      const rows = await tx.breakEntitlementRule.findMany({
        where: { businessId, archivedAt: archived ? { not: null } : null },
        orderBy: [{ minShiftMinutes: 'asc' }, { createdAt: 'asc' }],
      });
      return rows.map(ruleView);
    });
  }

  private validateRule(dto: { minShiftMinutes: number; maxShiftMinutes?: number | null }) {
    if (dto.maxShiftMinutes !== null && dto.maxShiftMinutes !== undefined && dto.maxShiftMinutes <= dto.minShiftMinutes) {
      throw new BadRequestException('Üst sınır alt sınırdan büyük olmalı.');
    }
  }

  private async assertNoRuleOverlap(tx: Tx, businessId: string, range: { minShiftMinutes: number; maxShiftMinutes: number | null }, exceptId?: string) {
    const others = await tx.breakEntitlementRule.findMany({ where: { businessId, archivedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    const hit = others.find((o) => rulesOverlap(o, range));
    if (hit) {
      throw new ConflictException({
        statusCode: 409,
        code: 'BREAK_RULE_OVERLAP',
        message: tmsg('Bu aralık başka bir kuralla çakışıyor ({aralik}). Aralıklar üst üste binemez.', { aralik: ruleView(hit).rangeLabel }),
      });
    }
    return others.length;
  }

  async createRule(access: Access, dto: RuleInput) {
    this.assertBusinessManager(access, dto.businessId, tmsg('Bu işletmenin mola kurallarını düzenleme yetkiniz yok.'));
    this.validateRule(dto);
    return this.db.run(access, async (tx) => {
      await this.loadBusiness(tx, dto.businessId);
      const range = { minShiftMinutes: dto.minShiftMinutes, maxShiftMinutes: dto.maxShiftMinutes ?? null };
      const count = await this.assertNoRuleOverlap(tx, dto.businessId, range);
      if (count >= MAX_ENTITLEMENT_RULES) throw new BadRequestException(tmsg('Bir işletmede en fazla {adet} mola kuralı olabilir.', { adet: MAX_ENTITLEMENT_RULES }));
      const row = await tx.breakEntitlementRule.create({
        data: { accountId: access.accountId, businessId: dto.businessId, ...range, breakMinutes: dto.breakMinutes, maxBreaks: dto.maxBreaks ?? null },
      });
      await audit(tx, access, { action: 'break_rule.created', entityType: 'BreakEntitlementRule', entityId: row.id, meta: { ...range, breakMinutes: row.breakMinutes, maxBreaks: row.maxBreaks } });
      return ruleView(row);
    });
  }

  async updateRule(access: Access, id: string, dto: Partial<Omit<RuleInput, 'businessId'>>) {
    return this.db.run(access, async (tx) => {
      const current = await tx.breakEntitlementRule.findUnique({ where: { id } });
      if (!current || current.archivedAt) throw new NotFoundException('Mola kuralı bulunamadı.');
      this.assertBusinessManager(access, current.businessId, tmsg('Bu işletmenin mola kurallarını düzenleme yetkiniz yok.'));
      const range = {
        minShiftMinutes: dto.minShiftMinutes ?? current.minShiftMinutes,
        maxShiftMinutes: dto.maxShiftMinutes === undefined ? current.maxShiftMinutes : dto.maxShiftMinutes,
      };
      this.validateRule(range);
      await this.assertNoRuleOverlap(tx, current.businessId, range, id);
      const row = await tx.breakEntitlementRule.update({
        where: { id },
        data: { ...range, breakMinutes: dto.breakMinutes ?? undefined, maxBreaks: dto.maxBreaks === undefined ? undefined : dto.maxBreaks },
      });
      await audit(tx, access, {
        action: 'break_rule.updated',
        entityType: 'BreakEntitlementRule',
        entityId: id,
        meta: {
          before: { minShiftMinutes: current.minShiftMinutes, maxShiftMinutes: current.maxShiftMinutes, breakMinutes: current.breakMinutes, maxBreaks: current.maxBreaks },
          after: { minShiftMinutes: row.minShiftMinutes, maxShiftMinutes: row.maxShiftMinutes, breakMinutes: row.breakMinutes, maxBreaks: row.maxBreaks },
        },
      });
      return ruleView(row);
    });
  }

  /** Kural silinmez, arşivlenir; geri alınabilir (aralığı o sırada boşsa). */
  async archiveRule(access: Access, id: string, archive: boolean) {
    return this.db.run(access, async (tx) => {
      const current = await tx.breakEntitlementRule.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Mola kuralı bulunamadı.');
      this.assertBusinessManager(access, current.businessId, tmsg('Bu işletmenin mola kurallarını düzenleme yetkiniz yok.'));
      if (archive === (current.archivedAt !== null)) return ruleView(current);
      if (!archive) await this.assertNoRuleOverlap(tx, current.businessId, current, id);
      const row = await tx.breakEntitlementRule.update({ where: { id }, data: { archivedAt: archive ? new Date() : null } });
      await audit(tx, access, { action: archive ? 'break_rule.archived' : 'break_rule.restored', entityType: 'BreakEntitlementRule', entityId: id, meta: { range: ruleView(row).rangeLabel } });
      return ruleView(row);
    });
  }

  // ---------------------------------------------------------------------------
  // Günlük toplam mola hakkı (işletme / rol / kişi)
  // ---------------------------------------------------------------------------

  async listAllowances(access: Access, businessId: string) {
    if (!this.visibleBusiness(access, businessId)) return { business: null, roles: [], members: [], counts: { total: 0, business: 0, role: 0, member: 0 } };
    return this.db.run(access, async (tx) => {
      const rows = await tx.breakAllowance.findMany({ where: { businessId }, orderBy: { createdAt: 'asc' } });
      const roleIds = rows.filter((r) => r.roleId).map((r) => r.roleId!);
      const memberIds = rows.filter((r) => r.membershipId).map((r) => r.membershipId!);
      const [roles, members] = await Promise.all([
        roleIds.length ? tx.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, name: true } }) : [],
        memberIds.length ? tx.membership.findMany({ where: { id: { in: memberIds } }, select: { id: true, user: { select: { fullName: true } }, role: { select: { name: true } } } }) : [],
      ]);
      const roleName = new Map(roles.map((r) => [r.id, r.name]));
      const member = new Map(members.map((m) => [m.id, m]));
      const view = (r: (typeof rows)[number]) => ({ id: r.id, target: r.target, dailyMinutes: r.dailyMinutes, maxBreaks: r.maxBreaks, updatedAt: r.updatedAt });
      const business = rows.find((r) => r.target === 'BUSINESS');
      const roleRows = rows
        .filter((r) => r.target === 'ROLE')
        .map((r) => ({ ...view(r), roleId: r.roleId!, roleName: roleName.get(r.roleId!) ?? 'Silinmiş rol' }))
        .sort((a, b) => a.roleName.localeCompare(b.roleName, 'tr'));
      const memberRows = rows
        .filter((r) => r.target === 'MEMBER')
        .map((r) => ({ ...view(r), membershipId: r.membershipId!, personName: member.get(r.membershipId!)?.user.fullName ?? 'Ayrılmış kişi', roleName: member.get(r.membershipId!)?.role.name ?? null }))
        .sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
      return {
        business: business ? view(business) : null,
        roles: roleRows,
        members: memberRows,
        counts: { total: rows.length, business: business ? 1 : 0, role: roleRows.length, member: memberRows.length },
      };
    });
  }

  /** Kişiye özel hakkı kim tanımlayabilir: işletmeyi düzenleyen ya da kişinin mesaisini düzelten. */
  private async assertAllowanceManager(tx: Tx, access: Access, dto: { businessId: string; target: string; membershipId?: string | null }) {
    if (access.coversBusiness('BUSINESS_UPDATE', dto.businessId)) return;
    if (dto.target === 'MEMBER' && dto.membershipId) {
      const wp = await workplacesOf(tx, dto.membershipId);
      if (coversPerson(access, 'ATTENDANCE_MANAGE', wp) && wp.branches.some((b) => b.businessId === dto.businessId)) return;
      throw new ForbiddenException('Bu kişinin mola hakkını düzenleme yetkiniz yok.');
    }
    throw new ForbiddenException('Bu işletmenin mola haklarını düzenleme yetkiniz yok.');
  }

  async setAllowance(access: Access, dto: AllowanceInput) {
    if (dto.target === 'ROLE' && !dto.roleId) throw new BadRequestException('Rol seçin.');
    if (dto.target === 'MEMBER' && !dto.membershipId) throw new BadRequestException('Kişi seçin.');
    return this.db.run(access, async (tx) => {
      await this.loadBusiness(tx, dto.businessId);
      await this.assertAllowanceManager(tx, access, dto);
      const key =
        dto.target === 'BUSINESS'
          ? { roleId: null, membershipId: null }
          : dto.target === 'ROLE'
            ? { roleId: dto.roleId!, membershipId: null }
            : { roleId: null, membershipId: dto.membershipId! };
      if (dto.target === 'ROLE' && !(await tx.role.findUnique({ where: { id: dto.roleId! }, select: { id: true } }))) throw new NotFoundException('Rol bulunamadı.');
      if (dto.target === 'MEMBER') {
        const m = await tx.membership.findUnique({ where: { id: dto.membershipId! }, select: { status: true } });
        if (!m || m.status !== 'ACTIVE') throw new NotFoundException('Kişi bulunamadı.');
        const wp = await workplacesOf(tx, dto.membershipId!);
        if (!wp.all && !wp.branches.some((b) => b.businessId === dto.businessId)) throw new BadRequestException('Bu kişi bu işletmede çalışmıyor.');
      }
      const current = await tx.breakAllowance.findFirst({ where: { businessId: dto.businessId, target: dto.target, ...key } });
      const data = { dailyMinutes: dto.dailyMinutes, maxBreaks: dto.maxBreaks ?? null, updatedById: access.userId };
      const row = current
        ? await tx.breakAllowance.update({ where: { id: current.id }, data })
        : await tx.breakAllowance.create({ data: { accountId: access.accountId, businessId: dto.businessId, target: dto.target, ...key, ...data } });
      await audit(tx, access, {
        action: 'break_allowance.set',
        entityType: 'BreakAllowance',
        entityId: row.id,
        meta: {
          target: dto.target,
          roleId: key.roleId,
          membershipId: key.membershipId,
          before: current ? { dailyMinutes: current.dailyMinutes, maxBreaks: current.maxBreaks } : null,
          after: { dailyMinutes: row.dailyMinutes, maxBreaks: row.maxBreaks },
        },
      });
      return { id: row.id, target: row.target, roleId: row.roleId, membershipId: row.membershipId, dailyMinutes: row.dailyMinutes, maxBreaks: row.maxBreaks };
    });
  }

  async removeAllowance(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const current = await tx.breakAllowance.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Mola hakkı tanımı bulunamadı.');
      await this.assertAllowanceManager(tx, access, current);
      await tx.breakAllowance.delete({ where: { id } });
      await audit(tx, access, {
        action: 'break_allowance.removed',
        entityType: 'BreakAllowance',
        entityId: id,
        meta: { target: current.target, roleId: current.roleId, membershipId: current.membershipId, dailyMinutes: current.dailyMinutes },
      });
      return { removed: true };
    });
  }

  /** Bir kişinin bugün için geçerli mola hakkı ve nereden geldiği (kişi kartı). */
  async effective(access: Access, membershipId: string, businessId?: string) {
    return this.db.run(access, async (tx) => {
      const m = await tx.membership.findUnique({ where: { id: membershipId }, select: { id: true, roleId: true, role: { select: { name: true } } } });
      if (!m) throw new NotFoundException('Kişi bulunamadı.');
      const wp = await workplacesOf(tx, membershipId);
      if (membershipId !== access.membershipId && !coversPerson(access, 'ATTENDANCE_VIEW', wp)) throw new ForbiddenException('Bu kişinin mola hakkını göremezsiniz.');
      const businesses = [...new Map(wp.branches.map((b) => [b.businessId, { id: b.businessId, name: b.businessName, timeZone: b.timezone }])).values()];
      const chosen = businessId ? businesses.find((b) => b.id === businessId) : businesses[0];
      if (!chosen) return { businessId: null, businesses, allowance: null, own: null, canManage: false };
      const usage = await this.usage(tx, { membershipId, roleId: m.roleId, businessId: chosen.id, timeZone: chosen.timeZone, clockInAt: new Date() }, new Date());
      const own = await tx.breakAllowance.findFirst({ where: { businessId: chosen.id, target: 'MEMBER', membershipId } });
      return {
        businessId: chosen.id,
        businesses: businesses.map((b) => ({ id: b.id, name: b.name })),
        allowance: { ...usage, sourceLabel: labelText(ALLOWANCE_SOURCE_LABEL[usage.source]), roleName: m.role.name },
        own: own ? { id: own.id, dailyMinutes: own.dailyMinutes, maxBreaks: own.maxBreaks } : null,
        canManage: access.coversBusiness('BUSINESS_UPDATE', chosen.id) || coversPerson(access, 'ATTENDANCE_MANAGE', wp),
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Giriş-çıkış kuralları
  // ---------------------------------------------------------------------------

  async getPolicy(access: Access, businessId: string) {
    if (!this.visibleBusiness(access, businessId)) throw new ForbiddenException('Bu işletmenin giriş-çıkış kurallarını göremezsiniz.');
    return this.db.run(access, async (tx) => {
      await this.loadBusiness(tx, businessId);
      const row = await tx.attendancePolicy.findFirst({ where: { businessId } });
      return { businessId, saved: !!row, canManage: access.coversBusiness('BUSINESS_UPDATE', businessId), defaults: DEFAULT_ATTENDANCE_POLICY, ...policyView(row) };
    });
  }

  async updatePolicy(access: Access, businessId: string, dto: Partial<AttendancePolicyValue>) {
    this.assertBusinessManager(access, businessId, tmsg('Bu işletmenin giriş-çıkış kurallarını düzenleme yetkiniz yok.'));
    return this.db.run(access, async (tx) => {
      await this.loadBusiness(tx, businessId);
      const current = await tx.attendancePolicy.findFirst({ where: { businessId } });
      const before = policyView(current);
      const data: Record<string, unknown> = {};
      for (const k of POLICY_KEYS) if (dto[k] != null) data[k] = dto[k];
      const row = current
        ? await tx.attendancePolicy.update({ where: { id: current.id }, data: { ...data, updatedById: access.userId } })
        : await tx.attendancePolicy.create({ data: { accountId: access.accountId, businessId, ...data, updatedById: access.userId } });
      const after = policyView(row);
      const changed = POLICY_KEYS.filter((k) => before[k] !== after[k]);
      await audit(tx, access, {
        action: 'attendance_policy.updated',
        entityType: 'AttendancePolicy',
        entityId: row.id,
        meta: { businessId, before: Object.fromEntries(changed.map((k) => [k, before[k]])), after: Object.fromEntries(changed.map((k) => [k, after[k]])) },
      });
      return { businessId, saved: true, canManage: true, defaults: DEFAULT_ATTENDANCE_POLICY, ...after };
    });
  }

  // ---------------------------------------------------------------------------
  // Kullanım ve bildirim
  // ---------------------------------------------------------------------------

  /** Kişinin, verilen kaydın gününe ait mola hakkı ve o güne kadarki kullanımı. */
  async usage(tx: Tx, ctx: AllowanceContext, now: Date): Promise<AllowanceUsage> {
    const day = dayIn(ctx.clockInAt, ctx.timeZone);
    const dayStart = dayStartIn(new Date(`${day}T00:00:00.000Z`), ctx.timeZone);
    const dayEnd = new Date(dayStart.getTime() + DAY);
    const [allowances, rules, shifts, breaks, grants] = await Promise.all([
      tx.breakAllowance.findMany({ where: { businessId: ctx.businessId } }),
      tx.breakEntitlementRule.findMany({ where: { businessId: ctx.businessId, archivedAt: null }, orderBy: { minShiftMinutes: 'asc' } }),
      // O günün vardiyası: aynı gün başlayan en uzun vardiya (bölünmüş vardiyada toplam alınır).
      tx.shift.findMany({ where: { membershipId: ctx.membershipId, startsAt: { gte: dayStart, lt: dayEnd } }, select: { startsAt: true, endsAt: true } }),
      tx.attendanceBreak.findMany({
        where: { membershipId: ctx.membershipId, record: { clockInAt: { gte: dayStart, lt: dayEnd } } },
        select: { startedAt: true, endedAt: true },
      }),
      this.dayGrants(tx, ctx.membershipId, dayStart, dayEnd),
    ]);
    const shiftMinutes = shifts.length ? shifts.reduce((s, x) => s + Math.round((x.endsAt.getTime() - x.startsAt.getTime()) / 60_000), 0) : null;
    const resolved = resolveAllowance({ membershipId: ctx.membershipId, roleId: ctx.roleId, allowances, rules, shiftMinutes });
    return allowanceUsage(resolved, breaks, now, grants);
  }

  /**
   * O gün için yönetici onayıyla eklenen süre ve mola sayısı: onaylanan mola
   * uzatma ve ek mola talepleri (gün içi talepler).
   */
  protected async dayGrants(tx: Tx, membershipId: string, dayStart: Date, dayEnd: Date): Promise<{ minutes: number; breaks: number }> {
    const rows = await tx.operationalRequest.findMany({
      where: { membershipId, status: 'APPROVED', kind: { in: ['BREAK_EXTENSION', 'EXTRA_BREAK'] }, createdAt: { gte: dayStart, lt: dayEnd } },
      select: { kind: true, grantedMinutes: true },
    });
    return {
      minutes: rows.reduce((s, r) => s + (r.grantedMinutes ?? 0), 0),
      breaks: rows.filter((r) => r.kind === 'EXTRA_BREAK').length,
    };
  }

  /** Bir kaydın sahibi için mola hakkı bağlamı. */
  async contextOf(tx: Tx, record: { membershipId: string; branchId: string; clockInAt: Date }): Promise<AllowanceContext | null> {
    const [branch, member] = await Promise.all([
      tx.branch.findUnique({ where: { id: record.branchId }, select: { businessId: true, timezone: true, business: { select: { timezone: true } } } }),
      tx.membership.findUnique({ where: { id: record.membershipId }, select: { roleId: true } }),
    ]);
    if (!branch || !member) return null;
    return { membershipId: record.membershipId, roleId: member.roleId, businessId: branch.businessId, timeZone: branch.timezone ?? branch.business.timezone, clockInAt: record.clockInAt };
  }

  /**
   * Mola hakkı aşıldıysa çalışana ve onu kapsayan yöneticilere haber verir.
   * Günlük hak tanımlı değilse tek molanın kendi sınırına bakılır. Her kademe
   * (aşıldı, +15 dk, +30 dk) mola başına bir kez bildirilir.
   */
  async notifyIfExceeded(
    tx: Tx,
    accountId: string,
    brk: { id: string; membershipId: string; startedAt: Date; endedAt: Date | null; limitMinutes: number; alertLevel: number; record: { branchId: string; clockInAt: Date } },
    now: Date,
  ): Promise<number> {
    const ctx = await this.contextOf(tx, { membershipId: brk.membershipId, branchId: brk.record.branchId, clockInAt: brk.record.clockInAt });
    if (!ctx) return 0;
    const policy = await policyOf(tx, ctx.businessId);
    if (!policy.breakNotifyEnabled) return 0;
    const usage = await this.usage(tx, ctx, now);
    const daily = usage.dailyMinutes !== null;
    const over = daily ? usage.exceededMinutes : Math.max(0, breakMinutes(brk, now) - brk.limitMinutes);
    const level = alertLevelFor(over);
    if (level <= brk.alertLevel) return 0;
    await tx.attendanceBreak.update({ where: { id: brk.id }, data: { alertLevel: level } });
    const person = await tx.membership.findUnique({ where: { id: brk.membershipId }, select: { user: { select: { fullName: true } } } });
    const name = (lang: Lang) => person?.user.fullName ?? t(lang, 'Bir çalışan');
    const limit = daily ? usage.dailyMinutes! + usage.extraMinutes : brk.limitMinutes;
    const still = (lang: Lang) => (brk.endedAt === null ? ` ${t(lang, 'Mola hâlâ sürüyor.')}` : '');
    const managers = await membersCoveringPerson(tx, accountId, 'ATTENDANCE_MANAGE', brk.membershipId);
    let sent = await this.notifications.notifyLocalized(tx, accountId, {
      kind: 'ATTENDANCE_BREAK_EXCEEDED',
      title: (lang) => daily ? t(lang, 'Günlük mola hakkınızı {over} dk aştınız', { over }) : t(lang, 'Mola süreniz {over} dk aşıldı', { over }),
      body: (lang) => t(lang, 'Bugün toplam {kullanilan} dk mola kullandınız; hakkınız {limit} dk.', { kullanilan: usage.usedMinutes, limit }) + still(lang),
      link: '/m/giris-cikis',
      entityType: 'ATTENDANCE_BREAK',
      entityId: brk.id,
      recipients: [brk.membershipId],
    });
    sent += await this.notifications.notifyLocalized(tx, accountId, {
      kind: 'ATTENDANCE_BREAK_EXCEEDED_TEAM',
      title: (lang) =>
        daily
          ? t(lang, '{ad} günlük mola hakkını ({limit} dk) {over} dk aştı', { ad: name(lang), limit, over })
          : t(lang, '{ad} mola süresini ({limit} dk) {over} dk aştı', { ad: name(lang), limit, over }),
      body: (lang) => t(lang, 'Bugün toplam {kullanilan} dk mola.', { kullanilan: usage.usedMinutes }) + still(lang),
      link: '/panel/giris-cikis?bolum=molalar',
      branchId: brk.record.branchId,
      entityType: 'ATTENDANCE_BREAK',
      entityId: brk.id,
      recipients: managers,
      exclude: brk.membershipId,
    });
    return sent;
  }

  /** Açık molası olan bütün hesaplar için aşım ve unutulan mola denetimi (zamanlayıcı). */
  async monitorDue(now = new Date()): Promise<number> {
    const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT open_break_account_ids AS id FROM open_break_account_ids()`));
    let sent = 0;
    for (const { id } of rows) {
      try {
        sent += await this.monitorAccount(id, now);
      } catch (e) {
        this.logger.error(`Mola denetimi hatası (${id}): ${(e as Error).message}`);
      }
    }
    return sent;
  }

  async monitorAccount(accountId: string, now = new Date()): Promise<number> {
    return this.db.run({ accountId }, async (tx) => {
      const open = await tx.attendanceBreak.findMany({
        where: { endedAt: null },
        include: { record: { select: { branchId: true, clockInAt: true, branch: { select: { businessId: true } } } }, membership: { select: { user: { select: { fullName: true } } } } },
        take: 500,
      });
      let sent = 0;
      for (const b of open) {
        sent += await this.notifyIfExceeded(tx, accountId, b, now);
        if (b.forgottenAlertedAt) continue;
        const policy = await policyOf(tx, b.record.branch.businessId);
        const minutes = breakMinutes(b, now);
        if (!policy.breakNotifyEnabled || minutes < policy.forgottenBreakMinutes) continue;
        await tx.attendanceBreak.update({ where: { id: b.id }, data: { forgottenAlertedAt: now } });
        sent += await this.notifications.notifyLocalized(tx, accountId, {
          kind: 'ATTENDANCE_BREAK_FORGOTTEN',
          title: (lang) => t(lang, 'Molanız açık kalmış olabilir'),
          body: (lang) => t(lang, '{sure} önce başlattığınız mola hâlâ sürüyor. Döndüyseniz molayı bitirin.', { sure: hoursText(minutes) }),
          link: '/m/giris-cikis',
          entityType: 'ATTENDANCE_BREAK',
          entityId: b.id,
          recipients: [b.membershipId],
        });
        sent += await this.notifications.notifyLocalized(tx, accountId, {
          kind: 'ATTENDANCE_BREAK_FORGOTTEN_TEAM',
          title: (lang) => t(lang, '{ad}: mola {sure} süredir açık', { ad: b.membership.user.fullName, sure: hoursText(minutes) }),
          body: (lang) => t(lang, 'Mola unutulmuş olabilir. Kayıttan molayı düzeltebilirsiniz.'),
          link: '/panel/giris-cikis?bolum=molalar',
          branchId: b.record.branchId,
          entityType: 'ATTENDANCE_BREAK',
          entityId: b.id,
          recipients: await membersCoveringPerson(tx, accountId, 'ATTENDANCE_MANAGE', b.membershipId),
          exclude: b.membershipId,
        });
      }
      return sent;
    });
  }
}
