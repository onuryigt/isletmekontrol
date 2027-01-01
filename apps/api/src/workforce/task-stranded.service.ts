/**
 * Sahibi bugün olmayan görevler: bugün bitmesi gereken ya da gecikmiş, bir
 * kişiye verilmiş açık görevlerden sahibi izinli, gelmemiş, çıkmış ya da bugün
 * vardiyasız olanlar. Hiçbir şey kaydetmez; görev `PATCH /tasks/:id` ile devredilir.
 * Sözleşme: docs/sozlesme/sahibi-olmayan-gorevler.md
 */
import { Injectable } from '@nestjs/common';

import type { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { EARLY_WINDOW_MS } from '../reports/punctuality';
import { dayStartIn } from '../reports/period';
import { PLAN_GRACE_MINUTES } from './attendance-plan';
import { DAY, dayIn, parseDay } from './dates';
import type { TaskQueueQueryDto } from './dto';
import { awayReason, type DayLeave, takeovers } from './task-stranded';
import { branchPeople } from './task-targets';
import { branchFilter, branchTimeZone, visibility } from './workplace';

/** Bundan eski gecikmiş görev burada sorulmaz; gecikenler listesindedir. */
const OVERDUE_DAYS = 7;
const LIMIT = 200;
const HOUR = 3_600_000;

@Injectable()
export class TaskStrandedService {
  constructor(private readonly db: PrismaService) {}

  async list(access: Access, q: TaskQueueQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const [tasksOf, comesOf] = [await visibility(tx, access, 'TASK_MANAGE'), await visibility(tx, access, 'ATTENDANCE_VIEW')];
      // Kimin geldiği giriş çıkış bilgisidir: onu göremeyene nedeni de söylenmez.
      if (tasksOf.kind !== 'branches' || comesOf.kind !== 'branches') return { items: [] };
      const rows = await tx.task.findMany({
        where: { AND: [branchFilter(tasksOf)!, branchFilter(comesOf)!, q.branchId ? { branchId: q.branchId } : {}], status: 'OPEN', submittedAt: null, targetKind: 'PERSON', assigneeId: { not: null }, dueAt: { gte: new Date(now.getTime() - OVERDUE_DAYS * DAY), lt: new Date(now.getTime() + DAY) } },
        select: { id: true, title: true, urgent: true, dueAt: true, branchId: true, assigneeId: true, branch: { select: { name: true, timezone: true, business: { select: { timezone: true } } } }, assignee: { select: { roleId: true, user: { select: { fullName: true } } } } },
        orderBy: { dueAt: 'asc' },
        take: LIMIT,
      });
      // Son zamanı yarına kalan görev bugünün işi değildir.
      const zone = (r: (typeof rows)[number]) => branchTimeZone(r.branch);
      const tasks = rows.filter((r) => dayIn(r.dueAt!, zone(r)) <= dayIn(now, zone(r)));
      if (!tasks.length) return { items: [] };

      const branchIds = [...new Set(tasks.map((r) => r.branchId))];
      const people = new Map<string, Awaited<ReturnType<typeof branchPeople>>>();
      for (const id of branchIds) people.set(id, await branchPeople(tx, id));
      const ids = [...new Set([...tasks.map((r) => r.assigneeId!), ...[...people.values()].flat().map((p) => p.id)])];
      const [shifts, records, leaves, load] = await Promise.all([
        tx.shift.findMany({ where: { membershipId: { in: ids }, startsAt: { gte: new Date(now.getTime() - 2 * DAY), lt: new Date(now.getTime() + DAY) } }, select: { membershipId: true, branchId: true, startsAt: true, endsAt: true } }),
        tx.attendanceRecord.findMany({ where: { membershipId: { in: ids }, clockInAt: { gte: new Date(now.getTime() - 2 * DAY) } }, select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true } }),
        // Saatlik izin günün geri kalanını kapatmaz.
        tx.leaveRequest.findMany({ where: { membershipId: { in: ids }, status: 'APPROVED', startMinute: null, startDate: { lte: new Date(now.getTime() + DAY) }, endDate: { gte: new Date(now.getTime() - 2 * DAY) } }, select: { membershipId: true, startDate: true, endDate: true } }),
        tx.task.groupBy({ by: ['assigneeId'], where: { assigneeId: { in: ids }, status: 'OPEN', submittedAt: null, dueAt: { gte: new Date(now.getTime() - OVERDUE_DAYS * DAY), lt: new Date(now.getTime() + DAY) } }, _count: { _all: true } }),
      ]);
      const open = new Map(load.map((l) => [l.assigneeId!, l._count._all]));

      const items = tasks.flatMap((r) => {
        const tz = zone(r);
        const today = dayIn(now, tz);
        const dayStart = dayStartIn(parseDay(today)!, tz);
        // Gece yarısını geçen vardiya, sürdüğü sürece bugüne de aittir.
        const dayShifts = shifts.filter((s) => s.endsAt > dayStart && dayIn(s.startsAt, tz) <= today);
        // Çıkışı unutulmuş kayıt içeride sayılmaz.
        const dayRecords = records.filter((x) => !x.clockOutMissing && (x.clockOutAt ? x.clockOutAt > dayStart : now.getTime() - x.clockInAt.getTime() < 16 * HOUR));
        const away = new Map<string, DayLeave>();
        for (const l of leaves) if (l.startDate <= parseDay(today)! && l.endDate >= parseDay(today)!) away.set(l.membershipId, { membershipId: l.membershipId, until: l.endDate.toISOString().slice(0, 10) });
        const mine = <T extends { membershipId: string }>(xs: T[]) => xs.filter((x) => x.membershipId === r.assigneeId);
        const reason = awayReason(mine(dayShifts), mine(dayRecords), away.get(r.assigneeId!), r.dueAt!, {
          now,
          planned: dayShifts.some((s) => s.branchId === r.branchId),
          clocked: dayRecords.some((x) => x.branchId === r.branchId),
          graceMs: PLAN_GRACE_MINUTES * 60_000,
          earlyMs: EARLY_WINDOW_MS,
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
            ownerId: r.assigneeId!, roleId: r.assignee?.roleId ?? null, branchId: r.branchId, dueAt: r.dueAt! < now ? new Date(dayStart.getTime() + DAY) : r.dueAt!, now, shifts: dayShifts, records: dayRecords, onLeave: new Set(away.keys()), load: open,
          }),
        }];
      });
      return { items };
    });
  }
}
