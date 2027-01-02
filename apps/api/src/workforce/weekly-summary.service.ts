/**
 * Haftalık kişisel özet (53. aşama): kişinin bir haftadaki çalışma saati,
 * geç kalma, devamsızlık, mola, görev ve prim özeti. Hem personel hem
 * yönetici yalnızca kendi özetini görür; ayrı bir izin istemez, her bölüm
 * kişinin kendi iznine bağlıdır (giriş-çıkış, vardiya, görev, prim). İzni
 * olmayan bölüm `null` döner.
 *
 * Pazartesi sabahı (kişinin şubesinin saatiyle 09:00'dan sonra) geçen
 * haftanın özeti "Haftalık özet" kategorisinde bildirim olarak gider.
 * Gönderim `weekly_summary_sends` tablosuna tekil anahtarla yazılır: aynı
 * kişiye aynı hafta için bir kez. Geçen hafta hiç vardiyası, kaydı ya da
 * görevi olmayan kişiye bildirim gitmez.
 */
import { t } from '../i18n/dictionary';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { BonusService } from '../bonus/bonus.service';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { dayStartIn } from '../reports/period';
import { recordsFrom, recordsUntil } from '../reports/punctuality';
import { dayIn, parseDay } from './dates';
import {
  addDaysStr,
  attendanceFigures,
  mondayOf,
  summaryLine,
  taskFigures,
  weekChoices,
} from './weekly-summary';
import { activeBranches, workplacesOf, WorkBranch } from './workplace';
import { awayFor } from './leave-rules';

const DAY_MS = 86_400_000;
const DEFAULT_TZ = 'Europe/Istanbul';
/** Bildirimin gideceği en erken yerel saat (pazartesi). */
export const WEEKLY_SUMMARY_HOUR = 9;
/** Pazartesi kaçırılırsa (sunucu kapalıydı) salı akşamına kadar yine gönderilir. */
const SEND_WINDOW_DAYS = 2;

export interface SummarySections {
  attendance: boolean;
  shifts: boolean;
  tasks: boolean;
}

/** Kişinin görebildiği bölümler; bildirim ile sayfa aynı kuralı kullanır. */
const sectionsOf = (access: Access): SummarySections => ({
  attendance: access.has('ATTENDANCE_SELF') || access.has('ATTENDANCE_VIEW'),
  shifts: access.has('SHIFT_VIEW'),
  tasks: access.has('TASK_VIEW'),
});

function localHour(now: Date, tz: string): number {
  try {
    return Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(now));
  } catch {
    return now.getUTCHours();
  }
}

