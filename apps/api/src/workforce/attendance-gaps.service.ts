import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { habitMinutes, MAX_SUGGEST_MS, suggestOut, suggestShift, type Till } from './attendance-gaps';
import { planForRecords } from './attendance-plan';
import { AttendanceService, PLAN_GRACE_MINUTES } from './attendance.service';
import { DAY, parseRange } from './dates';
import { AttendanceQueryDto } from './dto';
import { isMissingClockOutRecord } from './open-record';
import { branchFilter, visibility } from './workplace';

const MAX_RANGE_DAYS = 62;
const HABIT_DAYS = 60;
const LIMIT = 200;

/** Yöneticinin tamamlayacağı kayıtlar ve dayanaklı saat önerisi. Okur, hiçbir şey yazmaz. */
@Injectable()
export class AttendanceGapsService {
  constructor(
    private readonly db: PrismaService,
    private readonly attendance: AttendanceService,
  ) {}

  async list(access: Access, q: AttendanceQueryDto) {
    const now = new Date();
    const range = parseRange(q.from, q.to, { from: new Date(now.getTime() - 7 * DAY), to: new Date(now.getTime() + DAY) }, MAX_RANGE_DAYS);
    const absent = (await this.attendance.missed(access, q)).filter((m) => m.state === 'ABSENT');
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'ATTENDANCE_MANAGE');
      if (vis.kind !== 'branches') return { items: [] };
      const covered = (id: string) => vis.branchIds === 'ALL' || vis.branchIds.includes(id);
      // Yönetici kendi kaydını düzeltemez; hesap sahibi düzeltir.
      const mine = access.isOwner ? {} : { membershipId: { not: access.membershipId } };
      const open = (
        await tx.attendanceRecord.findMany({
          where: {
            AND: [
              { clockInAt: { gte: range.from, lt: range.to }, OR: [{ clockOutMissing: true }, { clockOutAt: null }] },
              branchFilter(vis)!,
              mine,
              q.branchId ? { branchId: q.branchId } : {},
              q.membershipId ? { membershipId: q.membershipId } : {},
            ],
          },
          include: { membership: { select: { user: { select: { fullName: true } } } }, branch: { select: { name: true } } },
          orderBy: { clockInAt: 'desc' },
          take: LIMIT,
        })
      ).filter((r) => isMissingClockOutRecord(r, now));
      const shifts = absent.filter((m) => covered(m.branchId) && (access.isOwner || m.membershipId !== access.membershipId)).slice(0, LIMIT);
      const people = [...new Set([...open, ...shifts].map((x) => x.membershipId))];
      if (!people.length) return { items: [] };

