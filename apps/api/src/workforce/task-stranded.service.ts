/**
 * Sahibi bugün olmayan görevler: bugün bitmesi gereken ya da gecikmiş, bir
 * kişiye verilmiş açık görevlerden sahibi izinli, gelmemiş, çıkmış ya da bugün
 * vardiyasız olanlar. Hiçbir şey kaydetmez; görev `PATCH /tasks/:id` ile devredilir.
 * Sözleşme: docs/sozlesme/sahibi-olmayan-gorevler.md
 */
import { Injectable } from '@nestjs/common';

import type { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { dayStartIn } from '../reports/period';
import { PLAN_GRACE_MINUTES } from './attendance-plan';
import { DAY, dayIn, parseDay } from './dates';
import type { TaskQueueQueryDto } from './dto';
import { isForgottenOpen } from './open-record';
import { awayReason, type DayLeave, takeovers } from './task-stranded';
import { branchPeople } from './task-targets';
import { branchFilter, branchTimeZone, visibility } from './workplace';

/** Bundan eski gecikmiş görev burada sorulmaz; gecikenler listesindedir. */
const OVERDUE_DAYS = 7;
const LIMIT = 200;
const HOUR = 3_600_000;
/** Kapanış işinin son zamanı gece yarısını geçebilir: ertesi sabah 04.00'e kadar olan görev bu gecenindir. */
const NIGHT = 4 * HOUR;
/** Gece yarısından sonra çıkan kişi bu kadar süre "çıktı" sayılır; sonra yeni günün işine bakılır. */
const OUT_HOURS = 3 * HOUR;

@Injectable()
export class TaskStrandedService {
  constructor(private readonly db: PrismaService) {}

  async list(access: Access, q: TaskQueueQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const [tasksOf, comesOf] = [await visibility(tx, access, 'TASK_MANAGE'), await visibility(tx, access, 'ATTENDANCE_VIEW')];
      // Kimin geldiği giriş çıkış bilgisidir: onu göremeyene nedeni de söylenmez.
      if (tasksOf.kind !== 'branches' || comesOf.kind !== 'branches') return { items: [] };
      // Sınır yarının görevleriyle dolmasın: bütün saat dilimlerinde bu gecenin sonuna kadar okunur.
      const zones = await tx.branch.findMany({ where: { archivedAt: null }, distinct: ['timezone', 'businessId'], select: { timezone: true, business: { select: { timezone: true } } } });
      const tonight = Math.max(now.getTime(), ...zones.map((b) => dayStartIn(parseDay(dayIn(now, branchTimeZone(b)))!, branchTimeZone(b)).getTime() + DAY + NIGHT));
      const rows = await tx.task.findMany({
        where: { AND: [branchFilter(tasksOf)!, branchFilter(comesOf)!, q.branchId ? { branchId: q.branchId } : {}], status: 'OPEN', submittedAt: null, targetKind: 'PERSON', assigneeId: { not: null }, dueAt: { gte: new Date(now.getTime() - OVERDUE_DAYS * DAY), lt: new Date(tonight) } },
        select: { id: true, title: true, urgent: true, dueAt: true, branchId: true, assigneeId: true, groupId: true, branch: { select: { name: true, timezone: true, business: { select: { timezone: true } } } }, assignee: { select: { roleId: true, shiftEnabled: true, user: { select: { fullName: true } } } } },
        // Sınır dolarsa eski gecikmişler değil bugünün işi kalsın.
        orderBy: { dueAt: 'desc' },
        take: LIMIT,
      });
      // Son zamanı yarına kalan görev bugünün işi değildir; gece kapanışınınki bugünündür.
      const zone = (r: (typeof rows)[number]) => branchTimeZone(r.branch);
      const tasks = rows.reverse().filter((r) => dayIn(new Date(r.dueAt!.getTime() - NIGHT), zone(r)) <= dayIn(now, zone(r)));
      if (!tasks.length) return { items: [] };

      const branchIds = [...new Set(tasks.map((r) => r.branchId))];
      const people = new Map<string, Awaited<ReturnType<typeof branchPeople>>>();
      for (const id of branchIds) people.set(id, await branchPeople(tx, id));
      const ids = [...new Set([...tasks.map((r) => r.assigneeId!), ...[...people.values()].flat().map((p) => p.id)])];
      const groups = [...new Set(tasks.flatMap((r) => r.groupId ?? []))];
      const [shifts, records, leaves, load, grouped] = await Promise.all([
        tx.shift.findMany({ where: { membershipId: { in: ids }, startsAt: { gte: new Date(now.getTime() - 2 * DAY), lt: new Date(now.getTime() + DAY) } }, select: { membershipId: true, branchId: true, startsAt: true, endsAt: true } }),
        tx.attendanceRecord.findMany({ where: { membershipId: { in: ids }, clockInAt: { gte: new Date(now.getTime() - 2 * DAY) } }, select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true } }),
        tx.leaveRequest.findMany({ where: { membershipId: { in: ids }, status: 'APPROVED', startDate: { lte: new Date(now.getTime() + DAY) }, endDate: { gte: new Date(now.getTime() - 2 * DAY) } }, select: { membershipId: true, startDate: true, endDate: true, startMinute: true, endMinute: true } }),
        tx.task.groupBy({ by: ['assigneeId'], where: { assigneeId: { in: ids }, status: 'OPEN', submittedAt: null, dueAt: { gte: new Date(now.getTime() - OVERDUE_DAYS * DAY), lt: new Date(now.getTime() + DAY) } }, _count: { _all: true } }),
        groups.length ? tx.task.findMany({ where: { groupId: { in: groups }, assigneeId: { not: null } }, select: { groupId: true, assigneeId: true } }) : [],
      ]);
      const open = new Map(load.map((l) => [l.assigneeId!, l._count._all]));

      const items = tasks.flatMap((r) => {
        const tz = zone(r);
        const today = dayIn(now, tz);
        const dayStart = dayStartIn(parseDay(today)!, tz);
        // Dünden gelen vardiya ancak sürdüğü sürece bugüne aittir; görevin son zamanından önce başlayan da sayılır.
        const dayShifts = shifts.filter((s) => (dayIn(s.startsAt, tz) === today || (s.startsAt < dayStart && s.endsAt > now) || (s.startsAt > now && s.startsAt < r.dueAt!)));
        // Çıkışı unutulmuş kayıt içeride sayılmaz; dünkü işinden gece çıkan kişi bu akşamın işinden çıkmış değildir.
        const dayRecords = records.filter((x) => !x.clockOutMissing && !isForgottenOpen(x, now) && (!x.clockOutAt || x.clockInAt >= dayStart || ((r.dueAt!.getTime() < dayStart.getTime() + NIGHT || r.dueAt! < now || r.dueAt!.getTime() - x.clockOutAt.getTime() < OUT_HOURS) && now.getTime() - x.clockOutAt.getTime() < OUT_HOURS)));
        const away = new Map<string, DayLeave>();
        for (const l of leaves) if (l.startMinute === null && l.startDate <= parseDay(today)! && l.endDate >= parseDay(today)!) away.set(l.membershipId, { membershipId: l.membershipId, until: l.endDate.toISOString().slice(0, 10) });
        const mine = <T extends { membershipId: string }>(xs: T[]) => xs.filter((x) => x.membershipId === r.assigneeId);
        const hourly = leaves.find((l) => l.membershipId === r.assigneeId && l.startMinute !== null && l.endMinute !== null && l.startDate <= parseDay(today)! && l.endDate >= parseDay(today)!);
        // Dün akşam başlayan vardiyanın günü izinliyse kişi gelmemiş değil, izinlidir.
        const dayOff = (s: { startsAt: Date }) => leaves.find((l) => l.membershipId === r.assigneeId && l.startMinute === null && l.startDate <= parseDay(dayIn(s.startsAt, tz))! && l.endDate >= parseDay(dayIn(s.startsAt, tz))!);
        const ownShifts = mine(dayShifts);
        const expected = ownShifts.filter((s) => !(s.startsAt < dayStart && dayOff(s)));
        const lastNight = !expected.length && ownShifts.length ? dayOff(ownShifts[0]) : undefined;
        const leave = away.get(r.assigneeId!) ?? (lastNight && { membershipId: r.assigneeId!, until: lastNight.endDate.toISOString().slice(0, 10) });
        const reason = awayReason(expected, mine(dayRecords), leave, r.dueAt!, {
          now,
          // Vardiyaya yazılmayan kişinin vardiyasız olması bir şey anlatmaz.
          planned: !!r.assignee?.shiftEnabled && dayShifts.some((s) => s.branchId === r.branchId && dayIn(s.startsAt, tz) <= today),
          clocked: dayRecords.some((x) => x.branchId === r.branchId),
          graceMs: PLAN_GRACE_MINUTES * 60_000,
          known: mine(records),
          hours: hourly && { from: new Date(dayStart.getTime() + hourly.startMinute! * 60_000), to: new Date(dayStart.getTime() + hourly.endMinute! * 60_000), until: today },
        });
        if (!reason) return [];
        return [{
          id: r.id,
          title: r.title,
          urgent: r.urgent,
          dueAt: r.dueAt!,
          branchId: r.branchId,
          branchName: r.branch.name,
          owner: { membershipId: r.assigneeId!, personName: r.assignee?.user.fullName ?? '' },
          reason,
          takeovers: takeovers(people.get(r.branchId)!.map((p) => ({ membershipId: p.id, personName: p.fullName, roleId: p.roleId })), {
            has: new Set(grouped.flatMap((g) => (r.groupId && g.groupId === r.groupId ? [g.assigneeId!] : []))),
            ownerId: r.assigneeId!, roleId: r.assignee?.roleId ?? null, branchId: r.branchId, dueAt: r.dueAt! < now ? new Date(dayStart.getTime() + DAY) : r.dueAt!, now, shifts: dayShifts, records: dayRecords, onLeave: new Set(away.keys()), load: open,
          }),
        }];
      });
      return { items };
    });
  }
}
