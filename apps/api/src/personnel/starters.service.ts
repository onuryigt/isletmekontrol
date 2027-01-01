/**
 * Yeni başlayanlar: deneme süresi bitmek ya da birinci yılı dolmak üzere olanlar
 * ve o güne kadarki kayıtları (docs/sozlesme/yeni-baslayanlar.md). Karar vermez,
 * puan üretmez; yalnız tutulmuş kaydı sayar.
 *
 * Yetki: liste kişiyi kapsayan PERSONNEL_VIEW; vardiya sayıları şubeyi kapsayan
 * ATTENDANCE_VIEW; görevler TASK_VIEW. Kimse kendini bu listede görmez.
 */
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { TEAM_GRACE_MINUTES } from '../overview/team.service';
import { evaluateShift } from '../reports/punctuality';
import { dayIn } from '../workforce/dates';
import { addDays } from '../workforce/leave-terms';
import { activeBranches, coversPerson, WorkBranch } from '../workforce/workplace';
import { DEFAULT_TZ, PERSON_INCLUDE, personCtx, PersonCtx, PersonRow, personRights } from './person';
import { NO_DATE_DAYS, PROBATION_NOTICE_DAYS, starterDate } from './starters';
import { dayDate, isoDay } from './validators';

/** Vardiyanın bu kadar gün öncesi ve sonrasında hem şubede hem kişinin kendisinde giriş olduysa giriş çıkış kullanılıyordur. */
const CLOCK_NEAR_DAYS = 7;

const nearDays = (day: string) => Array.from({ length: 2 * CLOCK_NEAR_DAYS + 1 }, (_, i) => addDays(day, i - CLOCK_NEAR_DAYS));

