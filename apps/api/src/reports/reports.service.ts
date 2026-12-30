/**
 * Yönetici raporları: mesai süreleri, geç kalma ve devamsızlık, izinler,
 * görev tamamlama. Yetki: REPORT_VIEW. Rapor yalnızca yetkilinin kapsadığı
 * şubelerin kayıtlarını içerir; işletme, şube ve kişi filtreleri bu kapsamı
 * daraltır, hiçbir zaman genişletmez.
 */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access, BranchRef } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { LEAVE_TYPE_LABEL } from '../notifications/format';
import { parseDay } from '../workforce/dates';
import { BREAK_SELECT } from '../workforce/breaks';
import { coversPerson, expandUnits } from '../workforce/workplace';
import { CsvColumn, toCsv } from './csv';
import { t, type Lang } from '../i18n/dictionary';
import { overlapDays, reportPeriod, ReportPeriod } from './period';
import { evaluateShift, recordsUntil, unpaidBreakMinutesWithin, workedMinutesWithin } from './punctuality';
import { PunctualityQueryDto, ReportQueryDto, TaskReportQueryDto } from './reports.dto';
import { labelText } from '../i18n/label-text';

const PERM = 'REPORT_VIEW';
const DEFAULT_GRACE = 5;

interface ScopeBranch extends BranchRef {
  name: string;
  businessName: string;
  timezone: string;
  archived: boolean;
}

interface Scope {
  period: ReportPeriod;
  branches: ScopeBranch[];
  branchIds: string[];
  /** Filtre yoksa ve yetki hesap kapsamındaysa true (birimsiz kişiler de dahil). */
  accountWide: boolean;
  membershipId?: string;
}

export interface CsvResult {
  filename: string;
  csv: string;
}

const hours = (min: number) => Math.round((min / 60) * 100) / 100;
const localDay = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

@Injectable()
export class ReportsService {
  constructor(private readonly db: PrismaService) {}

