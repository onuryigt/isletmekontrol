/**
 * Genel bakışın "Günün ekibi" bölümü: seçilen günün vardiyaları, her vardiyanın
 * giriş-çıkış durumu (gelmedi, geç kaldı, çalışıyor, molada, çıktı, izinli),
 * vardiyası olmadan giriş yapanlar ve günün görevleri.
 *
 * Günlük özetteki gibi tek bir izin istemez ve 403 vermez; her bölüm kendi
 * izniyle gelir, izni olmayan bölüm `null` döner:
 *  - Vardiyalar: SHIFT_VIEW (şube/işletme/hesap kapsamı; OWN kapsamı almaz).
 *  - Durum ve plansız girişler: ATTENDANCE_VIEW. Bu izin yoksa vardiyalar
 *    yalnızca plan olarak (PLANNED) gelir.
 *  - Görevler: TASK_VIEW. Biten görev kişiyi ve yazdığı açıklamayı taşır.
 *
 * Durumun hesabı geç kalma raporuyla aynıdır (reports/punctuality.ts): giriş,
 * vardiya başlangıcından en fazla 3 saat önce ile bitişi arasında aranır,
 * 5 dakikaya kadar gecikme sayılmaz.
 */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { dayStartIn } from '../reports/period';
import { cameToShift, evaluateShift, expectedSpan, recordsFrom, recordsUntil } from '../reports/punctuality';
import { dayIn, parseDay } from '../workforce/dates';
import { breakOverMinutes } from './attention';
import { awayFor } from '../workforce/leave-rules';

const DAY = 86_400_000;
const DEFAULT_TZ = 'Europe/Istanbul';
/** Geç kalma toleransı (dakika); geç kalma raporunun varsayılanıyla aynı. */
export const TEAM_GRACE_MINUTES = 5;
/** Görevlerde "gecikmiş" sayılan geçmiş: son bu kadar gün. */
const OVERDUE_DAYS = 7;
/** Karttaki en son biten görev sayısı; toplamı `done` verir. */
const COMPLETED_SHOWN = 20;

export type TeamShiftState =
  | 'PLANNED'
  | 'UPCOMING'
  | 'NOT_ARRIVED'
  | 'WORKING'
  | 'ON_BREAK'
  | 'DONE'
  | 'ABSENT'
  | 'ON_LEAVE';

export interface TeamQuery {
  day?: string;
  branchId?: string;
}

/** Süren mola; aşım tam dakikayladır (aşılmadıysa 0). */
export interface OpenBreak {
  startedAt: string;
  limitMinutes: number;
  over: boolean;
  overMinutes: number;
}

function openBreakOf(b: { startedAt: Date; limitMinutes: number } | undefined, now: Date): OpenBreak | null {
  if (!b) return null;
  const over = breakOverMinutes(b.startedAt, b.limitMinutes, now);
  return { startedAt: b.startedAt.toISOString(), limitMinutes: b.limitMinutes, over: over !== null, overMinutes: over ?? 0 };
}

interface TeamBranch {
  id: string;
  name: string;
  timezone: string;
}

/**
 * Vardiyanın bugünkü durumu (saf mantık). `records` kişinin vardiya
 * penceresindeki kayıtlarıdır; açık kayıtta açık mola varsa ON_BREAK.
 */
export function shiftState(
  shift: { startsAt: Date; endsAt: Date },
  outcome: 'ON_TIME' | 'LATE' | 'ABSENT' | 'ON_LEAVE' | 'PENDING',
  records: { clockOutAt: Date | null; openBreak: boolean }[],
  now: Date,
): TeamShiftState {
  if (outcome === 'ON_LEAVE') return 'ON_LEAVE';
  if (outcome === 'ABSENT') return 'ABSENT';
  if (outcome === 'PENDING') return shift.startsAt.getTime() > now.getTime() ? 'UPCOMING' : 'NOT_ARRIVED';
  const open = records.find((r) => r.clockOutAt === null);
  if (open) return open.openBreak ? 'ON_BREAK' : 'WORKING';
  return 'DONE';
}

@Injectable()
export class TeamService {
  constructor(private readonly db: PrismaService) {}

