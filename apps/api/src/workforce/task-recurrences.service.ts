import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { dayIn, parseDay } from './dates';
import { CreateTaskRecurrenceDto, TaskRecurrenceQueryDto, UpdateTaskRecurrenceDto } from './dto';
import { newChecklist, readItemDefs, TARGET_LABEL, TargetKind } from './task-model';
import { describeRule, dueAtFor, normalizeRule, occurrenceKey, occursOn, readDayTimes, RecurrenceFrequency, slotsOf } from './task-recurrence';
import { branchPeople, BranchPerson, resolveTarget, ResolvedTarget, roleNames, targetMembers } from './task-targets';
import { assertCoversBranch, branchFilter, branchTimeZone, loadBranch, visibility } from './workplace';
import { labelText } from '../i18n/label-text';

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
    monthDays: r.monthDays,
    startsOn: day(r.startsOn)!,
    endsOn: day(r.endsOn),
    // Arşivdeki kural da görev üretmez.
    paused: !!r.pausedAt || !!r.archivedAt,
  };
}

/** Kuralın bireysel hedefindeki kişiler (eski tek kişilik alan dahil). */
function assigneeIdsOf(r: { assigneeIds: string[]; assigneeId: string | null }): string[] {
  return r.assigneeIds.length ? r.assigneeIds : r.assigneeId ? [r.assigneeId] : [];
}

