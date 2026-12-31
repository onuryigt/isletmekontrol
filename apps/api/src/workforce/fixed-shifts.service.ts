import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { t } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { formatShiftRange } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { addDays, formatClock } from './availability';
import { dayIn, parseDay } from './dates';
import { DueOccurrence, dueOccurrences, fixedShiftsOverlap, FixedShiftTimes, generatedWeeks, sameHours, occurrenceIn } from './fixed-shift';
import { CreateFixedShiftDto, FixedShiftQueryDto, UpdateFixedShiftDto } from './fixed-shifts.dto';
import { loadShiftIssues } from './shift-issues';
import { normalizeSlots, SlotError, slotMinutes } from './shift-template';
import { protectedReason } from './shift-templates.service';
import { readChecklist } from './task-model';
import { assertCoversBranch, branchFilter, branchTimeZone, loadActiveMember, loadBranch, loadShiftMember, visibility, workplacesOf, worksAt } from './workplace';

/** Bir kişide en fazla bu kadar satır (yedi gün, günde birkaç iş). */
const MAX_ROWS_PER_PERSON = 50;
/** Bir kişinin iki haftası onlarca denetim yapar; varsayılan 5 saniye dar kalabilir. */
const PERSON_TIMEOUT = { timeoutMs: 20_000 };

const INCLUDE = {
  branch: { select: { id: true, name: true, businessId: true, timezone: true, archivedAt: true, business: { select: { timezone: true, archivedAt: true } } } },
  membership: { select: { id: true, status: true, shiftEnabled: true, user: { select: { fullName: true } } } },
} as const;

type RuleRow = Prisma.FixedShiftGetPayload<{ include: typeof INCLUDE }>;
type Counts = { shifts: number; tasks: number };
/** Denemenin sonucu: işlem geri alınsın diye fırlatılır. */
class Tried<T> {
  constructor(readonly result: T) {}
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const zoneOf = (r: RuleRow) => branchTimeZone(r.branch);
const byWeekday = [{ weekday: 'asc' as const }, { startMinute: 'asc' as const }, { createdAt: 'asc' as const }];

function readTimes(weekday: number, start: string, end: string) {
  try {
    const [s] = normalizeSlots([{ weekday, start, end }]);
    return { startMinute: s.startMinute, endMinute: s.endMinute };
  } catch (e) {
    if (e instanceof SlotError) throw new BadRequestException(e.message);
    throw e;
  }
}

function readDate(value: string): Date {
  const d = parseDay(value);
  if (!d) throw new BadRequestException('Tarih geçersiz.');
  return d;
}

/**
 * Sabit haftalık mesai. Kişinin her satırı için bu ve sonraki haftaya bir kez
 * vardiya (ve istenirse görev) oluşturulur. Oluşan vardiya sıradan vardiyadır:
 * yönetici değiştirir ya da siler ve o hafta yeniden oluşmaz. İzinli, haftalık
 * izin gününde ya da başka vardiyası olan kişiye yazılmaz.
 *
 * Kişinin satırlarını değiştiren ve üreten her işlem önce üyelik satırını
 * kilitler: iki sunucu ya da çift tıklama aynı haftayı iki kez üretemez.
 */
@Injectable()
export class FixedShiftsService {
  private readonly logger = new Logger('FixedShifts');

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // --- Okuma ------------------------------------------------------------------

  private canManage(access: Access, r: Pick<RuleRow, 'branch' | 'taskTitle'>) {
    return access.coversBranch('SHIFT_MANAGE', r.branch) && (!r.taskTitle || access.coversBranch('TASK_MANAGE', r.branch));
  }

  /** Görevin adını ve açıklamasını görev listesinde o görevi görebilen görür. */
  private seesTask(access: Access, r: Pick<RuleRow, 'branch' | 'membershipId'>) {
    return access.coversBranch('TASK_VIEW', r.branch) || access.coversBranch('TASK_MANAGE', r.branch) || (r.membershipId === access.membershipId && access.has('TASK_VIEW'));
  }

