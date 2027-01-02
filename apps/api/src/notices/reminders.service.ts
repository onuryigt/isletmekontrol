/**
 * Zamanlanmış hatırlatmalar ve "bugün geç kalanlar" (42. aşama).
 *
 * `runDue(now)` zamanlayıcıdan (ya da testlerden, verilen saatle) çağrılır.
 * Her hesap için:
 *  - vardiya hatırlatmaları: akşamdan (ertesi günün vardiyası) ve
 *    başlamadan önce; "onaylanmamış vardiyalar için de hatırlat" kapalıysa
 *    yalnızca çalışanın onayladığı vardiyalar,
 *  - vardiya başladı ama giriş yok (çalışana ve yöneticiye), geç giriş
 *    (yöneticiye),
 *  - çıkışı unutma (önce çalışana, sonra yöneticiye),
 *  - görevin son zamanı yaklaşıyor / geçti (hedefteki kişilere) ve
 *    yöneticilere akşam görev özeti.
 *
 * Her bildirim `scheduled_notice_logs` tablosuna tekil anahtarla yazılır;
 * yazılamazsa (daha önce gitmişse) gönderilmez. Saatler şubenin saat
 * diliminde yorumlanır; telefona ve e-postaya gönderim kişinin ve şubenin
 * sessiz saatlerine uyar (zamanı geçecek hatırlatma bekletilmez, atlanır).
 */
import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses, membersCoveringPerson } from '../notifications/recipients';
import { REVIEW_LATE_HOURS, reviewableIn } from '../workforce/task-model';
import { targetMembers } from '../workforce/task-targets';
import { activeBranches, coversPerson, expandUnits, visibility, WorkBranch } from '../workforce/workplace';
import { cameToShift, expectedSpan, fullyAway, recordsFrom } from '../reports/punctuality';
import { COVER_SELECT, coverView } from '../workforce/shift-cover';
import { parseDay } from '../workforce/dates';
import { addDays, localClock, recordedClock } from '../common/clock';
import { allBranches, dayEnd, dayStart, FinBranch } from '../finance/finance-common';
import {
  CLOCKING_LOOKBACK_DAYS,
  digestDay,
  durationText,
  eveningTarget,
  expectedEnd,
  hmIn,
  LATE_STATUS_LABEL,
  LateStatus,
  lateStatus,
  leaveCoversShift,
  localDayOf,
  minutesSince,
  noShowAt,
  NO_SHOW_WINDOW_HOURS,
  NOTICE_KIND_CODES,
  NOTICE_KINDS,
  noticeKey,
  NoticeKind,
  remindable,
  reminderPolicyView,
  lastShiftForRecord,
  soonDue,
  startedFor,
  summarizeLate,
  taskDueSoon,
} from './reminders';
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { notifyLocalized } from './localized-notify';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';
import { awayFor } from '../workforce/leave-rules';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const DEFAULT_TZ = 'Europe/Istanbul';
/** Giriş yapmayana elle hatırlatma: aynı vardiya için en az bu kadar arayla. */
export const MANUAL_REMIND_COOLDOWN_MINUTES = 15;

interface Person {
  id: string;
  userId: string;
  roleId: string;
  name: string;
  all: boolean;
  branchIds: Set<string>;
}

interface LogEntry {
  kind: NoticeKind;
  key: string;
  membershipId?: string | null;
  branchId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  summary?: string | null;
}

export type RunResult = Record<NoticeKind, number>;

const emptyResult = (): RunResult => Object.fromEntries(NOTICE_KIND_CODES.map((k) => [k, 0])) as RunResult;

const shiftSpan = (s: { startsAt: Date; endsAt: Date }, tz: string) => `${hmIn(s.startsAt, tz)}–${hmIn(s.endsAt, tz)}`;

@Injectable()
export class RemindersService {
  private readonly logger = new Logger('Reminders');
  /** Saat (testlerde değiştirilir). */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Zamanlanmış iş
  // ---------------------------------------------------------------------------