      const since = new Date(Math.min(range.from.getTime(), now.getTime()) - HABIT_DAYS * DAY);
      const until = new Date(Math.min(range.to.getTime() + 2 * DAY, now.getTime()));
      const [records, plans, requests, tills] = await Promise.all([
        tx.attendanceRecord.findMany({ where: { membershipId: { in: people }, clockInAt: { gte: since } }, select: { id: true, membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true }, orderBy: { clockInAt: 'asc' } }),
        tx.shift.findMany({ where: { membershipId: { in: people }, startsAt: { gte: new Date(range.from.getTime() - DAY), lt: new Date(range.to.getTime() + DAY) } }, select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true } }),
        tx.attendanceCorrection.findMany({ where: { membershipId: { in: people }, status: 'PENDING' }, select: { membershipId: true, attendanceRecordId: true, newValues: true } }),
        // Çevrimdışı işlem kasaya sonradan ulaşır: yapıldığı an sayılır.
        tx.$queryRaw<{ membership_id: string; branch_id: string; at: Date }[]>(Prisma.sql`
          SELECT e.membership_id, t.branch_id, COALESCE(e.client_at, e.created_at) AS at
          FROM pos_ticket_events e JOIN pos_tickets t ON t.id = e.ticket_id AND t.account_id = e.account_id
          WHERE e.account_id = ${access.accountId}::uuid AND e.membership_id = ANY(${people}::uuid[])
            AND e.created_at >= ${new Date(range.from.getTime() - DAY)} AND e.created_at < ${new Date(until.getTime() + 7 * DAY)}
            AND COALESCE(e.client_at, e.created_at) < ${until}
          ORDER BY at`),
      ]);
      const by = <T,>(rows: T[], key: (x: T) => string) => {
        const m = new Map<string, T[]>();
        for (const x of rows) (m.get(key(x)) ?? m.set(key(x), []).get(key(x))!).push(x);
        return (id: string) => m.get(id) ?? [];
      };
      const recordsOf = by(records, (r) => r.membershipId);
      const eventsOf = by(tills, (e) => `${e.membership_id}|${e.branch_id}`);
      const till = (person: string, branch: string, from: Date, to: Date): Till | null => {
        const xs = eventsOf(`${person}|${branch}`).filter((e) => e.at >= from && e.at < to);
        return xs.length ? { first: xs[0].at, last: xs.at(-1)!.at, count: xs.length } : null;
      };
      /** Bu andan sonraki ilk giriş: öneri onu aşmaz, o girişin işlemleri de buna sayılmaz. */
      const nextIn = (person: string, at: Date, id?: string) => recordsOf(person).find((r) => r.id !== id && r.clockInAt > at)?.clockInAt ?? now;
      const min = (...xs: Date[]) => new Date(Math.min(...xs.map((x) => x.getTime())));
      const planOf = planForRecords(open.map((r) => ({ id: r.id, membershipId: r.membershipId, clockInAt: r.clockInAt, clockOutAt: null, missingClockOut: true })), plans, { graceMinutes: PLAN_GRACE_MINUTES, now });
      const view = (x: { inAt: Date; outAt: Date; sure: boolean } | null) => x && { clockInAt: x.inAt, clockOutAt: x.outAt, sure: x.sure, minutes: Math.round((x.outAt.getTime() - x.inAt.getTime()) / 60_000) };
      const seen = (t: Till | null) => t && { first: t.first, last: t.last, count: t.count };

      const items = [
        ...open
          // Kişi düzeltme istemişse karar o talepte verilir.
          .filter((r) => !requests.some((c) => c.attendanceRecordId === r.id))
          .map((r) => {
            const plan = planOf.get(r.id) ?? null;
            const limit = nextIn(r.membershipId, r.clockInAt, r.id);
            const t = till(r.membershipId, r.branchId, r.clockInAt, min(limit, new Date(r.clockInAt.getTime() + MAX_SUGGEST_MS)));
            const usual = habitMinutes(recordsOf(r.membershipId).filter((x) => x.clockOutAt && !x.clockOutMissing).map((x) => (x.clockOutAt!.getTime() - x.clockInAt.getTime()) / 60_000));
            const habit = !plan && usual ? new Date(r.clockInAt.getTime() + usual * 60_000) : null;
            return {
              kind: 'NO_CLOCK_OUT' as const, id: r.id, recordId: r.id, membershipId: r.membershipId, personName: r.membership.user.fullName, branchId: r.branchId, branchName: r.branch.name, at: r.clockInAt,
              shift: plan && { startsAt: plan.startsAt, endsAt: plan.endsAt }, till: seen(t), usualOut: habit,
              suggest: view(suggestOut(r.clockInAt, { shiftEnd: plan?.endsAt ?? null, habit, till: t, limit })),
            };
          }),
        ...shifts.flatMap((s) => {
          if (requests.some((c) => c.membershipId === s.membershipId && !c.attendanceRecordId && Math.abs(new Date((c.newValues as { clockInAt?: string } | null)?.clockInAt ?? 0).getTime() - s.startsAt.getTime()) < DAY / 2)) return [];
          // Kişinin aynı saatlere düşen başka kaydı varsa vardiya boş değildir.
          if (recordsOf(s.membershipId).some((r) => r.clockInAt < s.endsAt && (r.clockOutAt ?? r.clockInAt) > s.startsAt)) return [];
          const t = till(s.membershipId, s.branchId, new Date(s.startsAt.getTime() - 3 * 3_600_000), min(nextIn(s.membershipId, s.startsAt), new Date(s.endsAt.getTime() + 4 * 3_600_000)));
          const suggest = view(suggestShift(s, t, nextIn(s.membershipId, s.startsAt)));
          if (!suggest) return [];
          return [{ kind: 'NO_RECORD' as const, id: s.shiftId, recordId: null, membershipId: s.membershipId, personName: s.personName, branchId: s.branchId, branchName: s.branchName, at: s.startsAt, shift: { startsAt: s.startsAt, endsAt: s.endsAt }, till: seen(t), usualOut: null, suggest }];
        }),
      ];
      return { items: items.sort((a, b) => b.at.getTime() - a.at.getTime() || a.personName.localeCompare(b.personName, 'tr')) };
    });
  }
}