  private async view(tx: Tx, access: Access, rules: RuleRow[], now: Date) {
    const oldest = rules.length ? rules.map((r) => generatedWeeks(now, zoneOf(r))[0]).sort()[0] : null;
    const results = oldest
      ? await tx.fixedShiftWeek.findMany({ where: { fixedShiftId: { in: rules.map((r) => r.id) }, weekStart: { gte: parseDay(oldest)! } }, orderBy: { weekStart: 'asc' } })
      : [];
    const shiftIds = results.map((r) => r.shiftId).filter((x): x is string => !!x);
    const taskIds = results.map((r) => r.taskId).filter((x): x is string => !!x);
    const [shifts, tasks] = await Promise.all([
      shiftIds.length ? tx.shift.findMany({ where: { id: { in: shiftIds } }, select: { id: true } }) : [],
      taskIds.length ? tx.task.findMany({ where: { id: { in: taskIds } }, select: { id: true } }) : [],
    ]);
    const alive = new Set([...shifts, ...tasks].map((x) => x.id));
    const kept = (id: string | null) => (id && alive.has(id) ? id : null);
    return rules.map((r) => ({
      id: r.id,
      branchId: r.branchId,
      branchName: r.branch.name,
      membershipId: r.membershipId,
      personName: r.membership.user.fullName,
      /** false: kişi etkin değil ya da mesaisi kapalı; vardiya oluşmaz. */
      personActive: r.membership.status === 'ACTIVE' && (r.membership.shiftEnabled || !r.createsShift),
      weekday: r.weekday,
      start: formatClock(r.startMinute),
      end: formatClock(r.endMinute),
      overnight: r.endMinute <= r.startMinute,
      minutes: slotMinutes(r),
      createsShift: r.createsShift,
      note: r.note,
      stationId: r.stationId,
      ...(this.seesTask(access, r) ? { taskTitle: r.taskTitle, taskDescription: r.taskDescription } : { taskTitle: null, taskDescription: null }),
      startsOn: day(r.startsOn),
      endsOn: day(r.endsOn),
      paused: !!r.pausedAt,
      canManage: this.canManage(access, r),
      updatedAt: r.updatedAt,
      /** Bu hafta ve sonrası için yazılmış sonuçlar; satırı olmayan hafta henüz oluşmamıştır. */
      weeks: results
        .filter((w) => w.fixedShiftId === r.id)
        .map((w) => ({
          weekStart: day(w.weekStart),
          status: w.outcome === 'SKIPPED' ? 'SKIPPED' : kept(w.shiftId) || kept(w.taskId) ? 'CREATED' : 'REMOVED',
          reasons: w.reasons,
          startsAt: w.startsAt,
          endsAt: w.endsAt,
          shiftId: kept(w.shiftId),
          taskId: this.seesTask(access, r) ? kept(w.taskId) : null,
        })),
    }));
  }

