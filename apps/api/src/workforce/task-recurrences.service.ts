import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { dayIn, parseDay } from './dates';
import { CreateTaskRecurrenceDto, TaskRecurrenceQueryDto, UpdateTaskRecurrenceDto } from './dto';
import { describeRule, dueAtFor, normalizeRule, occursOn, RecurrenceFrequency } from './task-recurrence';
import {
  assertCoversBranch,
  branchFilter,
  branchTimeZone,
  loadActiveMember,
  loadBranch,
  visibility,
  workplacesOf,
  worksAt,
} from './workplace';

const INCLUDE = {
  branch: { select: { name: true, businessId: true, timezone: true, archivedAt: true, business: { select: { timezone: true, archivedAt: true } } } },
  assignee: { select: { status: true, user: { select: { fullName: true } } } },
} as const;

type RuleRow = Prisma.TaskRecurrenceGetPayload<{ include: typeof INCLUDE }>;

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Kuralın saf mantık için görünümü. */
function ruleOf(r: RuleRow) {
  return {
    frequency: r.frequency as RecurrenceFrequency,
    weekdays: r.weekdays,
    startsOn: day(r.startsOn)!,
    endsOn: day(r.endsOn),
    paused: !!r.pausedAt,
  };
}

function badRule(fn: () => ReturnType<typeof normalizeRule>) {
  try {
    return fn();
  } catch (e) {
    throw new BadRequestException((e as Error).message);
  }
}

/**
 * Tekrarlı görev kuralları (31. aşama). Yönetici (TASK_MANAGE) bir şube için
 * "her gün", "haftanın seçilen günleri" ya da "haftada bir" tekrar eden bir
 * görev tanımlar. Kurala uyan her gün için o güne ait bir görev üretilir:
 * kural kaydedilince (bugün için) ve zamanlayıcıyla (her gün).
 */
@Injectable()
export class TaskRecurrencesService {
  private readonly logger = new Logger('TaskRecurrences');

  constructor(private readonly db: PrismaService) {}

  private view(access: Access, r: RuleRow, now = new Date()) {
    const tz = branchTimeZone(r.branch);
    const today = dayIn(now, tz);
    const rule = ruleOf(r);
    let next: string | null = null;
    if (!rule.paused) {
      // Önümüzdeki 14 gün içindeki ilk gün (bugün dahil).
      for (let i = 0; i < 14 && !next; i++) {
        const d = dayIn(new Date(now.getTime() + i * 86_400_000), tz);
        if (occursOn(rule, d)) next = d;
      }
    }
    return {
      id: r.id,
      branchId: r.branchId,
      branchName: r.branch.name,
      assigneeId: r.assigneeId,
      assigneeName: r.assignee?.user.fullName ?? null,
      title: r.title,
      description: r.description,
      checklist: Array.isArray(r.checklist) ? (r.checklist as unknown[]).filter((t): t is string => typeof t === 'string') : [],
      photoRequired: r.photoRequired,
      frequency: r.frequency,
      weekdays: r.weekdays,
      dueTime: r.dueTime,
      startsOn: rule.startsOn,
      endsOn: rule.endsOn,
      paused: rule.paused,
      label: describeRule(r),
      today,
      nextOn: next,
      lastGeneratedOn: day(r.lastGeneratedOn),
      createdAt: r.createdAt,
      canManage: access.coversBranch('TASK_MANAGE', { id: r.branchId, businessId: r.branch.businessId }),
    };
  }

