import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow, lockRows } from '../db/row-lock';
import { formatDayRange, formatShiftRange, LEAVE_TYPE_LABEL, leaveTypeLabel } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch, membersCoveringPerson } from '../notifications/recipients';
import { DAY, daysInclusive, parseDay } from './dates';
import { balancesFor, loadLeaveConfig, workDaysFor } from './leave-data';
import { leaveActual, workedByDay } from './leave-actuals';
import { todayIn } from '../stock/stock-common';
import { parseHours, findLeaveOverlap, leaveWindow, overlapsLeave, shiftsOverLeave } from './leave-rules';
import { coverageDrops, outsideLeave, type PlannedShift, warningKey } from './leave-impact';
import { loadShiftIssues, type ShiftIssue } from './shift-issues';
import { replyMessage } from '../i18n/label-text';
import { clockText, LeaveTypeKey } from './leave-terms';
import { ShiftsService, shiftAlternatives } from './shifts.service';
import { CreateLeaveDto, CoverShiftDto, DecideLeaveDto, LeaveImpactQueryDto, LeaveQueryDto } from './dto';
import { activeBranches, branchTimeZone, coversPerson, expandUnits } from './workplace';
import { localClock } from '../common/clock';

const MAX_LEAVE_DAYS = 90;
/** Geriye dönük talep sınırı (gün). Unutulmuş raporlu günler için. */
const MAX_BACKDATE_DAYS = 30;
/** Onay penceresinde yerine yazılacak kişi aranan en çok vardiya. */
const MAX_IMPACT_SHIFTS = 14;

const LEAVE_INCLUDE = { membership: { select: { user: { select: { fullName: true } } } } } as const;

export type LeaveRow = {
  id: string;
  membershipId: string;
  type: string;
  startDate: Date;
  endDate: Date;
  note: string | null;
  status: string;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
  startMinute?: number | null;
  endMinute?: number | null;
  workDays?: number | null;
  assignedById?: string | null;
  cancelledById?: string | null;
  cancelledAt?: Date | null;
  cancelNote?: string | null;
  membership: { user: { fullName: string } };
};

type LeaveSpanLike = { startDate: Date; endDate: Date; startMinute: number | null; endMinute: number | null };

const day = (d: Date) => d.toISOString().slice(0, 10);

/** İzin satırı. `paid` verilirse (hesabın tür ayarı) satıra yazılır. */
export function leaveView(l: LeaveRow, types?: Record<string, { paid: boolean; deductsBalance: boolean }>) {
  const hourly = l.startMinute != null && l.endMinute != null;
  return {
    id: l.id,
    membershipId: l.membershipId,
    personName: l.membership.user.fullName,
    type: l.type,
    startDate: day(l.startDate),
    endDate: day(l.endDate),
    days: daysInclusive(l.startDate, l.endDate),
    /** İş günü (40. aşama). Eski kayıtlarda boş: arayüz takvim gününe düşer. */
    workDays: l.workDays ?? null,
    startTime: hourly ? clockText(l.startMinute!) : null,
    endTime: hourly ? clockText(l.endMinute!) : null,
    paid: types ? (types[l.type]?.paid ?? null) : null,
    deductsBalance: types ? (types[l.type]?.deductsBalance ?? null) : null,
    /** Yönetici doğrudan atadı (talep değil). */
    assigned: !!l.assignedById,
    /** Onaylıyken yönetici iptal etti (personel geri çekmesinden ayrı). */
    revoked: !!l.cancelledById,
    cancelledAt: l.cancelledAt ?? null,
    cancelNote: l.cancelNote ?? null,
    note: l.note,
    status: l.status,
    decidedAt: l.decidedAt,
    decisionNote: l.decisionNote,
    createdAt: l.createdAt,
  };
}

/** Ekibin izin listesini görebilenler. */
const LEAVE_READERS = ['LEAVE_APPROVE', 'LEAVE_MANAGE'] as const;

/**
 * İzin talepleri. Personel kendi talebini açar ve bekleyen talebini geri
 * çeker; onay yetkisi (LEAVE_APPROVE) olan, kapsadığı kişilerin taleplerini
 * onaylar ya da reddeder. Kimse kendi talebini onaylayamaz (hesap sahibi hariç).
 */