  /** İzin yönetici kapsamındaysa (OWN değil) görülebilen şubeler; değilse null. */
  private async branchesFor(tx: Tx, access: Access, permission: string, branchId?: string): Promise<TeamBranch[] | null> {
    const scope = access.scopeOf(permission);
    if (!scope || scope === 'OWN') return null;
    const where = access.branchWhere(permission);
    if (!where) return null;
    const rows = await tx.branch.findMany({
      where: { AND: [where, { archivedAt: null, business: { archivedAt: null } }, ...(branchId ? [{ id: branchId }] : [])] },
      select: { id: true, name: true, timezone: true, business: { select: { timezone: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((b) => ({ id: b.id, name: b.name, timezone: b.timezone ?? b.business.timezone ?? DEFAULT_TZ }));
  }

  async team(access: Access, q: TeamQuery, now = new Date()) {
    return this.db.run(access, async (tx) => {
      if (q.branchId) {
        const found = await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } });
        if (!found) throw new NotFoundException('Şube bulunamadı.');
      }
      const [shiftBranches, attBranches, taskBranches] = await Promise.all([
        this.branchesFor(tx, access, 'SHIFT_VIEW', q.branchId),
        this.branchesFor(tx, access, 'ATTENDANCE_VIEW', q.branchId),
        this.branchesFor(tx, access, 'TASK_VIEW', q.branchId),
      ]);
      const timeZone = (shiftBranches?.[0] ?? attBranches?.[0] ?? taskBranches?.[0])?.timezone ?? DEFAULT_TZ;
      const todayStr = dayIn(now, timeZone);
      const dayStr = q.day ?? todayStr;
      const dayDate = parseDay(dayStr);
      if (!dayDate) throw new BadRequestException('Tarih geçersiz (YYYY-AA-GG).');
      const isToday = dayStr === todayStr;

      // Her şube kendi saat dilimindeki günü kullanır.
      const windowOf = (b: TeamBranch) => ({ start: dayStartIn(dayDate, b.timezone), end: dayStartIn(new Date(dayDate.getTime() + DAY), b.timezone) });
      const span = (list: TeamBranch[]) => {
        const ws = list.map(windowOf);
        return { start: new Date(Math.min(...ws.map((w) => w.start.getTime()))), end: new Date(Math.max(...ws.map((w) => w.end.getTime()))) };
      };
      const inDay = (b: TeamBranch | undefined, at: Date) => {
        if (!b) return false;
        const w = windowOf(b);
        return at >= w.start && at < w.end;
      };

      // --- Vardiyalar ---------------------------------------------------------
      let shifts: Awaited<ReturnType<typeof loadShifts>> = [];
      async function loadShifts(list: TeamBranch[]) {
        if (!list.length) return [];
        const { start, end } = span(list);
        return tx.shift.findMany({
          where: { branchId: { in: list.map((b) => b.id) }, startsAt: { gte: start, lt: end } },
          select: {
            id: true,
            branchId: true,
            membershipId: true,
            startsAt: true,
            endsAt: true,
            note: true,
            membership: { select: { user: { select: { fullName: true } }, role: { select: { name: true } } } },
          },
          orderBy: [{ startsAt: 'asc' }, { endsAt: 'asc' }],
        });
      }
      if (shiftBranches) {
        const byId = new Map(shiftBranches.map((b) => [b.id, b]));
        // Aynı saatte başlayanlar ada göre: liste her açılışta aynı sırada dursun.
        shifts = (await loadShifts(shiftBranches))
          .filter((s) => inDay(byId.get(s.branchId), s.startsAt))
          .sort(
            (x, y) =>
              x.startsAt.getTime() - y.startsAt.getTime() ||
              x.endsAt.getTime() - y.endsAt.getTime() ||
              x.membership.user.fullName.localeCompare(y.membership.user.fullName, 'tr'),
          );
      }

      // --- Giriş-çıkış kayıtları ---------------------------------------------
      const attIds = new Set((attBranches ?? []).map((b) => b.id));
      let records: { id: string; membershipId: string; branchId: string; clockInAt: Date; clockOutAt: Date | null; clockOutMissing: boolean; openBreak: boolean; break: OpenBreak | null; personName: string; roleName: string }[] = [];
      if (attBranches?.length) {
        const { start, end } = span(attBranches);
        const rows = await tx.attendanceRecord.findMany({
          where: { branchId: { in: [...attIds] }, clockInAt: { gte: recordsFrom(start), lt: recordsUntil(end) } },
          select: {
            id: true,
            membershipId: true,
            branchId: true,
            clockInAt: true,
            clockOutAt: true,
            clockOutMissing: true,
            // Tek anahtarlı ilişki: büyük hacimde de güvenli.
            breaks: { where: { endedAt: null }, select: { startedAt: true, limitMinutes: true }, orderBy: { startedAt: 'desc' } },
            membership: { select: { user: { select: { fullName: true } }, role: { select: { name: true } } } },
          },
          orderBy: { clockInAt: 'asc' },
        });
        records = rows.map((r) => ({
          id: r.id,
          membershipId: r.membershipId,
          branchId: r.branchId,
          clockInAt: r.clockInAt,
          clockOutAt: r.clockOutAt,
          clockOutMissing: r.clockOutMissing,
          openBreak: r.breaks.length > 0,
          break: openBreakOf(r.breaks[0], now),
          personName: r.membership.user.fullName,
          roleName: r.membership.role.name,
        }));
      }

      // --- İzinler (yalnızca durum hesaplanacaksa) -----------------------------
      const memberIds = [...new Set(shifts.map((s) => s.membershipId))];
      const leaves =
        attBranches && memberIds.length
          ? await tx.leaveRequest.findMany({
              where: { membershipId: { in: memberIds }, status: 'APPROVED', startDate: { lte: new Date(dayDate.getTime() + DAY) }, endDate: { gte: dayDate } },
              select: { membershipId: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
            })
          : [];

      const branchName = new Map([...(shiftBranches ?? []), ...(attBranches ?? []), ...(taskBranches ?? [])].map((b) => [b.id, b.name]));
      const zoneOf = new Map([...(shiftBranches ?? []), ...(attBranches ?? [])].map((b) => [b.id, b.timezone]));
      const usedRecords = new Set<string>();
      const shiftRows = shifts.map((s) => {
        const base = {
          id: s.id,
          branchId: s.branchId,
          branchName: branchName.get(s.branchId) ?? '',
          membershipId: s.membershipId,
          personName: s.membership.user.fullName,
          roleName: s.membership.role.name,
          startsAt: s.startsAt.toISOString(),
          endsAt: s.endsAt.toISOString(),
          note: s.note,
        };
        if (!attBranches || !attIds.has(s.branchId)) {
          return { ...base, state: 'PLANNED' as TeamShiftState, lateMinutes: 0, earlyLeaveMinutes: 0, firstClockIn: null, lastClockOut: null, break: null };
        }
        const mine = records.filter((r) => cameToShift(s, r, now));
        mine.forEach((r) => usedRecords.add(r.id));
        const away = awayFor(leaves, s, zoneOf.get(s.branchId) ?? timeZone);
        const res = evaluateShift(s, mine, { graceMinutes: TEAM_GRACE_MINUTES, now, onLeave: away });
        // Vardiya başladı ama saatlik izni sürüyor: gelmesi beklenmez.
        const inHourlyLeave = res.outcome === 'PENDING' && s.startsAt <= now && (expectedSpan(s, away)?.startsAt ?? now) > now;
        const state = inHourlyLeave ? 'ON_LEAVE' : shiftState(s, res.outcome, mine, now);
        return {
          ...base,
          state,
          break: state === 'ON_BREAK' ? (mine.find((r) => r.clockOutAt === null && r.break)?.break ?? null) : null,
          lateMinutes: res.lateMinutes,
          earlyLeaveMinutes: res.earlyLeaveMinutes,
          firstClockIn: res.firstClockIn?.toISOString() ?? null,
          lastClockOut: res.lastClockOut?.toISOString() ?? null,
        };
      });

      // Vardiyası olmadan o gün giriş yapanlar (kişi başına bir satır).
      const attById = new Map((attBranches ?? []).map((b) => [b.id, b]));
      const unplannedBy = new Map<string, { membershipId: string; personName: string; roleName: string; branchId: string; branchName: string; firstClockIn: Date; lastClockOut: Date | null; open: boolean; onBreak: boolean; break: OpenBreak | null }>();
      for (const r of records) {
        if (usedRecords.has(r.id) || !inDay(attById.get(r.branchId), r.clockInAt)) continue;
        const cur = unplannedBy.get(r.membershipId);
        if (!cur) {
          unplannedBy.set(r.membershipId, {
            membershipId: r.membershipId,
            personName: r.personName,
            roleName: r.roleName,
            branchId: r.branchId,
            branchName: branchName.get(r.branchId) ?? '',
            firstClockIn: r.clockInAt,
            lastClockOut: r.clockOutAt,
            open: r.clockOutAt === null,
            onBreak: r.clockOutAt === null && r.openBreak,
            break: r.clockOutAt === null ? r.break : null,
          });
        } else {
          cur.open = cur.open || r.clockOutAt === null;
          cur.onBreak = cur.onBreak || (r.clockOutAt === null && r.openBreak);
          if (r.clockOutAt === null) cur.break = r.break ?? cur.break;
          if (r.clockOutAt && (!cur.lastClockOut || r.clockOutAt > cur.lastClockOut)) cur.lastClockOut = r.clockOutAt;
        }
      }
      const unplanned = attBranches
        ? [...unplannedBy.values()].map((u) => ({
            ...u,
            firstClockIn: u.firstClockIn.toISOString(),
            lastClockOut: u.open ? null : (u.lastClockOut?.toISOString() ?? null),
          }))
        : null;

      // --- Görevler -------------------------------------------------------------
      let tasks: null | {
        total: number;
        done: number;
        open: number;
        overdue: number;
        photoPending: number;
        branches: { branchId: string; branchName: string; total: number; done: number; overdue: number }[];
        next: { id: string; title: string; branchName: string; dueAt: string | null; assigneeName: string | null }[];
        completed: { id: string; title: string; branchName: string; completedAt: string | null; completedByName: string | null; note: string | null }[];
      } = null;
      if (taskBranches) {
        if (!taskBranches.length) {
          tasks = { total: 0, done: 0, open: 0, overdue: 0, photoPending: 0, branches: [], next: [], completed: [] };
        } else {
          const { start, end } = span(taskBranches);
          const ids = taskBranches.map((b) => b.id);
          const [dayTasks, overdueRows] = await Promise.all([
            tx.task.findMany({
              where: { branchId: { in: ids }, dueAt: { gte: start, lt: end } },
              select: {
                id: true,
                title: true,
                branchId: true,
                status: true,
                dueAt: true,
                photoRequired: true,
                submittedAt: true,
                completedAt: true,
                completedById: true,
                completionNote: true,
                assignee: { select: { user: { select: { fullName: true } } } },
              },
              orderBy: { dueAt: 'asc' },
            }),
            // Önceki günlerden kalan açık görevler (son bir hafta).
            tx.task.groupBy({
              by: ['branchId'],
              where: { branchId: { in: ids }, status: 'OPEN', submittedAt: null, dueAt: { gte: new Date(start.getTime() - OVERDUE_DAYS * DAY), lt: isToday ? now : end } },
              _count: { _all: true },
            }),
          ]);
          const byId = new Map(taskBranches.map((b) => [b.id, b]));
          const mine = dayTasks.filter((t) => t.dueAt && inDay(byId.get(t.branchId), t.dueAt));
          const overdueOf = new Map(overdueRows.map((r) => [r.branchId, r._count._all]));
          const per = taskBranches
            .map((b) => {
              const list = mine.filter((t) => t.branchId === b.id);
              return { branchId: b.id, branchName: b.name, total: list.length, done: list.filter((t) => t.status === 'DONE').length, overdue: overdueOf.get(b.id) ?? 0 };
            })
            .filter((b) => b.total > 0 || b.overdue > 0);
          const open = mine.filter((t) => t.status === 'OPEN');
          // Merkez onayı bekleyen görevde şubenin yapacağı iş kalmamıştır.
          const todo = open.filter((t) => !t.submittedAt);
          const completed = mine
            .filter((t) => t.status === 'DONE')
            .sort((x, y) => (y.completedAt?.getTime() ?? 0) - (x.completedAt?.getTime() ?? 0))
            .slice(0, COMPLETED_SHOWN);
          const doers = [...new Set(completed.flatMap((t) => (t.completedById ? [t.completedById] : [])))];
          const people = doers.length ? await tx.membership.findMany({ where: { userId: { in: doers } }, select: { userId: true, user: { select: { fullName: true } } } }) : [];
          const nameOf = new Map(people.map((m) => [m.userId, m.user.fullName]));
          tasks = {
            total: mine.length,
            done: mine.length - open.length,
            open: open.length,
            overdue: [...overdueOf.values()].reduce((a, b) => a + b, 0),
            photoPending: todo.filter((t) => t.photoRequired).length,
            branches: per,
            next: todo.slice(0, 5).map((t) => ({
              id: t.id,
              title: t.title,
              branchName: branchName.get(t.branchId) ?? '',
              dueAt: t.dueAt?.toISOString() ?? null,
              assigneeName: t.assignee?.user.fullName ?? null,
            })),
            completed: completed.map((t) => ({
              id: t.id,
              title: t.title,
              branchName: branchName.get(t.branchId) ?? '',
              completedAt: t.completedAt?.toISOString() ?? null,
              completedByName: (t.completedById && nameOf.get(t.completedById)) || null,
              note: t.completionNote,
            })),
          };
        }
      }

      const counts = shiftBranches
        ? {
            planned: shiftRows.length,
            working: shiftRows.filter((s) => s.state === 'WORKING' || s.state === 'ON_BREAK').length + (unplanned ?? []).filter((u) => u.lastClockOut === null).length,
            onBreak: shiftRows.filter((s) => s.state === 'ON_BREAK').length + (unplanned ?? []).filter((u) => u.onBreak).length,
            late: shiftRows.filter((s) => s.lateMinutes > 0).length,
            notArrived: shiftRows.filter((s) => s.state === 'NOT_ARRIVED').length,
            absent: shiftRows.filter((s) => s.state === 'ABSENT').length,
            onLeave: shiftRows.filter((s) => s.state === 'ON_LEAVE').length,
            unplanned: unplanned?.length ?? 0,
          }
        : null;

      return {
        day: dayStr,
        isToday,
        timeZone,
        asOf: now.toISOString(),
        graceMinutes: TEAM_GRACE_MINUTES,
        statusKnown: !!attBranches,
        shifts: shiftBranches ? shiftRows : null,
        unplanned,
        counts,
        tasks,
      };
    });
  }
}