  /** Yetkilinin kapsadığı ve filtrelere uyan şubeler (arşivlenmişler dahil: geçmiş kayıtları için). */
  private async scope(tx: Tx, access: Access, q: ReportQueryDto, now: Date): Promise<Scope> {
    const where = access.branchWhere(PERM);
    if (!where) throw new ForbiddenException('Rapor görme yetkiniz yok.');
    const rows = await tx.branch.findMany({
      where,
      include: { business: { select: { name: true, timezone: true, archivedAt: true } } },
      orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
    });
    let branches: ScopeBranch[] = rows.map((b) => ({
      id: b.id,
      businessId: b.businessId,
      name: b.name,
      businessName: b.business.name,
      timezone: b.timezone ?? b.business.timezone,
      archived: !!(b.archivedAt || b.business.archivedAt),
    }));
    if (q.businessId) {
      if (!access.coversBusiness(PERM, q.businessId) && !branches.some((b) => b.businessId === q.businessId)) {
        throw new ForbiddenException('Bu işletmenin raporunu göremezsiniz.');
      }
      branches = branches.filter((b) => b.businessId === q.businessId);
    }
    if (q.branchId) {
      const one = branches.find((b) => b.id === q.branchId);
      if (!one) {
        const exists = await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } });
        if (!exists) throw new NotFoundException('Şube bulunamadı.');
        throw new ForbiddenException('Bu şubenin raporunu göremezsiniz.');
      }
      branches = [one];
    }
    if (q.membershipId) {
      const m = await tx.membership.findUnique({ where: { id: q.membershipId }, select: { id: true } });
      if (!m) throw new NotFoundException('Kişi bulunamadı.');
    }
    const tz =
      branches.length > 0 && new Set(branches.map((b) => b.timezone)).size === 1
        ? branches[0].timezone
        : (branches[0]?.timezone ?? 'Europe/Istanbul');
    const period = reportPeriod(q.from, q.to, tz, now);
    return {
      period,
      branches,
      branchIds: branches.map((b) => b.id),
      accountWide: access.scopeOf(PERM) === 'ACCOUNT' && !q.businessId && !q.branchId,
      membershipId: q.membershipId,
    };
  }

  private meta(s: Scope) {
    return {
      from: s.period.fromDay,
      to: s.period.toDay,
      timeZone: s.period.timeZone,
      branches: s.branches.map((b) => ({ id: b.id, name: b.name, businessName: b.businessName })),
    };
  }

  // ---------------------------------------------------------------------------
  // Mesai (giriş-çıkış) süreleri
  // ---------------------------------------------------------------------------

  async attendance(access: Access, q: ReportQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, q, now);
      const { start, end } = s.period;
      const [records, shifts] = await Promise.all([
        tx.attendanceRecord.findMany({
          where: {
            branchId: { in: s.branchIds },
            ...(s.membershipId ? { membershipId: s.membershipId } : {}),
            clockInAt: { lt: end },
            OR: [{ clockOutAt: null }, { clockOutAt: { gt: start } }],
          },
          include: { membership: { select: { user: { select: { fullName: true } } } }, breaks: BREAK_SELECT },
          orderBy: { clockInAt: 'asc' },
        }),
        tx.shift.findMany({
          where: {
            branchId: { in: s.branchIds },
            ...(s.membershipId ? { membershipId: s.membershipId } : {}),
            startsAt: { gte: start, lt: end },
          },
          include: { membership: { select: { user: { select: { fullName: true } } } } },
        }),
      ]);
      const tzOf = new Map(s.branches.map((b) => [b.id, b.timezone]));
      const people = new Map<
        string,
        {
          membershipId: string;
          personName: string;
          workedMinutes: number;
          unpaidBreakMinutes: number;
          plannedMinutes: number;
          records: number;
          openRecords: number;
          editedRecords: number;
          days: Set<string>;
        }
      >();
      const person = (id: string, name: string) => {
        let p = people.get(id);
        if (!p) {
          p = { membershipId: id, personName: name, workedMinutes: 0, unpaidBreakMinutes: 0, plannedMinutes: 0, records: 0, openRecords: 0, editedRecords: 0, days: new Set() };
          people.set(id, p);
        }
        return p;
      };
      for (const r of records) {
        const p = person(r.membershipId, r.membership.user.fullName);
        p.records += 1;
        p.workedMinutes += workedMinutesWithin(r, start, end, now);
        p.unpaidBreakMinutes += unpaidBreakMinutesWithin(r, start, end, now);
        if (!r.clockOutAt) p.openRecords += 1;
        if (r.source === 'MANAGER' || r.editedById) p.editedRecords += 1;
        p.days.add(localDay(r.clockInAt < start ? start : r.clockInAt, tzOf.get(r.branchId) ?? s.period.timeZone));
      }
      for (const sh of shifts) {
        const p = person(sh.membershipId, sh.membership.user.fullName);
        p.plannedMinutes += Math.round((sh.endsAt.getTime() - sh.startsAt.getTime()) / 60_000);
      }
      const rows = [...people.values()]
        .map((p) => ({
          membershipId: p.membershipId,
          personName: p.personName,
          daysWorked: p.days.size,
          records: p.records,
          // Net: giriş-çıkış süresi eksi ücretsiz molalar (29. aşama).
          workedMinutes: p.workedMinutes,
          grossMinutes: p.workedMinutes + p.unpaidBreakMinutes,
          unpaidBreakMinutes: p.unpaidBreakMinutes,
          plannedMinutes: p.plannedMinutes,
          differenceMinutes: p.workedMinutes - p.plannedMinutes,
          openRecords: p.openRecords,
          editedRecords: p.editedRecords,
        }))
        .sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
      const totals = rows.reduce(
        (t, r) => ({
          workedMinutes: t.workedMinutes + r.workedMinutes,
          unpaidBreakMinutes: t.unpaidBreakMinutes + r.unpaidBreakMinutes,
          plannedMinutes: t.plannedMinutes + r.plannedMinutes,
          records: t.records + r.records,
        }),
        { workedMinutes: 0, unpaidBreakMinutes: 0, plannedMinutes: 0, records: 0 },
      );
      return { ...this.meta(s), rows, totals };
    });
  }

  attendanceCsv(rows: Awaited<ReturnType<ReportsService['attendance']>>, lang: Lang = 'tr'): CsvResult {
    const cols: CsvColumn<(typeof rows.rows)[number]>[] = [
      { header: t(lang, 'Kişi'), value: (r) => r.personName },
      { header: t(lang, 'Çalışılan gün'), value: (r) => r.daysWorked },
      { header: t(lang, 'Kayıt sayısı'), value: (r) => r.records },
      { header: t(lang, 'Giriş-çıkış süresi (saat)'), value: (r) => hours(r.grossMinutes) },
      { header: t(lang, 'Ücretsiz mola (saat)'), value: (r) => hours(r.unpaidBreakMinutes) },
      { header: t(lang, 'Net çalışılan saat'), value: (r) => hours(r.workedMinutes) },
      { header: t(lang, 'Planlanan saat (vardiya)'), value: (r) => hours(r.plannedMinutes) },
      { header: t(lang, 'Fark (saat)'), value: (r) => hours(r.differenceMinutes) },
      { header: t(lang, 'Açık kayıt'), value: (r) => r.openRecords },
      { header: t(lang, 'Yönetici düzeltmesi'), value: (r) => r.editedRecords },
    ];
    return { filename: `mesai_${rows.from}_${rows.to}.csv`, csv: toCsv(cols, rows.rows) };
  }

  // ---------------------------------------------------------------------------
  // Geç kalma ve devamsızlık
  // ---------------------------------------------------------------------------

  async punctuality(access: Access, q: PunctualityQueryDto, now = new Date()) {
    const grace = q.graceMinutes ?? DEFAULT_GRACE;
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, q, now);
      const { start, end } = s.period;
      const shifts = await tx.shift.findMany({
        where: {
          branchId: { in: s.branchIds },
          ...(s.membershipId ? { membershipId: s.membershipId } : {}),
          startsAt: { gte: start, lt: end },
        },
        include: {
          membership: { select: { user: { select: { fullName: true } } } },
          branch: { select: { name: true } },
        },
        orderBy: { startsAt: 'asc' },
      });
      const memberIds = [...new Set(shifts.map((x) => x.membershipId))];
      const windowStart = new Date(start.getTime() - 3 * 3_600_000);
      const [records, leaves] = memberIds.length
        ? await Promise.all([
            // Kişi başka bir şubede giriş yapmış olabilir: bütün şubelerden bakılır.
            tx.attendanceRecord.findMany({
              where: { membershipId: { in: memberIds }, clockInAt: { gte: windowStart, lt: recordsUntil(end) } },
              select: { membershipId: true, clockInAt: true, clockOutAt: true },
            }),
            tx.leaveRequest.findMany({
              where: {
                membershipId: { in: memberIds },
                status: 'APPROVED',
                startDate: { lte: s.period.lastDay },
                endDate: { gte: new Date(s.period.firstDay.getTime() - 86_400_000) },
              },
              select: { membershipId: true, startDate: true, endDate: true },
            }),
          ])
        : [[], []];
      const tzOf = new Map(s.branches.map((b) => [b.id, b.timezone]));
      const onLeave = (membershipId: string, at: Date, tz: string) => {
        const d = parseDay(localDay(at, tz))!;
        return leaves.some((l) => l.membershipId === membershipId && l.startDate <= d && l.endDate >= d);
      };
      type Agg = {
        membershipId: string;
        personName: string;
        shifts: number;
        onTime: number;
        late: number;
        lateMinutes: number;
        absent: number;
        onLeave: number;
        earlyLeave: number;
        earlyLeaveMinutes: number;
        pending: number;
      };
      const people = new Map<string, Agg>();
      const incidents: {
        shiftId: string;
        membershipId: string;
        personName: string;
        branchName: string;
        startsAt: Date;
        endsAt: Date;
        outcome: string;
        lateMinutes: number;
        earlyLeaveMinutes: number;
        firstClockIn: Date | null;
        lastClockOut: Date | null;
      }[] = [];
      for (const sh of shifts) {
        const tz = tzOf.get(sh.branchId) ?? s.period.timeZone;
        const res = evaluateShift(sh, records, { graceMinutes: grace, now, onLeave: onLeave(sh.membershipId, sh.startsAt, tz) });
        let p = people.get(sh.membershipId);
        if (!p) {
          p = { membershipId: sh.membershipId, personName: sh.membership.user.fullName, shifts: 0, onTime: 0, late: 0, lateMinutes: 0, absent: 0, onLeave: 0, earlyLeave: 0, earlyLeaveMinutes: 0, pending: 0 };
          people.set(sh.membershipId, p);
        }
        p.shifts += 1;
        if (res.outcome === 'ON_TIME') p.onTime += 1;
        if (res.outcome === 'LATE') {
          p.late += 1;
          p.lateMinutes += res.lateMinutes;
        }
        if (res.outcome === 'ABSENT') p.absent += 1;
        if (res.outcome === 'ON_LEAVE') p.onLeave += 1;
        if (res.outcome === 'PENDING') p.pending += 1;
        if (res.earlyLeave) {
          p.earlyLeave += 1;
          p.earlyLeaveMinutes += res.earlyLeaveMinutes;
        }
        if (res.outcome === 'LATE' || res.outcome === 'ABSENT' || res.earlyLeave) {
          incidents.push({
            shiftId: sh.id,
            membershipId: sh.membershipId,
            personName: sh.membership.user.fullName,
            branchName: sh.branch.name,
            startsAt: sh.startsAt,
            endsAt: sh.endsAt,
            outcome: res.outcome,
            lateMinutes: res.lateMinutes,
            earlyLeaveMinutes: res.earlyLeaveMinutes,
            firstClockIn: res.firstClockIn,
            lastClockOut: res.lastClockOut,
          });
        }
      }
      const rows = [...people.values()].sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
      return { ...this.meta(s), graceMinutes: grace, rows, incidents: incidents.slice(-500), incidentsTotal: incidents.length };
    });
  }

  punctualityCsv(r: Awaited<ReturnType<ReportsService['punctuality']>>, lang: Lang = 'tr'): CsvResult {
    const cols: CsvColumn<(typeof r.rows)[number]>[] = [
      { header: t(lang, 'Kişi'), value: (x) => x.personName },
      { header: t(lang, 'Vardiya'), value: (x) => x.shifts },
      { header: t(lang, 'Zamanında'), value: (x) => x.onTime },
      { header: t(lang, 'Geç'), value: (x) => x.late },
      { header: t(lang, 'Toplam gecikme (dk)'), value: (x) => x.lateMinutes },
      { header: t(lang, 'Gelmedi'), value: (x) => x.absent },
      { header: t(lang, 'İzinli'), value: (x) => x.onLeave },
      { header: t(lang, 'Erken çıkış'), value: (x) => x.earlyLeave },
      { header: t(lang, 'Erken çıkış (dk)'), value: (x) => x.earlyLeaveMinutes },
      { header: t(lang, 'Henüz başlamadı'), value: (x) => x.pending },
    ];
    return { filename: `gec-kalma_${r.from}_${r.to}.csv`, csv: toCsv(cols, r.rows) };
  }

  // ---------------------------------------------------------------------------
  // İzinler
  // ---------------------------------------------------------------------------

  async leaves(access: Access, q: ReportQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, q, now);
      const [allBranches, members] = await Promise.all([
        tx.branch.findMany({ select: { id: true, businessId: true } }),
        tx.membership.findMany({
          where: s.membershipId ? { id: s.membershipId } : {},
          include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
        }),
      ]);
      const inScope = new Set(s.branchIds);
      const covered = members.filter((m) => {
        const wp = expandUnits(m.units, allBranches);
        if (!coversPerson(access, PERM, wp)) return false;
        if (s.accountWide) return true;
        return wp.branches.some((b) => inScope.has(b.id));
      });
      const ids = covered.map((m) => m.id);
      const leaves = ids.length
        ? await tx.leaveRequest.findMany({
            where: { membershipId: { in: ids }, startDate: { lte: s.period.lastDay }, endDate: { gte: s.period.firstDay } },
            orderBy: { startDate: 'asc' },
          })
        : [];
      const types = Object.keys(LEAVE_TYPE_LABEL);
      const rows = covered
        .map((m) => {
          const mine = leaves.filter((l) => l.membershipId === m.id);
          const approvedDays: Record<string, number> = Object.fromEntries(types.map((t) => [t, 0]));
          for (const l of mine) {
            if (l.status !== 'APPROVED') continue;
            approvedDays[l.type] += overlapDays(l.startDate, l.endDate, s.period.firstDay, s.period.lastDay);
          }
          return {
            membershipId: m.id,
            personName: m.user.fullName,
            approvedDays,
            approvedTotal: Object.values(approvedDays).reduce((a, b) => a + b, 0),
            pending: mine.filter((l) => l.status === 'PENDING').length,
            rejected: mine.filter((l) => l.status === 'REJECTED').length,
          };
        })
        .filter((r) => s.membershipId || r.approvedTotal > 0 || r.pending > 0 || r.rejected > 0)
        .sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
      return { ...this.meta(s), types, rows };
    });
  }

  leavesCsv(r: Awaited<ReturnType<ReportsService['leaves']>>, lang: Lang = 'tr'): CsvResult {
    const cols: CsvColumn<(typeof r.rows)[number]>[] = [
      { header: t(lang, 'Kişi'), value: (x) => x.personName },
      ...r.types.map((k) => ({ header: t(lang, '{type} (gün)', { type: t(lang, LEAVE_TYPE_LABEL[k as keyof typeof LEAVE_TYPE_LABEL]) }), value: (x: (typeof r.rows)[number]) => x.approvedDays[k] })),
      { header: t(lang, 'Onaylı toplam (gün)'), value: (x) => x.approvedTotal },
      { header: t(lang, 'Bekleyen talep'), value: (x) => x.pending },
      { header: t(lang, 'Reddedilen talep'), value: (x) => x.rejected },
    ];
    return { filename: `izin_${r.from}_${r.to}.csv`, csv: toCsv(cols, r.rows) };
  }

  // ---------------------------------------------------------------------------
  // Görevler
  // ---------------------------------------------------------------------------

  async tasks(access: Access, q: TaskReportQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, q, now);
      const tasks = await tx.task.findMany({
        where: {
          branchId: { in: s.branchIds },
          ...(s.membershipId ? { assigneeId: s.membershipId } : {}),
          createdAt: { gte: s.period.start, lt: s.period.end },
        },
        include: { assignee: { select: { user: { select: { fullName: true } } } } },
      });
      const branchName = new Map(s.branches.map((b) => [b.id, `${b.businessName} / ${b.name}`]));
      type Agg = { key: string | null; name: string; created: number; done: number; doneOnTime: number; doneLate: number; open: number; overdue: number };
      const group = (keyOf: (t: (typeof tasks)[number]) => string | null, nameOf: (t: (typeof tasks)[number]) => string) => {
        const m = new Map<string, Agg>();
        for (const t of tasks) {
          const key = keyOf(t);
          const k = key ?? '-';
          let a = m.get(k);
          if (!a) {
            a = { key, name: nameOf(t), created: 0, done: 0, doneOnTime: 0, doneLate: 0, open: 0, overdue: 0 };
            m.set(k, a);
          }
          a.created += 1;
          if (t.status === 'DONE') {
            a.done += 1;
            if (t.dueAt && t.completedAt && t.completedAt > t.dueAt) a.doneLate += 1;
            else a.doneOnTime += 1;
          } else {
            a.open += 1;
            if (!t.submittedAt && t.dueAt && t.dueAt < now) a.overdue += 1;
          }
        }
        return [...m.values()]
          .map((a) => ({ ...a, completionRate: a.created ? Math.round((a.done / a.created) * 100) : 0 }))
          .sort((x, y) => x.name.localeCompare(y.name, 'tr'));
      };
      const byAssignee = group(
        (t) => t.assigneeId,
        (t) => t.assignee?.user.fullName ?? labelText('Şubedeki herkes'),
      );
      const byBranch = group(
        (t) => t.branchId,
        (t) => branchName.get(t.branchId) ?? '-',
      );
      return { ...this.meta(s), byAssignee, byBranch };
    });
  }

  tasksCsv(r: Awaited<ReturnType<ReportsService['tasks']>>, groupBy: 'assignee' | 'branch', lang: Lang = 'tr'): CsvResult {
    const rows = groupBy === 'branch' ? r.byBranch : r.byAssignee;
    const cols: CsvColumn<(typeof rows)[number]>[] = [
      { header: groupBy === 'branch' ? t(lang, 'Şube') : t(lang, 'Atanan'), value: (x) => x.name },
      { header: t(lang, 'Açılan'), value: (x) => x.created },
      { header: t(lang, 'Tamamlanan'), value: (x) => x.done },
      { header: t(lang, 'Zamanında'), value: (x) => x.doneOnTime },
      { header: t(lang, 'Geç tamamlanan'), value: (x) => x.doneLate },
      { header: t(lang, 'Açık'), value: (x) => x.open },
      { header: t(lang, 'Süresi geçmiş'), value: (x) => x.overdue },
      { header: t(lang, 'Tamamlanma (%)'), value: (x) => x.completionRate },
    ];
    return { filename: `gorev_${r.from}_${r.to}.csv`, csv: toCsv(cols, rows) };
  }
}