@Injectable()
export class LeavesService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly shifts: ShiftsService,
  ) {}

  async mine(access: Access) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.leaveRequest.findMany({
        where: { membershipId: access.membershipId },
        include: LEAVE_INCLUDE,
        orderBy: { startDate: 'desc' },
        take: 100,
      });
      const config = await loadLeaveConfig(tx);
      return rows.map((r) => leaveView(r, config.types));
    });
  }

  async create(access: Access, dto: CreateLeaveDto) {
    const start = parseDay(dto.startDate);
    const end = parseDay(dto.endDate);
    if (!start || !end) throw new BadRequestException('Tarih geçersiz.');
    if (end < start) throw new BadRequestException('İznin bitişi başlangıcından önce olamaz.');
    if (daysInclusive(start, end) > MAX_LEAVE_DAYS) {
      throw new BadRequestException(tmsg('Bir talep en fazla {gun} gün olabilir.', { gun: MAX_LEAVE_DAYS }));
    }
    if (start.getTime() < Date.now() - MAX_BACKDATE_DAYS * DAY) {
      throw new BadRequestException(tmsg('En fazla {gun} gün geriye dönük izin istenebilir.', { gun: MAX_BACKDATE_DAYS }));
    }
    const hours = parseHours(dto.startDate, dto.endDate, dto.startTime, dto.endTime);
    return this.db.run(access, async (tx) => {
      const config = await loadLeaveConfig(tx);
      if (!config.types[dto.type as LeaveTypeKey]?.requestable) {
        throw new BadRequestException('Bu izin türünü yöneticiniz atar; talep olarak açılamaz.');
      }
      const overlap = await findLeaveOverlap(tx, access.membershipId, start, end, hours);
      if (overlap) throw new ConflictException('Bu tarihlerde zaten bir izin talebiniz var.');
      const span = await workDaysFor(tx, access.membershipId, dto.startDate, dto.endDate, hours, config);
      const leave = await tx.leaveRequest.create({
        data: {
          accountId: access.accountId,
          membershipId: access.membershipId,
          type: dto.type,
          startDate: start,
          endDate: end,
          startMinute: hours.startMinute,
          endMinute: hours.endMinute,
          workDays: span.workDays,
          note: dto.note || null,
        },
        include: LEAVE_INCLUDE,
      });
      const approvers = await membersCoveringPerson(tx, access.accountId, 'LEAVE_APPROVE', access.membershipId);
      const length = (lang: Lang) => (hours.startMinute !== null ? `${dto.startTime}–${dto.endTime}` : t(lang, '{gun} iş günü', { gun: span.workDays }));
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'LEAVE_REQUESTED',
        title: (lang) => t(lang, '{ad} izin istedi', { ad: leave.membership.user.fullName }),
        body: (lang) => `${(LEAVE_TYPE_LABEL[leave.type] ? leaveTypeLabel(leave.type, lang) : t(lang, 'İzin'))} · ${formatDayRange(start, end)} (${length(lang)})`,
        entityType: 'LEAVE',
        entityId: leave.id,
        recipients: approvers,
        exclude: access.membershipId,
      });
      this.notifications.signal('LEAVES', [access.membershipId]);
      return leaveView(leave, config.types);
    });
  }

  async cancel(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      // Onayla aynı anda gelen geri çekme onayın üstüne yazmasın: ikisi de kişinin kilidinde sıraya girer.
      await lockRow(tx, 'memberships', access.membershipId);
      const leave = await tx.leaveRequest.findUnique({ where: { id } });
      if (!leave || leave.membershipId !== access.membershipId) throw new NotFoundException('Talep bulunamadı.');
      if (leave.status !== 'PENDING') throw new ConflictException('Yalnızca bekleyen talep geri çekilebilir.');
      const updated = await tx.leaveRequest.update({
        where: { id },
        data: { status: 'CANCELLED' },
        include: LEAVE_INCLUDE,
      });
      // Bekleyen talep onaylayanların listesinden düşer; bildirim gitmez.
      this.notifications.signal('LEAVES', [access.membershipId, ...(await membersCoveringPerson(tx, access.accountId, 'LEAVE_APPROVE', access.membershipId))]);
      return leaveView(updated, (await loadLeaveConfig(tx)).types);
    });
  }

  /** Onaylayanın kapsadığı kişilerin talepleri. Bekleyenlerde vardiya çakışması sayısı da gelir. */
  async list(access: Access, q: LeaveQueryDto) {
    if (!LEAVE_READERS.some((p) => access.has(p))) throw new ForbiddenException('Bu işlem için yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const ranged = !!(q.from || q.to);
      const byStatus = q.status
        ? { status: q.status as 'PENDING' }
        : q.membershipId || ranged
          ? {}
          : {
              OR: [
                { status: 'PENDING' as const },
                { endDate: { gte: new Date(Date.now() - 60 * DAY) } },
              ],
            };
      const where = {
        ...byStatus,
        ...(q.membershipId ? { membershipId: q.membershipId } : {}),
        ...(q.type ? { type: q.type as 'ANNUAL' } : {}),
        ...(q.from ? { endDate: { gte: parseDay(q.from)! } } : {}),
        ...(q.to ? { startDate: { lte: parseDay(q.to)! } } : {}),
      };
      const config = await loadLeaveConfig(tx);
      const rows = await tx.leaveRequest.findMany({
        where,
        include: LEAVE_INCLUDE,
        orderBy: [{ startDate: 'asc' }],
        take: 1000,
      });
      const ids = [...new Set(rows.map((r) => r.membershipId))];
      const units = await tx.membershipUnit.findMany({
        where: { membershipId: { in: ids } },
        select: { membershipId: true, businessId: true, branchId: true },
      });
      const branches = await activeBranches(tx);
      // İzni yöneten (atayan, iptal eden) listeyi görür; karar yalnız onay yetkisiyledir.
      const sees = (wp: ReturnType<typeof expandUnits>) => LEAVE_READERS.some((p) => coversPerson(access, p, wp));
      const decides = (id: string) => coversPerson(access, 'LEAVE_APPROVE', expandUnits(units.filter((u) => u.membershipId === id), branches));
      const covered = new Set(
        ids.filter((id) =>
          sees(expandUnits(units.filter((u) => u.membershipId === id), branches)),
        ),
      );
      const visible = rows.filter((r) => covered.has(r.membershipId));
      // 40. aşama: bekleyen ve bakiyeden düşen taleplerde kişinin kalan hakkı.
      const balanceIds = [...new Set(visible.filter((r) => r.status === 'PENDING' && config.types[r.type as LeaveTypeKey]?.deductsBalance).map((r) => r.membershipId))];
      const balancePeople = balanceIds.length
        ? await tx.membership.findMany({ where: { id: { in: balanceIds } }, select: { id: true, hiredOn: true } })
        : [];
      const tz = (await tx.business.findFirst({ select: { timezone: true }, orderBy: { createdAt: 'asc' } }))?.timezone ?? 'Europe/Istanbul';
      const today = todayIn(tz);
      const balances = await balancesFor(tx, balancePeople, today, config);
      // Karar için bağlam: kişinin şubeleri, bu yıl kullandığı onaylı gün,
      // aynı şubeden aynı günlerde izinli/izin isteyen başkaları.
      // Aynı günlere düşen geçerli izinler (liste süzülmüş olsa da hepsine bakılır).
      const liveHere = visible.filter((r) => r.status === 'PENDING' || r.status === 'APPROVED');
      const candidates = liveHere.length
        ? await tx.leaveRequest.findMany({
            where: {
              status: { in: ['PENDING', 'APPROVED'] },
              startDate: { lte: new Date(Math.max(...liveHere.map((r) => r.endDate.getTime()))) },
              endDate: { gte: new Date(Math.min(...liveHere.map((r) => r.startDate.getTime()))) },
            },
            include: LEAVE_INCLUDE,
            take: 2000,
          })
        : [];
      const extraIds = [...new Set(candidates.map((c) => c.membershipId))].filter((id) => !ids.includes(id));
      if (extraIds.length) {
        units.push(
          ...(await tx.membershipUnit.findMany({
            where: { membershipId: { in: extraIds } },
            select: { membershipId: true, businessId: true, branchId: true },
          })),
        );
        for (const id of extraIds) {
          if (sees(expandUnits(units.filter((u) => u.membershipId === id), branches))) covered.add(id);
        }
      }
      const branchesOf = new Map<string, Set<string>>();
      const branchName = new Map(branches.map((b) => [b.id, b.name]));
      for (const id of covered) {
        const wp = expandUnits(units.filter((u) => u.membershipId === id), branches);
        branchesOf.set(id, new Set(wp.branches.map((b) => b.id)));
      }
      const years = [...new Set(visible.map((r) => r.startDate.getUTCFullYear()))];
      const approvedInYears = years.length
        ? await tx.leaveRequest.findMany({
            where: {
              membershipId: { in: [...covered] },
              status: 'APPROVED',
              OR: years.map((y) => ({
                startDate: { lte: new Date(Date.UTC(y, 11, 31)) },
                endDate: { gte: new Date(Date.UTC(y, 0, 1)) },
              })),
            },
            select: { id: true, membershipId: true, startDate: true, endDate: true },
          })
        : [];
      const usedInYear = (membershipId: string, year: number, exceptId: string) => {
        const from = Date.UTC(year, 0, 1);
        const to = Date.UTC(year, 11, 31);
        let n = 0;
        for (const a of approvedInYears) {
          if (a.membershipId !== membershipId || a.id === exceptId) continue;
          const s = Math.max(a.startDate.getTime(), from);
          const e = Math.min(a.endDate.getTime(), to);
          if (e >= s) n += Math.round((e - s) / DAY) + 1;
        }
        return n;
      };
      const live = candidates.filter((c) => covered.has(c.membershipId));
      // u-rapor-isletme (52): onaylı izinde planlanan ile gerçekleşen (izinliyken giriş kaydı).
      const started = visible.filter((r) => r.status === 'APPROVED' && r.startMinute == null && day(r.startDate) <= today);
      const worked = started.length
        ? await workedByDay(tx, [...new Set(started.map((r) => r.membershipId))], day(new Date(Math.min(...started.map((r) => r.startDate.getTime())))), day(new Date(Math.max(...started.map((r) => r.endDate.getTime())))))
        : new Map<string, { day: string; minutes: number }[]>();
      const result = [];
      for (const r of visible) {
        const shiftConflicts = r.status === 'PENDING' ? (await shiftsOverLeave(tx, r)).length : 0;
        const mine = branchesOf.get(r.membershipId) ?? new Set<string>();
        const overlaps =
          r.status === 'PENDING' || r.status === 'APPROVED'
            ? live
                .filter(
                  (o) =>
                    o.membershipId !== r.membershipId &&
                    o.startDate <= r.endDate &&
                    o.endDate >= r.startDate &&
                    [...(branchesOf.get(o.membershipId) ?? [])].some((b) => mine.has(b)),
                )
                .map((o) => ({ membershipId: o.membershipId, personName: o.membership.user.fullName, type: o.type, status: o.status, startDate: day(o.startDate), endDate: day(o.endDate) }))
            : [];
        const bal = r.status === 'PENDING' ? balances.get(r.membershipId) : undefined;
        const view = leaveView(r, config.types);
        result.push({
          ...view,
          actual: leaveActual(view, today, worked.get(r.membershipId) ?? []),
          balance: bal
            ? {
                status: bal.status,
                remaining: bal.current?.remaining ?? null,
                afterThis: bal.current ? Math.round((bal.current.remaining - (r.workDays ?? daysInclusive(r.startDate, r.endDate))) * 100) / 100 : null,
              }
            : null,
          shiftConflicts,
          /** Reddederken neden yazmak zorunlu mu (hesabın izin ayarı)? */
          rejectReasonRequired: config.rejectReasonRequired,
          canDecide: r.status === 'PENDING' && (r.membershipId !== access.membershipId || access.isOwner) && decides(r.membershipId),
          branchNames: [...mine].map((id) => branchName.get(id) ?? '').filter(Boolean),
          usedDaysThisYear: usedInYear(r.membershipId, r.startDate.getUTCFullYear(), r.id),
          overlaps,
        });
      }
      return result;
    });
  }

  /** Karar verilecek talep; kişiyi kapsamayan yetkili talebi görmez. */
  private async loadForDecision(tx: Tx, access: Access, id: string) {
    const leave = await tx.leaveRequest.findUnique({ where: { id } });
    if (!leave) throw new NotFoundException('Talep bulunamadı.');
    const units = await tx.membershipUnit.findMany({ where: { membershipId: leave.membershipId }, select: { businessId: true, branchId: true } });
    const branches = await activeBranches(tx);
    if (!coversPerson(access, 'LEAVE_APPROVE', expandUnits(units, branches))) throw new NotFoundException('Talep bulunamadı.');
    return { leave, branches };
  }

  /**
   * Bekleyen talep onaylanırsa ne olur: boşalan vardiyalar, yerine yazılabilecek
   * kişiler ve en az kişi kuralının altında kalan saatler. `cover`: pencerede
   * seçilmiş kişiler; hepsi birlikte yazılmış gibi hesaplanır. Hiçbir şey kaydetmez.
   */
  async impact(access: Access, id: string, q: LeaveImpactQueryDto = {}) {
    return this.db.run(access, async (tx) => {
      const { leave, branches } = await this.loadForDecision(tx, access, id);
      if (leave.status !== 'PENDING') throw new ConflictException('Bu talep zaten sonuçlanmış.');
      const now = new Date();
      const freed = (await shiftsOverLeave(tx, leave)).filter((s) => s.endsAt > now);
      const shown = freed.slice(0, MAX_IMPACT_SHIFTS).map((s) => {
        const partial = this.isPartial(leave, s);
        // Başlamış vardiya devredilmez; plan yetkisi olmayana kişi önerilmez; saatlik izinde vardiya kişide kalır.
        return { s, partial, canCover: !partial && s.startsAt > now && access.coversBranch('SHIFT_MANAGE', s.branch) };
      });
      const coverable = new Set(shown.filter((x) => x.canCover).map((x) => x.s.id));
      const moved = new Map((q.cover?.split(',') ?? []).map((c) => c.split(':') as [string, string]).filter(([shiftId]) => coverable.has(shiftId)));
      const shifts = [];
      const picked: { shiftId: string; membershipId: string; issues: ShiftIssue[] }[] = [];
      for (const { s, partial, canCover } of shown) {
        const people = canCover ? await shiftAlternatives(tx, { start: s.startsAt, end: s.endsAt, branch: s.branch, exceptMemberId: leave.membershipId, stationId: s.stationId, exceptIds: [s.id], branches, moved, keep: moved.get(s.id) }) : [];
        const chosen = people.find((p) => p.membershipId === moved.get(s.id));
        if (chosen) picked.push({ shiftId: s.id, membershipId: chosen.membershipId, issues: chosen.issues });
        else moved.delete(s.id);
        const asked = people.length
          ? await tx.leaveRequest.findMany({
              where: { membershipId: { in: people.map((p) => p.membershipId) }, status: 'PENDING', startDate: { lte: leave.endDate }, endDate: { gte: leave.startDate } },
            })
          : [];
        const waiting = new Set(asked.filter((a) => overlapsLeave(a, s, s.timeZone)).map((a) => a.membershipId));
        const from = localClock(s.startsAt, s.timeZone);
        shifts.push({
          id: s.id,
          day: from.day,
          start: clockText(from.minute),
          end: clockText(localClock(s.endsAt, s.timeZone).minute),
          branchId: s.branch.id,
          branchName: s.branch.name,
          /** Saatlik izin: vardiya kişide kalır, yalnız izin saatleri boşalır. */
          partial,
          canCover,
          candidates: people
            .map(({ issues: _, ...p }) => ({ ...p, leavePending: waiting.has(p.membershipId) }))
            .sort((a, b) => Number(a.leavePending) - Number(b.leavePending)),
        });
      }
      const gaps = [];
      for (const branch of new Map(freed.map((s) => [s.branch.id, s.branch])).values()) {
        const rules = await tx.staffingRule.findMany({ where: { branchId: branch.id, archivedAt: null, minPeople: { gt: 0 } }, orderBy: [{ startMinute: 'asc' }, { createdAt: 'asc' }] });
        if (!rules.length) continue;
        const timeZone = branchTimeZone(branch);
        const before = await tx.shift.findMany({
          where: { branchId: branch.id, startsAt: { lt: new Date(leave.endDate.getTime() + 3 * DAY) }, endsAt: { gt: new Date(leave.startDate.getTime() - 2 * DAY) } },
          select: { id: true, membershipId: true, startsAt: true, endsAt: true },
        });
        const gone = new Map(freed.map((s) => [s.id, s]));
        const after: PlannedShift[] = before.flatMap((s) => {
          const f = gone.get(s.id);
          if (!f) return [s];
          const who = moved.get(s.id);
          return who ? [{ ...s, membershipId: who }] : this.isPartial(leave, f) ? outsideLeave(s, this.windowOf(leave, timeZone)) : [];
        });
        gaps.push(...coverageDrops({ rules, before, after, timeZone, now }).map((d) => ({ ...d, branchId: branch.id, branchName: branch.name })));
      }
      return { shiftCount: freed.length, shifts, gaps: gaps.sort((a, b) => a.day.localeCompare(b.day) || a.start.localeCompare(b.start)), warningKey: warningKey(picked) };
    });
  }

  private windowOf(leave: LeaveSpanLike, timeZone: string) {
    return leaveWindow(day(leave.startDate), day(leave.endDate), { startMinute: leave.startMinute ?? null, endMinute: leave.endMinute ?? null }, timeZone);
  }

  /** Saatlik izin vardiyanın yalnız bir bölümüne düşüyor: kişi kalan saatte çalışır, vardiya devredilmez. */
  private isPartial(leave: LeaveSpanLike, s: { startsAt: Date; endsAt: Date; timeZone: string }) {
    if (leave.startMinute == null) return false;
    const w = this.windowOf(leave, s.timeZone);
    return s.startsAt < w.from || s.endsAt > w.to;
  }

  /**
   * Onayla birlikte vardiya devri: biri yazılamazsa izin de onaylanmaz. Uyarılar
   * bütün devirler yazıldıktan sonra ölçülür; yönetici son toplamı görmediyse sorulur.
   */
  private async coverShifts(tx: Tx, access: Access, leave: LeaveSpanLike & { membershipId: string }, cover: CoverShiftDto[], seenKey?: string) {
    const now = new Date();
    const freed = new Map((await shiftsOverLeave(tx, leave)).filter((s) => s.startsAt > now && !this.isPartial(leave, s)).map((s) => [s.id, s]));
    for (const c of cover) {
      if (!freed.has(c.shiftId)) throw new ConflictException({ statusCode: 409, code: 'SHIFT_CHANGED', message: 'Vardiya bu arada değişti ya da başladı. Sayfayı yenileyip yeniden deneyin.' });
      await this.shifts.updateIn(tx, access, c.shiftId, { membershipId: c.membershipId, allowWarnings: true });
    }
    const names = new Map((await tx.membership.findMany({ where: { id: { in: cover.map((c) => c.membershipId) } }, select: { id: true, user: { select: { fullName: true } } } })).map((m) => [m.id, m.user.fullName]));
    const found: { shiftId: string; membershipId: string; issues: ShiftIssue[] }[] = [];
    for (const c of cover) {
      const s = freed.get(c.shiftId)!;
      const issues = (await loadShiftIssues(tx, [{ membershipId: c.membershipId, name: names.get(c.membershipId) }], s.startsAt, s.endsAt, s.branch, [s.id], s.stationId)).get(c.membershipId)!.issues;
      found.push({ ...c, issues });
    }
    const key = warningKey(found);
    if (!key || key === seenKey) return;
    const issues = found.flatMap((f) => f.issues);
    throw new ConflictException({
      statusCode: 409,
      code: 'SHIFT_WARNING',
      message: issues.length === 1 ? issues[0].message : tmsg('Bu vardiya için {adet} uyarı var. Görüp onaylarsanız kaydedilir.', { adet: issues.length }),
      issues: issues.map(replyMessage),
      warningKey: key,
    });
  }

  async decide(access: Access, id: string, dto: DecideLeaveDto) {
    const cover = dto.cover ?? [];
    if (cover.length && dto.decision !== 'APPROVED') throw new BadRequestException('Vardiya devri yalnız onayla birlikte yapılır.');
    if (new Set(cover.map((c) => c.shiftId)).size !== cover.length) throw new BadRequestException('Aynı vardiya iki kez yazılmış.');
    return this.db.run(access, async (tx) => {
      const { leave } = await this.loadForDecision(tx, access, id);
      if (leave.membershipId === access.membershipId && !access.isOwner) {
        throw new ForbiddenException('Kendi izin talebinizi onaylayamazsınız.');
      }
      // Durum kilitten sonra okunur: aynı anda gelen ikinci karar ilkini ezmesin.
      await lockRows(tx, 'memberships', [...new Set([leave.membershipId, ...cover.map((c) => c.membershipId)])]);
      if (!(await tx.leaveRequest.count({ where: { id, status: 'PENDING' } }))) throw new ConflictException('Bu talep zaten sonuçlanmış.');
      const config = await loadLeaveConfig(tx);
      if (dto.decision === 'REJECTED' && config.rejectReasonRequired && !dto.note) {
        throw new BadRequestException({ statusCode: 400, code: 'LEAVE_REJECT_REASON_REQUIRED', message: 'İzni reddederken nedenini yazın.' });
      }
      if (cover.length) await this.coverShifts(tx, access, leave, cover, dto.warningKey);
      const updated = await tx.leaveRequest.update({
        where: { id },
        data: {
          status: dto.decision,
          decidedById: access.userId,
          decidedAt: new Date(),
          decisionNote: dto.note || null,
        },
        include: LEAVE_INCLUDE,
      });
      const approved = dto.decision === 'APPROVED';
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: approved ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
        title: (lang) => approved ? t(lang, 'İzin talebiniz onaylandı') : t(lang, 'İzin talebiniz reddedildi'),
        body: (lang) =>
          `${(LEAVE_TYPE_LABEL[updated.type] ? leaveTypeLabel(updated.type, lang) : t(lang, 'İzin'))} · ${formatDayRange(updated.startDate, updated.endDate)}` +
          (dto.note ? ` · ${approved ? t(lang, 'Not: {not}', { not: dto.note }) : t(lang, 'Neden: {neden}', { neden: dto.note })}` : ''),
        entityType: 'LEAVE',
        entityId: updated.id,
        recipients: [updated.membershipId],
        exclude: access.membershipId,
      });
      const kept = approved ? await this.reportKeptShifts(tx, access, updated) : [];
      this.notifications.signal('LEAVES', await membersCoveringPerson(tx, access.accountId, 'LEAVE_APPROVE', updated.membershipId));
      await audit(tx, access, {
        action: 'leave.decided',
        entityType: 'LeaveRequest',
        entityId: updated.id,
        meta: { decision: dto.decision, person: updated.membership.user.fullName, ...(kept.length ? { keptShifts: kept.length } : {}), ...(cover.length ? { coveredShifts: cover.length } : {}) },
      });
      return { ...leaveView(updated, config.types), keptShifts: kept.map((s) => ({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, branchName: s.branch.name })) };
    });
  }

  /**
   * Onaydan önce yazılmış, henüz bitmemiş vardiyalar planda kalır (sonradan yazılan zaten engellenir).
   * Vardiya silinmez; şubenin vardiyasını yönetenlere haber verilir, onaylayan da onlardan biri olabilir.
   */
  private async reportKeptShifts(tx: Tx, access: Access, leave: LeaveRow) {
    const now = new Date();
    const kept = (await shiftsOverLeave(tx, leave)).filter((s) => s.endsAt > now);
    for (const branch of new Map(kept.map((s) => [s.branch.id, s.branch])).values()) {
      const here = kept.filter((s) => s.branch.id === branch.id);
      const shown = here.slice(0, 3);
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'LEAVE_SHIFT_CONFLICT',
        title: (lang) => t(lang, '{ad} izinli ama vardiyası duruyor', { ad: leave.membership.user.fullName }),
        body: (lang) =>
          [
            `${branch.name}: ${shown.map((s) => formatShiftRange(s.startsAt, s.endsAt, s.timeZone, lang)).join(', ')}`,
            ...(here.length > shown.length ? [t(lang, 've {adet} vardiya daha', { adet: here.length - shown.length })] : []),
            t(lang, 'Vardiyayı kaldırın ya da başkasına verin.'),
          ].join(' · '),
        entityType: 'LEAVE',
        entityId: leave.id,
        recipients: await membersCoveringBranch(tx, access.accountId, 'SHIFT_MANAGE', branch),
      });
    }
    return kept;
  }
}
