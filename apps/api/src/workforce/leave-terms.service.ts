/**
 * 40. aşama: izin bakiyesi, yöneticinin doğrudan izin ataması ve iptali,
 * izin türü ve izin hakkı ayarları, kişinin tarihli çalışma koşulları ve
 * değişken hafta tatili işareti.
 *
 * Yetki:
 *  - ayarları okumak: hesaptaki herkes (personel talep formunda ücretli /
 *    ücretsiz etiketini görür); değiştirmek: hesap kapsamında LEAVE_MANAGE;
 *  - izin atamak, iptal etmek, iş gününü ve bakiyeyi düzeltmek: kişiyi
 *    kapsayan LEAVE_MANAGE;
 *  - ekip bakiyesi: LEAVE_APPROVE ya da LEAVE_MANAGE; kendi bakiyesi: herkes;
 *  - çalışma koşulu görmek: PAYROLL_VIEW, LEAVE_MANAGE ya da LEAVE_APPROVE
 *    (ya da kendisi); değiştirmek: PAYROLL_MANAGE (kişiye özel katsayı
 *    ücretle ilgilidir);
 *  - hafta tatili işareti: LEAVE_MANAGE ya da SHIFT_MANAGE.
 */
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { lockRow } from '../db/row-lock';
import { formatDayRange, LEAVE_TYPE_LABEL, leaveTypeLabel } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { dayIn, daysInclusive, parseDay } from './dates';
import { balancesFor, loadConditionVersions, loadLeaveConfig, loadPeopleBase, workDaysFor } from './leave-data';
import { findLeaveOverlap, parseHours, shiftsInLeave } from './leave-rules';
import {
  AssignLeaveDto,
  LeaveAdjustmentDto,
  LeaveBalancesQueryDto,
  LeavePreviewQueryDto,
  LeaveWorkDaysDto,
  RevokeLeaveDto,
  UpdateLeaveSettingsDto,
  WeeklyOffDto,
  WeeklyOffQueryDto,
  WorkConditionDto,
} from './leave-terms.dto';
import {
  addDays,
  conditionOn,
  DEFAULT_LEAVE_POLICY,
  DEFAULT_LEAVE_TYPES,
  isoDay,
  LEAVE_TYPE_KEYS,
  LeaveBalance,
  LeaveTypeKey,
  legalDays,
  offWeekdays,
} from './leave-terms';
import { leaveView } from './leaves.service';
import { activeBranches, coversPerson, expandUnits, WorkBranch } from './workplace';
import { labelText } from '../i18n/label-text';

const LEAVE_INCLUDE = { membership: { select: { user: { select: { fullName: true } } } } } as const;
const MAX_ASSIGN_DAYS = 366;
const DEFAULT_TZ = 'Europe/Istanbul';

export const LEGAL_NOTE =
  "Varsayılan izin süreleri İş Kanunu'nun 53. maddesindeki asgari süreleri esas alır (kıdem 1-5 yıl 14 gün, 5-15 yıl 20 gün, 15 yıl ve üstü 26 gün; 18 yaş ve altı ile 50 yaş ve üstü en az 20 gün). Bu bir hesap yardımıdır, hukuki danışmanlık değildir; sözleşmenize ve güncel mevzuata göre düzenleyin.";

