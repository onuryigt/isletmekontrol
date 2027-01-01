import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { guessSwapped, habitMinutes, lateIn, MAX_SUGGEST_MS, settled, suggestOut, suggestShift, suggestSwapped, type Till, usualEntry } from './attendance-gaps';
import { planForRecords } from './attendance-plan';
import { AttendanceService, PLAN_GRACE_MINUTES } from './attendance.service';
import { DAY, parseRange } from './dates';
import { AttendanceQueryDto } from './dto';
import { isMissingClockOutRecord } from './open-record';
import { activeBranches, branchFilter, visibility, workplacesOf, worksAt } from './workplace';

const MAX_RANGE_DAYS = 62;
const HABIT_DAYS = 60;
const LIMIT = 200;
const HOUR = 3_600_000;
/** Vardiyadan bu kadar sonraki giriş hâlâ o vardiyanın olabilir. */
const AFTER_SHIFT_MS = 4 * HOUR;
/** Önceki çıkıştan bu kadar sonraki giriş yeni bir çalışma günüdür. */
const NIGHT_MS = 8 * HOUR;
/** Çıkış okuttuktan hemen sonra kasada bitirilen iş, moladan dönüş sayılmaz. */
const WRAP_UP_MS = 15 * 60_000;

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
        tx.attendanceRecord.findMany({ where: { membershipId: { in: people }, clockInAt: { gte: since } }, select: { id: true, membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true }, orderBy: { clockInAt: 'asc' } }),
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
      /** Aynı saatlerde herhangi bir şubenin kasasında işlem var mı. */
      const worked = (person: string, from: Date, to: Date) => tills.some((e) => e.membership_id === person && e.at >= from && e.at < to);
      /** Bu andan sonraki ilk giriş: öneri onu aşmaz, o girişin işlemleri de buna sayılmaz. */
      const nextIn = (person: string, at: Date, id?: string) => recordsOf(person).find((r) => r.id !== id && r.clockInAt > at)?.clockInAt ?? now;
      /** Bu andan önceki son kaydın çıkışı: ondan önceki işlemler o kayda aittir. */
      const lastOut = (person: string, at: Date, id?: string) => {
        const r = recordsOf(person).filter((x) => x.id !== id && x.clockInAt < at).at(-1);
        return r ? (r.clockOutAt && !r.clockOutMissing ? min(r.clockOutAt, at) : r.clockInAt) : new Date(0);
      };
      const plansOf = by(plans, (s) => s.membershipId);
      const mid = (a: Date, b: Date) => new Date((a.getTime() + b.getTime()) / 2);
      /** Vardiyaya sayılan kasa saatleri: komşu vardiyayla aradaki boşluğun ortasında biter. */
      const windowOf = (s: { id: string; membershipId: string; startsAt: Date; endsAt: Date }) => {
        const mine = plansOf(s.membershipId).filter((x) => x.id !== s.id);
        const before = mine.filter((x) => x.endsAt <= s.startsAt).map((x) => mid(x.endsAt, s.startsAt));
        const after = mine.filter((x) => x.startsAt >= s.endsAt).map((x) => mid(s.endsAt, x.startsAt));
        return { from: max(new Date(s.startsAt.getTime() - 3 * HOUR), ...before), to: min(new Date(s.endsAt.getTime() + AFTER_SHIFT_MS), ...after) };
      };
      /** Vardiyada bu girişten önce açılmış kayıtlar. */
      const earlier = (s: { startsAt: Date; endsAt: Date }, r: { id: string; membershipId: string; clockInAt: Date }) => recordsOf(r.membershipId).filter((x) => x.id !== r.id && x.clockInAt < r.clockInAt && x.clockInAt < s.endsAt && x.clockInAt.getTime() >= s.startsAt.getTime() - 3 * HOUR);
      /** Vardiya, sonuna kadar uzanan kendi kaydıyla dolmuş: bu giriş ayrı bir çalışmadır. */
      const filled = (s: { startsAt: Date; endsAt: Date }, r: { id: string; membershipId: string; clockInAt: Date }) => earlier(s, r).some((x) => x.clockOutAt && !x.clockOutMissing && lateIn(s, x.clockOutAt));
      /** Çıkışı yazılmamış giriş vardiyanın ortasında ya da hemen ardındaysa o vardiya. */
      const shiftOf = (r: { id: string; membershipId: string; branchId: string; clockInAt: Date }, planId?: string) => {
        // Saati uyan vardiya başka şubenin olabilir; bittikten sonraki giriş yalnız kendi şubesinin vardiyasına bağlanır.
        const mine = plansOf(r.membershipId);
        return planId ? mine.find((s) => s.id === planId) : mine.filter((s) => s.branchId === r.branchId && s.startsAt < r.clockInAt && r.clockInAt < windowOf(s).to && !filled(s, r)).sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0];
      };
      const min = (...xs: Date[]) => new Date(Math.min(...xs.map((x) => x.getTime())));
      const max = (...xs: Date[]) => new Date(Math.max(...xs.map((x) => x.getTime())));
      // Bugün çıkarken okutulmuş kayıt henüz "çıkışı eksik" sayılmaz, ama vardiyası boş da değildir.
      const unclosed = records.filter((r) => !r.clockOutAt || r.clockOutMissing);
      const planOf = planForRecords(unclosed.map((r) => ({ id: r.id, membershipId: r.membershipId, clockInAt: r.clockInAt, clockOutAt: null, missingClockOut: true })), plans, { graceMinutes: PLAN_GRACE_MINUTES, now });
      const view = (x: { inAt: Date; outAt: Date; sure: boolean } | null) => x && { clockInAt: x.inAt, clockOutAt: x.outAt, sure: x.sure, minutes: Math.round((x.outAt.getTime() - x.inAt.getTime()) / 60_000) };
      const seen = (t: Till | null) => t && { first: t.first, last: t.last, count: t.count };

      const taken = new Set(unclosed.flatMap((r) => shiftOf(r, planOf.get(r.id)?.shiftId)?.id ?? []));
      // Ayrılmış ya da bu şubeden alınmış kişiye kayıt eklenemez; eklenemeyecek kayıt önerilmez.
      const active = new Set((await tx.membership.findMany({ where: { id: { in: [...new Set(shifts.map((s) => s.membershipId))] }, status: 'ACTIVE' }, select: { id: true } })).map((m) => m.id));
      const branches = shifts.length ? await activeBranches(tx) : [];
      const places = new Map<string, Awaited<ReturnType<typeof workplacesOf>>>();
      for (const id of active) places.set(id, await workplacesOf(tx, id, branches));

      const items = [
        ...open
          // Kişi düzeltme istemişse karar o talepte verilir.
          .filter((r) => !requests.some((c) => c.attendanceRecordId === r.id))
          .map((r) => {
            const plan = planOf.get(r.id) ?? null;
            const limit = nextIn(r.membershipId, r.clockInAt, r.id);
            const t = till(r.membershipId, r.branchId, r.clockInAt, min(limit, new Date(r.clockInAt.getTime() + MAX_SUGGEST_MS)));
            const s = shiftOf(r, plan?.shiftId);
            const prev = recordsOf(r.membershipId).filter((x) => x.id !== r.id && x.clockInAt < r.clockInAt).at(-1);
            const closed = prev?.clockOutAt && !prev.clockOutMissing;
            const out0 = new Date(lastOut(r.membershipId, r.clockInAt, r.id).getTime() + (closed ? WRAP_UP_MS : 0));
            // Önceki kaydın çıkışı bir gece öncesiyse aradaki boşluğun ilk yarısı o güne aittir.
            const since = max(s ? windowOf(s).from : new Date(r.clockInAt.getTime() - MAX_SUGGEST_MS), r.clockInAt.getTime() - out0.getTime() < NIGHT_MS ? out0 : mid(out0, r.clockInAt));
            const before = till(r.membershipId, r.branchId, since, r.clockInAt);
            // Girişten önce kasada çalışılmış ya da vardiyanın sonunda okutulmuşsa kayıttaki giriş, giriş olmayabilir.
            const doubtful = worked(r.membershipId, since, r.clockInAt) || (!!s && lateIn(s, r.clockInAt));
            const own = s ? earlier(s, r) : [];
            const swapped = t || !before ? null
              : s && !own.length ? (lateIn(s, r.clockInAt) ? suggestSwapped(s, r.clockInAt, before) : null)
              // Vardiya yok ya da bir kısmı kayıtlı: başlangıç kasadaki ilk işlemdir, kesin sayılmaz.
              : own.some((x) => !x.clockOutAt || x.clockOutMissing) ? null : guessSwapped(r.clockInAt, before);
            const done = recordsOf(r.membershipId).filter((x) => x.clockOutAt && !x.clockOutMissing);
            const usual = habitMinutes(done.map((x) => (x.clockOutAt!.getTime() - x.clockInAt.getTime()) / 60_000));
            // Yalnız alışkanlığa dayanan öneri: o gün başka kaydı varsa, başka şubedeki vardiyası yeni bittiyse ya da saat alıştığı giriş değilse okutma çıkış olabilir.
            const sameDay = !!prev && (r.clockInAt.getTime() - prev.clockInAt.getTime() < 12 * HOUR || r.clockInAt.getTime() - out0.getTime() < NIGHT_MS);
            const elsewhere = plansOf(r.membershipId).some((x) => x.startsAt < r.clockInAt && r.clockInAt < windowOf(x).to && !filled(x, r));
            const entry = !sameDay && !elsewhere && usualEntry(r.clockInAt, done.map((x) => x.clockInAt));
            const out = suggestOut(r.clockInAt, { shiftEnd: s && plan?.shiftId === s.id ? s.endsAt : null, habit: null, till: t, limit });
            const sure = <T extends { sure: boolean }>(x: T | null, ok: boolean) => x && (ok ? x : { ...x, sure: false });
            const habit = !s && !doubtful && usual ? new Date(r.clockInAt.getTime() + usual * 60_000) : null;
            return {
              kind: 'NO_CLOCK_OUT' as const, id: r.id, recordId: r.id, membershipId: r.membershipId, personName: r.membership.user.fullName, branchId: r.branchId, branchName: r.branch.name, at: r.clockInAt,
              shift: s ? { startsAt: s.startsAt, endsAt: s.endsAt } : null, till: seen(swapped || (doubtful && !t) ? before : t), usualOut: habit, swapped: !!swapped,
              suggest: view(swapped ?? (habit ? sure(suggestOut(r.clockInAt, { shiftEnd: null, habit, till: t, limit }), entry) : sure(out, !doubtful))),
            };
          }),
        ...shifts.flatMap((s) => {
          if (requests.some((c) => c.membershipId === s.membershipId && !c.attendanceRecordId && Math.abs(new Date((c.newValues as { clockInAt?: string } | null)?.clockInAt ?? 0).getTime() - s.startsAt.getTime()) < DAY / 2)) return [];
          if (taken.has(s.shiftId) || !active.has(s.membershipId) || !worksAt(places.get(s.membershipId)!, s.branchId)) return [];
          // Kişinin aynı saatlere düşen başka kaydı varsa vardiya boş değildir.
          if (recordsOf(s.membershipId).some((r) => r.clockInAt < s.endsAt && (r.clockOutAt ?? r.clockInAt) > s.startsAt)) return [];
          const w = windowOf({ id: s.shiftId, membershipId: s.membershipId, startsAt: s.startsAt, endsAt: s.endsAt });
          const t = till(s.membershipId, s.branchId, max(w.from, lastOut(s.membershipId, s.startsAt)), min(nextIn(s.membershipId, s.startsAt), w.to));
          if (!settled(max(s.endsAt, t?.last ?? s.endsAt), now)) return [];
          const suggest = view(suggestShift(s, t, nextIn(s.membershipId, s.startsAt)));
          if (!suggest) return [];
          return [{ kind: 'NO_RECORD' as const, id: s.shiftId, recordId: null, membershipId: s.membershipId, personName: s.personName, branchId: s.branchId, branchName: s.branchName, at: s.startsAt, shift: { startsAt: s.startsAt, endsAt: s.endsAt }, till: seen(t), usualOut: null, swapped: false, suggest }];
        }),
      ];
      return { items: items.sort((a, b) => b.at.getTime() - a.at.getTime() || a.personName.localeCompare(b.personName, 'tr')) };
    });
  }
}