interface Names {
  people: Map<string, string>;
  roles: Map<string, string>;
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

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async names(tx: Tx, rows: RuleRow[]): Promise<Names> {
    const ids = [...new Set(rows.flatMap((r) => assigneeIdsOf(r)))];
    const members = ids.length ? await tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, user: { select: { fullName: true } } } }) : [];
    return { people: new Map(members.map((m) => [m.id, m.user.fullName])), roles: await roleNames(tx, rows.flatMap((r) => r.roleIds)) };
  }

  private view(access: Access, r: RuleRow, names: Names, now = new Date()) {
    const tz = branchTimeZone(r.branch);
    const today = dayIn(now, tz);
    const rule = ruleOf(r);
    let next: string | null = null;
    if (!rule.paused) {
      // Önümüzdeki günlerdeki ilk gün (bugün dahil). Ayın günlerinde bir sonraki aya kadar bakılır.
      const horizon = rule.frequency === 'MONTHLY' ? 62 : 14;
      for (let i = 0; i < horizon && !next; i++) {
        const d = dayIn(new Date(now.getTime() + i * 86_400_000), tz);
        if (occursOn(rule, d)) next = d;
      }
    }
    const silent = new Set(r.silentIds);
    const assignees = assigneeIdsOf(r)
      .filter((id) => names.people.has(id))
      .map((id) => ({ membershipId: id, fullName: names.people.get(id)!, notify: !silent.has(id) }));
    const roles = r.roleIds.filter((id) => names.roles.has(id)).map((id) => ({ roleId: id, name: names.roles.get(id)!, notify: !silent.has(id) }));
    const items = readItemDefs(r.checklist);
    const targetKind = r.targetKind as TargetKind;
    return {
      id: r.id,
      branchId: r.branchId,
      branchName: r.branch.name,
      assigneeId: r.assigneeId,
      assigneeName: r.assignee?.user.fullName ?? null,
      targetKind,
      targetKindLabel: labelText(TARGET_LABEL[targetKind]),
      targetLabel:
        targetKind === 'PERSON'
          ? assignees.map((a) => a.fullName).join(', ') || labelText('Kişi (ayrılmış)')
          : targetKind === 'ROLE'
            ? roles.map((x) => x.name).join(', ') || labelText('Rol (kaldırılmış)')
            : labelText('Şubedeki herkes'),
      assignees,
      roles,
      title: r.title,
      description: r.description,
      checklist: items.map((i) => i.text),
      items,
      photoRequired: r.photoRequired,
      noteRequired: r.noteRequired,
      urgent: r.urgent,
      frequency: r.frequency,
      weekdays: r.weekdays,
      monthDays: r.monthDays,
      times: r.times,
      dueTime: r.dueTime,
      /** Seçilen günlerde güne özel saatler (ISO gün → "SS:DD"). */
      dayTimes: readDayTimes(r.dayTimes),
      startsOn: rule.startsOn,
      endsOn: rule.endsOn,
      paused: !!r.pausedAt,
      archived: !!r.archivedAt,
      archivedAt: r.archivedAt,
      label: describeRule({ ...r, frequency: r.frequency as RecurrenceFrequency }),
      /** Bir günde açılan görev sayısı (kişi başına). */
      perDay: slotsOf({ frequency: r.frequency as RecurrenceFrequency, dueTime: r.dueTime, times: r.times }).length,
      today,
      nextOn: next,
      lastGeneratedOn: day(r.lastGeneratedOn),
      createdAt: r.createdAt,
      reportKey: `recurrence:${r.id}`,
      canManage: access.coversBranch('TASK_MANAGE', { id: r.branchId, businessId: r.branch.businessId }),
    };
  }

  private async viewOne(tx: Tx, access: Access, id: string, now: Date) {
    const row = await tx.taskRecurrence.findUniqueOrThrow({ where: { id }, include: INCLUDE });
    return this.view(access, row, await this.names(tx, [row]), now);
  }

  async list(access: Access, q: TaskRecurrenceQueryDto) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'TASK_MANAGE');
      if (vis.kind === 'none' || vis.kind === 'own') return [];
      const rows = await tx.taskRecurrence.findMany({
        where: { AND: [branchFilter(vis) ?? {}, q.branchId ? { branchId: q.branchId } : {}, q.archived === 'true' ? { archivedAt: { not: null } } : { archivedAt: null }] },
        include: INCLUDE,
        orderBy: [{ pausedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
        take: 500,
      });
      const names = await this.names(tx, rows);
      return rows.map((r) => this.view(access, r, names));
    });
  }

  private async one(tx: Tx, access: Access, id: string) {
    const r = await tx.taskRecurrence.findUnique({ where: { id }, include: INCLUDE });
    if (!r || !access.coversBranch('TASK_MANAGE', { id: r.branchId, businessId: r.branch.businessId })) {
      throw new NotFoundException('Tekrarlı görev bulunamadı.');
    }
    return r;
  }

  async create(access: Access, dto: CreateTaskRecurrenceDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'TASK_MANAGE', branch, tmsg('Bu şubeye görev verme yetkiniz yok.'));
      const target = await resolveTarget(tx, branch.id, dto);
      const template = dto.templateId ? await tx.taskTemplate.findUnique({ where: { id: dto.templateId } }) : null;
      if (dto.templateId && !template) throw new BadRequestException('Şablon bulunamadı.');
      if (template?.archivedAt) throw new BadRequestException('Arşivdeki şablondan görev açılamaz. Önce şablonu arşivden geri alın.');
      const today = dayIn(now, branchTimeZone(branch));
      const rule = badRule(() =>
        normalizeRule({
          frequency: dto.frequency,
          weekdays: dto.weekdays,
          monthDays: dto.monthDays,
          times: dto.times,
          dueTime: dto.dueTime,
          dayTimes: dto.dayTimes,
          startsOn: dto.startsOn ?? today,
          endsOn: dto.endsOn,
        }),
      );
      if (rule.startsOn < today) throw new BadRequestException('Başlangıç günü geçmişte olamaz.');
      const items = dto.checklist ? readItemDefs(dto.checklist) : template ? readItemDefs(template.items) : [];
      const created = await tx.taskRecurrence.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          ...this.targetData(target),
          title: dto.title,
          description: dto.description || template?.description || null,
          checklist: items as unknown as Prisma.InputJsonValue,
          photoRequired: dto.photoRequired ?? template?.photoRequired ?? false,
          noteRequired: dto.noteRequired ?? template?.noteRequired ?? false,
          urgent: dto.urgent ?? false,
          templateId: template?.id ?? null,
          frequency: rule.frequency,
          weekdays: rule.weekdays,
          monthDays: rule.monthDays,
          times: rule.times,
          dueTime: rule.dueTime,
          dayTimes: rule.dayTimes,
          startsOn: parseDay(rule.startsOn)!,
          endsOn: rule.endsOn ? parseDay(rule.endsOn) : null,
          createdById: access.userId,
        },
        include: INCLUDE,
      });
      // Bugün kurala uyuyorsa bugünün görevi hemen açılır (son saati geçmediyse).
      await this.generateRule(tx, access.accountId, created, now, { skipPastDue: true, exclude: access.membershipId });
      return this.viewOne(tx, access, created.id, now);
    });
  }

  /** Hedefin kurala yazılan alanları. Tek kişilik bireysel kuralda eski `assigneeId` alanı da dolar. */
  private targetData(t: ResolvedTarget) {
    return {
      targetKind: t.kind,
      assigneeIds: t.assigneeIds,
      assigneeId: t.kind === 'PERSON' && t.assigneeIds.length === 1 ? t.assigneeIds[0] : null,
      roleIds: t.roleIds,
      silentIds: t.silentIds,
    };
  }

  /**
   * Kuralı değiştirir. Değişiklik sonraki günlerden itibaren geçerlidir;
   * bugün açılmış görev olduğu gibi kalır.
   */
  async update(access: Access, id: string, dto: UpdateTaskRecurrenceDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const r = await this.one(tx, access, id);
      if (r.archivedAt) throw new BadRequestException('Arşivdeki tekrarlı görev değiştirilemez. Önce arşivden geri alın.');
      // Hedef: eski tek kişilik alan (kişi ver / kaldır) ya da kişi ve rol listesi.
      let target: ResolvedTarget | null = null;
      if (dto.assignees !== undefined || dto.roles !== undefined) {
        if (dto.assignees !== undefined && r.targetKind === 'ROLE') throw new BadRequestException('Rol tabanlı görevde kişi seçilmez.');
        if (dto.roles !== undefined && r.targetKind !== 'ROLE') throw new BadRequestException('Roller yalnızca rol tabanlı görevde değiştirilebilir.');
        target = await resolveTarget(tx, r.branchId, {
          targetKind: r.targetKind === 'ROLE' ? 'ROLE' : dto.assignees?.length ? 'PERSON' : 'TEAM',
          assignees: dto.assignees,
          roles: dto.roles,
        });
      } else if (dto.assigneeId !== undefined) {
        if (r.targetKind === 'ROLE') throw new BadRequestException('Rol tabanlı görev bir kişiye atanamaz.');
        const keepSilent = dto.assigneeId && r.silentIds.includes(dto.assigneeId);
        target = await resolveTarget(tx, r.branchId, dto.assigneeId ? { assignees: [{ membershipId: dto.assigneeId, notify: !keepSilent }] } : { targetKind: 'TEAM' });
      }
      const cur = ruleOf(r);
      const touchesRule =
        dto.frequency !== undefined ||
        dto.weekdays !== undefined ||
        dto.monthDays !== undefined ||
        dto.times !== undefined ||
        dto.dueTime !== undefined ||
        dto.dayTimes !== undefined ||
        dto.startsOn !== undefined ||
        dto.endsOn !== undefined;
      const rule = touchesRule
        ? badRule(() =>
            normalizeRule({
              frequency: dto.frequency ?? cur.frequency,
              weekdays: dto.weekdays ?? (dto.frequency === 'DAILY' ? [] : cur.weekdays),
              monthDays: dto.monthDays ?? r.monthDays,
              times: dto.times ?? r.times,
              dueTime: dto.dueTime === undefined ? r.dueTime : dto.dueTime,
              dayTimes: dto.dayTimes === undefined ? r.dayTimes : dto.dayTimes,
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
          ...(target ? this.targetData(target) : {}),
          checklist: dto.checklist ? (readItemDefs(dto.checklist) as unknown as Prisma.InputJsonValue) : undefined,
          photoRequired: dto.photoRequired,
          noteRequired: dto.noteRequired,
          urgent: dto.urgent,
          ...(rule && {
            frequency: rule.frequency,
            weekdays: rule.weekdays,
            monthDays: rule.monthDays,
            times: rule.times,
            dueTime: rule.dueTime,
            dayTimes: rule.dayTimes,
            startsOn: parseDay(rule.startsOn)!,
            endsOn: rule.endsOn ? parseDay(rule.endsOn) : null,
          }),
          pausedAt: dto.paused === undefined ? undefined : dto.paused ? (r.pausedAt ?? now) : null,
        },
        include: INCLUDE,
      });
      // Devam ettirilen ya da günleri değişen kural bugüne düşüyorsa bugünün görevi açılır.
      if (resuming || rule) await this.generateRule(tx, access.accountId, updated, now, { skipPastDue: true, exclude: access.membershipId });
      return this.viewOne(tx, access, id, now);
    });
  }

  /** Kuralı arşivler: görev üretmeyi bırakır, açılmış görevler ve rapor geçmişi kalır; geri alınabilir. */
  async archive(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const r = await this.one(tx, access, id);
      if (!r.archivedAt) {
        await tx.taskRecurrence.update({ where: { id }, data: { archivedAt: now } });
        await audit(tx, access, { action: 'task.recurrence_archived', entityType: 'TASK_RECURRENCE', entityId: id, meta: { title: r.title } });
      }
      return this.viewOne(tx, access, id, now);
    });
  }

  /** Arşivden geri alır; bugün kurala uyuyorsa bugünün görevi açılır. */
  async restore(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const r = await this.one(tx, access, id);
      if (r.archivedAt) {
        const updated = await tx.taskRecurrence.update({ where: { id }, data: { archivedAt: null }, include: INCLUDE });
        await audit(tx, access, { action: 'task.recurrence_restored', entityType: 'TASK_RECURRENCE', entityId: id, meta: { title: r.title } });
        await this.generateRule(tx, access.accountId, updated, now, { skipPastDue: true, exclude: access.membershipId });
      }
      return this.viewOne(tx, access, id, now);
    });
  }

  /** Kuralı kalıcı olarak siler. Daha önce üretilmiş görevler kalır. (Panel önce arşivler.) */
  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      await this.one(tx, access, id);
      await tx.taskRecurrence.delete({ where: { id } });
      return { deleted: true };
    });
  }

  /**
   * Kuralın bugünkü görevlerini (gerekiyorsa) üretir. Bir gün, bir saat
   * dilimi ve bir kişi için ikinci görev üretilmez (veritabanında tekil
   * anahtar). Açılan görev sayısını döndürür.
   *
   * Hedef her açılışta yeniden çözülür: bireysel kuralda o gün şubede
   * çalışan aktif kişilerin her birine ayrı görev açılır (hiçbiri kalmadıysa
   * görev şubedeki herkese açılır); rol tabanlı kuralda tek görev açılır ve
   * rolü o an taşıyanlara bildirilir.
   */
  private async generateRule(
    tx: Tx,
    accountId: string,
    r: RuleRow,
    now: Date,
    opts: { skipPastDue?: boolean; exclude?: string; people?: Map<string, BranchPerson[]> } = {},
  ): Promise<number> {
    if (r.branch.archivedAt || r.branch.business.archivedAt) return 0;
    const tz = branchTimeZone(r.branch);
    const today = dayIn(now, tz);
    if (!occursOn(ruleOf(r), today)) return 0;
    const todayDate = parseDay(today)!;
    // Zamanlayıcı bugünü bir kez işler: yönetici bugünün görevini sildiyse ya da
    // kural kaydedilirken bugün atlandıysa yeniden açılmaz.
    if (!opts.skipPastDue && r.lastGeneratedOn && r.lastGeneratedOn.getTime() === todayDate.getTime()) return 0;
    const frequency = r.frequency as RecurrenceFrequency;
    const kind = r.targetKind as TargetKind;
    const needPeople = kind !== 'TEAM' || r.urgent;
    let people: BranchPerson[] = [];
    if (needPeople) {
      people = opts.people?.get(r.branchId) ?? (await branchPeople(tx, r.branchId));
      opts.people?.set(r.branchId, people);
    }
    // Atanan kişi devre dışı bırakıldıysa (ya da artık bu şubede çalışmıyorsa) görev şubedeki herkese açılır.
    const active = kind === 'PERSON' ? assigneeIdsOf(r).filter((id) => people.some((p) => p.id === id)) : [];
    const assignees: (string | null)[] = active.length ? active : [null];
    const taskKind: TargetKind = kind === 'PERSON' ? (active.length ? 'PERSON' : 'TEAM') : kind;
    const defs = readItemDefs(r.checklist);
    const data: Prisma.TaskCreateManyInput[] = [];
    const slotTimes: string[] = [];
    for (const { slot, time } of slotsOf({ frequency, dueTime: r.dueTime, times: r.times, dayTimes: r.dayTimes }, today)) {
      const dueAt = dueAtFor(today, time, tz);
      // Kural akşam kaydedildiyse sabahki görevin bugünkü örneği açılmaz; ilk görev yarın gelir.
      if (opts.skipPastDue && dueAt && dueAt <= now) continue;
      if (time) slotTimes.push(time);
      for (const assigneeId of assignees) {
        data.push({
          accountId,
          branchId: r.branchId,
          assigneeId,
          targetKind: taskKind,
          roleIds: taskKind === 'ROLE' ? r.roleIds : [],
          title: r.title,
          description: r.description,
          checklist: newChecklist(defs) as unknown as Prisma.InputJsonValue,
          dueAt,
          photoRequired: r.photoRequired,
          noteRequired: r.noteRequired,
          urgent: r.urgent,
          templateId: r.templateId,
          recurrenceId: r.id,
          occurrenceDate: todayDate,
          occurrenceKey: occurrenceKey(today, slot, assigneeId),
          createdById: r.createdById,
        });
      }
    }
    const created = data.length
      ? await tx.task.createManyAndReturn({ data, skipDuplicates: true, select: { id: true, assigneeId: true } })
      : [];
    await tx.taskRecurrence.update({ where: { id: r.id }, data: { lastGeneratedOn: todayDate } });
    if (created.length) await this.notifyOccurrence(tx, accountId, r, taskKind, created, people, slotTimes, opts.exclude);
    return created.length;
  }

  /**
   * Açılan görevlerin bildirimi: kural başına, kişi başına günde tek bildirim
   * (günlük çokluda her saat için ayrı bildirim gitmez). Acil kuralda hedefteki
   * herkese; acil olmayan kuralda bildirim isteyen kişi ve rollere gider,
   * ekip görevi bildirim göndermez.
   */
  private async notifyOccurrence(
    tx: Tx,
    accountId: string,
    r: RuleRow,
    kind: TargetKind,
    created: { id: string; assigneeId: string | null }[],
    people: BranchPerson[],
    times: string[],
    exclude?: string,
  ) {
    if (!r.urgent && kind === 'TEAM') return;
    const when = (lang: Lang) =>
      times.length > 1 ? t(lang, '{adet} kez: {saatler}', { adet: times.length, saatler: times.join(', ') }) : times.length === 1 ? t(lang, 'Son: {saat}', { saat: times[0] }) : null;
    const send = (recipients: string[], entityId: string) =>
      this.notifications.notifyLocalized(tx, accountId, {
        kind: r.urgent ? 'TASK_URGENT' : 'TASK_ASSIGNED',
        title: (lang) => r.urgent ? t(lang, 'Acil görev: {baslik}', { baslik: r.title }) : t(lang, 'Bugünkü göreviniz: {baslik}', { baslik: r.title }),
        body: (lang) => [r.branch.name, when(lang)].filter(Boolean).join(' · '),
        entityType: 'TASK',
        entityId,
        branchId: r.branchId,
        recipients,
        exclude,
      });
    if (kind === 'PERSON') {
      const silent = new Set(r.urgent ? [] : r.silentIds);
      const seen = new Set<string>();
      for (const t of created) {
        if (!t.assigneeId || seen.has(t.assigneeId) || silent.has(t.assigneeId)) continue;
        seen.add(t.assigneeId);
        await send([t.assigneeId], t.id);
      }
      return;
    }
    const recipients = targetMembers(people, { kind, assigneeIds: [], roleIds: r.roleIds, silentIds: r.silentIds }, !r.urgent);
    await send(recipients, created[0].id);
  }

  /** Bir hesabın çalışan bütün kurallarının bugünkü görevlerini üretir. */
  async generateAccount(accountId: string, now = new Date()): Promise<number> {
    return this.db.run({ accountId }, async (tx) => {
      const rules = await tx.taskRecurrence.findMany({ where: { pausedAt: null, archivedAt: null }, include: INCLUDE, take: 5000 });
      // Şubenin personeli bir kez okunur (aynı şubede çok kural olabilir).
      const people = new Map<string, BranchPerson[]>();
      let created = 0;
      for (const r of rules) created += await this.generateRule(tx, accountId, r, now, { people });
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
