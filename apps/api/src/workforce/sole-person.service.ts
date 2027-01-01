/**
 * Yedeği olmayan işler: son sekiz haftada bir istasyonda, açılışta ya da
 * kapanışta hep aynı kişi çalışmışsa o kişi, yaklaşan izni ve işi birkaç kez
 * yapmış başka kişi. Yalnız okur.
 */
import { Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { addDays, recordedClock, recordedDayShift, roundTheClock, zonedInstant } from '../common/clock';
import { PrismaService } from '../db/prisma.service';
import { edgePeople, type JobDays, MIN_DAYS, solePerson } from './sole-person';

const WEEKS = 8;
/** Yaklaşan izin için bakılan gün. */
const AHEAD = 30;
/** Bu kadar kişi çalışmayan şubede işin paylaşılmaması doğaldır. */
const MIN_PEOPLE = 3;

type Mark = { membershipId: string; at: number };

@Injectable()
export class SolePersonService {
  constructor(private readonly db: PrismaService) {}

  async find(access: Access, branchId: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: branchId }, include: { business: { select: { timezone: true } }, salesTarget: { select: { openHour: true, closeHour: true } } } });
      if (!branch || branch.archivedAt || !access.coversBranch('SHIFT_MANAGE', branch)) throw new NotFoundException('Şube bulunamadı.');
      const tz = branch.timezone ?? branch.business.timezone;
      const shift = recordedDayShift(branch.dayCutoffHour, branch.salesTarget);
      const today = recordedClock(now, tz, shift).day;
      const from = addDays(today, -WEEKS * 7);
      const until = addDays(today, AHEAD);
      const range = { gte: zonedInstant(from, shift, tz), lt: zonedInstant(today, shift, tz) };
      const dayOf = (at: Date) => recordedClock(at, tz, shift).day;

      const shifts = await tx.shift.findMany({ where: { branchId, startsAt: range }, select: { membershipId: true, startsAt: true, endsAt: true, stationId: true } });
      const records = await tx.attendanceRecord.findMany({ where: { branchId, clockInAt: range }, select: { membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true } });
      const result = { branchId, weeks: WEEKS, from, to: addDays(today, -1), until };
      if (new Set([...shifts, ...records].map((r) => r.membershipId)).size < MIN_PEOPLE) return { ...result, items: [] };

      const jobs: { kind: 'STATION' | 'OPEN' | 'CLOSE'; stationId: string | null; days: JobDays }[] = [];
      const stations = new Map<string, JobDays>();
      for (const s of shifts) {
        if (!s.stationId) continue;
        const days = stations.get(s.stationId) ?? stations.set(s.stationId, new Map()).get(s.stationId)!;
        const day = dayOf(s.startsAt);
        (days.get(day) ?? days.set(day, new Set()).get(day)!).add(s.membershipId);
      }
      const known = await tx.station.findMany({ where: { id: { in: [...stations.keys()] }, archivedAt: null }, select: { id: true, name: true } });
      for (const s of known) jobs.push({ kind: 'STATION', stationId: s.id, days: stations.get(s.id)! });

      // Hiç kapanmayan şubenin açanı ve kapatanı yoktur.
      if (!branch.salesTarget || !roundTheClock(branch.salesTarget)) {
        const marks = (rows: { membershipId: string; at: Date; end: Date | null }[]) => {
          const opens = new Map<string, Mark[]>();
          const closes = new Map<string, Mark[] | null>();
          const put = (into: Map<string, Mark[] | null>, day: string, m: Mark | null) => {
            const list = into.get(day);
            // Bir kişinin çıkışı bilinmiyorsa o gün kimin kapattığı da bilinmez.
            if (list === null || !m) into.set(day, null);
            else if (list) list.push(m);
            else into.set(day, [m]);
          };
          for (const r of rows) {
            const day = dayOf(r.at);
            put(opens, day, { membershipId: r.membershipId, at: r.at.getTime() });
            put(closes, day, r.end && { membershipId: r.membershipId, at: r.end.getTime() });
          }
          const people = (m: Map<string, Mark[] | null>, edge: 'first' | 'last'): JobDays => new Map([...m].flatMap(([day, list]) => (list ? [[day, edgePeople(list, edge)] as const] : [])));
          return { open: people(opens, 'first'), close: people(closes, 'last') };
        };
        const real = marks(records.map((r) => ({ membershipId: r.membershipId, at: r.clockInAt, end: r.clockOutMissing ? null : r.clockOutAt })));
        // Giriş çıkış tutmayan şubede plan sayılır.
        const plan = real.open.size >= MIN_DAYS ? real : marks(shifts.map((s) => ({ membershipId: s.membershipId, at: s.startsAt, end: s.endsAt })));
        jobs.push({ kind: 'OPEN', stationId: null, days: plan.open }, { kind: 'CLOSE', stationId: null, days: plan.close });
      }

      const found = jobs.flatMap((j) => {
        const sole = solePerson(j.days);
        return sole ? [{ ...j, sole }] : [];
      });
      const ids = [...new Set(found.flatMap((f) => [f.sole.membershipId, ...(f.sole.backup ? [f.sole.backup.membershipId] : [])]))];
      const people = new Map((await tx.membership.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, user: { select: { fullName: true } } } })).map((m) => [m.id, { membershipId: m.id, name: m.user.fullName }]));
      const date = (day: string) => new Date(`${day}T00:00:00.000Z`);
      const leaves = await tx.leaveRequest.findMany({
        where: { membershipId: { in: [...people.keys()] }, status: { in: ['APPROVED', 'PENDING'] }, startMinute: null, startDate: { lte: date(until) }, endDate: { gte: date(today) } },
        orderBy: { startDate: 'asc' },
        select: { membershipId: true, status: true, startDate: true, endDate: true },
      });
      const leaveOf = (id: string) => {
        const l = leaves.find((x) => x.membershipId === id);
        return l ? { from: l.startDate.toISOString().slice(0, 10), to: l.endDate.toISOString().slice(0, 10), pending: l.status === 'PENDING' } : null;
      };
      const names = new Map(known.map((s) => [s.id, s.name]));
      const items = found.flatMap((f) => {
        const person = people.get(f.sole.membershipId);
        // Artık çalışmayan kişinin işini başkası devralmıştır.
        if (!person) return [];
        const backup = f.sole.backup && people.get(f.sole.backup.membershipId);
        return [{
          kind: f.kind,
          station: f.stationId ? { id: f.stationId, name: names.get(f.stationId)! } : null,
          person,
          days: f.sole.days,
          personDays: f.sole.own,
          leave: leaveOf(person.membershipId),
          backup: backup ? { ...backup, days: f.sole.backup!.days } : null,
        }];
      });
      items.sort((a, b) => (a.leave?.from ?? '9999').localeCompare(b.leave?.from ?? '9999') || b.days - a.days || a.kind.localeCompare(b.kind));
      return { ...result, items };
    });
  }
}
