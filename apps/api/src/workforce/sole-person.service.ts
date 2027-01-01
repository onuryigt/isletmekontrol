/**
 * Yedeği olmayan işler: son sekiz haftada bir istasyonda, açılışta ya da
 * kapanışta hep aynı kişi çalışmışsa o kişi, yaklaşan izni ve işi birkaç kez
 * yapmış başka kişi. Yalnız okur.
 */
import { Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { addDays, recordedClock, recordedDayShift, roundTheClock, zonedInstant } from '../common/clock';
import { PrismaService } from '../db/prisma.service';
import { isoWeekday } from './availability';
import { edgePeople, type JobDays, solePerson, TOGETHER_MINUTES } from './sole-person';

const WEEKS = 8;
/** Yaklaşan izin için bakılan gün. */
const AHEAD = 30;
/** Bu kadar kişi çalışmayan şubede işin paylaşılmaması doğaldır. */
const MIN_PEOPLE = 3;
/** Planda olmayan kişinin çıkışı yazılı bir saat değildir; yedeğin vardiyası bu kadar dakika önce bitebilir. */
const LEFT_LATER = 30;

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

      const date = (day: string) => new Date(`${day}T00:00:00.000Z`);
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
        // Gün gün: o gün giriş yapmış kişide kendi kaydı, kaydı olmayıp vardiyası olanda plan saati sayılır.
        const off = await tx.leaveRequest.findMany({
          where: { membershipId: { in: [...new Set(shifts.map((s) => s.membershipId))] }, status: 'APPROVED', startMinute: null, startDate: { lte: date(today) }, endDate: { gte: date(from) } },
          select: { membershipId: true, startDate: true, endDate: true },
        });
        const away = (id: string, day: string) => off.some((l) => l.membershipId === id && l.startDate <= date(day) && l.endDate >= date(day));
        const key = (r: { membershipId: string }, at: Date) => `${dayOf(at)}|${r.membershipId}`;
        const plannedEnd = new Map<string, number>();
        for (const s of shifts) plannedEnd.set(key(s, s.startsAt), Math.max(plannedEnd.get(key(s, s.startsAt)) ?? 0, s.endsAt.getTime()));
        const signed = new Set(records.map((r) => key(r, r.clockInAt)));
        const rows = [
          // Çıkışı bilinmeyen kişi plandaki saatinde çıkmış sayılır.
          ...records.map((r) => ({ membershipId: r.membershipId, day: dayOf(r.clockInAt), at: r.clockInAt.getTime(), end: (r.clockOutMissing ? null : r.clockOutAt?.getTime()) ?? plannedEnd.get(key(r, r.clockInAt)) ?? null })),
          ...shifts.filter((s) => !signed.has(key(s, s.startsAt)) && !away(s.membershipId, dayOf(s.startsAt))).map((s) => ({ membershipId: s.membershipId, day: dayOf(s.startsAt), at: s.startsAt.getTime(), end: s.endsAt.getTime() })),
        ];
        const byDay = new Map<string, typeof rows>();
        for (const r of rows) (byDay.get(r.day) ?? byDay.set(r.day, []).get(r.day)!).push(r);
        const open: JobDays = new Map();
        const close: JobDays = new Map();
        for (const [day, list] of byDay) {
          open.set(day, edgePeople(list, 'first'));
          // Bir kişinin çıkışı hiç bilinmiyorsa o gün kimin kapattığı da bilinmez.
          const ends = list.flatMap((r) => (r.end === null ? [] : [{ membershipId: r.membershipId, at: r.end }]));
          if (ends.length === list.length) close.set(day, edgePeople(ends, 'last'));
        }
        jobs.push({ kind: 'OPEN', stationId: null, days: open }, { kind: 'CLOSE', stationId: null, days: close });
      }

      const found = jobs.flatMap((j) => {
        const sole = solePerson(j.days);
        return sole ? [{ ...j, sole }] : [];
      });
      const ids = [...new Set(found.flatMap((f) => [f.sole.membershipId, ...f.sole.others.map((o) => o.membershipId)]))];
      const people = new Map((await tx.membership.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, user: { select: { fullName: true } } } })).map((m) => [m.id, { membershipId: m.id, name: m.user.fullName }]));
      const leaves = await tx.leaveRequest.findMany({
        where: { membershipId: { in: [...people.keys()] }, status: { in: ['APPROVED', 'PENDING'] }, startMinute: null, startDate: { lte: date(until) }, endDate: { gte: date(today) } },
        orderBy: { startDate: 'asc' },
        select: { membershipId: true, status: true, startDate: true, endDate: true },
      });
      const leavesOf = (id: string) => leaves.filter((l) => l.membershipId === id).map((l) => ({ from: l.startDate.toISOString().slice(0, 10), to: l.endDate.toISOString().slice(0, 10), pending: l.status === 'PENDING' }));
      // İzin günlerine yazılmış vardiyalar: yerine bakacak kişi belliyse yeniden sorulmaz.
      const ahead = people.size && leaves.length ? await tx.shift.findMany({ where: { branchId, startsAt: { gte: zonedInstant(today, shift, tz), lt: zonedInstant(addDays(until, 1), shift, tz) } }, select: { membershipId: true, startsAt: true, endsAt: true, stationId: true } }) : [];
      /** İş gününün başından dakika. */
      const minute = (at: Date, day: string) => (at.getTime() - zonedInstant(day, shift, tz).getTime()) / 60_000;
      const edge = (kind: 'OPEN' | 'CLOSE', list: { startsAt: Date; endsAt: Date }[], day: string) => (kind === 'OPEN' ? Math.min(...list.map((s) => minute(s.startsAt, day))) : Math.max(...list.map((s) => minute(s.endsAt, day))));
      /** Kişinin olağan açma ya da kapatma dakikası: bölünmüş vardiyada günün ilk başı ve son sonu; haftanın aynı günü biliniyorsa o günkü. */
      const usual = (kind: 'OPEN' | 'CLOSE', membershipId: string) => {
        const spans = shifts.filter((s) => s.membershipId === membershipId);
        const own = spans.length ? spans : records.flatMap((r) => (r.membershipId !== membershipId || (kind === 'CLOSE' && (r.clockOutMissing || !r.clockOutAt)) ? [] : [{ startsAt: r.clockInAt, endsAt: r.clockOutAt ?? r.clockInAt }]));
        const days = new Map<string, typeof own>();
        for (const s of own) (days.get(dayOf(s.startsAt)) ?? days.set(dayOf(s.startsAt), []).get(dayOf(s.startsAt))!).push(s);
        const at = [...days].map(([day, list]) => ({ weekday: isoWeekday(day), minute: edge(kind, list, day) })).sort((a, b) => a.minute - b.minute);
        return (day: string) => {
          const same = at.filter((x) => x.weekday === isoWeekday(day));
          const list = same.length ? same : at;
          return list[list.length >> 1]?.minute ?? 0;
        };
      };
      const covered = (f: (typeof found)[number], membershipId: string, leave: { from: string; to: string }) => {
        const weekdays = new Set([...f.days.keys()].map(isoWeekday));
        const usualAt = f.kind === 'STATION' ? null : usual(f.kind, membershipId);
        const early = shifts.some((s) => s.membershipId === membershipId) ? TOGETHER_MINUTES : LEFT_LATER;
        let asked = 0;
        for (let day = leave.from > today ? leave.from : today; day <= leave.to && day <= until; day = addDays(day, 1)) {
          if (!weekdays.has(isoWeekday(day))) continue;
          asked += 1;
          const others = ahead.filter((s) => s.membershipId !== membershipId && dayOf(s.startsAt) === day && (f.kind !== 'STATION' || s.stationId === f.stationId));
          if (!others.length) return false;
          if (f.kind === 'OPEN' && edge('OPEN', others, day) > usualAt!(day) + TOGETHER_MINUTES) return false;
          if (f.kind === 'CLOSE' && edge('CLOSE', others, day) < usualAt!(day) - early) return false;
        }
        return asked > 0;
      };
      const names = new Map(known.map((s) => [s.id, s.name]));
      const items = found.flatMap((f) => {
        const person = people.get(f.sole.membershipId);
        // Artık çalışmayan kişinin işini başkası devralmıştır.
        if (!person) return [];
        // En çok yapan ayrıldıysa sıradaki yazılır.
        const other = f.sole.others.find((o) => people.has(o.membershipId));
        const offs = leavesOf(person.membershipId).map((l) => ({ ...l, covered: covered(f, person.membershipId, l) }));
        return [{
          kind: f.kind,
          station: f.stationId ? { id: f.stationId, name: names.get(f.stationId)! } : null,
          person,
          days: f.sole.days,
          personDays: f.sole.own,
          leave: offs.find((l) => !l.covered) ?? offs[0] ?? null,
          backup: other ? { ...people.get(other.membershipId)!, days: other.days } : null,
        }];
      });
      items.sort((a, b) => (a.leave?.from ?? '9999').localeCompare(b.leave?.from ?? '9999') || b.days - a.days || a.kind.localeCompare(b.kind));
      return { ...result, items };
    });
  }
}