@Injectable()
export class WeeklySummaryService {
  private readonly logger = new Logger('WeeklySummary');

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly bonus: BonusService,
  ) {}

  /** Kişinin saat dilimi: çalıştığı ilk şubeninki. */
  private async timeZoneOf(tx: Tx, membershipId: string, branches?: WorkBranch[]): Promise<string> {
    const wp = await workplacesOf(tx, membershipId, branches);
    return wp.branches[0]?.timezone ?? DEFAULT_TZ;
  }

  /** Bir haftanın sayıları (veritabanından). */
  async compute(tx: Tx, member: { id: string; userId: string }, weekStart: string, tz: string, now: Date, sections: SummarySections) {
    const monday = parseDay(weekStart)!;
    const from = dayStartIn(monday, tz);
    const to = dayStartIn(new Date(monday.getTime() + 7 * DAY_MS), tz);
    const prevFrom = dayStartIn(new Date(monday.getTime() - 7 * DAY_MS), tz);
    const dayOf = (d: Date) => dayIn(d, tz);
    const sunday = new Date(monday.getTime() + 6 * DAY_MS);

    const needAttendance = sections.attendance;
    const [shifts, records, leaves, tasks, completedByMe, ratings, prevRecords, prevShifts] = await Promise.all([
      sections.shifts || needAttendance
        ? tx.shift.findMany({
            where: { membershipId: member.id, startsAt: { gte: from, lt: to } },
            select: { id: true, membershipId: true, startsAt: true, endsAt: true },
            orderBy: { startsAt: 'asc' },
          })
        : [],
      needAttendance
        ? tx.attendanceRecord.findMany({
            where: { membershipId: member.id, clockInAt: { gte: recordsFrom(from), lt: recordsUntil(to) } },
            select: { membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true, breaks: { select: { startedAt: true, endedAt: true, paid: true, limitMinutes: true } } },
            orderBy: { clockInAt: 'asc' },
          })
        : [],
      needAttendance
        ? tx.leaveRequest.findMany({
            where: { membershipId: member.id, status: 'APPROVED', startDate: { lte: new Date(sunday.getTime() + DAY_MS) }, endDate: { gte: new Date(monday.getTime() - 8 * DAY_MS) } },
            select: { membershipId: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
          })
        : [],
      sections.tasks
        ? tx.task.findMany({ where: { assigneeId: member.id, dueAt: { gte: from, lt: to }, NOT: { status: 'OPEN', submittedAt: { not: null } } }, select: { dueAt: true, status: true, completedAt: true } })
        : [],
      sections.tasks ? tx.task.count({ where: { completedById: member.userId, status: 'DONE', completedAt: { gte: from, lt: to } } }) : 0,
      sections.tasks
        ? tx.task.aggregate({ where: { completedById: member.userId, rating: { not: null }, completedAt: { gte: from, lt: to } }, _avg: { rating: true }, _count: { rating: true } })
        : null,
      needAttendance
        ? tx.attendanceRecord.findMany({
            where: { membershipId: member.id, clockInAt: { gte: recordsFrom(prevFrom), lt: recordsUntil(from) } },
            select: { membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true, breaks: { select: { startedAt: true, endedAt: true, paid: true, limitMinutes: true } } },
          })
        : [],
      needAttendance
        ? tx.shift.findMany({ where: { membershipId: member.id, startsAt: { gte: prevFrom, lt: from } }, select: { id: true, membershipId: true, startsAt: true, endsAt: true } })
        : [],
    ]);

    // Yalnızca bu haftanın günlerinde başlayan kayıtlar sayılır (öncesi ve sonrası yalnız vardiya eşleşmesi içindir).
    const weekRecords = records.filter((r) => r.clockInAt >= from && r.clockInAt < to);
    const onLeaveDays = new Set<string>();
    const awayOf = (s: { membershipId: string; startsAt: Date; endsAt: Date }) => awayFor(leaves, s, tz);
    for (const l of leaves) {
      if (l.startMinute !== null) continue;
      for (let d = Math.max(l.startDate.getTime(), monday.getTime()); d <= Math.min(l.endDate.getTime(), sunday.getTime()); d += DAY_MS) {
        onLeaveDays.add(new Date(d).toISOString().slice(0, 10));
      }
    }
    const att = needAttendance ? attendanceFigures(shifts, records, { now, timeZone: tz, dayOf, awayOf }) : null;
    if (att) {
      // Çalışma süresi ve mola yalnız bu haftaya düşen kayıtlardan.
      const only = attendanceFigures([], weekRecords, { now, timeZone: tz, dayOf, awayOf });
      Object.assign(att, {
        workedMinutes: only.workedMinutes,
        daysWorked: only.daysWorked,
        records: only.records,
        missingClockOut: only.missingClockOut,
        breakMinutes: only.breakMinutes,
        breakCount: only.breakCount,
        longBreaks: only.longBreaks,
      });
    }
    const prev = needAttendance
      ? (() => {
          const p = attendanceFigures(prevShifts, prevRecords, { now, timeZone: tz, dayOf, awayOf });
          const w = attendanceFigures([], prevRecords.filter((r) => r.clockInAt >= prevFrom && r.clockInAt < from), { now, timeZone: tz, dayOf, awayOf });
          return { workedMinutes: w.workedMinutes, lateCount: p.lateCount };
        })()
      : null;
    const plannedMinutes = shifts.reduce((s, x) => s + Math.max(0, Math.round((x.endsAt.getTime() - x.startsAt.getTime()) / 60_000)), 0);
    const t = sections.tasks ? taskFigures(tasks, now) : null;

    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDaysStr(weekStart, i);
      const dayShifts = shifts.filter((s) => dayOf(s.startsAt) === date);
      const dayRecords = weekRecords.filter((r) => dayOf(r.clockInAt) === date);
      const figures = needAttendance ? attendanceFigures(dayShifts, records, { now, timeZone: tz, dayOf, awayOf }) : null;
      const worked = needAttendance ? attendanceFigures([], dayRecords, { now, timeZone: tz, dayOf, awayOf }) : null;
      return {
        date,
        plannedMinutes: sections.shifts ? dayShifts.reduce((s, x) => s + Math.max(0, Math.round((x.endsAt.getTime() - x.startsAt.getTime()) / 60_000)), 0) : null,
        workedMinutes: worked ? worked.workedMinutes : null,
        late: figures ? figures.lateCount > 0 : false,
        absent: figures ? figures.absentCount > 0 : false,
        onLeave: onLeaveDays.has(date),
      };
    });

    return {
      weekStart,
      weekEnd: addDaysStr(weekStart, 6),
      timeZone: tz,
      complete: to.getTime() <= now.getTime(),
      shifts: sections.shifts ? { count: shifts.length, plannedMinutes } : null,
      attendance: att,
      previous: prev,
      tasks: t ? { ...t, completedByMe, averageRating: ratings?._avg.rating != null ? Math.round(ratings._avg.rating * 10) / 10 : null, ratedCount: ratings?._count.rating ?? 0 } : null,
      days,
      hasActivity: shifts.length > 0 || weekRecords.length > 0 || (t?.assigned ?? 0) > 0 || completedByMe > 0,
    };
  }

  /** Kişinin kendi özeti. `week` verilmezse geçen hafta. */
  async mine(access: Access, week?: string, now = new Date()) {
    if (week !== undefined && !parseDay(week)) throw new BadRequestException('Hafta YYYY-AA-GG biçiminde olmalı.');
    const sections = sectionsOf(access);
    const result = await this.db.run(access, async (tx) => {
      const member = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { id: true, userId: true } });
      if (!member) throw new BadRequestException('Üyelik bulunamadı.');
      const tz = await this.timeZoneOf(tx, member.id);
      const today = dayIn(now, tz);
      const choices = weekChoices(today);
      const weekStart = week ? mondayOf(week) : choices[1];
      if (weekStart > choices[0]) throw new BadRequestException('Gelecekteki bir hafta seçilemez.');
      if (weekStart < choices[choices.length - 1]) throw new BadRequestException('En fazla son 12 haftanın özeti görülebilir.');
      const data = await this.compute(tx, member, weekStart, tz, now, sections);
      return { ...data, currentWeek: choices[0], weeks: choices };
    });
    let bonus: null | { plans: { id: string; name: string; kindLabel: string; periodLabel: string; label: string; amount: number | null; points: number | null }[] } = null;
    if (access.has('BONUS_SELF')) {
      try {
        const mine = (await this.bonus.mine(access)) as { plans: Record<string, unknown>[] };
        bonus = {
          plans: mine.plans.map((p) => {
            const current = (p.current as Record<string, unknown> | undefined) ?? {};
            return {
              id: String(p.id),
              name: String(p.name),
              kindLabel: String(p.kindLabel ?? ''),
              periodLabel: String(p.periodLabel ?? ''),
              label: String(current.label ?? ''),
              amount: p.kind === 'TARGET' ? Number(current.amount ?? 0) : null,
              points: p.kind === 'TARGET' ? null : Number(current.value ?? 0),
            };
          }),
        };
      } catch {
        bonus = null;
      }
    }
    return { ...result, bonus };
  }

  // ---------------------------------------------------------------------------
  // Pazartesi bildirimi
  // ---------------------------------------------------------------------------

  async runDue(now = new Date()): Promise<number> {
    const accounts = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT weekly_summary_account_ids AS id FROM weekly_summary_account_ids()`),
    );
    let sent = 0;
    for (const { id } of accounts) {
      try {
        sent += await this.runAccount(id, now);
      } catch (e) {
        this.logger.error(`Haftalık özet gönderilemedi (${id}): ${(e as Error).message}`);
      }
    }
    return sent;
  }

  /** Bir hesabın, zamanı gelen kişilerine geçen haftanın özetini gönderir. Dönen: giden bildirim sayısı. */
  async runAccount(accountId: string, now = new Date()): Promise<number> {
    return this.db.run({ accountId }, async (tx) => {
      const branches = await activeBranches(tx);
      const members = await tx.membership.findMany({
        where: { status: 'ACTIVE' },
        select: {
          id: true,
          userId: true,
        },
      });
      const accesses = new Map((await memberAccesses(tx, accountId)).map((a) => [a.membershipId, a]));
      let sent = 0;
      for (const m of members) {
        const tz = await this.timeZoneOf(tx, m.id, branches);
        const today = dayIn(now, tz);
        const monday = mondayOf(today);
        const daysIn = Math.round((parseDay(today)!.getTime() - parseDay(monday)!.getTime()) / DAY_MS);
        if (daysIn >= SEND_WINDOW_DAYS) continue;
        if (daysIn === 0 && localHour(now, tz) < WEEKLY_SUMMARY_HOUR) continue;
        const weekStart = addDaysStr(monday, -7);
        const exists = await tx.weeklySummarySend.findUnique({ where: { membershipId_weekStart: { membershipId: m.id, weekStart: parseDay(weekStart)! } }, select: { id: true } });
        if (exists) continue;
        const own = accesses.get(m.id);
        if (!own) continue;
        const sections = sectionsOf(own);
        const data = await this.compute(tx, m, weekStart, tz, now, sections);
        const worked = data.attendance?.workedMinutes ?? 0;
        // Önce kayıt: aynı anda çalışan ikinci sunucu tekil anahtarda durur.
        const row = await tx.weeklySummarySend
          .create({ data: { accountId, membershipId: m.id, weekStart: parseDay(weekStart)!, workedMinutes: worked } })
          .catch((e: unknown) => {
            if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
            throw e;
          });
        if (!row || !data.hasActivity) continue;
        const count = await this.notifications.notifyLocalized(tx, accountId, {
          kind: 'WEEKLY_SUMMARY_READY',
          title: (lang) => t(lang, 'Haftalık özetiniz hazır'),
          body: (lang) => summaryLine({ workedMinutes: worked, lateCount: data.attendance?.lateCount ?? 0, tasksCompleted: data.tasks?.completedByMe ?? null }, lang),
          link: `/m/haftalik-ozet?hafta=${weekStart}`,
          recipients: [m.id],
        });
        if (count > 0) {
          await tx.weeklySummarySend.update({ where: { id: row.id }, data: { notified: true } });
          sent += count;
        }
      }
      return sent;
    });
  }
}