type MemberRow = {
  id: string;
  hiredOn: Date | null;
  leftOn: Date | null;
  status: string;
  user: { fullName: string };
  role: { name: string };
  units: { businessId: string | null; branchId: string | null }[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

function balanceView(b: LeaveBalance) {
  return {
    status: b.status,
    hiredOn: b.hiredOn,
    serviceYears: b.serviceYears,
    current: b.current,
    years: b.years,
    nextAccrual: b.nextAccrual,
    remainingAfterPending: b.remainingAfterPending,
    usedThisCalendarYear: b.usedThisCalendarYear,
    pendingTotal: b.pendingTotal,
  };
}

@Injectable()
export class LeaveTermsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private today(branches: WorkBranch[]) {
    return dayIn(new Date(), branches[0]?.timezone ?? DEFAULT_TZ);
  }

  /** Kişiyi yükler; verilen izinlerden biriyle kapsanmıyorsa 404 (kendisi `self` ile serbest). */
  private async person(tx: Tx, access: Access, membershipId: string, perms: string[], opts: { self?: boolean; branches?: WorkBranch[] } = {}) {
    const m = await tx.membership.findUnique({
      where: { id: membershipId },
      include: { user: { select: { fullName: true } }, role: { select: { name: true } }, units: { select: { businessId: true, branchId: true } } },
    });
    if (!m) throw new NotFoundException('Kişi bulunamadı.');
    const branches = opts.branches ?? (await activeBranches(tx));
    const wp = expandUnits(m.units, branches);
    const self = opts.self && m.id === access.membershipId;
    if (!self && !perms.some((p) => access.has(p) && coversPerson(access, p, wp))) throw new NotFoundException('Kişi bulunamadı.');
    return { m, wp, branches };
  }

  // -------------------------------------------------------------------------
  // Ayarlar
  // -------------------------------------------------------------------------

  async settings(access: Access) {
    return this.db.run(access, async (tx) => {
      const cfg = await loadLeaveConfig(tx);
      return {
        types: LEAVE_TYPE_KEYS.map((t) => ({
          type: t,
          label: labelText(LEAVE_TYPE_LABEL[t]),
          ...cfg.types[t],
          default: DEFAULT_LEAVE_TYPES[t],
          customized: cfg.customized.types.includes(t),
        })),
        policy: cfg.policy,
        defaults: DEFAULT_LEAVE_POLICY,
        policyCustomized: cfg.customized.policy,
        rejectReasonRequired: cfg.rejectReasonRequired,
        legalNote: LEGAL_NOTE,
        canEdit: access.scopeOf('LEAVE_MANAGE') === 'ACCOUNT',
      };
    });
  }

  async updateSettings(access: Access, dto: UpdateLeaveSettingsDto) {
    if (access.scopeOf('LEAVE_MANAGE') !== 'ACCOUNT') {
      throw new ForbiddenException('İzin türü ve izin hakkı ayarları bütün hesap için geçerlidir; yalnızca hesap kapsamında izin yönetme yetkisi olan değiştirebilir.');
    }
    await this.db.run(access, async (tx) => {
      const [old] = await tx.$queryRaw<{ rejectReasonRequired: boolean }[]>`
        SELECT reject_reason_required AS "rejectReasonRequired" FROM leave_policies WHERE account_id = ${access.accountId}::uuid FOR NO KEY UPDATE`;
      if (dto.reset) {
        await tx.leaveTypeSetting.deleteMany({});
        await tx.leavePolicy.updateMany({ data: { ...DEFAULT_LEAVE_POLICY, updatedById: access.userId } });
      }
      for (const t of dto.types ?? []) {
        await tx.leaveTypeSetting.upsert({
          where: { accountId_type: { accountId: access.accountId, type: t.type } },
          create: { accountId: access.accountId, type: t.type, paid: t.paid, deductsBalance: t.deductsBalance, requestable: t.requestable, updatedById: access.userId },
          update: { paid: t.paid, deductsBalance: t.deductsBalance, requestable: t.requestable, updatedById: access.userId },
        });
      }
      if (dto.policy) {
        const p = dto.policy;
        const data = {
          daysTier1: p.daysTier1,
          daysTier2: p.daysTier2,
          daysTier3: p.daysTier3,
          minDaysYoungOld: p.minDaysYoungOld,
          waitFirstYear: p.waitFirstYear,
          maxCarryDays: p.maxCarryDays ?? null,
          excludeHolidays: p.excludeHolidays,
          defaultWeeklyDays: p.defaultWeeklyDays,
          defaultDailyMinutes: p.defaultDailyMinutes,
          defaultPaidWeeklyOff: p.defaultPaidWeeklyOff,
          updatedById: access.userId,
        };
        await tx.leavePolicy.upsert({ where: { accountId: access.accountId }, create: { accountId: access.accountId, ...data }, update: data });
      }
      if (dto.rejectReasonRequired !== undefined) {
        const data = { rejectReasonRequired: dto.rejectReasonRequired, updatedById: access.userId };
        await tx.leavePolicy.upsert({ where: { accountId: access.accountId }, create: { accountId: access.accountId, ...DEFAULT_LEAVE_POLICY, ...data }, update: data });
      }
      await audit(tx, access, {
        action: 'leave.settings_updated',
        entityType: 'LeavePolicy',
        entityId: access.accountId,
        meta: {
          reset: !!dto.reset,
          types: (dto.types ?? []).map((t) => t.type),
          policy: !!dto.policy,
          ...(dto.rejectReasonRequired !== undefined ? { rejectReasonRequired: dto.rejectReasonRequired } : {}),
          ...changed({ rejectReasonRequired: old?.rejectReasonRequired ?? false }, { rejectReasonRequired: dto.rejectReasonRequired }),
        },
      });
    });
    return this.settings(access);
  }

  // -------------------------------------------------------------------------
  // Ön izleme, atama, iptal
  // -------------------------------------------------------------------------

  /**
   * İzin formunun canlı özeti: takvim günü, iş günü, düşülen günler (hafta
   * tatili, resmi tatil), aynı günlere düşen izin ve vardiyalar, bakiye.
   */
  async preview(access: Access, q: LeavePreviewQueryDto) {
    const start = parseDay(q.startDate);
    const end = parseDay(q.endDate);
    if (!start || !end) throw new BadRequestException('Tarih geçersiz.');
    if (end < start) throw new BadRequestException('İznin bitişi başlangıcından önce olamaz.');
    if (daysInclusive(start, end) > MAX_ASSIGN_DAYS) throw new BadRequestException(tmsg('İzin en fazla {gun} gün olabilir.', { gun: MAX_ASSIGN_DAYS }));
    const hours = parseHours(q.startDate, q.endDate, q.startTime, q.endTime);
    return this.db.run(access, async (tx) => {
      const membershipId = q.membershipId ?? access.membershipId;
      const { m } = await this.person(tx, access, membershipId, ['LEAVE_MANAGE', 'LEAVE_APPROVE'], { self: true });
      const cfg = await loadLeaveConfig(tx);
      const span = await workDaysFor(tx, membershipId, q.startDate, q.endDate, hours, cfg);
      const overlap = await findLeaveOverlap(tx, membershipId, start, end, hours, q.exceptId);
      const shifts = await shiftsInLeave(tx, membershipId, q.startDate, q.endDate, hours, span.timeZone);
      const type = q.type as LeaveTypeKey | undefined;
      let balance: { status: string; remaining: number | null; afterThis: number | null } | null = null;
      if (type && cfg.types[type].deductsBalance) {
        const b = (await balancesFor(tx, [{ id: m.id, hiredOn: m.hiredOn }], this.today(await activeBranches(tx)), cfg)).get(m.id)!;
        const remaining = b.current ? round2(b.current.remaining - (b.current.pending ?? 0)) : null;
        balance = { status: b.status, remaining, afterThis: remaining === null ? null : round2(remaining - span.workDays) };
      }
      return {
        membershipId,
        personName: m.user.fullName,
        calendarDays: span.calendarDays,
        workDays: span.workDays,
        hourly: span.hourly,
        dailyMinutes: span.dailyMinutes,
        offDays: span.offDays,
        paid: type ? cfg.types[type].paid : null,
        deductsBalance: type ? cfg.types[type].deductsBalance : null,
        balance,
        overlap: overlap
          ? { id: overlap.id, type: overlap.type, status: overlap.status, startDate: isoDay(overlap.startDate), endDate: isoDay(overlap.endDate) }
          : null,
        // Kişi kendi önizlemesinde vardiya ayrıntısı değil yalnız sayıyı görür.
        shifts: shifts.map((s) => ({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, branchName: s.branch.name })),
      };
    });
  }

  async assign(access: Access, dto: AssignLeaveDto) {
    const start = parseDay(dto.startDate);
    const end = parseDay(dto.endDate);
    if (!start || !end) throw new BadRequestException('Tarih geçersiz.');
    if (end < start) throw new BadRequestException('İznin bitişi başlangıcından önce olamaz.');
    if (daysInclusive(start, end) > MAX_ASSIGN_DAYS) throw new BadRequestException(tmsg('İzin en fazla {gun} gün olabilir.', { gun: MAX_ASSIGN_DAYS }));
    const hours = parseHours(dto.startDate, dto.endDate, dto.startTime, dto.endTime);
    return this.db.run(access, async (tx) => {
      const { m, branches } = await this.person(tx, access, dto.membershipId, ['LEAVE_MANAGE']);
      if (m.id === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendinize izin atayamazsınız; talep olarak açın.');
      if (m.status !== 'ACTIVE') throw new ConflictException('Ayrılmış ya da erişimi kapalı kişiye izin atanamaz.');
      // İzin yazılırken o günlere vardiya eklenmesin.
      await lockRow(tx, 'memberships', m.id);
      const overlap = await findLeaveOverlap(tx, m.id, start, end, hours);
      if (overlap) {
        throw new ConflictException(
          overlap.status === 'PENDING'
            ? tmsg('{ad} bu günler için izin istemiş; önce o talebi yanıtlayın.', { ad: m.user.fullName })
            : tmsg('{ad} bu günlerde zaten izinli.', { ad: m.user.fullName }),
        );
      }
      const cfg = await loadLeaveConfig(tx);
      const span = await workDaysFor(tx, m.id, dto.startDate, dto.endDate, hours, cfg);
      const shifts = await shiftsInLeave(tx, m.id, dto.startDate, dto.endDate, hours, span.timeZone);
      if (shifts.length && !dto.shifts) {
        throw new ConflictException({
          statusCode: 409,
          code: 'LEAVE_SHIFT_CONFLICT',
          message: tmsg('{ad} bu günlerde {adet} vardiyada çalışıyor. Vardiyaları kaldırıp izni atayabilir ya da vardiyaları bırakabilirsiniz.', { ad: m.user.fullName, adet: shifts.length }),
          shifts: shifts.map((s) => ({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, branchName: s.branch.name })),
        });
      }
      let removed = 0;
      if (shifts.length && dto.shifts === 'remove') {
        const byBranch = new Map(branches.map((b) => [b.id, b]));
        for (const s of shifts) {
          const b = byBranch.get(s.branch.id) ?? { id: s.branch.id, businessId: s.branch.businessId };
          if (!access.coversBranch('SHIFT_MANAGE', b)) {
            throw new ForbiddenException(tmsg('{sube} şubesindeki vardiyayı kaldırma yetkiniz yok; vardiyaları bırakarak atayın.', { sube: s.branch.name }));
          }
        }
        removed = (await tx.shift.deleteMany({ where: { id: { in: shifts.map((s) => s.id) } } })).count;
        this.notifications.signal('SHIFTS', [m.id]);
      }
      const leave = await tx.leaveRequest.create({
        data: {
          accountId: access.accountId,
          membershipId: m.id,
          type: dto.type,
          startDate: start,
          endDate: end,
          startMinute: hours.startMinute,
          endMinute: hours.endMinute,
          workDays: dto.workDays ?? span.workDays,
          note: dto.note || null,
          status: 'APPROVED',
          assignedById: access.userId,
          decidedById: access.userId,
          decidedAt: new Date(),
        },
        include: LEAVE_INCLUDE,
      });
      const length = (lang: Lang) => (hours.startMinute !== null ? `${dto.startTime}–${dto.endTime}` : t(lang, '{gun} iş günü', { gun: leave.workDays }));
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'LEAVE_ASSIGNED',
        title: (lang) => t(lang, 'Size izin tanımlandı'),
        body: (lang) =>
          `${(LEAVE_TYPE_LABEL[dto.type] ? leaveTypeLabel(dto.type, lang) : t(lang, 'İzin'))} · ${formatDayRange(start, end)} (${length(lang)})` +
          (removed ? ` · ${t(lang, '{adet} vardiyanız kaldırıldı', { adet: removed })}` : '') +
          (dto.note ? ` · ${t(lang, 'Not: {not}', { not: dto.note })}` : ''),
        entityType: 'LEAVE',
        entityId: leave.id,
        recipients: [m.id],
        exclude: access.membershipId,
      });
      await audit(tx, access, {
        action: 'leave.assigned',
        entityType: 'LeaveRequest',
        entityId: leave.id,
        meta: {
          person: m.user.fullName,
          type: dto.type,
          startDate: dto.startDate,
          endDate: dto.endDate,
          workDays: leave.workDays,
          calculatedWorkDays: span.workDays,
          removedShifts: removed,
          keptShifts: dto.shifts === 'keep' ? shifts.length : 0,
        },
      });
      return { ...leaveView(leave, cfg.types), removedShifts: removed, keptShifts: dto.shifts === 'keep' ? shifts.length : 0 };
    });
  }

  /** Kişinin izin kilidini alır (onay, ret ve geri çekmeyle aynı); durum kilitten sonra okunur. */
  private async lockedLeave(tx: Tx, leave: { id: string; membershipId: string }) {
    await lockRow(tx, 'memberships', leave.membershipId);
    return tx.leaveRequest.findUniqueOrThrow({ where: { id: leave.id }, select: { status: true, workDays: true } });
  }

  /** Onaylı izni iptal eder: silinmez, iptal işaretlenir, kişiye bildirilir. */
  async revoke(access: Access, id: string, dto: RevokeLeaveDto) {
    return this.db.run(access, async (tx) => {
      const leave = await tx.leaveRequest.findUnique({ where: { id }, include: LEAVE_INCLUDE });
      if (!leave) throw new NotFoundException('İzin bulunamadı.');
      await this.person(tx, access, leave.membershipId, ['LEAVE_MANAGE']);
      if (leave.membershipId === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendi izninizi iptal edemezsiniz.');
      if ((await this.lockedLeave(tx, leave)).status !== 'APPROVED') throw new ConflictException('Yalnızca onaylı izin iptal edilir; bekleyen talebi reddedin.');
      const updated = await tx.leaveRequest.update({
        where: { id },
        data: { status: 'CANCELLED', cancelledById: access.userId, cancelledAt: new Date(), cancelNote: dto.note },
        include: LEAVE_INCLUDE,
      });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'LEAVE_REVOKED',
        title: (lang) => t(lang, 'İzniniz iptal edildi'),
        body: (lang) => `${(LEAVE_TYPE_LABEL[leave.type] ? leaveTypeLabel(leave.type, lang) : t(lang, 'İzin'))} · ${formatDayRange(leave.startDate, leave.endDate)} · ${t(lang, 'Neden: {neden}', { neden: dto.note })}`,
        entityType: 'LEAVE',
        entityId: leave.id,
        recipients: [leave.membershipId],
        exclude: access.membershipId,
      });
      await audit(tx, access, {
        action: 'leave.revoked',
        entityType: 'LeaveRequest',
        entityId: id,
        meta: { person: leave.membership.user.fullName, type: leave.type, startDate: isoDay(leave.startDate), endDate: isoDay(leave.endDate), note: dto.note },
      });
      return leaveView(updated, (await loadLeaveConfig(tx)).types);
    });
  }

  /** İznin iş günü sayısını elle düzeltir (bekleyen ya da onaylı). */
  async setWorkDays(access: Access, id: string, dto: LeaveWorkDaysDto) {
    return this.db.run(access, async (tx) => {
      const leave = await tx.leaveRequest.findUnique({ where: { id }, include: LEAVE_INCLUDE });
      if (!leave) throw new NotFoundException('İzin bulunamadı.');
      await this.person(tx, access, leave.membershipId, ['LEAVE_MANAGE']);
      const now = await this.lockedLeave(tx, leave);
      if (now.status !== 'APPROVED' && now.status !== 'PENDING') throw new ConflictException('Sonuçlanmış (reddedilen ya da iptal edilen) iznin süresi değiştirilemez.');
      const max = daysInclusive(leave.startDate, leave.endDate);
      if (dto.workDays > max) throw new BadRequestException(tmsg('İş günü takvim gününden ({gun}) fazla olamaz.', { gun: max }));
      const updated = await tx.leaveRequest.update({ where: { id }, data: { workDays: dto.workDays }, include: LEAVE_INCLUDE });
      this.notifications.signal('LEAVES', [leave.membershipId]);
      await audit(tx, access, {
        action: 'leave.work_days_changed',
        entityType: 'LeaveRequest',
        entityId: id,
        meta: { person: leave.membership.user.fullName, from: now.workDays, to: dto.workDays, note: dto.note },
      });
      return leaveView(updated, (await loadLeaveConfig(tx)).types);
    });
  }

  // -------------------------------------------------------------------------
  // Bakiye
  // -------------------------------------------------------------------------

  /** Ekip bakiye listesi: kapsanan, ayrılmamış kişiler. */
  async balances(access: Access, q: LeaveBalancesQueryDto) {
    if (!access.has('LEAVE_APPROVE') && !access.has('LEAVE_MANAGE')) throw new ForbiddenException('İzin bakiyelerini görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const today = q.asOf ?? this.today(branches);
      const members = (await tx.membership.findMany({
        where: { status: 'ACTIVE' },
        include: { user: { select: { fullName: true } }, role: { select: { name: true } }, units: { select: { businessId: true, branchId: true } } },
      })) as MemberRow[];
      const visible = members.filter((m) => {
        const wp = expandUnits(m.units, branches);
        return ['LEAVE_APPROVE', 'LEAVE_MANAGE'].some((p) => access.has(p) && coversPerson(access, p, wp));
      });
      const cfg = await loadLeaveConfig(tx);
      const balances = await balancesFor(tx, visible, today, cfg);
      const versions = await loadConditionVersions(tx, visible.map((m) => m.id));
      const onLeave = await tx.leaveRequest.findMany({
        where: { membershipId: { in: visible.map((m) => m.id) }, status: 'APPROVED', startDate: { lte: parseDay(today)! }, endDate: { gte: parseDay(today)! } },
        select: { membershipId: true, type: true, endDate: true },
      });
      const rows = visible
        .map((m) => {
          const b = balances.get(m.id)!;
          const cond = conditionOn(versions.get(m.id) ?? [], today, cfg.policy);
          const wp = expandUnits(m.units, branches);
          const leaveToday = onLeave.find((l) => l.membershipId === m.id);
          return {
            membershipId: m.id,
            personName: m.user.fullName,
            roleName: m.role.name,
            branchNames: wp.all ? [] : wp.branches.map((x) => x.name),
            branchIds: wp.all ? [] : wp.branches.map((x) => x.id),
            hiredOn: b.hiredOn,
            serviceYears: b.serviceYears,
            status: b.status,
            yearFrom: b.current?.from ?? null,
            yearTo: b.current?.to ?? null,
            entitled: b.current?.entitled ?? null,
            personalEntitlement: b.current?.personal ?? false,
            carriedIn: b.current?.carriedIn ?? null,
            adjustments: b.current?.adjustments ?? null,
            used: b.current?.used ?? null,
            pending: b.pendingTotal,
            remaining: b.current?.remaining ?? null,
            remainingAfterPending: b.remainingAfterPending,
            nextAccrual: b.nextAccrual,
            usedThisCalendarYear: b.usedThisCalendarYear,
            condition: { weeklyDays: cond.weeklyDays, dailyMinutes: cond.dailyMinutes, paidWeeklyOff: cond.paidWeeklyOff, source: cond.source },
            onLeaveToday: leaveToday ? { type: leaveToday.type, until: isoDay(leaveToday.endDate) } : null,
          };
        })
        .sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
      const known = rows.filter((r) => r.status === 'OK');
      return {
        asOf: today,
        rows,
        totals: {
          people: rows.length,
          noHireDate: rows.length - known.length,
          entitled: round2(known.reduce((s, r) => s + (r.entitled ?? 0), 0)),
          used: round2(known.reduce((s, r) => s + (r.used ?? 0), 0)),
          pending: round2(rows.reduce((s, r) => s + r.pending, 0)),
          remaining: round2(known.reduce((s, r) => s + (r.remaining ?? 0), 0)),
          negative: known.filter((r) => (r.remaining ?? 0) < 0).length,
          /** Kalan hakkı yıllık hakkının yarısından fazla olan: izin planlaması önerilir. */
          highRemaining: known.filter((r) => (r.entitled ?? 0) > 0 && (r.remaining ?? 0) > (r.entitled ?? 0) * 1.5).length,
        },
        canManage: access.has('LEAVE_MANAGE'),
      };
    });
  }

  /** Bir kişinin bakiyesi, yıl yıl; düzeltmeler ve bakiyeden düşen izinler. */
  async personBalance(access: Access, membershipId: string | null) {
    return this.db.run(access, async (tx) => {
      const id = membershipId ?? access.membershipId;
      const { m, branches } = await this.person(tx, access, id, ['LEAVE_APPROVE', 'LEAVE_MANAGE'], { self: true });
      const today = this.today(branches);
      const cfg = await loadLeaveConfig(tx);
      const b = (await balancesFor(tx, [{ id: m.id, hiredOn: m.hiredOn }], today, cfg)).get(m.id)!;
      const deducting = LEAVE_TYPE_KEYS.filter((t) => cfg.types[t].deductsBalance);
      const [adjustments, leaves] = await Promise.all([
        tx.leaveBalanceAdjustment.findMany({ where: { membershipId: m.id }, orderBy: { effectiveOn: 'desc' } }),
        tx.leaveRequest.findMany({
          where: { membershipId: m.id, type: { in: deducting.length ? deducting : ['ANNUAL'] }, status: { in: ['APPROVED', 'PENDING'] } },
          include: LEAVE_INCLUDE,
          orderBy: { startDate: 'desc' },
          take: 200,
        }),
      ]);
      const creators = await tx.membership.findMany({
        where: { userId: { in: [...new Set(adjustments.map((a) => a.createdById).filter((x): x is string => !!x))] } },
        select: { userId: true, user: { select: { fullName: true } } },
      });
      const nameOf = new Map(creators.map((c) => [c.userId, c.user.fullName]));
      return {
        membershipId: m.id,
        personName: m.user.fullName,
        today,
        ...balanceView(b),
        adjustments: adjustments.map((a) => ({
          id: a.id,
          effectiveOn: isoDay(a.effectiveOn),
          days: a.days,
          kind: a.kind,
          note: a.note,
          createdBy: a.createdById ? (nameOf.get(a.createdById) ?? null) : null,
          createdAt: a.createdAt,
        })),
        leaves: leaves.map((l) => leaveView(l, cfg.types)),
        legalNote: LEGAL_NOTE,
        canManage: (m.id !== access.membershipId || access.isOwner) && access.has('LEAVE_MANAGE') && (await this.covers(tx, access, m.id, 'LEAVE_MANAGE', branches)),
      };
    });
  }

  private async covers(tx: Tx, access: Access, membershipId: string, perm: string, branches: WorkBranch[]) {
    const units = await tx.membershipUnit.findMany({ where: { membershipId }, select: { businessId: true, branchId: true } });
    return coversPerson(access, perm, expandUnits(units, branches));
  }

  async addAdjustment(access: Access, membershipId: string, dto: LeaveAdjustmentDto) {
    // Açılışta 0 "önceki izinlere bakıldı, düşülecek gün yok" demektir.
    if (dto.days === 0 && dto.kind !== 'OPENING') throw new BadRequestException('Gün sıfır olamaz.');
    if (!parseDay(dto.effectiveOn)) throw new BadRequestException('Tarih geçersiz.');
    const request = requestKey(access, ['leave-adjustment', membershipId], dto);
    const duplicate = await refuseReused(request, this.db.run(access, async (tx) => {
      const { m } = await this.person(tx, access, membershipId, ['LEAVE_MANAGE']);
      if (m.id === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendi bakiyenizi düzeltemezsiniz.');
      if (request && (await seenRequest(tx, access, request))) {
        // Silinen düzeltmenin tekrarı onu geri getirmez.
        if (!(await tx.leaveBalanceAdjustment.findUnique({ where: { id: request.id }, select: { id: true } }))) requestReused();
        return true;
      }
      const days = dto.kind === 'PAID_OUT' ? -Math.abs(dto.days) : dto.days;
      const row = await tx.leaveBalanceAdjustment.create({
        data: { id: request?.id, accountId: access.accountId, membershipId: m.id, effectiveOn: parseDay(dto.effectiveOn)!, days, kind: dto.kind, note: dto.note, createdById: access.userId },
      });
      this.notifications.signal('LEAVES', [m.id]);
      await audit(tx, access, {
        action: 'leave.balance_adjusted',
        entityType: 'LeaveBalanceAdjustment',
        entityId: row.id,
        meta: { person: m.user.fullName, days, kind: dto.kind, effectiveOn: dto.effectiveOn, note: dto.note },
        request,
      });
      return false;
    }));
    return { ...(await this.personBalance(access, membershipId)), ...(duplicate ? { duplicate } : {}) };
  }

  async removeAdjustment(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const row = await tx.leaveBalanceAdjustment.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Düzeltme bulunamadı.');
      const { m } = await this.person(tx, access, row.membershipId, ['LEAVE_MANAGE']);
      if (m.id === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendi bakiyenizi düzeltemezsiniz.');
      await tx.leaveBalanceAdjustment.delete({ where: { id } });
      this.notifications.signal('LEAVES', [m.id]);
      await audit(tx, access, {
        action: 'leave.balance_adjustment_removed',
        entityType: 'LeaveBalanceAdjustment',
        entityId: id,
        meta: { person: m.user.fullName, days: row.days, kind: row.kind, effectiveOn: isoDay(row.effectiveOn), note: row.note },
      });
      return { deleted: true };
    });
  }

  // -------------------------------------------------------------------------
  // Çalışma koşulları
  // -------------------------------------------------------------------------

  async conditions(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const { m, branches } = await this.person(tx, access, membershipId, ['PAYROLL_VIEW', 'LEAVE_MANAGE', 'LEAVE_APPROVE'], { self: true });
      const today = this.today(branches);
      const cfg = await loadLeaveConfig(tx);
      const versions = (await loadConditionVersions(tx, [m.id])).get(m.id) ?? [];
      const current = conditionOn(versions, today, cfg.policy);
      const base = (await loadPeopleBase(tx, [m.id])).get(m.id)!;
      const profile = await tx.memberProfile.findUnique({ where: { membershipId: m.id }, select: { birthDate: true } });
      const serviceYears = m.hiredOn ? Math.max(0, Math.floor((Date.parse(today) - m.hiredOn.getTime()) / (365.2425 * 86_400_000))) : null;
      const age = profile?.birthDate ? Math.floor((Date.parse(today) - profile.birthDate.getTime()) / (365.2425 * 86_400_000)) : null;
      const legal = serviceYears === null ? null : legalDays(Math.max(1, serviceYears), age, cfg.policy);
      const canEdit = access.has('PAYROLL_MANAGE') && (await this.covers(tx, access, m.id, 'PAYROLL_MANAGE', branches)) && (m.id !== access.membershipId || access.isOwner);
      return {
        membershipId: m.id,
        personName: m.user.fullName,
        today,
        current,
        offWeekdays: offWeekdays(current.weeklyDays, base.restDay),
        restDay: base.restDay,
        weeklyMinutes: current.weeklyDays * current.dailyMinutes,
        legalAnnualLeaveDays: legal,
        versions: [...versions].reverse().map((v) => ({
          ...v,
          state: v.effectiveFrom > today ? 'UPCOMING' : v.id === current.versionId ? 'CURRENT' : 'PAST',
          belowLegal: v.annualLeaveDays !== null && legal !== null && v.annualLeaveDays < legal,
        })),
        defaults: {
          weeklyDays: cfg.policy.defaultWeeklyDays,
          dailyMinutes: cfg.policy.defaultDailyMinutes,
          paidWeeklyOff: cfg.policy.defaultPaidWeeklyOff,
        },
        canEdit,
      };
    });
  }

  async saveCondition(access: Access, membershipId: string, dto: WorkConditionDto) {
    const from = parseDay(dto.effectiveFrom);
    if (!from) throw new BadRequestException('Tarih geçersiz.');
    await this.db.run(access, async (tx) => {
      const { m } = await this.person(tx, access, membershipId, ['PAYROLL_MANAGE']);
      if (m.id === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendi çalışma koşulunuzu değiştiremezsiniz.');
      const data = {
        weeklyDays: dto.weeklyDays,
        dailyMinutes: dto.dailyMinutes,
        paidWeeklyOff: dto.paidWeeklyOff,
        annualLeaveDays: dto.annualLeaveDays ?? null,
        overtimeRatePct: dto.overtimeRatePct ?? null,
        note: dto.note || null,
      };
      const row = await tx.workCondition.upsert({
        where: { accountId_membershipId_effectiveFrom: { accountId: access.accountId, membershipId: m.id, effectiveFrom: from } },
        create: { accountId: access.accountId, membershipId: m.id, effectiveFrom: from, createdById: access.userId, ...data },
        update: data,
      });
      // Katsayı ücretle ilgilidir; işlem kaydına koşulların kendisi yazılır, ücret tutarı yazılmaz.
      await audit(tx, access, {
        action: 'work_condition.saved',
        entityType: 'WorkCondition',
        entityId: row.id,
        meta: { person: m.user.fullName, effectiveFrom: dto.effectiveFrom, weeklyDays: dto.weeklyDays, dailyMinutes: dto.dailyMinutes, paidWeeklyOff: dto.paidWeeklyOff, annualLeaveDays: data.annualLeaveDays, overtimeRatePct: data.overtimeRatePct },
      });
    });
    return this.conditions(access, membershipId);
  }

  async removeCondition(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const row = await tx.workCondition.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Koşul bulunamadı.');
      const { m } = await this.person(tx, access, row.membershipId, ['PAYROLL_MANAGE']);
      if (m.id === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendi çalışma koşulunuzu değiştiremezsiniz.');
      await tx.workCondition.delete({ where: { id } });
      await audit(tx, access, { action: 'work_condition.removed', entityType: 'WorkCondition', entityId: id, meta: { person: m.user.fullName, effectiveFrom: isoDay(row.effectiveFrom) } });
      return { deleted: true };
    });
  }

  // -------------------------------------------------------------------------
  // Değişken hafta tatili
  // -------------------------------------------------------------------------

  async weeklyOffs(access: Access, q: WeeklyOffQueryDto) {
    const from = parseDay(q.from);
    const to = parseDay(q.to);
    if (!from || !to || to < from) throw new BadRequestException('Tarih aralığı geçersiz.');
    if (daysInclusive(from, to) > 120) throw new BadRequestException('Aralık en fazla 120 gün olabilir.');
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const perms = ['LEAVE_MANAGE', 'SHIFT_MANAGE', 'LEAVE_APPROVE', 'SHIFT_VIEW'];
      const rows = await tx.weeklyOffDay.findMany({
        where: { ...(q.membershipId ? { membershipId: q.membershipId } : {}), day: { gte: from, lte: to } },
        include: { membership: { select: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } } } },
        orderBy: { day: 'asc' },
      });
      return rows
        .filter((r) => r.membershipId === access.membershipId || perms.some((p) => access.has(p) && coversPerson(access, p, expandUnits(r.membership.units, branches))))
        .map((r) => ({ id: r.id, membershipId: r.membershipId, personName: r.membership.user.fullName, day: isoDay(r.day), note: r.note }));
    });
  }

  /**
   * Hafta tatilini o haftada başka bir güne alır. Aynı haftada önceki işaret
   * varsa yerine geçer (bir haftada tek değişken tatil günü; 7'den az gün
   * çalışan kişide birden fazla izin günü sabit düzene göre kalır).
   */
  async markWeeklyOff(access: Access, dto: WeeklyOffDto) {
    if (!access.has('LEAVE_MANAGE') && !access.has('SHIFT_MANAGE')) throw new ForbiddenException('Hafta tatilini işaretleme yetkiniz yok.');
    const day = parseDay(dto.day);
    if (!day) throw new BadRequestException('Tarih geçersiz.');
    return this.db.run(access, async (tx) => {
      const { m } = await this.person(tx, access, dto.membershipId, ['LEAVE_MANAGE', 'SHIFT_MANAGE']);
      const cfg = await loadLeaveConfig(tx);
      const base = (await loadPeopleBase(tx, [m.id])).get(m.id)!;
      const versions = (await loadConditionVersions(tx, [m.id])).get(m.id) ?? [];
      const cond = conditionOn(versions, dto.day, cfg.policy);
      const allowed = Math.max(1, 7 - cond.weeklyDays);
      const monday = isoDay(new Date(day.getTime() - (((day.getUTCDay() + 6) % 7) * 86_400_000)));
      const sunday = addDays(monday, 6);
      const sameWeek = await tx.weeklyOffDay.findMany({ where: { membershipId: m.id, day: { gte: parseDay(monday)!, lte: parseDay(sunday)! } }, orderBy: { createdAt: 'asc' } });
      if (sameWeek.some((w) => isoDay(w.day) === dto.day)) throw new ConflictException('Bu gün zaten hafta tatili olarak işaretli.');
      // Haftadaki işaret sayısı izin günü sayısını aşarsa en eski işaret kalkar.
      const drop = sameWeek.length + 1 > allowed ? sameWeek.slice(0, sameWeek.length + 1 - allowed) : [];
      if (drop.length) await tx.weeklyOffDay.deleteMany({ where: { id: { in: drop.map((d) => d.id) } } });
      const leave = await tx.leaveRequest.findFirst({ where: { membershipId: m.id, status: 'APPROVED', startDate: { lte: day }, endDate: { gte: day } } });
      const row = await tx.weeklyOffDay.create({ data: { accountId: access.accountId, membershipId: m.id, day, note: dto.note || null, createdById: access.userId } });
      const shiftCount = await tx.shift.count({
        where: { membershipId: m.id, startsAt: { lt: new Date(day.getTime() + 86_400_000 + 12 * 3_600_000) }, endsAt: { gt: new Date(day.getTime() - 3 * 3_600_000) } },
      });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'LEAVE_WEEKLY_OFF',
        title: (lang) => t(lang, 'Hafta tatiliniz değişti'),
        body: (lang) =>
          drop.length
            ? t(lang, '{tarih} hafta tatiliniz ({gunler} yerine).', { tarih: formatDayRange(day, day), gunler: drop.map((d) => isoDay(d.day)).join(', ') })
            : t(lang, '{tarih} hafta tatiliniz.', { tarih: formatDayRange(day, day) }),
        entityType: 'LEAVE',
        entityId: null,
        recipients: [m.id],
        exclude: access.membershipId,
      });
      await audit(tx, access, {
        action: 'weekly_off.marked',
        entityType: 'WeeklyOffDay',
        entityId: row.id,
        meta: { person: m.user.fullName, day: dto.day, replaced: drop.map((d) => isoDay(d.day)) },
      });
      return {
        id: row.id,
        membershipId: m.id,
        personName: m.user.fullName,
        day: dto.day,
        note: row.note,
        replaced: drop.map((d) => isoDay(d.day)),
        warnings: [
          ...(shiftCount ? [`${m.user.fullName} bu gün vardiyada; vardiyayı kaldırmayı unutmayın.`] : []),
          ...(leave ? ['Bu gün onaylı izin içinde; hafta tatili izin süresinden düşülür.'] : []),
        ],
      };
    });
  }

  async unmarkWeeklyOff(access: Access, id: string) {
    if (!access.has('LEAVE_MANAGE') && !access.has('SHIFT_MANAGE')) throw new ForbiddenException('Hafta tatilini kaldırma yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const row = await tx.weeklyOffDay.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('İşaret bulunamadı.');
      const { m } = await this.person(tx, access, row.membershipId, ['LEAVE_MANAGE', 'SHIFT_MANAGE']);
      await tx.weeklyOffDay.delete({ where: { id } });
      this.notifications.signal('LEAVES', [m.id]);
      await audit(tx, access, { action: 'weekly_off.removed', entityType: 'WeeklyOffDay', entityId: id, meta: { person: m.user.fullName, day: isoDay(row.day) } });
      return { deleted: true };
    });
  }
}