  async list(access: Access, q: TaskRecurrenceQueryDto) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'TASK_MANAGE');
      if (vis.kind === 'none' || vis.kind === 'own') return [];
      const rows = await tx.taskRecurrence.findMany({
        where: { AND: [branchFilter(vis) ?? {}, q.branchId ? { branchId: q.branchId } : {}] },
        include: INCLUDE,
        orderBy: [{ pausedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
        take: 500,
      });
      return rows.map((r) => this.view(access, r));
    });
  }

  private async one(tx: Tx, access: Access, id: string) {
    const r = await tx.taskRecurrence.findUnique({ where: { id }, include: INCLUDE });
    if (!r || !access.coversBranch('TASK_MANAGE', { id: r.branchId, businessId: r.branch.businessId })) {
      throw new NotFoundException('Tekrarlı görev bulunamadı.');
    }
    return r;
  }

  private async assertAssignee(tx: Tx, assigneeId: string, branchId: string) {
    await loadActiveMember(tx, assigneeId);
    if (!worksAt(await workplacesOf(tx, assigneeId), branchId)) {
      throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
    }
  }

  async create(access: Access, dto: CreateTaskRecurrenceDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'TASK_MANAGE', branch, 'Bu şubeye görev verme yetkiniz yok.');
      if (dto.assigneeId) await this.assertAssignee(tx, dto.assigneeId, branch.id);
      const today = dayIn(now, branchTimeZone(branch));
      const rule = badRule(() =>
        normalizeRule({ frequency: dto.frequency, weekdays: dto.weekdays, dueTime: dto.dueTime, startsOn: dto.startsOn ?? today, endsOn: dto.endsOn }),
      );
      if (rule.startsOn < today) throw new BadRequestException('Başlangıç günü geçmişte olamaz.');
      const created = await tx.taskRecurrence.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          assigneeId: dto.assigneeId ?? null,
          title: dto.title,
          description: dto.description || null,
          checklist: (dto.checklist ?? []).filter((t) => t),
          photoRequired: dto.photoRequired ?? false,
          frequency: rule.frequency,
          weekdays: rule.weekdays,
          dueTime: rule.dueTime,
          startsOn: parseDay(rule.startsOn)!,
          endsOn: rule.endsOn ? parseDay(rule.endsOn) : null,
          createdById: access.userId,
        },
        include: INCLUDE,
      });
      // Bugün kurala uyuyorsa bugünün görevi hemen açılır (son saati geçmediyse).
      await this.generateRule(tx, access.accountId, created, now, { skipPastDue: true });
      return this.view(access, await tx.taskRecurrence.findUniqueOrThrow({ where: { id: created.id }, include: INCLUDE }), now);
    });
  }

  /**
   * Kuralı değiştirir. Değişiklik sonraki günlerden itibaren geçerlidir;
   * bugün açılmış görev olduğu gibi kalır.
   */
  async update(access: Access, id: string, dto: UpdateTaskRecurrenceDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const r = await this.one(tx, access, id);
      if (dto.assigneeId && dto.assigneeId !== r.assigneeId) await this.assertAssignee(tx, dto.assigneeId, r.branchId);
      const cur = ruleOf(r);
      const touchesRule = dto.frequency !== undefined || dto.weekdays !== undefined || dto.dueTime !== undefined || dto.startsOn !== undefined || dto.endsOn !== undefined;
      const rule = touchesRule
        ? badRule(() =>
            normalizeRule({
              frequency: dto.frequency ?? cur.frequency,
              weekdays: dto.weekdays ?? (dto.frequency === 'DAILY' ? [] : cur.weekdays),
              dueTime: dto.dueTime === undefined ? r.dueTime : dto.dueTime,
              startsOn: dto.startsOn ?? cur.startsOn,
              endsOn: dto.endsOn === undefined ? cur.endsOn : dto.endsOn,
            }),
          )
        : null;
      const resuming = dto.paused === false && !!r.pausedAt;
      const updated = await tx.taskRecurrence.update({
        where: { id },
        data: {
          title: dto.title,
          description: dto.description === undefined ? undefined : dto.description || null,
          assigneeId: dto.assigneeId === undefined ? undefined : dto.assigneeId,
          checklist: dto.checklist?.filter((t) => t),
          photoRequired: dto.photoRequired,
          ...(rule && {
            frequency: rule.frequency,
            weekdays: rule.weekdays,
            dueTime: rule.dueTime,
            startsOn: parseDay(rule.startsOn)!,
            endsOn: rule.endsOn ? parseDay(rule.endsOn) : null,
          }),
          pausedAt: dto.paused === undefined ? undefined : dto.paused ? (r.pausedAt ?? now) : null,
        },
        include: INCLUDE,
      });
      // Devam ettirilen ya da günleri değişen kural bugüne düşüyorsa bugünün görevi açılır.
      if (resuming || rule) await this.generateRule(tx, access.accountId, updated, now, { skipPastDue: true });
      return this.view(access, await tx.taskRecurrence.findUniqueOrThrow({ where: { id }, include: INCLUDE }), now);
    });
  }

  /** Kuralı siler. Daha önce üretilmiş görevler kalır. */
  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      await this.one(tx, access, id);
      await tx.taskRecurrence.delete({ where: { id } });
      return { deleted: true };
    });
  }

  /**
   * Kuralın bugünkü görevini (gerekiyorsa) üretir. Aynı gün için ikinci görev
   * üretilmez (veritabanında tekil anahtar). Üretildiyse true.
   */
  private async generateRule(tx: Tx, accountId: string, r: RuleRow, now: Date, opts: { skipPastDue?: boolean } = {}): Promise<boolean> {
    if (r.branch.archivedAt || r.branch.business.archivedAt) return false;
    const tz = branchTimeZone(r.branch);
    const today = dayIn(now, tz);
    if (!occursOn(ruleOf(r), today)) return false;
    const todayDate = parseDay(today)!;
    // Zamanlayıcı bugünü bir kez işler: yönetici bugünün görevini sildiyse ya da
    // kural kaydedilirken bugün atlandıysa yeniden açılmaz.
    if (!opts.skipPastDue && r.lastGeneratedOn && r.lastGeneratedOn.getTime() === todayDate.getTime()) return false;
    const dueAt = dueAtFor(today, r.dueTime, tz);
    // Kural akşam kaydedildiyse sabahki görevin bugünkü örneği açılmaz; ilk görev yarın gelir.
    if (opts.skipPastDue && dueAt && dueAt <= now) {
      await tx.taskRecurrence.update({ where: { id: r.id }, data: { lastGeneratedOn: todayDate } });
      return false;
    }
    const checklist = Array.isArray(r.checklist) ? (r.checklist as unknown[]).filter((t): t is string => typeof t === 'string') : [];
    const res = await tx.task.createMany({
      data: [
        {
          accountId,
          branchId: r.branchId,
          // Atanan kişi devre dışı bırakıldıysa görev şubedeki herkese açılır.
          assigneeId: r.assigneeId && r.assignee?.status === 'ACTIVE' ? r.assigneeId : null,
          title: r.title,
          description: r.description,
          checklist: checklist.map((text) => ({ text, done: false })),
          dueAt,
          photoRequired: r.photoRequired,
          recurrenceId: r.id,
          occurrenceDate: todayDate,
          createdById: r.createdById,
        },
      ],
      skipDuplicates: true,
    });
    await tx.taskRecurrence.update({ where: { id: r.id }, data: { lastGeneratedOn: todayDate } });
    return res.count > 0;
  }

  /** Bir hesabın çalışan bütün kurallarının bugünkü görevlerini üretir. */
  async generateAccount(accountId: string, now = new Date()): Promise<number> {
    return this.db.run({ accountId }, async (tx) => {
      const rules = await tx.taskRecurrence.findMany({ where: { pausedAt: null }, include: INCLUDE, take: 5000 });
      let created = 0;
      for (const r of rules) if (await this.generateRule(tx, accountId, r, now)) created += 1;
      return created;
    }, { timeoutMs: 30_000 });
  }

  /** Zamanlayıcı: bütün hesaplar. Bir hesaptaki hata diğerlerini durdurmaz. */
  async generateDue(now = new Date()): Promise<number> {
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT task_recurrence_account_ids AS id FROM task_recurrence_account_ids()`),
    );
    let created = 0;
    for (const { id } of rows) {
      try {
        created += await this.generateAccount(id, now);
      } catch (e) {
        this.logger.error(`Tekrarlı görev üretilemedi (${id}): ${(e as Error).message}`);
      }
    }
    return created;
  }
}