  /** Zamanı gelen bütün hatırlatmaları gönderir. Dönen sayılar, günlüğe yeni yazılan hatırlatmalardır. */
  async runDue(now = this.now()): Promise<RunResult> {
    const accounts = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT scheduled_notice_account_ids AS id FROM scheduled_notice_account_ids(${now.toISOString()}::timestamp)`,
      ),
    );
    const total = emptyResult();
    for (const { id } of accounts) {
      try {
        const r = await this.runAccount(id, now);
        for (const k of NOTICE_KIND_CODES) total[k] += r[k];
      } catch (e) {
        this.logger.error(`Hatırlatmalar gönderilemedi (${id}): ${(e as Error).message}`);
      }
    }
    return total;
  }

  async runAccount(accountId: string, now = this.now()): Promise<RunResult> {
    const result = emptyResult();
    await this.db.run({ accountId }, async (tx) => {
      const ctx = await this.context(tx);
      await this.shiftReminders(tx, accountId, ctx, now, result);
      await this.noShows(tx, accountId, ctx, now, result);
      await this.clockOutReminders(tx, accountId, ctx, now, result);
      await this.taskReminders(tx, accountId, ctx, now, result);
      await this.taskDigests(tx, accountId, ctx, now, result);
    });
    return result;
  }

  private async context(tx: Tx) {
    const branches = await activeBranches(tx);
    const branchById = new Map(branches.map((b) => [b.id, b]));
    const saved = await tx.reminderPolicy.findMany();
    const policies = new Map(saved.map((p) => [p.businessId, reminderPolicyView(p)]));
    /** "Gelmeyen kişi" bildirimini elle açan işletmeler. */
    const noShowChosen = new Set(saved.filter((p) => p.noShowEnabled).map((p) => p.businessId));
    const policyOf = (businessId: string) => policies.get(businessId) ?? reminderPolicyView(null);
    const members = await tx.membership.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, userId: true, roleId: true, user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
    });
    const people = new Map<string, Person>(
      members.map((m) => {
        const wp = expandUnits(m.units, branches);
        return [m.id, { id: m.id, userId: m.userId, roleId: m.roleId, name: m.user.fullName, all: wp.all, branchIds: new Set(wp.branches.map((b) => b.id)) }];
      }),
    );
    return { branches, branchById, policyOf, noShowChosen, people };
  }

  /** Günlüğe yazılmamış anahtarlar. */
  private async fresh(tx: Tx, keys: string[]): Promise<Set<string>> {
    if (!keys.length) return new Set();
    const rows = await tx.scheduledNoticeLog.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } });
    const seen = new Set(rows.map((r) => r.dedupeKey));
    return new Set(keys.filter((k) => !seen.has(k)));
  }

  /**
   * Hatırlatmayı günlüğe yazar; yazabildiyse gönderir. Aynı anahtar daha
   * önce yazıldıysa (başka bir çalıştırma ya da sunucu göndermişse) 0 döner.
   */
  private async once(tx: Tx, accountId: string, now: Date, e: LogEntry, send: () => Promise<number>): Promise<boolean> {
    const created = await tx.scheduledNoticeLog.createMany({
      data: [
        {
          accountId,
          kind: e.kind,
          dedupeKey: e.key,
          membershipId: e.membershipId ?? null,
          branchId: e.branchId ?? null,
          entityType: e.entityType ?? null,
          entityId: e.entityId ?? null,
          summary: e.summary ?? null,
          createdAt: now,
        },
      ],
      skipDuplicates: true,
    });
    if (created.count === 0) return false;
    const recipients = await send();
    await tx.scheduledNoticeLog.updateMany({ where: { dedupeKey: e.key }, data: { recipients } });
    return true;
  }

  private async approvedLeaves(tx: Tx, membershipIds: string[], from: Date, to: Date) {
    if (!membershipIds.length) return [];
    return tx.leaveRequest.findMany({
      where: { membershipId: { in: membershipIds }, status: 'APPROVED', startDate: { lte: to }, endDate: { gte: from } },
      select: { membershipId: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
    });
  }

  private async shiftReminders(tx: Tx, accountId: string, ctx: Awaited<ReturnType<RemindersService['context']>>, now: Date, result: RunResult) {
    const shifts = await tx.shift.findMany({
      where: { startsAt: { lt: new Date(now.getTime() + 50 * HOUR) }, endsAt: { gt: new Date(now.getTime() - 14 * HOUR) } },
      select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true, createdAt: true, confirmedAt: true },
      orderBy: { startsAt: 'asc' },
    });
    const live = shifts.filter((s) => ctx.people.has(s.membershipId) && ctx.branchById.has(s.branchId));
    if (!live.length) return;
    const memberIds = [...new Set(live.map((s) => s.membershipId))];
    const records = await tx.attendanceRecord.findMany({
      where: { membershipId: { in: memberIds }, clockInAt: { gte: new Date(now.getTime() - 30 * HOUR) } },
      select: { membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true },
      orderBy: { clockInAt: 'asc' },
    });
    const leaves = await this.approvedLeaves(tx, memberIds, new Date(now.getTime() - 2 * DAY), new Date(now.getTime() + 3 * DAY));
    const tzOf = (branchId: string) => ctx.branchById.get(branchId)!.timezone;
    /** Saatlik izinden kalan, kişinin beklendiği aralık; hiç beklenmiyorsa null. */
    const due = new Map(live.map((s) => {
      const away = awayFor(leaves, s, tzOf(s.branchId));
      return [s.id, away === true ? null : expectedSpan(s, away)];
    }));
    const policyFor = (branchId: string) => ctx.policyOf(ctx.branchById.get(branchId)!.businessId);
    const firstIn = (s: { membershipId: string; startsAt: Date; endsAt: Date }) =>
      records.find((r) => cameToShift(s, r, now)) ?? null;

    // 1) Akşamdan: ertesi günün vardiyaları, kişi başına tek bildirim.
    const evening = new Map<string, { membershipId: string; day: string; shifts: typeof live }>();
    for (const s of live) {
      const p = policyFor(s.branchId);
      if (!p.shiftEveningEnabled || !remindable(s, p)) continue;
      const tz = tzOf(s.branchId);
      const target = eveningTarget(now, tz, p.shiftEveningMinute);
      if (!target || localDayOf(s.startsAt, tz) !== target.day) continue;
      if (s.startsAt <= now || s.createdAt > target.at) continue;
      if (!due.get(s.id)) continue;
      const key = noticeKey('SHIFT_EVENING', s.membershipId, target.day);
      const g = evening.get(key) ?? { membershipId: s.membershipId, day: target.day, shifts: [] };
      g.shifts.push(s);
      evening.set(key, g);
    }
    const eveningFresh = await this.fresh(tx, [...evening.keys()]);
    for (const [key, g] of evening) {
      if (!eveningFresh.has(key)) continue;
      const first = g.shifts[0];
      const text = g.shifts.map((s) => `${shiftSpan(s, tzOf(s.branchId))} · ${ctx.branchById.get(s.branchId)!.name}`).join(', ');
      const unconfirmed = g.shifts.some((s) => !s.confirmedAt);
      const ok = await this.once(
        tx,
        accountId,
        now,
        { kind: 'SHIFT_EVENING', key, membershipId: g.membershipId, branchId: first.branchId, entityType: 'SHIFT', entityId: first.id, summary: text },
        () =>
          notifyLocalized(this.notifications, tx, accountId, {
            kind: 'REMIND_SHIFT_TOMORROW',
            title: (l) => (g.shifts.length > 1 ? t(l, 'Yarın {sayi} vardiyanız var', { sayi: g.shifts.length }) : t(l, 'Yarın vardiyanız var')),
            body: unconfirmed ? (l) => t(l, '{vardiyalar}. Vardiyayı gördüğünüzü uygulamadan onaylayın.', { vardiyalar: text }) : text,
            link: '/m/vardiya',
            entityType: 'SHIFT',
            entityId: first.id,
            branchId: first.branchId,
            recipients: [g.membershipId],
            staleAt: first.startsAt,
          }),
      );
      if (ok) result.SHIFT_EVENING += 1;
    }

    // 2) Başlamadan önce.
    const soon = live.filter((s) => {
      const p = policyFor(s.branchId);
      return p.shiftBeforeEnabled && remindable(s, p) && due.get(s.id)?.startsAt.getTime() === s.startsAt.getTime() && soonDue(s, now, p.shiftBeforeMinutes) && !firstIn(s);
    });
    const soonFresh = await this.fresh(tx, soon.map((s) => noticeKey('SHIFT_SOON', s.id, s.startsAt)));
    for (const s of soon) {
      const key = noticeKey('SHIFT_SOON', s.id, s.startsAt);
      if (!soonFresh.has(key)) continue;
      const tz = tzOf(s.branchId);
      const left = Math.max(1, Math.ceil((s.startsAt.getTime() - now.getTime()) / MIN));
      const body = `${shiftSpan(s, tz)} · ${ctx.branchById.get(s.branchId)!.name}`;
      const ok = await this.once(tx, accountId, now, { kind: 'SHIFT_SOON', key, membershipId: s.membershipId, branchId: s.branchId, entityType: 'SHIFT', entityId: s.id, summary: body }, () =>
        notifyLocalized(this.notifications, tx, accountId, {
          kind: 'REMIND_SHIFT_SOON',
          title: (l) => t(l, 'Vardiyanız {sure} sonra başlıyor', { sure: durationText(left, l) }),
          body,
          link: '/m/giris-cikis',
          entityType: 'SHIFT',
          entityId: s.id,
          branchId: s.branchId,
          recipients: [s.membershipId],
          staleAt: s.startsAt,
        }),
      );
      if (ok) result.SHIFT_SOON += 1;
    }

    // 3) Vardiya başladı, giriş yok: çalışana ve onu kapsayan yöneticilere.
    const missing = live.filter((s) => {
      const p = policyFor(s.branchId);
      const span = due.get(s.id);
      return p.notStartedEnabled && !!span && startedFor(span, now, p.notStartedMinutes) && !firstIn(s);
    });
    const missingFresh = await this.fresh(tx, missing.map((s) => noticeKey('NOT_STARTED', s.id, s.startsAt)));
    for (const s of missing) {
      const key = noticeKey('NOT_STARTED', s.id, s.startsAt);
      if (!missingFresh.has(key)) continue;
      const tz = tzOf(s.branchId);
      const person = ctx.people.get(s.membershipId)!;
      const branchName = ctx.branchById.get(s.branchId)!.name;
      const late = minutesSince(due.get(s.id)!.startsAt, now);
      const ok = await this.once(
        tx,
        accountId,
        now,
        { kind: 'NOT_STARTED', key, membershipId: s.membershipId, branchId: s.branchId, entityType: 'SHIFT', entityId: s.id, summary: `${person.name} · ${branchName} · ${hmIn(s.startsAt, tz)} vardiyası, ${durationText(late)} geçti` },
        async () => {
          let n = await notifyLocalized(this.notifications, tx, accountId, {
            kind: 'REMIND_NOT_STARTED',
            title: (l) => t(l, 'Vardiyanız {sure} önce başladı', { sure: durationText(late, l) }),
            body: (l) =>
              t(l, '{vardiya} · {sube}. Giriş yapmadınız; işteyseniz şimdi giriş yapın, gelemiyorsanız yöneticinize haber verin.', { vardiya: shiftSpan(s, tz), sube: branchName }),
            link: '/m/giris-cikis',
            entityType: 'SHIFT',
            entityId: s.id,
            branchId: s.branchId,
            recipients: [s.membershipId],
            staleAt: s.endsAt,
          });
          n += await notifyLocalized(this.notifications, tx, accountId, {
            kind: 'ATTENDANCE_NOT_STARTED_TEAM',
            title: (l) => t(l, '{ad} henüz giriş yapmadı', { ad: person.name }),
            body: (l) => t(l, "{sube} · vardiya {saat}'de başladı, {sure} geçti.", { sube: branchName, saat: hmIn(s.startsAt, tz), sure: durationText(late, l) }),
            link: '/panel/gec-kalanlar',
            entityType: 'ATTENDANCE',
            entityId: s.id,
            branchId: s.branchId,
            recipients: await membersCoveringPerson(tx, accountId, 'ATTENDANCE_MANAGE', s.membershipId),
            exclude: s.membershipId,
            staleAt: s.endsAt,
          });
          return n;
        },
      );
      if (ok) result.NOT_STARTED += 1;
    }

    // 4) Geç giriş: eşiği aşan giriş yapıldığında yöneticilere (son 2 saatteki girişler).
    // Saatlik izni vardiyanın tamamını kaplayan kişi geç sayılmaz; tam gün izinliyken gelen için asıl saate bakılır.
    const lateBy = (s: (typeof live)[number], at: Date) => {
      const span = due.get(s.id) ?? (awayFor(leaves, s, tzOf(s.branchId)) === true ? s : null);
      return span ? (at.getTime() - span.startsAt.getTime()) / MIN : -1;
    };
    const lateIns = live
      .map((s) => ({ s, rec: firstIn(s) }))
      .filter(({ s, rec }) => {
        if (!rec) return false;
        const p = policyFor(s.branchId);
        const late = lateBy(s, rec.clockInAt);
        return p.lateArrivalEnabled && late >= p.lateArrivalMinutes && rec.clockInAt.getTime() >= now.getTime() - 2 * HOUR;
      });
    const lateFresh = await this.fresh(tx, lateIns.map(({ s }) => noticeKey('LATE_ARRIVAL', s.id, s.startsAt)));
    for (const { s, rec } of lateIns) {
      const key = noticeKey('LATE_ARRIVAL', s.id, s.startsAt);
      if (!lateFresh.has(key)) continue;
      const tz = tzOf(s.branchId);
      const person = ctx.people.get(s.membershipId)!;
      const branchName = ctx.branchById.get(s.branchId)!.name;
      const late = Math.round(lateBy(s, rec!.clockInAt));
      const ok = await this.once(
        tx,
        accountId,
        now,
        { kind: 'LATE_ARRIVAL', key, membershipId: s.membershipId, branchId: s.branchId, entityType: 'SHIFT', entityId: s.id, summary: `${person.name} · ${branchName} · ${durationText(late)} geç` },
        async () =>
          notifyLocalized(this.notifications, tx, accountId, {
            kind: 'ATTENDANCE_LATE_ARRIVAL_TEAM',
            title: (l) => t(l, '{ad} {sure} geç giriş yaptı', { ad: person.name, sure: durationText(late, l) }),
            body: (l) => t(l, '{sube} · vardiya {vardiya}, giriş {giris}.', { sube: branchName, vardiya: hmIn(s.startsAt, tz), giris: hmIn(rec!.clockInAt, tz) }),
            link: '/panel/gec-kalanlar',
            entityType: 'ATTENDANCE',
            entityId: s.id,
            branchId: s.branchId,
            recipients: await membersCoveringPerson(tx, accountId, 'ATTENDANCE_MANAGE', s.membershipId),
            exclude: s.membershipId,
          }),
      );
      if (ok) result.LATE_ARRIVAL += 1;
    }
  }

  /**
   * İş günü bitince vardiyasına hiç gelmeyenler: şubenin yöneticisine şube ve
   * gün başına tek bildirim. "Henüz giriş yapmadı" bildirimi vardiya sürerken
   * giderdi; bu, sonradan da gelmediğini söyler. Günlükte kişi başına satır
   * vardır; satırı yazamayan sunucu bildirmez. Mesai girişi kullanılmayan
   * şubede herkes gelmemiş görünür: elle açılmadıkça bildirim gitmez.
   */
  private async noShows(tx: Tx, accountId: string, ctx: Awaited<ReturnType<RemindersService['context']>>, now: Date, result: RunResult) {
    const rows = await tx.shift.findMany({
      where: { endsAt: { gt: new Date(now.getTime() - 2 * NO_SHOW_WINDOW_HOURS * HOUR), lte: now } },
      select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true, createdAt: true },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });
    const candidates = rows.filter((s) => s.createdAt < s.endsAt && ctx.people.has(s.membershipId) && ctx.branchById.has(s.branchId) && ctx.policyOf(ctx.branchById.get(s.branchId)!.businessId).noShowEnabled);
    if (!candidates.length) return;
    const sites = new Map((await allBranches(tx)).map((b) => [b.id, b]));
    const due = candidates.flatMap((s) => {
      const site = sites.get(s.branchId);
      if (!site) return [];
      const day = recordedClock(s.startsAt, site.tz, site.shift).day;
      const at = noShowAt(s.endsAt, dayEnd(site, day));
      return now >= at && now.getTime() - at.getTime() < NO_SHOW_WINDOW_HOURS * HOUR ? [{ s, day, key: noticeKey('NO_SHOW', s.id, s.startsAt) }] : [];
    });
    const fresh = await this.fresh(tx, due.map((d) => d.key));
    const unsent = due.filter((d) => fresh.has(d.key));
    const chosen = ({ s }: (typeof due)[number]) => ctx.noShowChosen.has(ctx.branchById.get(s.branchId)!.businessId);
    const clocking = await this.clockingBranchDays(tx, unsent.filter((d) => !chosen(d)).map((d) => ({ site: sites.get(d.s.branchId)!, day: d.day })));
    const open = unsent.filter((d) => chosen(d) || clocking.has(`${d.s.branchId}:${d.day}`));
    if (!open.length) return;
    const memberIds = [...new Set(open.map((d) => d.s.membershipId))];
    const first = Math.min(...open.map((d) => d.s.startsAt.getTime()));
    const records = await tx.attendanceRecord.findMany({
      where: { membershipId: { in: memberIds }, clockInAt: { gte: new Date(first - DAY), lt: now } },
      select: { membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true },
    });
    const leaves = await this.approvedLeaves(tx, memberIds, new Date(first - DAY), new Date(now.getTime() + DAY));
    const absent = open.filter(({ s }) => {
      const tz = ctx.branchById.get(s.branchId)!.timezone;
      const day = parseDay(localDayOf(s.startsAt, tz))!;
      return !records.some((r) => cameToShift(s, r, now)) && !leaves.some((l) => l.membershipId === s.membershipId && l.startDate <= day && l.endDate >= day && leaveCoversShift(l, s, tz));
    });
    if (!absent.length) return;
    const nameOf = ({ s }: (typeof absent)[number]) => `${ctx.people.get(s.membershipId)!.name} (${shiftSpan(s, ctx.branchById.get(s.branchId)!.timezone)})`;
    const created = await tx.scheduledNoticeLog.createManyAndReturn({
      data: absent.map((d) => ({
        accountId, kind: 'NO_SHOW', dedupeKey: d.key, membershipId: d.s.membershipId, branchId: d.s.branchId, entityType: 'SHIFT', entityId: d.s.id,
        summary: `${ctx.branchById.get(d.s.branchId)!.name} · ${nameOf(d)}`, createdAt: now,
      })),
      skipDuplicates: true,
      select: { dedupeKey: true },
    });
    const mine = new Set(created.map((r) => r.dedupeKey));
    const groups = new Map<string, typeof absent>();
    for (const d of absent) if (mine.has(d.key)) groups.set(`${d.s.branchId}:${d.day}`, [...(groups.get(`${d.s.branchId}:${d.day}`) ?? []), d]);
    if (!groups.size) return;
    const accesses = await memberAccesses(tx, accountId);
    for (const list of groups.values()) {
      const branch = ctx.branchById.get(list[0].s.branchId)!;
      const missing = new Set(list.map((d) => d.s.membershipId));
      const names = list.slice(0, 10).map(nameOf).join(', ') + (list.length > 10 ? ` +${list.length - 10}` : '');
      const recipients = await notifyLocalized(this.notifications, tx, accountId, {
        kind: 'ATTENDANCE_NO_SHOW_TEAM',
        title: (l) => t(l, 'Mesaiye gelmeyen: {n} kişi', { n: missing.size }),
        body: (l) => t(l, '{sube} · {gun}: {kisiler}.', { sube: branch.name, gun: list[0].day.split('-').reverse().join('.'), kisiler: names }),
        link: '/panel/gec-kalanlar',
        entityType: 'BRANCH',
        entityId: branch.id,
        branchId: branch.id,
        // Tek gelmeyen yöneticinin kendisiyse kendi yokluğu ona bildirilmez.
        recipients: accesses.filter((a) => a.coversBranch('ATTENDANCE_MANAGE', branch) && !(missing.size === 1 && missing.has(a.membershipId))).map((a) => a.membershipId),
      });
      await tx.scheduledNoticeLog.updateMany({ where: { dedupeKey: { in: list.map((d) => d.key) } }, data: { recipients } });
      result.NO_SHOW += list.length;
    }
  }

  /** Verilen iş günü dahil son 14 iş gününde mesai girişi olan şubeler ("şube:gün"). */
  private async clockingBranchDays(tx: Tx, asked: { site: FinBranch; day: string }[]): Promise<Set<string>> {
    // Aynı saatle çalışan şubeler tek sorguda sorulur.
    const ranges = new Map<string, { from: Date; to: Date; day: string; branchIds: Set<string> }>();
    for (const { site, day } of asked) {
      const from = dayStart(site, addDays(day, 1 - CLOCKING_LOOKBACK_DAYS));
      const to = dayEnd(site, day);
      const key = `${day}|${from.getTime()}|${to.getTime()}`;
      const range = ranges.get(key) ?? { from, to, day, branchIds: new Set<string>() };
      range.branchIds.add(site.id);
      ranges.set(key, range);
    }
    const found = new Set<string>();
    for (const { from, to, day, branchIds } of ranges.values()) {
      const rows = await tx.attendanceRecord.groupBy({ by: ['branchId'], where: { branchId: { in: [...branchIds] }, clockInAt: { gte: from, lt: to } } });
      for (const r of rows) found.add(`${r.branchId}:${day}`);
    }
    return found;
  }

  private async clockOutReminders(tx: Tx, accountId: string, ctx: Awaited<ReturnType<RemindersService['context']>>, now: Date, result: RunResult) {
    const open = await tx.attendanceRecord.findMany({
      where: { clockOutAt: null, clockOutMissing: false, clockInAt: { gte: new Date(now.getTime() - 36 * HOUR) } },
      select: { id: true, membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true },
    });
    const live = open.filter((r) => ctx.people.has(r.membershipId) && ctx.branchById.has(r.branchId));
    if (!live.length) return;
    const shifts = await tx.shift.findMany({
      where: { membershipId: { in: [...new Set(live.map((r) => r.membershipId))] }, startsAt: { gte: new Date(now.getTime() - 40 * HOUR) }, endsAt: { lte: new Date(now.getTime() + 24 * HOUR) } },
      select: { membershipId: true, startsAt: true, endsAt: true, coversShiftId: true },
    });
    const due: { r: (typeof live)[number]; end: Date; over: number; employee: boolean; team: boolean }[] = [];
    for (const r of live) {
      const p = ctx.policyOf(ctx.branchById.get(r.branchId)!.businessId);
      if (!p.clockOutEnabled) continue;
      const end = expectedEnd(r.clockInAt, lastShiftForRecord(shifts, r, now)?.endsAt ?? null);
      const over = minutesSince(end, now);
      if (over < p.clockOutMinutes) continue;
      due.push({ r, end, over, employee: true, team: over >= p.clockOutEscalateMinutes });
    }
    const keys = due.flatMap(({ r, team }) => [noticeKey('CLOCK_OUT', r.id), ...(team ? [noticeKey('CLOCK_OUT_TEAM', r.id)] : [])]);
    const fresh = await this.fresh(tx, keys);
    for (const { r, end, over, team } of due) {
      const tz = ctx.branchById.get(r.branchId)!.timezone;
      const person = ctx.people.get(r.membershipId)!;
      const branchName = ctx.branchById.get(r.branchId)!.name;
      const k1 = noticeKey('CLOCK_OUT', r.id);
      if (fresh.has(k1)) {
        const ok = await this.once(
          tx,
          accountId,
          now,
          { kind: 'CLOCK_OUT', key: k1, membershipId: r.membershipId, branchId: r.branchId, entityType: 'ATTENDANCE_RECORD', entityId: r.id, summary: `${person.name} · ${branchName} · giriş ${hmIn(r.clockInAt, tz)}` },
          () =>
            notifyLocalized(this.notifications, tx, accountId, {
              kind: 'REMIND_CLOCK_OUT',
              title: (l) => t(l, 'Çıkış yapmayı unuttunuz mu?'),
              body: (l) =>
                t(l, "{sube} · {giris}'de giriş yaptınız; vardiyanız {bitis}'de bitti. İşten çıktıysanız çıkışınızı yapın.", { sube: branchName, giris: hmIn(r.clockInAt, tz), bitis: hmIn(end, tz) }),
              link: '/m/giris-cikis',
              branchId: r.branchId,
              recipients: [r.membershipId],
            }),
        );
        if (ok) result.CLOCK_OUT += 1;
      }
      const k2 = noticeKey('CLOCK_OUT_TEAM', r.id);
      if (team && fresh.has(k2)) {
        const ok = await this.once(
          tx,
          accountId,
          now,
          { kind: 'CLOCK_OUT_TEAM', key: k2, membershipId: r.membershipId, branchId: r.branchId, entityType: 'ATTENDANCE_RECORD', entityId: r.id, summary: `${person.name} · ${branchName} · ${durationText(over)} açık` },
          async () =>
            notifyLocalized(this.notifications, tx, accountId, {
              kind: 'ATTENDANCE_CLOCKOUT_FORGOTTEN_TEAM',
              title: (l) => t(l, '{ad} çıkış yapmamış', { ad: person.name }),
              body: (l) =>
                t(l, '{sube} · {giris} girişi hâlâ açık, beklenen bitişin üzerinden {sure} geçti. Kaydı düzeltebilirsiniz.', { sube: branchName, giris: hmIn(r.clockInAt, tz), sure: durationText(over, l) }),
              link: '/panel/giris-cikis',
              branchId: r.branchId,
              recipients: await membersCoveringPerson(tx, accountId, 'ATTENDANCE_MANAGE', r.membershipId),
              exclude: r.membershipId,
            }),
        );
        if (ok) result.CLOCK_OUT_TEAM += 1;
      }
    }
  }

  private async taskReminders(tx: Tx, accountId: string, ctx: Awaited<ReturnType<RemindersService['context']>>, now: Date, result: RunResult) {
    const tasks = await tx.task.findMany({
      where: { status: 'OPEN', submittedAt: null, dueAt: { gte: new Date(now.getTime() - DAY), lte: new Date(now.getTime() + DAY) } },
      select: { id: true, title: true, branchId: true, dueAt: true, createdAt: true, assigneeId: true, targetKind: true, roleIds: true, urgent: true, lastRemindedAt: true, createdById: true },
    });
    const live = tasks.filter((t) => ctx.branchById.has(t.branchId));
    if (!live.length) return;
    const peopleAt = (branchId: string) => [...ctx.people.values()].filter((p) => p.branchIds.has(branchId)).map((p) => ({ id: p.id, userId: p.userId, roleId: p.roleId, roleName: '', fullName: p.name }));
    const recipientsOf = (t: (typeof live)[number]) =>
      targetMembers(peopleAt(t.branchId), { kind: t.targetKind, assigneeIds: t.assigneeId ? [t.assigneeId] : [], roleIds: t.roleIds }).filter((id) => ctx.people.has(id));

    const dueSoon = live.filter((t) => ctx.policyOf(ctx.branchById.get(t.branchId)!.businessId).taskDueEnabled && taskDueSoon({ dueAt: t.dueAt!, createdAt: t.createdAt }, now, ctx.policyOf(ctx.branchById.get(t.branchId)!.businessId).taskDueMinutes));
    const overdue = live.filter(
      (t) => ctx.policyOf(ctx.branchById.get(t.branchId)!.businessId).taskOverdueEnabled && t.dueAt! <= now && !(t.lastRemindedAt && t.lastRemindedAt >= t.dueAt!),
    );
    const fresh = await this.fresh(tx, [...dueSoon.map((t) => noticeKey('TASK_DUE', t.id, t.dueAt!)), ...overdue.map((t) => noticeKey('TASK_OVERDUE', t.id, t.dueAt!))]);
    for (const task of dueSoon) {
      const key = noticeKey('TASK_DUE', task.id, task.dueAt!);
      if (!fresh.has(key)) continue;
      const b = ctx.branchById.get(task.branchId)!;
      const ok = await this.once(tx, accountId, now, { kind: 'TASK_DUE', key, branchId: task.branchId, entityType: 'TASK', entityId: task.id, summary: `${task.title} · ${b.name}` }, () =>
        notifyLocalized(this.notifications, tx, accountId, {
          kind: 'REMIND_TASK_DUE',
          title: (l) => t(l, 'Son zamanı yaklaşıyor: {gorev}', { gorev: task.title }),
          body: (l) => t(l, '{sube} · son zaman {saat}', { sube: b.name, saat: hmIn(task.dueAt!, b.timezone) }),
          link: '/m/gorevler',
          entityType: 'TASK',
          entityId: task.id,
          branchId: task.branchId,
          recipients: recipientsOf(task),
          staleAt: task.dueAt,
        }),
      );
      if (ok) result.TASK_DUE += 1;
    }
    for (const task of overdue) {
      const key = noticeKey('TASK_OVERDUE', task.id, task.dueAt!);
      if (!fresh.has(key)) continue;
      const b = ctx.branchById.get(task.branchId)!;
      const ok = await this.once(tx, accountId, now, { kind: 'TASK_OVERDUE', key, branchId: task.branchId, entityType: 'TASK', entityId: task.id, summary: `${task.title} · ${b.name}` }, async () => {
        let n = await notifyLocalized(this.notifications, tx, accountId, {
          kind: 'REMIND_TASK_OVERDUE',
          title: (l) => t(l, 'Süresi geçti: {gorev}', { gorev: task.title }),
          body: (l) => t(l, '{sube} · son zaman {saat} idi. Tamamladıysanız işaretleyin.', { sube: b.name, saat: hmIn(task.dueAt!, b.timezone) }),
          link: '/m/gorevler',
          entityType: 'TASK',
          entityId: task.id,
          branchId: task.branchId,
          recipients: recipientsOf(task),
        });
        if (task.urgent) {
          const managers = (await memberAccesses(tx, accountId)).filter((a) => a.coversBranch('TASK_MANAGE', b)).map((a) => a.membershipId);
          n += await notifyLocalized(this.notifications, tx, accountId, {
            kind: 'TASK_OVERDUE_TEAM',
            title: (l) => t(l, 'Acil görev gecikti: {gorev}', { gorev: task.title }),
            body: (l) => t(l, '{sube} · son zaman {saat} idi ve henüz tamamlanmadı.', { sube: b.name, saat: hmIn(task.dueAt!, b.timezone) }),
            link: '/panel/gorevler',
            entityType: 'TASK',
            entityId: task.id,
            branchId: task.branchId,
            recipients: managers,
          });
        }
        await tx.task.update({ where: { id: task.id }, data: { lastRemindedAt: now } });
        return n;
      });
      if (ok) result.TASK_OVERDUE += 1;
    }
  }

  /** Akşam görev özeti: işletme başına, görevleri yöneten her kişiye bir kez. */
  private async taskDigests(tx: Tx, accountId: string, ctx: Awaited<ReturnType<RemindersService['context']>>, now: Date, result: RunResult) {
    const byBusiness = new Map<string, WorkBranch[]>();
    for (const b of ctx.branches) byBusiness.set(b.businessId, [...(byBusiness.get(b.businessId) ?? []), b]);
    let managers: Access[] | null = null;
    for (const [businessId, branches] of byBusiness) {
      const p = ctx.policyOf(businessId);
      if (!p.taskDigestEnabled) continue;
      const day = digestDay(now, branches[0].timezone, p.taskDigestMinute);
      if (!day) continue;
      managers ??= await memberAccesses(tx, accountId);
      const candidates = managers
        .map((a) => ({ a, covered: branches.filter((b) => a.coversBranch('TASK_MANAGE', b)) }))
        .filter((x) => x.covered.length > 0);
      if (!candidates.length) continue;
      const fresh = await this.fresh(tx, candidates.map(({ a }) => noticeKey('TASK_DIGEST', a.membershipId, businessId, day)));
      if (!fresh.size) continue;
      const branchIds = branches.map((b) => b.id);
      const [overdue, waiting, doneToday] = await Promise.all([
        tx.task.findMany({ where: { branchId: { in: branchIds }, status: 'OPEN', submittedAt: null, dueAt: { lt: now, gte: new Date(now.getTime() - 7 * DAY) } }, select: { branchId: true } }),
        tx.task.findMany({
          where: { branchId: { in: branchIds }, status: 'DONE', rating: null, ...reviewableIn({ lt: new Date(now.getTime() - REVIEW_LATE_HOURS * HOUR), gte: new Date(now.getTime() - 30 * DAY) }) },
          select: { branchId: true, completedById: true },
        }),
        tx.task.findMany({ where: { branchId: { in: branchIds }, status: 'DONE', completedAt: { gte: new Date(now.getTime() - DAY) } }, select: { branchId: true } }),
      ]);
      for (const { a, covered } of candidates) {
        const key = noticeKey('TASK_DIGEST', a.membershipId, businessId, day);
        if (!fresh.has(key)) continue;
        const ids = new Set(covered.map((b) => b.id));
        const o = overdue.filter((t) => ids.has(t.branchId)).length;
        const w = waiting.filter((t) => ids.has(t.branchId) && t.completedById !== a.userId).length;
        const d = doneToday.filter((t) => ids.has(t.branchId)).length;
        if (o === 0 && w === 0) continue;
        const digestParts = (l: Lang) =>
          [o ? t(l, '{sayi} geciken görev', { sayi: o }) : null, w ? t(l, '{sayi} görev değerlendirme bekliyor', { sayi: w }) : null].filter(Boolean).join(', ');
        const parts = digestParts('tr');
        const ok = await this.once(tx, accountId, now, { kind: 'TASK_DIGEST', key, membershipId: a.membershipId, summary: `${branches[0].businessName}: ${parts}` }, () =>
          notifyLocalized(this.notifications, tx, accountId, {
            kind: 'TASK_DIGEST',
            title: (l) => t(l, 'Görev özeti: {ozet}', { ozet: digestParts(l) }),
            body: (l) =>
              t(l, '{isletme} · son 24 saatte {sayi} görev tamamlandı. Geciken ve bekleyen görevler görevler sayfasında.', { isletme: branches[0].businessName, sayi: d }),
            link: '/panel/gorevler',
            recipients: [a.membershipId],
          }),
        );
        if (ok) result.TASK_DIGEST += 1;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Bugün geç kalanlar (canlı liste)
  // ---------------------------------------------------------------------------

  async lateList(access: Access, q: { day?: string; branchId?: string }, now = this.now()) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'ATTENDANCE_VIEW');
      if (vis.kind !== 'branches') throw new ForbiddenException('Bu ekranı görmek için ekibin mesai kayıtlarını görme yetkiniz olmalı.');
      const all = await activeBranches(tx);
      const branches = all.filter((b) => (vis.branchIds === 'ALL' || vis.branchIds.includes(b.id)) && (!q.branchId || b.id === q.branchId));
      if (q.branchId && !branches.length) throw new NotFoundException('Şube bulunamadı.');
      const tz0 = branches[0]?.timezone ?? DEFAULT_TZ;
      const today = localClock(now, tz0).day;
      const day = q.day ?? today;
      const dayDate = parseDay(day);
      if (!dayDate) throw new BadRequestException('Gün YYYY-AA-GG biçiminde olmalı.');
      if (day > today) throw new BadRequestException('İleri bir gün seçilemez.');
      const policies = new Map((await tx.reminderPolicy.findMany()).map((p) => [p.businessId, reminderPolicyView(p)]));
      const policyOf = (businessId: string) => policies.get(businessId) ?? reminderPolicyView(null);
      const branchById = new Map(branches.map((b) => [b.id, b]));
      const raw = branches.length
        ? await tx.shift.findMany({
            where: { branchId: { in: branches.map((b) => b.id) }, startsAt: { gte: new Date(dayDate.getTime() - DAY), lt: new Date(dayDate.getTime() + 2 * DAY) } },
            select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true, confirmedAt: true, membership: { select: { status: true, user: { select: { fullName: true } } } }, coveredBy: { select: COVER_SELECT } },
            orderBy: { startsAt: 'asc' },
          })
        : [];
      const shifts = raw.filter((s) => localDayOf(s.startsAt, branchById.get(s.branchId)!.timezone) === day);
      const memberIds = [...new Set(shifts.map((s) => s.membershipId))];
      const minStart = shifts.length ? Math.min(...shifts.map((s) => s.startsAt.getTime())) : 0;
      const maxEnd = shifts.length ? Math.max(...shifts.map((s) => s.endsAt.getTime())) : 0;
      const [records, leaves, notices] = memberIds.length
        ? await Promise.all([
            tx.attendanceRecord.findMany({
              where: { membershipId: { in: memberIds }, clockInAt: { gte: recordsFrom(new Date(minStart)), lt: new Date(maxEnd) } },
              select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true },
              orderBy: { clockInAt: 'asc' },
            }),
            this.approvedLeaves(tx, memberIds, dayDate, new Date(dayDate.getTime() + DAY)),
            tx.scheduledNoticeLog.findMany({
              where: { entityId: { in: shifts.map((s) => s.id) }, kind: { in: ['NOT_STARTED', 'NOT_STARTED_MANUAL', 'LATE_ARRIVAL'] } },
              select: { entityId: true, kind: true, createdAt: true },
              orderBy: { createdAt: 'desc' },
            }),
          ])
        : [[], [], []];
      const rows = shifts.map((s) => {
        const b = branchById.get(s.branchId)!;
        const tolerance = policyOf(b.businessId).lateToleranceMinutes;
        const rec = records.find((r) => cameToShift(s, r, now)) ?? null;
        const away = awayFor(leaves, s, b.timezone);
        const span = expectedSpan(s, away);
        const st = lateStatus({ ...(span ?? { startsAt: s.startsAt, endsAt: s.endsAt }), firstClockIn: span ? (rec?.clockInAt ?? null) : rec ? s.startsAt : null, onLeave: fullyAway(s, away) }, now, tolerance);
        const mine = notices.filter((n) => n.entityId === s.id);
        const manual = mine.find((n) => n.kind === 'NOT_STARTED_MANUAL');
        const cooldownLeft = manual ? Math.max(0, MANUAL_REMIND_COOLDOWN_MINUTES - minutesSince(manual.createdAt, now)) : 0;
        return {
          shiftId: s.id,
          membershipId: s.membershipId,
          personName: s.membership.user.fullName,
          active: s.membership.status === 'ACTIVE',
          branchId: s.branchId,
          branchName: b.name,
          businessId: b.businessId,
          timeZone: b.timezone,
          startsAt: s.startsAt,
          endsAt: s.endsAt,
          confirmed: s.confirmedAt !== null,
          status: st.status,
          statusLabel: labelText(LATE_STATUS_LABEL[st.status]),
          lateMinutes: st.lateMinutes,
          toleranceMinutes: tolerance,
          firstClockIn: rec?.clockInAt ?? null,
          clockInBranchName: rec && rec.branchId !== s.branchId ? (all.find((x) => x.id === rec.branchId)?.name ?? null) : null,
          lastClockOut: rec?.clockOutAt ?? null,
          /** Bu vardiya için giden son otomatik ya da elle bildirim. */
          lastNoticeAt: mine[0]?.createdAt ?? null,
          lastNoticeKind: mine[0]?.kind ?? null,
          canRemind: st.status === 'NOT_STARTED' && access.coversBranch('ATTENDANCE_MANAGE', b) && cooldownLeft === 0,
          remindWaitMinutes: cooldownLeft,
          /** Yerine yazılan kişi. */
          cover: coverView(s.coveredBy),
        };
      });
      const order: Record<LateStatus, number> = { NOT_STARTED: 0, LATE: 1, ABSENT: 2, UPCOMING: 3, ON_TIME: 4, ON_LEAVE: 5 };
      rows.sort((a, b) => order[a.status] - order[b.status] || b.lateMinutes - a.lateMinutes || a.startsAt.getTime() - b.startsAt.getTime());
      const perBranch = branches
        .map((b) => {
          const mine = rows.filter((r) => r.branchId === b.id);
          const s = summarizeLate(mine);
          return { branchId: b.id, branchName: b.name, businessName: b.businessName, scheduled: s.scheduled, late: s.late, notStarted: s.notStarted, absent: s.absent, onTimePercent: s.onTimePercent };
        })
        .filter((b) => b.scheduled > 0);
      return {
        day,
        today,
        isToday: day === today,
        generatedAt: now,
        branches: all.filter((b) => vis.branchIds === 'ALL' || vis.branchIds.includes(b.id)).map((b) => ({ id: b.id, name: b.name, businessName: b.businessName })),
        summary: summarizeLate(rows),
        perBranch,
        rows,
      };
    });
  }

  /** Giriş yapmamış çalışana yöneticinin elle hatırlatması (15 dakikada bir). */
  async remindNotStarted(access: Access, shiftId: string, now = this.now()) {
    return this.db.run(access, async (tx) => {
      const s = await tx.shift.findUnique({
        where: { id: shiftId },
        include: { branch: { include: { business: { select: { timezone: true } } } }, membership: { select: { status: true, user: { select: { fullName: true } } } } },
      });
      if (!s) throw new NotFoundException('Vardiya bulunamadı.');
      if (!access.coversBranch('ATTENDANCE_MANAGE', { id: s.branchId, businessId: s.branch.businessId })) throw new ForbiddenException('Bu şubede mesai kayıtlarını düzeltme yetkiniz yok.');
      if (s.membership.status !== 'ACTIVE') throw new BadRequestException('Kişi artık hesapta etkin değil.');
      if (now < s.startsAt || now >= s.endsAt) throw new BadRequestException('Hatırlatma yalnızca süren vardiyada giriş yapmamış kişiye gönderilir.');
      const records = await tx.attendanceRecord.findMany({ where: { membershipId: s.membershipId, clockInAt: { gte: recordsFrom(s.startsAt), lt: s.endsAt } }, select: { membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true } });
      if (records.some((r) => cameToShift(s, r, now))) throw new BadRequestException('Kişi bu vardiya için giriş yapmış.');
      const last = await tx.scheduledNoticeLog.findFirst({ where: { entityId: s.id, kind: 'NOT_STARTED_MANUAL' }, orderBy: { createdAt: 'desc' } });
      if (last && now.getTime() - last.createdAt.getTime() < MANUAL_REMIND_COOLDOWN_MINUTES * MIN) {
        const wait = MANUAL_REMIND_COOLDOWN_MINUTES - minutesSince(last.createdAt, now);
        throw new HttpException({ statusCode: 429, code: 'REMIND_TOO_SOON', message: tmsg('Bu kişiye az önce hatırlatma gönderildi. {dakika} dakika sonra yeniden gönderebilirsiniz.', { dakika: wait }) }, HttpStatus.TOO_MANY_REQUESTS);
      }
      const tz = s.branch.timezone ?? s.branch.business.timezone;
      const late = minutesSince(s.startsAt, now);
      const bucket = Math.floor(now.getTime() / (MANUAL_REMIND_COOLDOWN_MINUTES * MIN));
      let sent = 0;
      await this.once(
        tx,
        access.accountId,
        now,
        {
          kind: 'NOT_STARTED_MANUAL',
          key: noticeKey('NOT_STARTED_MANUAL', s.id, String(bucket)),
          membershipId: s.membershipId,
          branchId: s.branchId,
          entityType: 'SHIFT',
          entityId: s.id,
          summary: `${s.membership.user.fullName} · ${s.branch.name} · ${durationText(late)} geçti`,
        },
        async () => {
          sent = await notifyLocalized(this.notifications, tx, access.accountId, {
            kind: 'REMIND_NOT_STARTED',
            title: (l) => t(l, 'Vardiyanız {sure} önce başladı', { sure: durationText(late, l) }),
            body: (l) => t(l, '{vardiya} · {sube}. Yöneticiniz giriş yapmadığınızı hatırlatıyor.', { vardiya: shiftSpan(s, tz), sube: s.branch.name }),
            link: '/m/giris-cikis',
            entityType: 'SHIFT',
            entityId: s.id,
            branchId: s.branchId,
            recipients: [s.membershipId],
            exclude: access.membershipId,
            staleAt: s.endsAt,
          });
          return sent;
        },
      );
      await audit(tx, access, { action: 'attendance.late_reminded', entityType: 'SHIFT', entityId: s.id, meta: { membershipId: s.membershipId, lateMinutes: late } });
      return { sent, remindedAt: now };
    });
  }

  // ---------------------------------------------------------------------------
  // Otomatik bildirim günlüğü
  // ---------------------------------------------------------------------------

  async log(access: Access, q: { from?: string; to?: string; kind?: string; branchId?: string; q?: string; limit?: number }, now = this.now()) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'ANNOUNCEMENT_MANAGE');
      if (vis.kind !== 'branches') throw new ForbiddenException('Bildirim günlüğünü görme yetkiniz yok.');
      const to = q.to ? parseDay(q.to) : null;
      const from = q.from ? parseDay(q.from) : null;
      if ((q.to && !to) || (q.from && !from)) throw new BadRequestException('Tarih YYYY-AA-GG biçiminde olmalı.');
      const end = to ? new Date(to.getTime() + 2 * DAY) : new Date(now.getTime() + DAY);
      const start = from ? new Date(from.getTime() - DAY) : new Date(now.getTime() - 7 * DAY);
      if (end.getTime() - start.getTime() > 95 * DAY) throw new BadRequestException('Tarih aralığı en fazla 92 gün olabilir.');
      if (q.kind && !NOTICE_KIND_CODES.includes(q.kind as NoticeKind)) throw new BadRequestException('Bildirim türü geçersiz.');
      const branchCond: Prisma.ScheduledNoticeLogWhereInput =
        vis.branchIds === 'ALL' ? {} : { OR: [{ branchId: { in: vis.branchIds } }, { branchId: null, membershipId: access.membershipId }] };
      const rows = await tx.scheduledNoticeLog.findMany({
        where: {
          AND: [
            branchCond,
            { createdAt: { gte: start, lt: end } },
            q.kind ? { kind: q.kind } : {},
            q.branchId ? { branchId: q.branchId } : {},
            q.q ? trContains('summary', q.q) : {},
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(q.limit ?? 300, 1), 1000),
      });
      const tz = (await activeBranches(tx))[0]?.timezone ?? DEFAULT_TZ;
      const fromDay = from ? q.from! : localClock(start, tz).day;
      const toDay = to ? q.to! : localClock(now, tz).day;
      const filtered = rows.filter((r) => {
        const d = localClock(r.createdAt, tz).day;
        return d >= fromDay && d <= toDay;
      });
      const branchNames = new Map((await tx.branch.findMany({ select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      const byKind = NOTICE_KIND_CODES.map((k) => ({ kind: k, label: NOTICE_KINDS[k], count: filtered.filter((r) => r.kind === k).length })).filter((x) => x.count > 0);
      return {
        from: fromDay,
        to: toDay,
        kinds: NOTICE_KIND_CODES.map((k) => ({ code: k, label: NOTICE_KINDS[k] })),
        total: filtered.length,
        reached: filtered.reduce((a, r) => a + r.recipients, 0),
        byKind,
        items: filtered.map((r) => ({
          id: r.id,
          kind: r.kind,
          kindLabel: NOTICE_KINDS[r.kind as NoticeKind] ?? r.kind,
          summary: r.summary,
          recipients: r.recipients,
          branchId: r.branchId,
          branchName: r.branchId ? (branchNames.get(r.branchId) ?? null) : null,
          entityType: r.entityType,
          entityId: r.entityId,
          membershipId: r.membershipId,
          createdAt: r.createdAt,
        })),
      };
    });
  }

  /** Bir kişinin hatırlatmaları kişi kartında (yalnızca kişiyi kapsayan yönetici). */
  async personLog(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const units = await tx.membershipUnit.findMany({ where: { membershipId }, select: { businessId: true, branchId: true } });
      const wp = expandUnits(units, await activeBranches(tx));
      if (!coversPerson(access, 'ATTENDANCE_VIEW', wp) || access.scopeOf('ATTENDANCE_VIEW') === 'OWN') throw new ForbiddenException('Bu kişinin kayıtlarını görme yetkiniz yok.');
      const rows = await tx.scheduledNoticeLog.findMany({ where: { membershipId, kind: { not: 'TASK_DIGEST' } }, orderBy: { createdAt: 'desc' }, take: 100 });
      return rows.map((r) => ({ id: r.id, kind: r.kind, kindLabel: NOTICE_KINDS[r.kind as NoticeKind] ?? r.kind, summary: r.summary, createdAt: r.createdAt }));
    });
  }
}
