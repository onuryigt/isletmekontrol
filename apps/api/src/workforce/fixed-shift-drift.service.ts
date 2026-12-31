import { Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { addDays, formatClock, localParts } from './availability';
import { dayIn, parseDay } from './dates';
import { occurrenceIn } from './fixed-shift';
import { driftOf, punchesOf, stillOpen, weekFact, type WeekFact } from './fixed-shift-drift';
import type { FixedShiftQueryDto } from './fixed-shifts.dto';
import { slotMinutes } from './shift-template';
import { branchTimeZone } from './workplace';

const WEEKS = 8;
const LENGTH = 16 * 3_600_000;

/** Son sekiz haftada gerçeğe uymayan sabit program satırları. Okur, hiçbir şey değiştirmez. */
@Injectable()
export class FixedShiftDriftService {
  constructor(private readonly db: PrismaService) {}

  list(access: Access, q: FixedShiftQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const found = await tx.fixedShift.findMany({
        where: {
          createsShift: true,
          pausedAt: null,
          membership: { status: 'ACTIVE' },
          branch: { archivedAt: null, business: { archivedAt: null } },
          ...(q.branchId ? { branchId: q.branchId } : {}),
          ...(q.membershipId ? { membershipId: q.membershipId } : {}),
        },
        include: {
          branch: { select: { id: true, name: true, businessId: true, timezone: true, business: { select: { timezone: true } } } },
          membership: { select: { user: { select: { fullName: true } } } },
        },
        take: 5000,
      });
      const today = (r: (typeof found)[number]) => parseDay(dayIn(now, branchTimeZone(r.branch)))!;
      // Giriş çıkış saatini söyler: iki izin de gerekir.
      const rules = found.filter((r) => access.coversBranch('SHIFT_MANAGE', r.branch) && access.coversBranch('ATTENDANCE_VIEW', r.branch) && (!r.endsOn || r.endsOn >= today(r)));
      if (!rules.length) return { weeks: WEEKS, items: [] };

      const since = new Date(now.getTime() - WEEKS * 7 * 86_400_000);
      const people = [...new Set(rules.map((r) => r.membershipId))];
      const window = { gte: new Date(since.getTime() - LENGTH), lte: now };
      const [weeks, shifts, records, leaves, offDays] = await Promise.all([
        tx.fixedShiftWeek.findMany({ where: { fixedShiftId: { in: rules.map((r) => r.id) }, outcome: 'CREATED', shiftId: { not: null }, startsAt: { gte: since }, endsAt: { lte: now } }, orderBy: { startsAt: 'asc' } }),
        tx.shift.findMany({ where: { membershipId: { in: people }, startsAt: window }, select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true, source: true } }),
        tx.attendanceRecord.findMany({ where: { membershipId: { in: people }, clockInAt: window }, select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true } }),
        tx.leaveRequest.findMany({ where: { membershipId: { in: people }, status: 'APPROVED', endDate: { gte: parseDay(addDays(dayIn(since, 'UTC'), -1))! } }, select: { membershipId: true, startDate: true, endDate: true } }),
        tx.weeklyOffDay.findMany({ where: { membershipId: { in: people }, day: { gte: parseDay(addDays(dayIn(since, 'UTC'), -1))! } }, select: { membershipId: true, day: true } }),
      ]);
      const by = <T extends { membershipId: string }>(rows: T[]) => {
        const m = new Map<string, T[]>();
        for (const x of rows) (m.get(x.membershipId) ?? m.set(x.membershipId, []).get(x.membershipId)!).push(x);
        return (id: string) => m.get(id) ?? [];
      };
      const [shiftsOf, recordsOf, leavesOf, offOf] = [by(shifts), by(records), by(leaves), by(offDays)];
      const weeksOf = new Map<string, typeof weeks>();
      for (const w of weeks) (weeksOf.get(w.fixedShiftId) ?? weeksOf.set(w.fixedShiftId, []).get(w.fixedShiftId)!).push(w);

      // Giriş çıkışa sonradan başlayan ya da bırakan kişinin kayıtsız haftası "gelmedi" sayılmaz. Kayıt tutulmayan
      // şubede de: karşılaştırma programın şubesine bakar, bu da oraya bakar.
      const clocks = (list: typeof records, w: { startsAt: Date; endsAt: Date }) => list.some((x) => x.clockInAt <= w.endsAt) && list.some((x) => x.clockInAt >= w.startsAt);
      const punchView = (x: (typeof records)[number]) => ({ in: x.clockInAt, out: x.clockOutMissing ? null : x.clockOutAt });

      const items = rules.flatMap((r) => {
        const tz = branchTimeZone(r.branch);
        const clock = (at: Date) => formatClock(localParts(at, tz).minute);
        const here = recordsOf(r.membershipId).filter((x) => x.branchId === r.branchId);
        const elsewhere = recordsOf(r.membershipId).filter((x) => x.branchId !== r.branchId).map(punchView);
        const facts: (WeekFact & { from: Date | null; to: Date | null })[] = [];
        for (const w of weeksOf.get(r.id) ?? []) {
          // Program sonradan değiştiyse eski haftalar yeni saatleri yargılamaz.
          const same = occurrenceIn({ ...r, startsOn: new Date(0), endsOn: null }, w.weekStart.toISOString().slice(0, 10), tz)!;
          if (same.startsAt.getTime() !== w.startsAt.getTime() || same.endsAt.getTime() !== w.endsAt.getTime()) continue;
          const date = parseDay(same.day)!;
          if (leavesOf(r.membershipId).some((l) => l.startDate <= date && l.endDate >= date) || offOf(r.membershipId).some((o) => o.day.getTime() === date.getTime())) continue;
          const own = shiftsOf(r.membershipId).find((s) => s.id === w.shiftId);
          // Silinip aynı güne elle yeniden yazılan vardiya, taşınmış sayılır.
          const current = own ?? shiftsOf(r.membershipId).find((s) => s.source !== 'FIXED' && s.branchId === r.branchId && dayIn(s.startsAt, tz) === same.day) ?? null;
          // Başka güne taşınan vardiya bu günün saatini anlatmaz.
          if (current && dayIn(current.startsAt, tz) !== same.day) continue;
          const others = shiftsOf(r.membershipId).filter((s) => s !== current);
          const punch = punchesOf(current ?? w, others, here.map(punchView));
          // O saatlerde öteki şubede çalışmış ya da çıkışı unutulmuş: gelmedi denemez.
          if (!punch && (punchesOf(w, others, elsewhere) || stillOpen(w, here.map(punchView)))) continue;
          const fact = weekFact(same.day, w, current, punch, clocks(here, w));
          facts.push({ ...fact, from: fact.kind === 'WORKED' ? punch!.raw.in : fact.kind === 'MOVED' ? current!.startsAt : null, to: fact.kind === 'WORKED' ? punch!.raw.out : fact.kind === 'MOVED' ? current!.endsAt : null });
        }
        const drift = driftOf(r, facts);
        if (!drift) return [];
        // Gece yarısını aşan başlangıç öteki güne yazılır; pazarla pazartesi arasında hafta da değişir, o hafta boş kalmasın diye önerilmez.
        const weekday = r.weekday + (drift.suggest?.dayShift ?? 0);
        if (weekday < 1 || weekday > 7) return [];
        // Programın son günü bu günse ertesi güne geçen vardiya programın dışında kalır, silinirdi.
        if (weekday > r.weekday && r.endsOn && (r.endsOn.getUTCDay() || 7) === r.weekday) return [];
        return [{
          fixedShiftId: r.id,
          membershipId: r.membershipId,
          personName: r.membership.user.fullName,
          branchId: r.branchId,
          branchName: r.branch.name,
          weekday: r.weekday,
          start: formatClock(r.startMinute),
          end: formatClock(r.endMinute),
          kind: drift.kind,
          weeks: drift.weeks,
          offWeeks: drift.offWeeks,
          suggest: drift.suggest && { weekday, start: formatClock(drift.suggest.startMinute), end: formatClock(drift.suggest.endMinute), minutesDelta: slotMinutes(drift.suggest) - slotMinutes(r) },
          hasTask: !!r.taskTitle,
          canManage: !r.taskTitle || access.coversBranch('TASK_MANAGE', r.branch),
          facts: facts.reverse().map((f) => ({ day: f.day, kind: f.kind, from: f.from && clock(f.from), to: f.to && clock(f.to) })),
        }];
      });
      return { weeks: WEEKS, items: items.sort((a, b) => a.personName.localeCompare(b.personName, 'tr') || a.weekday - b.weekday || a.start.localeCompare(b.start)) };
    });
  }
}