@Injectable()
export class StartersService {
  private readonly logger = new Logger('Starters');

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(access: Access, branchId?: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const today = dayIn(now, branches[0]?.timezone ?? 'Europe/Istanbul');
      const members = (await tx.membership.findMany({
        where: {
          status: 'ACTIVE',
          role: { isOwner: false },
          OR: [{ hiredOn: { gte: dayDate(addDays(today, -366)), lte: dayDate(today) } }, { hiredOn: null, createdAt: { gte: dayDate(addDays(today, -NO_DATE_DAYS)) } }],
        },
        include: PERSON_INCLUDE,
      })) as PersonRow[];
      const visible = members
        .map((m) => personCtx(access, m, branches))
        .filter((c) => !c.self && personRights(access, c).recordsView && (!branchId || c.wp.branches.some((b) => b.id === branchId)))
        .sort((a, b) => a.member.user.fullName.localeCompare(b.member.user.fullName, 'tr'));
      const rows = visible
        .flatMap((c) => {
          const date = c.member.hiredOn && starterDate(isoDay(c.member.hiredOn), today);
          return date ? [{ c, date }] : [];
        })
        .sort((a, b) => Number(a.date.kind === 'YEAR') - Number(b.date.kind === 'YEAR') || a.date.daysLeft - b.date.daysLeft);
      const facts = await this.facts(tx, access, rows.map((r) => r.c), branches, now);
      return {
        today,
        rows: rows.map(({ c, date }) => ({
          membershipId: c.member.id,
          personName: c.member.user.fullName,
          roleName: c.member.role.name,
          branchNames: c.wp.all ? [] : c.wp.branches.map((b) => b.name),
          hiredOn: isoDay(c.member.hiredOn!),
          ...date,
          ...facts.get(c.member.id)!,
          canDepart: personRights(access, c).depart,
        })),
        noDate: visible.filter((c) => !c.member.hiredOn).map((c) => ({ membershipId: c.member.id, personName: c.member.user.fullName })),
      };
    });
  }

  /** Kişi başına, işe girişten bugüne: vardiyalar, görevler, özlük kayıtları. Görülemeyen bölüm null. */
  private async facts(tx: Tx, access: Access, people: PersonCtx[], branches: WorkBranch[], now: Date) {
    const ids = people.map((c) => c.member.id);
    if (!ids.length) return new Map();
    const first = new Date(Math.min(...people.map((c) => c.member.hiredOn!.getTime())) - 86_400_000);
    const seen = (permission: string) => branches.filter((b) => access.coversBranch(permission, b)).map((b) => b.id);
    const shiftBranches = seen('ATTENDANCE_VIEW');
    const taskBranches = seen('TASK_VIEW');
    const member = { membershipId: { in: ids } };
    const [shifts, records, leaves, tasks, notes, rehired, clocked] = await Promise.all([
      tx.shift.findMany({ where: { ...member, branchId: { in: shiftBranches }, startsAt: { gte: first, lte: now } }, select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true } }),
      tx.attendanceRecord.findMany({ where: { ...member, clockInAt: { gte: first } }, select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true } }),
      tx.leaveRequest.findMany({ where: { ...member, status: 'APPROVED', endDate: { gte: first } }, select: { membershipId: true, startDate: true, endDate: true } }),
      tx.task.findMany({
        where: { assigneeId: { in: ids }, branchId: { in: taskBranches }, dueAt: { gte: first, lte: now }, NOT: { status: 'OPEN', submittedAt: { not: null } } },
        select: { assigneeId: true, dueAt: true, status: true, completedAt: true },
      }),
      tx.memberRecord.findMany({ where: { ...member, occurredOn: { gte: first }, kind: { in: ['WARNING', 'REPRIMAND', 'COMMENDATION'] } }, select: { membershipId: true, kind: true, occurredOn: true } }),
      tx.auditLog.findMany({ where: { action: 'member.rehired', entityId: { in: ids } }, select: { entityId: true, meta: true } }),
      // Şubede o günlerde kimse giriş yapmadıysa giriş çıkış kullanılmıyordur: vardiyaya "gelmedi" denmez.
      tx.$queryRaw<{ branch: string; day: string }[]>(Prisma.sql`
        SELECT DISTINCT r.branch_id::text AS branch, to_char((r.clock_in_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(NULLIF(b.timezone, ''), z.timezone), 'YYYY-MM-DD') AS day
        FROM attendance_records r JOIN branches b ON b.id = r.branch_id JOIN businesses z ON z.id = b.business_id
        WHERE r.branch_id = ANY(${shiftBranches}::uuid[]) AND r.clock_in_at >= ${first}`),
    ]);
    const zone = new Map(branches.map((b) => [b.id, b.timezone]));
    const clockedOn = new Set(clocked.map((c) => `${c.branch}|${c.day}`));
    const usesClock = (branchId: string, day: string) => nearDays(day).some((d) => clockedOn.has(`${branchId}|${d}`));
    const byPerson = <T extends { membershipId: string }>(list: T[]) => {
      const out = new Map<string, T[]>();
      for (const x of list) out.get(x.membershipId)?.push(x) ?? out.set(x.membershipId, [x]);
      return out;
    };
    const shiftsOf = byPerson(shifts);
    const recordsOf = byPerson(records);
    const leavesOf = byPerson(leaves);
    return new Map(
      people.map((c) => {
        const id = c.member.id;
        const hired = isoDay(c.member.hiredOn!);
        const own = recordsOf.get(id) ?? [];
        const away = (leavesOf.get(id) ?? []).map((l) => ({ from: isoDay(l.startDate), to: isoDay(l.endDate) }));
        // Kendisi giriş yapmayan (aşçı), girişe sonradan başlayan ya da bir kez deneyen kişinin vardiyasına "gelmedi" denmez.
        const ownDays = new Set(own.map((r) => dayIn(r.clockInAt, zone.get(r.branchId) ?? DEFAULT_TZ)).filter((d) => d >= hired));
        const firstOwn = [...ownDays].sort()[0] ?? '9999';
        const clocks = (day: string) => firstOwn <= day && nearDays(day).some((d) => ownDays.has(d));
        let unclocked = 0;
        const shown = (permission: string) => coversPerson(access, permission, c.wp);
        const came = { shifts: 0, late: 0, absent: 0 };
        for (const s of shiftsOf.get(id) ?? []) {
          const day = dayIn(s.startsAt, zone.get(s.branchId)!);
          if (day < hired) continue;
          const onLeave = away.some((l) => l.from <= day && l.to >= day);
          const { outcome } = evaluateShift(s, own, { graceMinutes: TEAM_GRACE_MINUTES, now, onLeave });
          if (outcome === 'ON_LEAVE' || outcome === 'PENDING') continue;
          if (outcome === 'ABSENT' && !(clocks(day) && usesClock(s.branchId, day))) {
            unclocked += 1;
            continue;
          }
          came.shifts += 1;
          if (outcome === 'LATE') came.late += 1;
          if (outcome === 'ABSENT') came.absent += 1;
        }
        const due = tasks.filter((x) => x.assigneeId === id && isoDay(x.dueAt!) >= hired);
        const count = (...kinds: string[]) => notes.filter((n) => n.membershipId === id && kinds.includes(n.kind) && isoDay(n.occurredOn) >= hired).length;
        return [
          id,
          {
            attendance: shown('ATTENDANCE_VIEW') && (came.shifts > 0 || !unclocked) ? came : null,
            tasks: shown('TASK_VIEW') ? { due: due.length, onTime: due.filter((x) => x.status === 'DONE' && x.completedAt && x.completedAt <= x.dueAt!).length } : null,
            warnings: count('WARNING', 'REPRIMAND'),
            commendations: count('COMMENDATION'),
            /** Ayrılıp sonra yeniden alınmış (yanlış girilen ayrılışın geri alınması değil): deneme süresi yeniden başlamayabilir, eski çalışması yıl hesabına eklenebilir. */
            rehired: rehired.some((r) => r.entityId === id && String((r.meta as { previousLeftOn?: string } | null)?.previousLeftOn ?? '') < hired),
          },
        ] as const;
      }),
    );
  }

  /** Deneme süresi bitmesine bir hafta kalan kişi için yöneticilere bir kez bildirim; işe giriş düzeltilirse yeni tarih için bir kez daha. */
  async notifyAccount(accountId: string, now = new Date()): Promise<number> {
    return this.db.run({ accountId }, async (tx) => {
      const branches = await activeBranches(tx);
      const today = dayIn(now, branches[0]?.timezone ?? 'Europe/Istanbul');
      const members = (await tx.membership.findMany({
        where: { status: 'ACTIVE', role: { isOwner: false }, hiredOn: { gte: dayDate(addDays(today, -63)), lte: dayDate(today) } },
        include: { ...PERSON_INCLUDE },
      })) as (PersonRow & { probationNotifiedFor: Date | null })[];
      const due = members.flatMap((m) => {
        const date = starterDate(isoDay(m.hiredOn!), today);
        return date?.kind === 'PROBATION' && date.daysLeft <= PROBATION_NOTICE_DAYS && !(m.probationNotifiedFor && isoDay(m.probationNotifiedFor) === date.day) ? [{ m, date }] : [];
      });
      if (!due.length) return 0;
      const accesses = await memberAccesses(tx, accountId);
      let sent = 0;
      for (const { m, date } of due) {
        sent += await this.notifications.notifyLocalized(tx, accountId, {
          kind: 'PERSONNEL_PROBATION_ENDING',
          title: (lang) =>
            date.daysLeft === 0
              ? t(lang, '{ad}: iki aylık deneme süresi bugün bitiyor', { ad: m.user.fullName })
              : t(lang, '{ad}: iki aylık deneme süresinin bitmesine {gun} gün kaldı', { ad: m.user.fullName, gun: date.daysLeft }),
          body: (lang) => t(lang, 'Son gün: {tarih}. Geldiği, geciktiği ve gelmediği günlere bakıp devam kararını verin.', { tarih: date.day.split('-').reverse().join('.') }),
          entityType: 'MEMBER',
          entityId: m.id,
          link: '/panel/kisiler',
          recipients: accesses.filter((a) => a.membershipId !== m.id && personRights(a, personCtx(a, m, branches)).recordsView).map((a) => a.membershipId),
        });
        // Ham yazım: `updated_at` değişmesin, açık düzenleme "kişi değişti" diye reddedilmesin.
        await tx.$executeRaw(Prisma.sql`UPDATE memberships SET probation_notified_for = ${date.day}::date WHERE id = ${m.id}::uuid`);
      }
      return sent;
    }, { timeoutMs: 30_000 });
  }

  /** Zamanlayıcı: açık hesapların hepsi. Bir hesaptaki hata diğerlerini durdurmaz. */
  async notifyDue(now = new Date()): Promise<number> {
    const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT probation_due_account_ids AS id FROM probation_due_account_ids()`));
    let sent = 0;
    for (const { id } of rows) {
      try {
        sent += await this.notifyAccount(id, now);
      } catch (e) {
        this.logger.error(`Deneme süresi bildirimi gönderilemedi (${id}): ${(e as Error).message}`);
      }
    }
    return sent;
  }
}