  /** Yönetici kapsadığı şubelerin, kişi kendi satırlarını görür. */
  async list(access: Access, q: FixedShiftQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'SHIFT_VIEW');
      if (vis.kind === 'none') return { items: [] };
      const own = { membershipId: access.membershipId };
      const rules = await tx.fixedShift.findMany({
        where: {
          AND: [
            vis.kind === 'own' ? own : vis.branchIds === 'ALL' ? {} : { OR: [branchFilter(vis)!, own] },
            q.branchId ? { branchId: q.branchId } : {},
            q.membershipId ? { membershipId: q.membershipId } : {},
          ],
        },
        include: INCLUDE,
        orderBy: [{ membershipId: 'asc' }, ...byWeekday],
        take: 5000,
      });
      return { items: await this.view(tx, access, rules, now) };
    });
  }

  // --- Yazma ------------------------------------------------------------------

  private async one(tx: Tx, access: Access, id: string): Promise<RuleRow> {
    const found = await tx.fixedShift.findUnique({ where: { id }, include: INCLUDE });
    if (!found || !access.coversBranch('SHIFT_MANAGE', found.branch)) throw new NotFoundException('Sabit mesai bulunamadı.');
    await lockRow(tx, 'memberships', found.membershipId);
    // Kilit beklenirken başka istek satırı değiştirmiş ya da silmiş olabilir.
    const r = await tx.fixedShift.findUnique({ where: { id }, include: INCLUDE });
    if (!r) throw new NotFoundException('Sabit mesai bulunamadı.');
    return r;
  }

  private assertTaskRight(access: Access, branch: RuleRow['branch'] | { id: string; businessId: string }, ...titles: (string | null)[]) {
    if (titles.some((x) => !!x) && !access.coversBranch('TASK_MANAGE', branch)) {
      throw new ForbiddenException('Görev açan sabit mesai için bu şubeye görev verme yetkiniz de olmalı.');
    }
  }

  private async assertStation(tx: Tx, businessId: string, stationId: string | null | undefined) {
    if (!stationId) return;
    const s = await tx.station.findUnique({ where: { id: stationId } });
    if (!s || s.archivedAt || s.businessId !== businessId) throw new BadRequestException('İstasyon bu işletmede bulunamadı.');
  }

  private assertNoClash(
    row: FixedShiftTimes & { id?: string; branchId: string; createsShift: boolean; taskTitle: string | null },
    others: (FixedShiftTimes & { id?: string; branchId: string; createsShift: boolean; taskTitle: string | null; pausedAt?: Date | null })[],
    person: string,
  ) {
    const clash = others.some(
      (o) =>
        (!o.id || o.id !== row.id) &&
        !o.pausedAt &&
        ((row.createsShift && o.createsShift && fixedShiftsOverlap(row, o)) || (!!row.taskTitle && row.taskTitle === o.taskTitle && row.branchId === o.branchId && sameHours(row, o))),
    );
    if (clash) {
      throw new ConflictException({ statusCode: 409, code: 'FIXED_SHIFT_OVERLAP', message: tmsg('{ad} için bu gün ve saatlerde başka bir sabit mesai var.', { ad: person }) });
    }
  }

  async create(access: Access, dto: CreateFixedShiftDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
      const createsShift = dto.createsShift !== false;
      const taskTitle = dto.taskTitle || null;
      if (!createsShift && !taskTitle) throw new BadRequestException('Sabit mesai vardiya ya da görev oluşturmalı: vardiyayı açın ya da görev adı yazın.');
      this.assertTaskRight(access, branch, taskTitle);
      const member = createsShift ? await loadShiftMember(tx, dto.membershipId) : await loadActiveMember(tx, dto.membershipId);
      if (!worksAt(await workplacesOf(tx, member.id), branch.id)) throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
      await this.assertStation(tx, branch.businessId, dto.stationId);
      const today = parseDay(dayIn(now, branchTimeZone(branch)))!;
      const startsOn = dto.startsOn ? readDate(dto.startsOn) : today;
      const endsOn = dto.endsOn ? readDate(dto.endsOn) : null;
      if (startsOn < today) throw new BadRequestException('Başlangıç günü geçmişte olamaz.');
      if (endsOn && endsOn < startsOn) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');

      await lockRow(tx, 'memberships', member.id);
      const existing = await tx.fixedShift.findMany({ where: { membershipId: member.id } });
      const weekdays = [...new Set(dto.weekdays)].sort((a, b) => a - b);
      if (existing.length + weekdays.length > MAX_ROWS_PER_PERSON) throw new BadRequestException(tmsg('Bir kişiye en fazla {adet} sabit mesai satırı yazılabilir.', { adet: MAX_ROWS_PER_PERSON }));
      const rows = weekdays.map((weekday) => ({
        accountId: access.accountId,
        branchId: branch.id,
        membershipId: member.id,
        weekday,
        ...readTimes(weekday, dto.start, dto.end),
        createsShift,
        note: dto.note || null,
        stationId: dto.stationId ?? null,
        taskTitle,
        taskDescription: taskTitle ? dto.taskDescription || null : null,
        startsOn,
        endsOn,
        createdById: access.userId,
      }));
      rows.forEach((row, i) => this.assertNoClash(row, [...existing, ...rows.slice(0, i)], member.user.fullName));
      const created = await tx.fixedShift.createManyAndReturn({ data: rows, select: { id: true } });
      await audit(tx, access, {
        action: 'fixed_shift.created',
        entityType: 'FixedShift',
        entityId: created[0].id,
        meta: { person: member.user.fullName, branch: branch.name, weekdays, start: dto.start, end: dto.end, ...(taskTitle ? { task: taskTitle } : {}) },
      });
      const generated = await this.generatePerson(tx, access.accountId, member.id, now, access.membershipId);
      const saved = await tx.fixedShift.findMany({ where: { id: { in: created.map((c) => c.id) } }, include: INCLUDE, orderBy: byWeekday });
      return { items: await this.view(tx, access, saved, now), created: generated };
    }, PERSON_TIMEOUT);
  }

  /**
   * Değişikliğin sonucunu yazmadan söyler: kaç vardiya kalkar, hangileri yeni saatle yazılamaz. Aynı işlem
   * baştan sona çalıştırılıp geri alınır; bildirim ve iz de kaydedilmez.
   */
  async preview(access: Access, id: string, dto: UpdateFixedShiftDto, now = new Date()) {
    try {
      await this.update(access, id, dto, now, true);
    } catch (e) {
      if (e instanceof Tried) {
        const { created, removed, kept, lost } = e.result as { created: Counts; removed: number; kept: number; lost: { startsAt: Date; reasons: string[] }[] };
        return { created, removed, kept, lost };
      }
      throw e;
    }
    throw new Error('Deneme sonuç vermedi.');
  }

  async update(access: Access, id: string, dto: UpdateFixedShiftDto, now = new Date(), dry = false) {
    return this.db.run(access, async (tx) => {
      const r = await this.one(tx, access, id);
      if ((dto.expectedWeekday && dto.expectedWeekday !== r.weekday) || (dto.expectedStart && dto.expectedStart !== formatClock(r.startMinute)) || (dto.expectedEnd && dto.expectedEnd !== formatClock(r.endMinute))) {
        throw new ConflictException({ statusCode: 409, code: 'FIXED_SHIFT_CHANGED', message: tmsg('Bu sabit mesainin saatleri bu arada değişmiş. Güncel saatlere bakıp yeniden deneyin.') });
      }
      const taskTitle = dto.taskTitle === undefined ? r.taskTitle : dto.taskTitle || null;
      this.assertTaskRight(access, r.branch, r.taskTitle, taskTitle);
      const createsShift = dto.createsShift ?? r.createsShift;
      if (!createsShift && !taskTitle) throw new BadRequestException('Sabit mesai vardiya ya da görev oluşturmalı: vardiyayı açın ya da görev adı yazın.');
      if (dto.stationId) await this.assertStation(tx, r.branch.businessId, dto.stationId);
      const weekday = dto.weekday ?? r.weekday;
      const times = readTimes(weekday, dto.start ?? formatClock(r.startMinute), dto.end ?? formatClock(r.endMinute));
      const startsOn = dto.startsOn ? readDate(dto.startsOn) : r.startsOn;
      const endsOn = dto.endsOn === undefined ? r.endsOn : dto.endsOn ? readDate(dto.endsOn) : null;
      if (startsOn.getTime() !== r.startsOn.getTime() && startsOn < parseDay(dayIn(now, zoneOf(r)))!) throw new BadRequestException('Başlangıç günü geçmişte olamaz.');
      if (endsOn && endsOn < startsOn) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');
      const next = {
        weekday,
        ...times,
        createsShift,
        note: dto.note === undefined ? r.note : dto.note || null,
        stationId: dto.stationId === undefined ? r.stationId : dto.stationId,
        taskTitle,
        taskDescription: !taskTitle ? null : dto.taskDescription === undefined ? r.taskDescription : dto.taskDescription || null,
        startsOn,
        endsOn,
        pausedAt: typeof dto.paused !== 'boolean' ? r.pausedAt : dto.paused ? (r.pausedAt ?? now) : null,
      };
      if (!next.pausedAt) {
        const others = await tx.fixedShift.findMany({ where: { membershipId: r.membershipId, id: { not: id } } });
        this.assertNoClash({ ...next, id, branchId: r.branchId }, others, r.membership.user.fullName);
      }
      await tx.fixedShift.update({ where: { id }, data: next });
      const { gone, ...cleared } = dto.applyToUpcoming ? await this.clearUpcoming(tx, access, r, now) : { removed: 0, kept: 0, gone: [] };
      await audit(tx, access, {
        action: 'fixed_shift.updated',
        entityType: 'FixedShift',
        entityId: id,
        meta: { person: r.membership.user.fullName, branch: r.branch.name, weekday, start: formatClock(next.startMinute), end: formatClock(next.endMinute), paused: !!next.pausedAt, ...cleared },
      });
      const generated = await this.generatePerson(tx, access.accountId, r.membershipId, now, access.membershipId);
      const [item] = await this.view(tx, access, [await tx.fixedShift.findUniqueOrThrow({ where: { id }, include: INCLUDE })], now);
      // Kaldırılan ama yeni saatle yazılamayan vardiya sessizce kaybolmaz.
      const written = gone.length && !next.pausedAt && next.createsShift ? await tx.fixedShiftWeek.findMany({ where: { fixedShiftId: id, weekStart: { in: gone.map((w) => w.weekStart) } } }) : null;
      const lost = !written ? [] : gone.flatMap((w) => {
        const fresh = written.find((x) => x.weekStart.getTime() === w.weekStart.getTime());
        // Programın yeni ilk ve son gününün dışında kalan, bilerek kaldırılmıştır.
        if (fresh?.shiftId || !occurrenceIn(next, w.weekStart.toISOString().slice(0, 10), zoneOf(r))) return [];
        return [{ startsAt: w.startsAt, reasons: fresh?.reasons ?? [] }];
      });
      const result = { item, created: generated, ...cleared, lost };
      if (dry) throw new Tried(result);
      return result;
    }, PERSON_TIMEOUT);
  }

  async remove(access: Access, id: string, removeUpcoming: boolean, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const r = await this.one(tx, access, id);
      this.assertTaskRight(access, r.branch, r.taskTitle);
      const { removed, kept } = removeUpcoming ? await this.clearUpcoming(tx, access, r, now) : { removed: 0, kept: 0 };
      const cleared = { removed, kept };
      await tx.fixedShift.delete({ where: { id } });
      await audit(tx, access, {
        action: 'fixed_shift.deleted',
        entityType: 'FixedShift',
        entityId: id,
        meta: { person: r.membership.user.fullName, branch: r.branch.name, weekday: r.weekday, start: formatClock(r.startMinute), end: formatClock(r.endMinute), ...cleared },
      });
      return { deleted: true, ...cleared };
    }, PERSON_TIMEOUT);
  }

  /**
   * Satırın oluşmuş ama başlamamış haftalarını geri alır. Elle değiştirilmiş,
   * silinmiş, talebe konu olmuş ya da başlatılmış kayda ve o haftanın sonucuna
   * dokunulmaz. Vardiya ve görev birlikte kalır ya da birlikte gider.
   */
  private async clearUpcoming(tx: Tx, access: Access, r: RuleRow, now: Date) {
    const weeks = await tx.fixedShiftWeek.findMany({ where: { fixedShiftId: r.id, startsAt: { gt: now } } });
    const shiftIds = weeks.map((w) => w.shiftId).filter((x): x is string => !!x);
    const taskIds = weeks.map((w) => w.taskId).filter((x): x is string => !!x);
    // Okuma ile silme arasında elle değişen ya da başlatılan kayıt silinmesin.
    if (shiftIds.length) await tx.$queryRaw(Prisma.sql`SELECT id FROM shifts WHERE id = ANY(${shiftIds}::uuid[]) ORDER BY id FOR UPDATE`);
    if (taskIds.length) await tx.$queryRaw(Prisma.sql`SELECT id FROM tasks WHERE id = ANY(${taskIds}::uuid[]) ORDER BY id FOR UPDATE`);
    const shifts = await tx.shift.findMany({
      where: { id: { in: shiftIds } },
      include: { openShift: { select: { id: true } }, changeRequests: { select: { status: true } }, swapRequests: { select: { status: true } } },
    });
    const tasks = await tx.task.findMany({
      where: { id: { in: taskIds } },
      include: { photos: { select: { id: true } }, files: { select: { id: true } } },
    });
    const drop: typeof weeks = [];
    let kept = 0;
    for (const w of weeks) {
      const s = shifts.find((x) => x.id === w.shiftId);
      const k = tasks.find((x) => x.id === w.taskId);
      const shiftSame =
        !w.shiftId ||
        (!!s &&
          s.membershipId === r.membershipId &&
          s.branchId === r.branchId &&
          s.startsAt.getTime() === w.startsAt.getTime() &&
          s.endsAt.getTime() === w.endsAt.getTime() &&
          s.note === w.note &&
          s.stationId === w.stationId &&
          !protectedReason(s, now, new Set()));
      const taskSame =
        !w.taskId ||
        (!!k &&
          k.status === 'OPEN' &&
          !k.startedAt &&
          !k.completionNote &&
          !k.photos.length &&
          !k.files.length &&
          !k.photoRequired &&
          !k.noteRequired &&
          !k.urgent &&
          !k.approvalRequired &&
          !k.submittedAt &&
          !readChecklist(k.checklist).length &&
          k.assigneeId === r.membershipId &&
          k.title === w.taskTitle &&
          k.description === w.taskDescription &&
          k.dueAt?.getTime() === w.endsAt.getTime() &&
          k.plannedStartAt?.getTime() === w.startsAt.getTime());
      if (shiftSame && taskSame) drop.push(w);
      else kept++;
    }
    const gone = drop.filter((w) => w.shiftId);
    if (gone.length) await tx.shift.deleteMany({ where: { id: { in: gone.map((w) => w.shiftId!) } } });
    const goneTasks = drop.filter((w) => w.taskId).map((w) => w.taskId!);
    if (goneTasks.length) await tx.task.deleteMany({ where: { id: { in: goneTasks } } });
    if (drop.length) await tx.fixedShiftWeek.deleteMany({ where: { id: { in: drop.map((w) => w.id) } } });
    if (gone.length) {
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'SHIFT_CANCELLED',
        title: (lang) => (gone.length === 1 ? t(lang, 'Vardiyanız kaldırıldı') : t(lang, '{adet} vardiyanız kaldırıldı', { adet: gone.length })),
        body: `${gone.map((w) => formatShiftRange(w.startsAt, w.endsAt, zoneOf(r))).join(', ')} · ${r.branch.name}`,
        entityType: 'SHIFT',
        entityId: null,
        branchId: r.branchId,
        recipients: [r.membershipId],
        exclude: access.membershipId,
      });
    }
    return { removed: drop.filter((w) => w.outcome === 'CREATED').length, kept, gone };
  }

  // --- Oluşturma --------------------------------------------------------------

  private async due(tx: Tx, where: Prisma.FixedShiftWhereInput, now: Date): Promise<DueOccurrence<RuleRow>[]> {
    const rules = await tx.fixedShift.findMany({
      where: { ...where, pausedAt: null, branch: { archivedAt: null, business: { archivedAt: null } }, membership: { status: 'ACTIVE' } },
      include: INCLUDE,
      orderBy: byWeekday,
    });
    // Mesaisi kapalı kişiye vardiya yazılmaz; açılınca kalan günler oluşur.
    const usable = rules.filter((r) => !r.createsShift || r.membership.shiftEnabled);
    if (!usable.length) return [];
    const since = parseDay(addDays(dayIn(now, 'UTC'), -8))!;
    const results = await tx.fixedShiftWeek.findMany({ where: { fixedShiftId: { in: usable.map((r) => r.id) }, weekStart: { gte: since } } });
    return dueOccurrences(usable, results, now, zoneOf);
  }

  /** Kişinin eksik haftalarını oluşturur. Çağıran bir işlem içindedir. */
  private async generatePerson(tx: Tx, accountId: string, membershipId: string, now: Date, exclude?: string): Promise<Counts> {
    await lockRow(tx, 'memberships', membershipId);
    const due = await this.due(tx, { membershipId }, now);
    const made: DueOccurrence<RuleRow>[] = [];
    const tasks: { id: string; title: string; branchId: string; branchName: string }[] = [];
    if (!due.length) return { shifts: 0, tasks: 0 };
    const wp = await workplacesOf(tx, membershipId);
    const offDays = new Set((await tx.weeklyOffDay.findMany({ where: { membershipId, day: { in: due.map((o) => parseDay(o.day)!) } }, select: { day: true } })).map((x) => day(x.day)));
    // Arşivlenen istasyona vardiya yazılmaz; vardiya istasyonsuz oluşur.
    const wanted = due.map((o) => o.rule.stationId).filter((x): x is string => !!x);
    const stations = new Set(wanted.length ? (await tx.station.findMany({ where: { id: { in: wanted }, archivedAt: null }, select: { id: true } })).map((s) => s.id) : []);
    for (const o of due) {
      const r = o.rule;
      const stationId = r.stationId && stations.has(r.stationId) ? r.stationId : null;
      if (!worksAt(wp, r.branchId)) continue;
      const person = r.membership.user.fullName;
      const { issues } = (await loadShiftIssues(tx, [{ membershipId, name: person }], o.startsAt, o.endsAt, r.branch, [], stationId)).get(membershipId)!;
      const blocks = issues.filter((i) => i.severity === 'BLOCK');
      const away = [...(blocks.some((i) => i.kind === 'LEAVE') ? ['LEAVE'] : []), ...(offDays.has(o.day) ? ['OFF_DAY'] : [])];
      if (away.length && o.previous) continue;
      if (!away.length && r.createsShift) {
        // Yöneticinin aynı saatlere hazırladığı taslak sonuçlanana kadar beklenir.
        const draft = await tx.shiftDraft.findFirst({ where: { membershipId, startsAt: { lt: o.endsAt }, endsAt: { gt: o.startsAt } }, select: { id: true } });
        if (draft) continue;
      }
      const makesShift = r.createsShift && !away.length && !blocks.length;
      // Kişi o saatlerde aynı şubede başka vardiyadaysa görev yine açılır.
      const atWork = !blocks.length || blocks.every((i) => i.kind === 'OVERLAP' && i.shift?.branchId === r.branchId);
      const makesTask =
        !!r.taskTitle &&
        !away.length &&
        (!r.createsShift || atWork) &&
        // Silinip yeniden yazılan satır, önceki satırın bıraktığı görevi ikinci kez açmaz.
        !(await tx.task.findFirst({ where: { assigneeId: membershipId, branchId: r.branchId, title: r.taskTitle, plannedStartAt: o.startsAt }, select: { id: true } }));
      const shiftId = makesShift ? randomUUID() : null;
      const taskId = makesTask ? randomUUID() : null;
      const result = {
        outcome: shiftId || taskId ? 'CREATED' : 'SKIPPED',
        reasons: away.length ? away : r.createsShift ? [...new Set((blocks.length ? blocks : issues).map((i) => i.kind))] : [],
        startsAt: o.startsAt,
        endsAt: o.endsAt,
        shiftId,
        taskId,
        note: r.note,
        stationId,
        taskTitle: r.taskTitle,
        taskDescription: r.taskDescription,
      };
      // Önce sonuç yazılır: tekil anahtar aynı haftanın ikinci kez oluşmasını engeller.
      const claimed = o.previous
        ? await tx.fixedShiftWeek.updateMany({ where: { id: o.previous.id, outcome: 'SKIPPED' }, data: result })
        : await tx.fixedShiftWeek.createMany({ data: [{ accountId, fixedShiftId: r.id, weekStart: parseDay(o.weekStart)!, ...result }], skipDuplicates: true });
      if (!claimed.count) continue;
      if (shiftId) {
        await tx.shift.create({
          data: {
            id: shiftId,
            accountId,
            branchId: r.branchId,
            membershipId,
            startsAt: o.startsAt,
            endsAt: o.endsAt,
            note: r.note,
            stationId,
            source: 'FIXED',
            proposedById: r.createdById,
            createdById: r.createdById,
          },
        });
        made.push(o);
      }
      if (taskId) {
        await tx.task.create({
          data: {
            id: taskId,
            accountId,
            branchId: r.branchId,
            assigneeId: membershipId,
            targetKind: 'PERSON',
            title: r.taskTitle!,
            description: r.taskDescription,
            plannedStartAt: o.startsAt,
            dueAt: o.endsAt,
            occurrenceDate: parseDay(o.day)!,
            createdById: r.createdById,
          },
        });
        tasks.push({ id: taskId, title: r.taskTitle!, branchId: r.branchId, branchName: r.branch.name });
      }
    }
    await this.notifyCreated(tx, accountId, membershipId, made, tasks, exclude);
    return { shifts: made.length, tasks: tasks.length };
  }

  /** Kişiye vardiyaları ve görevleri için birer bildirim. */
  private async notifyCreated(tx: Tx, accountId: string, membershipId: string, made: DueOccurrence<RuleRow>[], tasks: { id: string; title: string; branchId: string; branchName: string }[], exclude?: string) {
    if (made.length) {
      const branches = [...new Set(made.map((o) => o.rule.branch.name))].join(', ');
      await this.notifications.notifyLocalized(tx, accountId, {
        kind: 'SHIFT_ASSIGNED',
        title: (lang) => (made.length === 1 ? t(lang, 'Yeni vardiya') : t(lang, '{adet} yeni vardiya', { adet: made.length })),
        body: `${made.slice(0, 3).map((o) => formatShiftRange(o.startsAt, o.endsAt, zoneOf(o.rule))).join(', ')}${made.length > 3 ? '…' : ''} · ${branches}`,
        entityType: 'SHIFT',
        entityId: null,
        branchId: made[0].rule.branchId,
        recipients: [membershipId],
        exclude,
      });
    }
    if (tasks.length) {
      await this.notifications.notifyLocalized(tx, accountId, {
        kind: 'TASK_ASSIGNED',
        title: (lang) => (tasks.length === 1 ? t(lang, 'Size görev verildi: {baslik}', { baslik: tasks[0].title }) : t(lang, '{adet} yeni görev', { adet: tasks.length })),
        body: `${[...new Set(tasks.map((x) => x.title))].slice(0, 3).join(', ')} · ${[...new Set(tasks.map((x) => x.branchName))].join(', ')}`,
        entityType: 'TASK',
        entityId: tasks[0].id,
        branchId: tasks[0].branchId,
        recipients: [membershipId],
        exclude,
      });
    }
  }

  /** Bir hesabın eksik haftaları; her kişi ayrı işlemde, birinin hatası ötekini durdurmaz. */
  async generateAccount(accountId: string, now = new Date()): Promise<Counts> {
    const people = await this.db.run({ accountId }, async (tx) => [...new Set((await this.due(tx, {}, now)).map((o) => o.rule.membershipId))]);
    const total: Counts = { shifts: 0, tasks: 0 };
    for (const membershipId of people) {
      try {
        const made = await this.db.run({ accountId }, (tx) => this.generatePerson(tx, accountId, membershipId, now), PERSON_TIMEOUT);
        total.shifts += made.shifts;
        total.tasks += made.tasks;
      } catch (e) {
        this.logger.error(`Sabit mesai oluşturulamadı (${membershipId}): ${(e as Error).message}`);
      }
    }
    return total;
  }

  /** Zamanlayıcı: bütün hesaplar. */
  async generateDue(now = new Date()): Promise<Counts> {
    const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT fixed_shift_account_ids AS id FROM fixed_shift_account_ids()`));
    const total: Counts = { shifts: 0, tasks: 0 };
    for (const { id } of rows) {
      try {
        const made = await this.generateAccount(id, now);
        total.shifts += made.shifts;
        total.tasks += made.tasks;
      } catch (e) {
        this.logger.error(`Sabit mesai oluşturulamadı (${id}): ${(e as Error).message}`);
      }
    }
    return total;
  }
}
