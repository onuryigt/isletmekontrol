import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { changed } from '../audit/changes';
import { BonusService } from '../bonus/bonus.service';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { dayStartIn } from '../reports/period';
import { DAY, dayIn, daysInclusive, parseDay } from './dates';
import { describeRule, RecurrenceFrequency } from './task-recurrence';
import { detectImage, MAX_PHOTOS_PER_TASK, maxPhotoBytes, TaskPhotoStorage } from './task-photo-storage';
import { inspectTaskFile, TASK_FILES, UploadedTaskFile } from './task-file';
import { CreateTaskDto, ReviewTaskDto, TaskCalendarQueryDto, TaskDayQueryDto, TaskQueryDto, TaskQueueQueryDto, UpdateTaskDto } from './dto';
import {
  average,
  ChecklistItem,
  completionBlock,
  finishedOnTime,
  MAX_PHOTOS_PER_ITEM,
  MAX_PHOTOS_TOTAL,
  mergeChecklist,
  newChecklist,
  pct,
  readChecklist,
  readItemDefs,
  REMIND_COOLDOWN_MINUTES,
  reviewableIn,
  reviewableSince,
  REVIEW_LATE_HOURS,
  TARGET_LABEL,
  TargetKind,
  taskDurations,
  waitingHours,
} from './task-model';
import { branchPeople, BranchPerson, resolveTarget, roleNames, targetMembers } from './task-targets';
import { assertNotWaiting, checklistDefinitionChanged, CLEAR_SUBMISSION, hqOnly, isTaskHq } from './task-approval';
import {
  assertCoversBranch,
  branchFilter,
  branchTimeZone,
  loadActiveMember,
  loadBranch,
  visibility,
  Workplaces,
  workplacesOf,
  worksAt,
} from './workplace';
import { labelText } from '../i18n/label-text';

export type { ChecklistItem } from './task-model';

const TASK_INCLUDE = {
  branch: { select: { name: true, businessId: true, timezone: true, business: { select: { timezone: true } } } },
  assignee: { select: { roleId: true, user: { select: { fullName: true } } } },
  photos: { select: { id: true, createdAt: true, uploadedById: true, itemId: true }, orderBy: { createdAt: 'asc' } },
  files: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, uploadedById: true }, orderBy: { createdAt: 'asc' } },
  recurrence: { select: { frequency: true, weekdays: true, dueTime: true, dayTimes: true, monthDays: true, times: true } },
} as const;

/** Görev takviminde bir seferde okunan en uzun aralık ve en çok görev. */
const MAX_CALENDAR_DAYS = 62;
const MAX_CALENDAR_TASKS = 2000;

function assertPlannedOrder(plannedStartAt: Date | null, dueAt: Date | null) {
  if (plannedStartAt && dueAt && dueAt <= plannedStartAt) throw new BadRequestException('Görevin planlanan bitişi başlangıcından sonra olmalı.');
}

/** Yüklenen dosya (multer, bellekte). */
export interface UploadedPhoto {
  buffer: Buffer;
  size: number;
}

type TaskRow = Prisma.TaskGetPayload<{ include: typeof TASK_INCLUDE }>;

const fmtDue = (d: Date) =>
  new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(d);

/** Kişi bu görevi tamamlayabilir / kontrol listesini işaretleyebilir mi? */
export function canActOnTask(
  access: Access,
  task: { branchId: string; assigneeId: string | null; branch: { businessId: string }; targetKind?: TargetKind; roleIds?: string[] },
  wp: Workplaces,
): boolean {
  const branch = { id: task.branchId, businessId: task.branch.businessId };
  if (access.coversBranch('TASK_MANAGE', branch)) return true;
  if (task.assigneeId) return task.assigneeId === access.membershipId;
  // Rol tabanlı görev: rolü o an taşıyan ve o şubede çalışan kişi.
  if (task.targetKind === 'ROLE') return worksAt(wp, task.branchId) && (task.roleIds ?? []).includes(access.roleId);
  return worksAt(wp, task.branchId) || access.coversBranch('TASK_VIEW', branch);
}

/** Kişi bu görevi görebilir mi? */
function canSeeTask(access: Access, task: TaskRow, wp: Workplaces): boolean {
  const branch = { id: task.branchId, businessId: task.branch.businessId };
  if (access.coversBranch('TASK_VIEW', branch)) return true;
  if (task.assigneeId) return task.assigneeId === access.membershipId;
  if (!access.has('TASK_VIEW') || !worksAt(wp, task.branchId)) return false;
  return task.targetKind === 'ROLE' ? task.roleIds.includes(access.roleId) : true;
}

/**
 * Görevler. Yönetici (TASK_MANAGE) bir şubeye görev açar: şubedeki herkese
 * (ekip görevi), seçtiği kişilere (bireysel; her kişiye ayrı görev) ya da
 * seçtiği rolleri taşıyanlara (rol tabanlı). 43. aşama: açıklama zorunlu,
 * acil görev, madde düzeyinde fotoğraf ve not, yönetici değerlendirmesi,
 * günün görevleri ve gecikme hatırlatması.
 */
@Injectable()
export class TasksService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly storage: TaskPhotoStorage,
    private readonly bonus: BonusService,
  ) {}

  private async view(tx: Tx, access: Access, rows: TaskRow[], wp: Workplaces, now = new Date()) {
    const userIds = [
      ...new Set(
        [...rows.map((r) => r.completedById), ...rows.map((r) => r.startedById), ...rows.map((r) => r.reviewedById), ...rows.flatMap((r) => [r.submittedById, r.approvedById, r.returnedById]), ...rows.flatMap((r) => [...r.photos, ...r.files].map((p) => p.uploadedById))].filter(
          (id): id is string => !!id,
        ),
      ),
    ];
    const people = userIds.length
      ? await tx.membership.findMany({ where: { userId: { in: userIds } }, select: { userId: true, user: { select: { fullName: true } } } })
      : [];
    const names = new Map(people.map((m) => [m.userId, m.user.fullName]));
    const roles = await roleNames(tx, rows.flatMap((r) => r.roleIds));
    const nameOf = (userId: string | null) => (userId ? (names.get(userId) ?? null) : null);
    return rows.map((t) => {
      const ref = { id: t.branchId, businessId: t.branch.businessId };
      const waiting = t.status === 'OPEN' && !!t.submittedAt;
      const canAct = canActOnTask(access, t, wp);
      const canManage = access.coversBranch('TASK_MANAGE', ref);
      const photos = t.photos.map((p) => ({
        id: p.id,
        createdAt: p.createdAt,
        uploadedByName: names.get(p.uploadedById) ?? null,
        mine: p.uploadedById === access.userId,
        itemId: p.itemId,
      }));
      const roleList = t.roleIds.map((id) => roles.get(id)).filter((n): n is string => !!n);
      const targetLabel =
        t.assigneeId && t.assignee
          ? t.assignee.user.fullName
          : t.targetKind === 'ROLE'
            ? roleList.length
              ? roleList.join(', ')
              : labelText('Rol (kaldırılmış)')
            : labelText('Şubedeki herkes');
      const done = t.status === 'DONE';
      return {
        id: t.id,
        branchId: t.branchId,
        branchName: t.branch.name,
        assigneeId: t.assigneeId,
        assigneeName: t.assignee?.user.fullName ?? null,
        targetKind: t.targetKind,
        targetKindLabel: labelText(TARGET_LABEL[t.targetKind]),
        targetLabel,
        roleIds: t.roleIds,
        roleNames: roleList,
        title: t.title,
        description: t.description,
        checklist: readChecklist(t.checklist).map((i) => ({ ...i, photoCount: photos.filter((p) => p.itemId === i.id).length })),
        dueAt: t.dueAt,
        /** Planlanan başlama; planlanan bitiş dueAt, gerçek bitiş completedAt. */
        plannedStartAt: t.plannedStartAt,
        startedAt: t.startedAt,
        startedByName: t.startedById ? (names.get(t.startedById) ?? null) : null,
        ...taskDurations(t),
        status: t.status,
        completedAt: t.completedAt,
        completedByName: t.completedById ? (names.get(t.completedById) ?? null) : null,
        completedByMe: !!t.completedById && t.completedById === access.userId,
        completionNote: t.completionNote,
        onTime: done ? finishedOnTime(t) : null,
        createdAt: t.createdAt,
        canManage,
        /** Onay bekleyen görev bitirilemez ve değiştirilemez; geri çekilebilir (`canWithdraw`). */
        canComplete: canAct && !waiting,
        approvalRequired: t.approvalRequired,
        awaitingApproval: waiting,
        submittedAt: t.submittedAt,
        submittedByName: nameOf(t.submittedById),
        approvedAt: t.approvedAt,
        approvedByName: nameOf(t.approvedById),
        /** Merkezin son geri gönderişi. */
        returned: t.returnedAt ? { reason: t.returnReason, at: t.returnedAt, byName: nameOf(t.returnedById) } : null,
        canApprove: waiting && t.submittedById !== access.userId && isTaskHq(access, ref),
        canWithdraw: waiting && canAct,
        /** Onay koşulunu ve onaylı görevin tanımını değiştirebilir mi. */
        canSetApproval: isTaskHq(access, ref),
        photoRequired: t.photoRequired,
        noteRequired: t.noteRequired,
        urgent: t.urgent,
        photos,
        files: t.files.map((f) => ({
          id: f.id,
          name: f.fileName,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
          createdAt: f.createdAt,
          uploadedByName: nameOf(f.uploadedById),
          canRemove: !done && !waiting && this.canRemoveFile(access, t, f, wp),
        })),
        recurrenceId: t.recurrenceId,
        groupId: t.groupId,
        templateId: t.templateId,
        /** Raporda bu görevin geçmişine inmek için anahtar. */
        reportKey: t.recurrenceId ? `recurrence:${t.recurrenceId}` : t.groupId ? `group:${t.groupId}` : `task:${t.id}`,
        occurrenceDate: t.occurrenceDate ? t.occurrenceDate.toISOString().slice(0, 10) : null,
        recurrenceLabel: t.recurrence ? describeRule({ ...t.recurrence, frequency: t.recurrence.frequency as RecurrenceFrequency }) : null,
        review: t.rating
          ? { rating: t.rating, comment: t.reviewComment, reviewedByName: t.reviewedById ? (names.get(t.reviewedById) ?? null) : null, reviewedAt: t.reviewedAt }
          : null,
        /** Tamamlandı, henüz değerlendirilmedi. */
        reviewPending: done && !t.rating,
        /** Kişi kendi tamamladığı görevi değerlendiremez. */
        canReview: canManage && done && t.completedById !== access.userId,
        waitingHours: done && !t.rating && t.completedAt ? waitingHours(reviewableSince(t)!, now) : null,
        overdueHours: !done && !waiting && t.dueAt && t.dueAt < now ? Math.floor((now.getTime() - t.dueAt.getTime()) / 3_600_000) : null,
        lastRemindedAt: t.lastRemindedAt,
      };
    });
  }

  /** Kişinin görebildiği görevlerin süzgeci (liste uçları). null: hiçbirini göremez. */
  private async scope(tx: Tx, access: Access, wp: Workplaces): Promise<Prisma.TaskWhereInput | null> {
    const vis = await visibility(tx, access, 'TASK_VIEW');
    if (vis.kind === 'none') return null;
    if (vis.kind === 'own') {
      const branchIds = wp.branches.map((b) => b.id);
      return {
        OR: [
          { assigneeId: access.membershipId },
          { assigneeId: null, targetKind: { not: 'ROLE' }, branchId: { in: branchIds } },
          { assigneeId: null, targetKind: 'ROLE', roleIds: { has: access.roleId }, branchId: { in: branchIds } },
        ],
      };
    }
    // Hesabın tamamı: süzgeç yok. (Prisma `OR` içindeki boş koşulu yok sayar;
    // `{ OR: [{}, { assigneeId }] }` hesap sahibine yalnızca kendi görevlerini döndürüyordu.)
    if (vis.branchIds === 'ALL') return {};
    return { OR: [branchFilter(vis)!, { assigneeId: access.membershipId }] };
  }

  async list(access: Access, q: TaskQueryDto) {
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      const scope = await this.scope(tx, access, wp);
      if (!scope) return [];
      const status = q.status
        ? { status: q.status }
        : { OR: [{ status: 'OPEN' as const }, { status: 'DONE' as const, completedAt: { gte: new Date(Date.now() - (q.assigneeId ? 90 : 7) * DAY) } }] };
      const rows = await tx.task.findMany({
        where: { AND: [scope, status, q.branchId ? { branchId: q.branchId } : {}, q.assigneeId ? { assigneeId: q.assigneeId } : {}] },
        include: TASK_INCLUDE,
        // Açıklar önce; açıkların içinde acil olanlar en üstte.
        orderBy: [{ status: 'asc' }, { urgent: 'desc' }, { dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
        take: 500,
      });
      return this.view(tx, access, rows, wp);
    });
  }

  private async assertAssignee(tx: Tx, assigneeId: string, branchId: string) {
    await loadActiveMember(tx, assigneeId);
    if (!worksAt(await workplacesOf(tx, assigneeId), branchId)) {
      throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
    }
  }

  /** `lock`: görevi değiştiren işler aynı kayıtta sırayla yürür (onay ile geri çekme, son fotoğraf yeri). */
  private async one(tx: Tx, access: Access, id: string, lock = false) {
    if (lock) await tx.$queryRaw(Prisma.sql`SELECT id FROM tasks WHERE id = ${id}::uuid FOR NO KEY UPDATE`);
    const task = await tx.task.findUnique({ where: { id }, include: TASK_INCLUDE });
    if (!task) throw new NotFoundException('Görev bulunamadı.');
    const wp = await workplacesOf(tx, access.membershipId);
    if (!canSeeTask(access, task, wp)) throw new NotFoundException('Görev bulunamadı.');
    return { task, wp };
  }

  /** Hesabın rolleri (rol tabanlı görevde rol seçimi için). Görev yöneticileri. */
  async roles(access: Access) {
    return this.db.run(access, (tx) => tx.role.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }));
  }

  async get(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id);
      const [view] = await this.view(tx, access, [task], wp);
      return view;
    });
  }

  /**
   * Görev açar. Bireysel hedefte her kişiye ayrı görev açılır (birden çok
   * kişi varsa ortak `groupId` ile); yanıt ilk görevi ve açılan görev
   * sayısını verir. `urgentShortcut`: "yeni acil görev" kısayolu.
   */
  /** `link`: görevi başka bir kayda aynı işlemde bağlar. */
  async create(
    access: Access,
    dto: CreateTaskDto,
    opts: { urgentShortcut?: boolean; link?: { before: (tx: Tx) => Promise<void>; after: (tx: Tx, task: { id: string; title: string }) => Promise<void> } } = {},
    now = new Date(),
  ) {
    const request = requestKey(access, opts.urgentShortcut ? ['task', 'urgent'] : ['task'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      await opts.link?.before(tx);
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'TASK_MANAGE', branch, tmsg('Bu şubeye görev verme yetkiniz yok.'));
      if (dto.approvalRequired && !isTaskHq(access, branch)) throw hqOnly('Merkez onayını yalnız işletme ya da hesap düzeyindeki görev yöneticisi isteyebilir.');
      if (request && (await seenRequest(tx, access, request))) {
        const old = await tx.task.findUnique({ where: { id: request.id }, include: TASK_INCLUDE });
        if (!old) requestReused();
        const [view] = await this.view(tx, access, [old], await workplacesOf(tx, access.membershipId));
        return { ...view, createdCount: old.groupId ? await tx.task.count({ where: { groupId: old.groupId } }) : 1, duplicate: true };
      }
      const people = await branchPeople(tx, branch.id);
      const target = await resolveTarget(tx, branch.id, dto, people);
      const template = dto.templateId ? await tx.taskTemplate.findUnique({ where: { id: dto.templateId } }) : null;
      if (dto.templateId && !template) throw new BadRequestException('Şablon bulunamadı.');
      if (template?.archivedAt) throw new BadRequestException('Arşivdeki şablondan görev açılamaz. Önce şablonu arşivden geri alın.');
      const defs = dto.checklist ? readItemDefs(dto.checklist) : template ? readItemDefs(template.items) : [];
      const urgent = opts.urgentShortcut ? dto.urgent !== false : (dto.urgent ?? false);
      // Acil kısayolda son zaman verilmezse görev "şimdi" içindir.
      const dueAt = dto.dueAt ? new Date(dto.dueAt) : opts.urgentShortcut ? now : null;
      const plannedStartAt = dto.plannedStartAt ? new Date(dto.plannedStartAt) : null;
      assertPlannedOrder(plannedStartAt, dueAt);
      const assigneeIds: (string | null)[] = target.kind === 'PERSON' ? target.assigneeIds : [null];
      const groupId = assigneeIds.length > 1 ? randomUUID() : null;
      const created: TaskRow[] = [];
      for (const assigneeId of assigneeIds) {
        created.push(
          await tx.task.create({
            data: {
              // Birden çok kişide ilk görev isteğin kimliğini alır; ötekiler aynı gruptadır.
              id: created.length ? undefined : request?.id,
              accountId: access.accountId,
              branchId: branch.id,
              assigneeId,
              targetKind: target.kind,
              roleIds: target.roleIds,
              title: dto.title,
              description: dto.description || template?.description || null,
              checklist: newChecklist(defs) as unknown as Prisma.InputJsonValue,
              dueAt,
              plannedStartAt,
              photoRequired: dto.photoRequired ?? template?.photoRequired ?? false,
              noteRequired: dto.noteRequired ?? template?.noteRequired ?? false,
              approvalRequired: dto.approvalRequired ?? false,
              urgent,
              groupId,
              templateId: template?.id ?? null,
              createdById: access.userId,
            },
            include: TASK_INCLUDE,
          }),
        );
      }
      await this.notifyCreated(tx, access, created, people, target.silentIds);
      await audit(tx, access, { action: 'task.created', entityType: 'TASK', entityId: created[0].id, meta: { title: dto.title, branchId: branch.id, branchName: branch.name, count: created.length }, request });
      await opts.link?.after(tx, created[0]);
      const [view] = await this.view(tx, access, [created[0]], await workplacesOf(tx, access.membershipId));
      return { ...view, createdCount: created.length };
    }));
  }

  /**
   * Yeni görev bildirimi. Acil görevde hedefteki herkese (ekip görevinde
   * şubede çalışan herkese) "acil" bildirimi gider; kişi başına "bildirim
   * gitmesin" seçimi acil görevde geçerli değildir. Acil olmayan görevde
   * kişiye ve role "size görev verildi" gider; ekip görevi bildirim göndermez.
   */
  private async notifyCreated(tx: Tx, access: Access, tasks: TaskRow[], people: BranchPerson[], silentIds: string[]) {
    for (const task of tasks) {
      if (!task.urgent && task.targetKind === 'TEAM') continue;
      const target = { kind: task.targetKind, assigneeIds: task.assigneeId ? [task.assigneeId] : [], roleIds: task.roleIds, silentIds };
      const recipients = targetMembers(people, target, !task.urgent);
      const due = (lang: Lang) => (task.dueAt ? ` · ${t(lang, 'Son: {saat}', { saat: fmtDue(task.dueAt) })}` : '');
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: task.urgent ? 'TASK_URGENT' : 'TASK_ASSIGNED',
        title: (lang) => task.urgent ? t(lang, 'Acil görev: {baslik}', { baslik: task.title }) : task.targetKind === 'ROLE' ? t(lang, 'Rolünüze görev verildi: {baslik}', { baslik: task.title }) : t(lang, 'Size görev verildi: {baslik}', { baslik: task.title }),
        body: (lang) => `${task.branch.name}${due(lang)}`,
        entityType: 'TASK',
        entityId: task.id,
        branchId: task.branchId,
        recipients,
        exclude: access.membershipId,
      });
    }
  }

  async update(access: Access, id: string, dto: UpdateTaskDto) {
    return this.db.run(access, async (tx) => {
      const { task } = await this.one(tx, access, id, true);
      assertCoversBranch(access, 'TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId }, tmsg('Bu görevi değiştirme yetkiniz yok.'));
      if (dto.fromAssigneeId && (task.status !== 'OPEN' || task.assigneeId !== dto.fromAssigneeId)) throw new ConflictException({ statusCode: 409, code: 'TASK_MOVED', message: 'Görev bu arada bitmiş ya da başkasına verilmiş.' });
      assertNotWaiting(task);
      const approvalChanged = dto.approvalRequired !== undefined && dto.approvalRequired !== task.approvalRequired;
      if (approvalChanged && !isTaskHq(access, { id: task.branchId, businessId: task.branch.businessId })) throw hqOnly('Merkez onayını yalnız işletme ya da hesap düzeyindeki görev yöneticisi isteyebilir.');
      if (approvalChanged && task.status === 'DONE') throw new ConflictException({ statusCode: 409, code: 'TASK_DONE', message: 'Görev tamamlanmış. Onay koşulunu değiştirmek için önce yeniden açın.' });
      if (dto.assigneeId !== undefined && task.targetKind === 'ROLE') throw new BadRequestException('Rol tabanlı görev bir kişiye atanamaz. Yeni bir bireysel görev açın.');
      if (dto.roleIds !== undefined && task.targetKind !== 'ROLE') throw new BadRequestException('Roller yalnızca rol tabanlı görevde değiştirilebilir.');
      if (dto.assigneeId && dto.assigneeId !== task.assigneeId) await this.assertAssignee(tx, dto.assigneeId, task.branchId);
      let roleIds: string[] | undefined;
      if (dto.roleIds !== undefined) {
        roleIds = (await resolveTarget(tx, task.branchId, { targetKind: 'ROLE', roles: dto.roleIds.map((roleId) => ({ roleId })) })).roleIds;
      }
      const previous = readChecklist(task.checklist);
      const checklist = dto.checklist ? mergeChecklist(previous, dto.checklist) : undefined;
      if (task.approvalRequired && !isTaskHq(access, { id: task.branchId, businessId: task.branch.businessId })) {
        // Bugünkü ekran bütün alanları gönderir: yalnız değeri gerçekten değişen alan sayılır.
        const at = (v: string | null | undefined, old: Date | null) => v !== undefined && (v ? new Date(v).getTime() : null) !== (old?.getTime() ?? null);
        const changed =
          (dto.title !== undefined && dto.title !== task.title) ||
          (dto.description !== undefined && (dto.description || null) !== task.description) ||
          at(dto.dueAt, task.dueAt) ||
          at(dto.plannedStartAt, task.plannedStartAt) ||
          (dto.photoRequired !== undefined && dto.photoRequired !== task.photoRequired) ||
          (dto.noteRequired !== undefined && dto.noteRequired !== task.noteRequired) ||
          (!!checklist && checklistDefinitionChanged(previous, checklist));
        if (changed) throw hqOnly('Merkez onaylı görevin içeriğini ve süresini yalnız merkez değiştirir. Görevi bir kişiye atayabilirsiniz.');
      }
      // Listeden çıkarılan maddenin fotoğrafları görevin genel fotoğrafı olur (silinmez).
      if (checklist) {
        const kept = new Set(checklist.map((i) => i.id));
        const orphan = task.photos.filter((p) => p.itemId && !kept.has(p.itemId)).map((p) => p.id);
        if (orphan.length) await tx.taskPhoto.updateMany({ where: { id: { in: orphan } }, data: { itemId: null } });
      }
      // Gönderilmeyen saat yazılmaz: aynı anda değiştirilmişse okunan eski değer onu ezmesin.
      const dueAt = dto.dueAt === undefined ? task.dueAt : dto.dueAt ? new Date(dto.dueAt) : null;
      let plannedStartAt = dto.plannedStartAt === undefined ? task.plannedStartAt : dto.plannedStartAt ? new Date(dto.plannedStartAt) : null;
      if (dto.plannedStartAt === undefined && plannedStartAt && task.dueAt && dueAt && dueAt <= plannedStartAt) {
        // Planlanan başlamayı bilmeyen ekran yalnız son zamanı öne aldı: planlı süre korunur.
        plannedStartAt = new Date(dueAt.getTime() - (task.dueAt.getTime() - plannedStartAt.getTime()));
      }
      if (dto.plannedStartAt !== undefined || dto.dueAt !== undefined) assertPlannedOrder(plannedStartAt, dueAt);
      const updated = await tx.task.update({
        where: { id },
        data: {
          title: dto.title,
          description: dto.description === undefined ? undefined : dto.description || null,
          assigneeId: dto.assigneeId === undefined ? undefined : dto.assigneeId,
          // Atama kaldırılınca ekip görevi, kişi verilince bireysel olur.
          targetKind: dto.assigneeId === undefined ? undefined : dto.assigneeId ? 'PERSON' : 'TEAM',
          roleIds,
          dueAt: dto.dueAt === undefined ? undefined : dueAt,
          plannedStartAt: dto.plannedStartAt === undefined && plannedStartAt === task.plannedStartAt ? undefined : plannedStartAt,
          checklist: checklist as unknown as Prisma.InputJsonValue | undefined,
          photoRequired: dto.photoRequired,
          noteRequired: dto.noteRequired,
          urgent: dto.urgent,
          approvalRequired: dto.approvalRequired,
        },
        include: TASK_INCLUDE,
      });
      if (approvalChanged) await audit(tx, access, { action: 'task.approval_changed', entityType: 'TASK', entityId: id, meta: { title: updated.title, required: updated.approvalRequired, ...changed({ approvalRequired: task.approvalRequired }, { approvalRequired: updated.approvalRequired }) } });
      const becameUrgent = updated.urgent && !task.urgent && updated.status === 'OPEN';
      const reassigned = !!updated.assigneeId && updated.assigneeId !== task.assigneeId;
      if (becameUrgent || reassigned) {
        // Acil yapılan görev hedefteki herkese; kişisi değişen görev yeni kişiye bildirilir.
        await this.notifyCreated(tx, access, [updated], await branchPeople(tx, updated.branchId), []);
      }
      const [view] = await this.view(tx, access, [updated], await workplacesOf(tx, access.membershipId));
      return view;
    });
  }

  async remove(access: Access, id: string) {
    const result = await this.db.run(access, async (tx) => {
      const { task } = await this.one(tx, access, id, true);
      assertCoversBranch(access, 'TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId }, tmsg('Bu görevi silme yetkiniz yok.'));
      if (task.approvalRequired && !isTaskHq(access, { id: task.branchId, businessId: task.branch.businessId })) throw hqOnly('Merkez onaylı görevi yalnız merkez siler.');
      await tx.task.delete({ where: { id } });
      if (task.status === 'OPEN' && task.submittedAt) await this.signalApproval(tx, access, task);
      return { deleted: true };
    });
    // Kayıt silindi: dosyalar da gider (silme başarısız olsa bile görev silinmiştir).
    await this.storage.removeTask(access.accountId, id);
    return result;
  }

  /**
   * Göreve başlandığını yazar ya da geri alır. İlk başlatan kalır: ikinci istek
   * saati ve kişiyi değiştirmez. Görevi tamamlayabilen herkes başlatabilir.
   */
  async setStarted(access: Access, id: string, started: boolean, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id, true);
      if (!canActOnTask(access, task, wp)) throw new ForbiddenException('Bu görev size atanmamış.');
      assertNotWaiting(task);
      await tx.task.updateMany({
        where: { id, status: 'OPEN', ...(started ? { startedAt: null } : {}) },
        data: started ? { startedAt: now, startedById: access.userId } : { startedAt: null, startedById: null },
      });
      const updated = await tx.task.findUniqueOrThrow({ where: { id }, include: TASK_INCLUDE });
      if (updated.status === 'DONE') throw new ConflictException({ statusCode: 409, code: 'TASK_DONE', message: 'Görev tamamlanmış. Başlama saatini değiştirmek için önce yeniden açın.' });
      const [view] = await this.view(tx, access, [updated], wp);
      return view;
    });
  }

  async setDone(access: Access, id: string, done: boolean, note?: string) {
    return this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id, true);
      if (!canActOnTask(access, task, wp)) throw new ForbiddenException('Bu görev size atanmamış.');
      const manager = access.coversBranch('TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId });
      const completionNote = note === undefined ? task.completionNote : note || null;
      const waiting = task.status === 'OPEN' && !!task.submittedAt;
      if (done && task.status !== 'DONE' && !waiting) {
        const block = completionBlock({
          photoRequired: task.photoRequired,
          noteRequired: task.noteRequired,
          photos: task.photos,
          checklist: readChecklist(task.checklist),
          note: completionNote,
        });
        if (block) throw new BadRequestException({ statusCode: 400, ...block });
      }
      // Onay isteyen görev kapanmaz, onaya gider; bekleyen görevde tekrarlanan istek bir şey değiştirmez.
      const submit = done && task.approvalRequired && task.status === 'OPEN';
      if (!done && task.status === 'DONE' && task.approvedAt && !isTaskHq(access, { id: task.branchId, businessId: task.branch.businessId })) {
        throw hqOnly('Merkezin onayladığı görevi yalnız merkez yeniden açar.');
      }
      if (!done && task.status === 'DONE' && task.rating && !manager) {
        throw new ForbiddenException('Değerlendirilmiş görevi yalnızca yönetici yeniden açabilir.');
      }
      const updated = await tx.task.update({
        where: { id },
        data: done
          ? task.status === 'DONE' || waiting
            ? {}
            : submit
              ? { submittedAt: new Date(), submittedById: access.userId, completionNote }
            : { status: 'DONE', completedAt: new Date(), completedById: access.userId, completionNote }
          : // Yeniden açılan görevin değerlendirmesi düşer: yeniden tamamlanınca yeniden değerlendirilir.
            { status: 'OPEN', ...CLEAR_SUBMISSION, completedAt: null, completedById: null, rating: null, reviewComment: null, reviewedById: null, reviewedAt: null },
        include: TASK_INCLUDE,
      });
      if (submit && !waiting) {
        const ref = { id: task.branchId, businessId: task.branch.businessId };
        const by = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'TASK_COMPLETED',
          title: (lang) => t(lang, 'Görev onayınızı bekliyor: {baslik}', { baslik: updated.title }),
          body: (lang) => `${by?.user.fullName ?? t(lang, 'Bir kişi')} · ${updated.branch.name}`,
          entityType: 'TASK',
          entityId: updated.id,
          branchId: updated.branchId,
          recipients: (await memberAccesses(tx, access.accountId)).filter((a) => isTaskHq(a, ref)).map((a) => a.membershipId),
          exclude: access.membershipId,
        });
        this.notifications.signal('TASKS', [access.membershipId, task.assigneeId]);
      }
      if (!done && waiting) await this.signalApproval(tx, access, task);
      if (done && !submit && task.status !== 'DONE') {
        const creator = await tx.membership.findFirst({ where: { userId: updated.createdById, status: 'ACTIVE' }, select: { id: true } });
        const by = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'TASK_COMPLETED',
          title: (lang) => t(lang, 'Görev tamamlandı: {baslik}', { baslik: updated.title }),
          body: (lang) => `${by?.user.fullName ?? t(lang, 'Bir kişi')} · ${updated.branch.name}`,
          entityType: 'TASK',
          entityId: updated.id,
          branchId: updated.branchId,
          recipients: [creator?.id],
          exclude: access.membershipId,
        });
      }
      const [view] = await this.view(tx, access, [updated], wp);
      return view;
    });
  }

  /** Onay kuyruğundan çıkan görev: kuyruğu gören merkezin ve işi gönderenin açık ekranları tazelenir. */
  private async signalApproval(tx: Tx, access: Access, task: TaskRow) {
    const ref = { id: task.branchId, businessId: task.branch.businessId };
    const people = (await memberAccesses(tx, access.accountId)).filter((a) => isTaskHq(a, ref) || a.userId === task.submittedById).map((a) => a.membershipId);
    this.notifications.signal('TASKS', [...people, access.membershipId, task.assigneeId]);
  }

  /** Merkezin kararı: `returnReason` null ise onaylar, değilse gerekçeyle şubeye geri gönderir. */
  async decide(access: Access, id: string, returnReason: string | null, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id, true);
      if (!isTaskHq(access, { id: task.branchId, businessId: task.branch.businessId })) throw hqOnly('Görevi yalnız işletme ya da hesap düzeyindeki görev yöneticisi onaylar.');
      if (task.status !== 'OPEN' || !task.submittedAt) throw new ConflictException({ statusCode: 409, code: 'TASK_NOT_SUBMITTED', message: 'Görev onay beklemiyor; karar verilmiş ya da geri çekilmiş olabilir.' });
      if (task.submittedById === access.userId) throw new ForbiddenException({ statusCode: 403, code: 'TASK_OWN_SUBMISSION', message: 'Kendi bitirdiğiniz görevi onaylayamazsınız.' });
      const approved = returnReason === null;
      const updated = await tx.task.update({
        where: { id },
        data: approved
          ? { status: 'DONE', completedAt: task.submittedAt, completedById: task.submittedById, approvedAt: now, approvedById: access.userId }
          : { ...CLEAR_SUBMISSION, returnedAt: now, returnedById: access.userId, returnReason },
        include: TASK_INCLUDE,
      });
      await audit(tx, access, { action: approved ? 'task.approved' : 'task.returned', entityType: 'TASK', entityId: id, meta: { title: task.title, submittedAt: task.submittedAt.toISOString(), ...(approved ? {} : { reason: returnReason }) } });
      const submitter = task.submittedById ? await tx.membership.findFirst({ where: { userId: task.submittedById, status: 'ACTIVE' }, select: { id: true } }) : null;
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: approved ? 'TASK_REVIEWED' : 'TASK_ASSIGNED',
        title: (lang) => (approved ? t(lang, 'Göreviniz onaylandı: {baslik}', { baslik: task.title }) : t(lang, 'Göreviniz geri gönderildi: {baslik}', { baslik: task.title })),
        body: [task.branch.name, returnReason].filter(Boolean).join(' · ').slice(0, 300),
        entityType: 'TASK',
        entityId: id,
        branchId: task.branchId,
        recipients: [submitter?.id ?? null, task.assigneeId],
        exclude: access.membershipId,
      });
      await this.signalApproval(tx, access, task);
      if (approved && task.submittedById) {
        const late = { id, branchId: task.branchId, businessId: task.branch.businessId, completedAt: task.submittedAt, completedById: task.submittedById, approvedAt: now };
        onCommit(() => this.bonus.lateTaskApproved(access, late));
      }
      const [view] = await this.view(tx, access, [updated], wp);
      return view;
    });
  }

  /** Kişinin merkez olarak kapsadığı şubelerde onay bekleyen görevler. */
  async approvalQueue(access: Access, q: TaskQueueQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'TASK_MANAGE');
      const scope = access.scopeOf('TASK_MANAGE');
      if (vis.kind !== 'branches' || (scope !== 'ACCOUNT' && scope !== 'BUSINESS')) return { count: 0, tasks: [] };
      const where: Prisma.TaskWhereInput = { AND: [branchFilter(vis) ?? {}, q.branchId ? { branchId: q.branchId } : {}], status: 'OPEN', submittedAt: { not: null } };
      const [count, rows] = await Promise.all([tx.task.count({ where }), tx.task.findMany({ where, include: TASK_INCLUDE, orderBy: { submittedAt: 'asc' }, take: 300 })]);
      return { count, tasks: await this.view(tx, access, rows, await workplacesOf(tx, access.membershipId), now) };
    });
  }

  /** Kontrol listesi maddesi: işaretle / işareti kaldır ve (isteğe bağlı) not yaz. */
  async setChecklistItem(access: Access, id: string, index: number, change: { done?: boolean; note?: string | null }) {
    return this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id, true);
      if (!canActOnTask(access, task, wp)) throw new ForbiddenException('Bu görev size atanmamış.');
      assertNotWaiting(task);
      const items = readChecklist(task.checklist);
      if (index < 0 || index >= items.length) throw new BadRequestException('Kontrol listesinde böyle bir madde yok.');
      const item = items[index];
      if (change.done === undefined && change.note === undefined) throw new BadRequestException('İşaret ya da not gönderin.');
      let next: ChecklistItem = { ...item };
      if (change.note !== undefined) next.note = change.note ? change.note : null;
      if (change.done !== undefined && change.done !== item.done) {
        if (change.done && item.photoRequired && !task.photos.some((p) => p.itemId === item.id)) {
          throw new BadRequestException({
            statusCode: 400,
            code: 'ITEM_PHOTO_REQUIRED',
            message: tmsg('"{madde}" maddesi fotoğraf istiyor. İşaretlemeden önce bu maddeye fotoğraf ekleyin.', { madde: item.text }),
          });
        }
        const by = change.done ? await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } }) : null;
        next = { ...next, done: change.done, doneAt: change.done ? new Date().toISOString() : null, doneByName: change.done ? (by?.user.fullName ?? null) : null };
      }
      items[index] = next;
      const updated = await tx.task.update({ where: { id }, data: { checklist: items as unknown as Prisma.InputJsonValue }, include: TASK_INCLUDE });
      const [view] = await this.view(tx, access, [updated], wp);
      return view;
    });
  }

  // ---------------------------------------------------------------------------
  // Fotoğraflar (31. aşama; 43. aşama: madde düzeyinde)
  // ---------------------------------------------------------------------------

  /**
   * Göreve fotoğraf ekler. Görevi tamamlayabilen kişi, görev açıkken
   * ekleyebilir. `itemId` verilirse fotoğraf o kontrol listesi maddesine bağlanır.
   */
  async addPhoto(access: Access, id: string, file: UploadedPhoto | undefined, itemId?: string) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Fotoğraf seçin.');
    if (file.size > maxPhotoBytes()) throw new BadRequestException(tmsg('Fotoğraf en fazla {mb} MB olabilir.', { mb: Math.round(maxPhotoBytes() / 1024 / 1024) }));
    const image = detectImage(file.buffer);
    if (!image) throw new BadRequestException({ statusCode: 400, code: 'PHOTO_TYPE', message: 'Yalnızca JPEG, PNG ya da WebP fotoğraf yüklenebilir.' });
    const photoId = randomUUID();
    const key = TaskPhotoStorage.keyFor(access.accountId, id, photoId, image.ext);
    let written = false;
    try {
      return await this.db.run(access, async (tx) => {
        const { task, wp } = await this.one(tx, access, id, true);
        if (!canActOnTask(access, task, wp)) throw new ForbiddenException('Bu görev size atanmamış.');
        assertNotWaiting(task);
        if (task.status === 'DONE') throw new BadRequestException('Tamamlanan göreve fotoğraf eklenemez. Önce yeniden açın.');
        if (itemId) {
          if (!readChecklist(task.checklist).some((i) => i.id === itemId)) throw new BadRequestException('Kontrol listesinde böyle bir madde yok.');
          if (task.photos.filter((p) => p.itemId === itemId).length >= MAX_PHOTOS_PER_ITEM) {
            throw new BadRequestException(tmsg('Bir maddeye en fazla {adet} fotoğraf eklenebilir.', { adet: MAX_PHOTOS_PER_ITEM }));
          }
        } else if (task.photos.filter((p) => !p.itemId).length >= MAX_PHOTOS_PER_TASK) {
          throw new BadRequestException(tmsg('Bir göreve en fazla {adet} fotoğraf eklenebilir.', { adet: MAX_PHOTOS_PER_TASK }));
        }
        if (task.photos.length >= MAX_PHOTOS_TOTAL) throw new BadRequestException(tmsg('Bir görevde toplam en fazla {adet} fotoğraf olabilir.', { adet: MAX_PHOTOS_TOTAL }));
        await tx.taskPhoto.create({
          data: { id: photoId, accountId: access.accountId, taskId: id, storageKey: key, mimeType: image.mime, sizeBytes: file.size, uploadedById: access.userId, itemId: itemId ?? null },
        });
        // Dosya işlem içinde yazılır: yazılamazsa kayıt da geri alınır.
        await this.storage.save(key, file.buffer);
        written = true;
        const updated = await tx.task.findUniqueOrThrow({ where: { id }, include: TASK_INCLUDE });
        const [view] = await this.view(tx, access, [updated], wp);
        return view;
      });
    } catch (e) {
      // İşlem kaydedilemediyse yazılan dosya artık sahipsiz: sil.
      if (written) await this.storage.remove([key]);
      throw e;
    }
  }

  /** Fotoğrafı kaldırır: görev açıkken, yükleyen kişi ya da görevi yöneten. */
  async removePhoto(access: Access, id: string, photoId: string) {
    let key: string | null = null;
    const result = await this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id, true);
      const photo = await tx.taskPhoto.findFirst({ where: { id: photoId, taskId: id } });
      if (!photo) throw new NotFoundException('Fotoğraf bulunamadı.');
      const manager = access.coversBranch('TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId });
      if (!manager && (photo.uploadedById !== access.userId || !canActOnTask(access, task, wp))) {
        throw new ForbiddenException('Bu fotoğrafı yalnızca yükleyen kişi ya da yönetici kaldırabilir.');
      }
      assertNotWaiting(task);
      if (task.status === 'DONE') throw new BadRequestException('Tamamlanan görevin fotoğrafı kaldırılamaz. Önce yeniden açın.');
      await tx.taskPhoto.delete({ where: { id: photo.id } });
      key = photo.storageKey;
      // Fotoğraf isteyen maddenin son fotoğrafı kaldırıldıysa maddenin işareti de kalkar.
      if (photo.itemId) {
        const items = readChecklist(task.checklist);
        const idx = items.findIndex((i) => i.id === photo.itemId);
        const left = task.photos.filter((p) => p.itemId === photo.itemId && p.id !== photo.id).length;
        if (idx >= 0 && items[idx].photoRequired && items[idx].done && left === 0) {
          items[idx] = { ...items[idx], done: false, doneAt: null, doneByName: null };
          await tx.task.update({ where: { id }, data: { checklist: items as unknown as Prisma.InputJsonValue } });
        }
      }
      const updated = await tx.task.findUniqueOrThrow({ where: { id }, include: TASK_INCLUDE });
      const [view] = await this.view(tx, access, [updated], wp);
      return view;
    });
    if (key) await this.storage.remove([key]);
    return result;
  }

  /** Fotoğraf dosyası: görevi görebilen herkes görebilir. */
  async photoFile(access: Access, id: string, photoId: string): Promise<{ data: Buffer; mimeType: string }> {
    const photo = await this.db.run(access, async (tx) => {
      await this.one(tx, access, id);
      const p = await tx.taskPhoto.findFirst({ where: { id: photoId, taskId: id }, select: { storageKey: true, mimeType: true } });
      if (!p) throw new NotFoundException('Fotoğraf bulunamadı.');
      return p;
    });
    try {
      return { data: await this.storage.read(photo.storageKey), mimeType: photo.mimeType };
    } catch {
      throw new NotFoundException('Fotoğraf dosyası bulunamadı.');
    }
  }

  // ---------------------------------------------------------------------------
  // Dosyalar: PDF ve görsel
  // ---------------------------------------------------------------------------

  /** Dosyayı yükleyen kişi ya da görevi yöneten kaldırır; merkez onaylı görevde yönetici merkezdir. */
  private canRemoveFile(access: Access, task: TaskRow, file: { uploadedById: string }, wp: Workplaces): boolean {
    const ref = { id: task.branchId, businessId: task.branch.businessId };
    if (task.approvalRequired ? isTaskHq(access, ref) : access.coversBranch('TASK_MANAGE', ref)) return true;
    return file.uploadedById === access.userId && canActOnTask(access, task, wp);
  }

  /** Göreve dosya ekler: görevi tamamlayabilen kişi, görev açıkken. */
  async addFile(access: Access, id: string, file: UploadedTaskFile | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Dosya seçin.');
    const kind = inspectTaskFile(file);
    const fileId = randomUUID();
    const key = TaskPhotoStorage.keyFor(access.accountId, id, fileId, kind.ext);
    let written = false;
    try {
      return await this.db.run(access, async (tx) => {
        const { task, wp } = await this.one(tx, access, id, true);
        if (!canActOnTask(access, task, wp)) throw new ForbiddenException('Bu görev size atanmamış.');
        assertNotWaiting(task);
        if (task.status === 'DONE') throw new BadRequestException('Tamamlanan görevin dosyaları değişmez. Önce yeniden açın.');
        if (task.files.length >= TASK_FILES.max) throw new BadRequestException(tmsg('Bir göreve en fazla {adet} dosya eklenebilir.', { adet: TASK_FILES.max }));
        await tx.taskFile.create({ data: { id: fileId, accountId: access.accountId, taskId: id, storageKey: key, fileName: kind.name, mimeType: kind.mime, sizeBytes: file.size, uploadedById: access.userId } });
        // Dosya işlem içinde yazılır: yazılamazsa kayıt da geri alınır.
        await this.storage.save(key, file.buffer);
        written = true;
        const updated = await tx.task.findUniqueOrThrow({ where: { id }, include: TASK_INCLUDE });
        const [view] = await this.view(tx, access, [updated], wp);
        return view;
      });
    } catch (e) {
      if (written) await this.storage.remove([key]);
      throw e;
    }
  }

  async removeFile(access: Access, id: string, fileId: string) {
    let key: string | null = null;
    const result = await this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id, true);
      const file = await tx.taskFile.findFirst({ where: { id: fileId, taskId: id } });
      if (!file) throw new NotFoundException('Dosya bulunamadı.');
      if (!this.canRemoveFile(access, task, file, wp)) throw new ForbiddenException('Bu dosyayı yalnız yükleyen kişi ya da görevin yöneticisi kaldırabilir.');
      assertNotWaiting(task);
      if (task.status === 'DONE') throw new BadRequestException('Tamamlanan görevin dosyaları değişmez. Önce yeniden açın.');
      await tx.taskFile.delete({ where: { id: fileId } });
      key = file.storageKey;
      const updated = await tx.task.findUniqueOrThrow({ where: { id }, include: TASK_INCLUDE });
      const [view] = await this.view(tx, access, [updated], wp);
      return view;
    });
    if (key) await this.storage.remove([key]);
    return result;
  }

  /** Dosyanın kendisi: görevi görebilen herkes açabilir. */
  async file(access: Access, id: string, fileId: string): Promise<{ data: Buffer; mimeType: string; name: string }> {
    const file = await this.db.run(access, async (tx) => {
      await this.one(tx, access, id);
      const f = await tx.taskFile.findFirst({ where: { id: fileId, taskId: id }, select: { storageKey: true, mimeType: true, fileName: true } });
      if (!f) throw new NotFoundException('Dosya bulunamadı.');
      return f;
    });
    try {
      return { data: await this.storage.read(file.storageKey), mimeType: file.mimeType, name: file.fileName };
    } catch {
      throw new NotFoundException('Dosya bulunamadı.');
    }
  }

  // ---------------------------------------------------------------------------
  // Yönetici değerlendirmesi (43. aşama)
  // ---------------------------------------------------------------------------

  /** Tamamlanan görevi 1–5 puan ve yorumla değerlendirir; tamamlayana bildirim gider. */
  async review(access: Access, id: string, dto: ReviewTaskDto) {
    return this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id, true);
      assertCoversBranch(access, 'TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId }, tmsg('Bu görevi değerlendirme yetkiniz yok.'));
      if (task.status !== 'DONE') throw new BadRequestException('Yalnızca tamamlanan görev değerlendirilir.');
      if (task.completedById === access.userId) throw new ForbiddenException('Kendi tamamladığınız görevi değerlendiremezsiniz.');
      const first = !task.rating;
      const updated = await tx.task.update({
        where: { id },
        data: { rating: dto.rating, reviewComment: dto.comment || null, reviewedById: access.userId, reviewedAt: new Date() },
        include: TASK_INCLUDE,
      });
      await audit(tx, access, {
        action: first ? 'task.reviewed' : 'task.review_updated',
        entityType: 'TASK',
        entityId: id,
        meta: { title: task.title, rating: dto.rating, ...(task.rating ? { previousRating: task.rating } : {}) },
      });
      if (task.completedById && (first || task.rating !== dto.rating || (task.reviewComment ?? '') !== (dto.comment ?? ''))) {
        const completer = await tx.membership.findFirst({ where: { userId: task.completedById, status: 'ACTIVE' }, select: { id: true } });
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'TASK_REVIEWED',
          title: (lang) => t(lang, 'Göreviniz değerlendirildi: {baslik}', { baslik: task.title }),
          body: `${dto.rating} / 5${dto.comment ? ` · ${dto.comment}` : ''}`,
          entityType: 'TASK',
          entityId: id,
          branchId: task.branchId,
          recipients: [completer?.id],
          exclude: access.membershipId,
        });
      }
      const [view] = await this.view(tx, access, [updated], wp);
      return view;
    });
  }

  /** Değerlendirmeyi geri alır: görev yeniden "değerlendirme bekleyen" kuyruğuna düşer. */
  async clearReview(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id, true);
      assertCoversBranch(access, 'TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId }, tmsg('Bu görevi değerlendirme yetkiniz yok.'));
      if (!task.rating) throw new BadRequestException('Bu görev değerlendirilmemiş.');
      const updated = await tx.task.update({
        where: { id },
        data: { rating: null, reviewComment: null, reviewedById: null, reviewedAt: null },
        include: TASK_INCLUDE,
      });
      await audit(tx, access, { action: 'task.review_removed', entityType: 'TASK', entityId: id, meta: { title: task.title, rating: task.rating } });
      const [view] = await this.view(tx, access, [updated], wp);
      return view;
    });
  }

  /**
   * "Değerlendirme bekleyen" kuyruğu: son 30 günde tamamlanmış (merkez onaylıysa onaylanmış), puan
   * verilmemiş görevler (yöneticinin kapsadığı şubelerde, en çok bekleyen
   * üstte). Kişinin kendi tamamladıkları kuyruğa girmez.
   */
  async reviewQueue(access: Access, q: TaskQueueQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'TASK_MANAGE');
      const empty = { summary: { pending: 0, late: 0, reviewed7: 0, averageRating30: null as number | null, lateAfterHours: REVIEW_LATE_HOURS }, tasks: [] };
      if (vis.kind !== 'branches') return empty;
      const base: Prisma.TaskWhereInput = { AND: [branchFilter(vis) ?? {}, q.branchId ? { branchId: q.branchId } : {}], status: 'DONE' };
      const since = new Date(now.getTime() - 30 * DAY);
      const [rows, reviewed] = await Promise.all([
        tx.task.findMany({
          where: { ...base, rating: null, ...reviewableIn({ gte: since }), NOT: { completedById: access.userId } },
          include: TASK_INCLUDE,
          orderBy: { completedAt: 'asc' },
          take: 300,
        }),
        tx.task.findMany({ where: { ...base, rating: { not: null }, reviewedAt: { gte: since } }, select: { rating: true, reviewedAt: true } }),
      ]);
      rows.sort((a, b) => reviewableSince(a)!.getTime() - reviewableSince(b)!.getTime());
      const tasks = await this.view(tx, access, rows, await workplacesOf(tx, access.membershipId), now);
      return {
        summary: {
          pending: tasks.length,
          late: tasks.filter((t) => (t.waitingHours ?? 0) >= REVIEW_LATE_HOURS).length,
          reviewed7: reviewed.filter((r) => r.reviewedAt && r.reviewedAt.getTime() >= now.getTime() - 7 * DAY).length,
          averageRating30: average(reviewed.map((r) => r.rating!)),
          lateAfterHours: REVIEW_LATE_HOURS,
        },
        tasks,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Gecikme (43. aşama): veri ve elle hatırlatma. Zamanlanmış hatırlatma 42. aşamada.
  // ---------------------------------------------------------------------------

  /**
   * Süresi geçmiş açık görevler ve geciken değerlendirmeler. Hatırlatma
   * zamanlayıcısı (42. aşama) ve panel bu uçtan beslenir.
   */
  async overdue(access: Access, q: TaskQueueQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'TASK_MANAGE');
      if (vis.kind !== 'branches') return { tasks: [], lateReviews: 0, remindCooldownMinutes: REMIND_COOLDOWN_MINUTES };
      const where: Prisma.TaskWhereInput = { AND: [branchFilter(vis) ?? {}, q.branchId ? { branchId: q.branchId } : {}] };
      const [rows, lateReviews] = await Promise.all([
        tx.task.findMany({ where: { ...where, status: 'OPEN', submittedAt: null, dueAt: { lt: now } }, include: TASK_INCLUDE, orderBy: { dueAt: 'asc' }, take: 300 }),
        tx.task.count({
          where: {
            ...where,
            status: 'DONE',
            rating: null,
            ...reviewableIn({ lt: new Date(now.getTime() - REVIEW_LATE_HOURS * 3_600_000), gte: new Date(now.getTime() - 30 * DAY) }),
            NOT: { completedById: access.userId },
          },
        }),
      ]);
      const cooldown = REMIND_COOLDOWN_MINUTES * 60_000;
      const tasks = (await this.view(tx, access, rows, await workplacesOf(tx, access.membershipId), now)).map((t) => ({
        ...t,
        canRemind: !t.lastRemindedAt || now.getTime() - new Date(t.lastRemindedAt).getTime() >= cooldown,
      }));
      return { tasks, lateReviews, remindCooldownMinutes: REMIND_COOLDOWN_MINUTES };
    });
  }

  /** Süresi geçmiş açık görev için hedefteki kişilere hatırlatma bildirimi gönderir. */
  async remind(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const { task } = await this.one(tx, access, id);
      assertCoversBranch(access, 'TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId }, tmsg('Bu görev için hatırlatma gönderme yetkiniz yok.'));
      assertNotWaiting(task);
      if (task.status !== 'OPEN' || !task.dueAt || task.dueAt >= now) throw new BadRequestException('Hatırlatma yalnızca süresi geçmiş açık görev için gönderilir.');
      if (task.lastRemindedAt && now.getTime() - task.lastRemindedAt.getTime() < REMIND_COOLDOWN_MINUTES * 60_000) {
        throw new ConflictException({
          statusCode: 409,
          code: 'REMIND_TOO_SOON',
          message: tmsg('Bu görev için az önce hatırlatma gönderildi. {dk} dakika sonra yeniden gönderebilirsiniz.', { dk: REMIND_COOLDOWN_MINUTES }),
        });
      }
      const people = await branchPeople(tx, task.branchId);
      const recipients = targetMembers(people, { kind: task.targetKind, assigneeIds: task.assigneeId ? [task.assigneeId] : [], roleIds: task.roleIds });
      const dueText = fmtDue(task.dueAt);
      const sent = await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'TASK_OVERDUE',
        title: (lang) => t(lang, 'Geciken görev: {baslik}', { baslik: task.title }),
        body: (lang) => t(lang, '{sube} · Son zamanı {saat} idi', { sube: task.branch.name, saat: dueText }),
        entityType: 'TASK',
        entityId: task.id,
        branchId: task.branchId,
        recipients,
        exclude: access.membershipId,
      });
      await tx.task.update({ where: { id }, data: { lastRemindedAt: now } });
      return { sent, lastRemindedAt: now };
    });
  }

  // ---------------------------------------------------------------------------
  // Görev takvimi
  // ---------------------------------------------------------------------------

  /**
   * Tarih aralığındaki görevler (iki gün dahil, şubenin yerel günleri). Görevin
   * günü: sabit mesai ve tekrar görevinde o gün, yoksa planlanan başlama, son
   * zaman ya da açıldığı gün. Kimin neyi gördüğü görev listesiyle aynıdır.
   */
  async calendar(access: Access, q: TaskCalendarQueryDto) {
    const from = parseDay(q.from);
    const to = parseDay(q.to);
    if (!from || !to) throw new BadRequestException('Tarih aralığı geçersiz.');
    if (to < from) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');
    if (daysInclusive(from, to) > MAX_CALENDAR_DAYS) throw new BadRequestException(tmsg('Tarih aralığı en fazla {gun} gün olabilir.', { gun: MAX_CALENDAR_DAYS }));
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      const scope = await this.scope(tx, access, wp);
      const branches = await tx.branch.findMany({
        where: { archivedAt: null, business: { archivedAt: null }, ...(q.branchId ? { id: q.branchId } : {}) },
        select: { id: true, timezone: true, business: { select: { timezone: true } } },
      });
      const zones = new Map<string, string[]>();
      for (const b of branches) zones.set(branchTimeZone(b), [...(zones.get(branchTimeZone(b)) ?? []), b.id]);
      const windows: Prisma.TaskWhereInput[] = [...zones].map(([tz, ids]) => {
        const at = { gte: dayStartIn(from, tz), lt: dayStartIn(new Date(to.getTime() + DAY), tz) };
        return {
          branchId: { in: ids },
          OR: [
            { occurrenceDate: { gte: from, lte: to } },
            { occurrenceDate: null, plannedStartAt: at },
            { occurrenceDate: null, plannedStartAt: null, dueAt: at },
            { occurrenceDate: null, plannedStartAt: null, dueAt: null, createdAt: at },
          ],
        };
      });
      const found = scope && windows.length
        ? await tx.task.findMany({
            where: { AND: [scope, { OR: windows }, q.membershipId ? { assigneeId: q.membershipId } : {}] },
            include: TASK_INCLUDE,
            orderBy: [{ plannedStartAt: { sort: 'asc', nulls: 'last' } }, { dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
            take: MAX_CALENDAR_TASKS + 1,
          })
        : [];
      const rows = found.slice(0, MAX_CALENDAR_TASKS);
      const items = (await this.view(tx, access, rows, wp)).map((t, i) => ({
        ...t,
        day: t.occurrenceDate ?? dayIn(t.plannedStartAt ?? t.dueAt ?? t.createdAt, branchTimeZone(rows[i].branch)),
      }));
      const when = (t: (typeof items)[number]) => (t.plannedStartAt ?? t.dueAt)?.getTime() ?? Infinity;
      items.sort((a, b) => a.day.localeCompare(b.day) || (when(a) === when(b) ? 0 : when(a) - when(b)));
      const sum = (pick: (t: (typeof items)[number]) => number | null) => items.reduce((n, t) => n + (pick(t) ?? 0), 0);
      const done = items.filter((t) => t.status === 'DONE').length;
      const inProgress = items.filter((t) => t.status === 'OPEN' && t.startedAt).length;
      return {
        from: q.from,
        to: q.to,
        /** Aralıkta gösterilenden fazla görev var; aralığı daraltın. */
        truncated: found.length > rows.length,
        summary: { total: items.length, open: items.length - done, inProgress, done, plannedMinutes: sum((t) => t.plannedMinutes), actualMinutes: sum((t) => t.actualMinutes) },
        items,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Günün görevleri (43. aşama)
  // ---------------------------------------------------------------------------

  /**
   * Seçilen günün görevleri: o gün için açılan (tekrarlı), son zamanı o güne
   * düşen ya da (son zamanı yoksa) o gün açılan görevler. Bugüne bakılıyorsa
   * önceki günlerden kalan gecikmiş ve süresiz açık görevler de gelir
   * (`carried`). Gün, hedef türü ve rol süzgeci vardır; rol süzgeci rol
   * tabanlı görevleri ve o roldeki kişilere atanmış bireysel görevleri getirir.
   */
  async day(access: Access, q: TaskDayQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      const scope = await this.scope(tx, access, wp);
      const branches = await tx.branch.findMany({
        where: { archivedAt: null, business: { archivedAt: null } },
        select: { id: true, timezone: true, business: { select: { timezone: true } } },
      });
      const zones = new Map<string, string[]>();
      for (const b of branches) {
        const tz = branchTimeZone(b);
        zones.set(tz, [...(zones.get(tz) ?? []), b.id]);
      }
      const firstZone = [...zones.keys()][0] ?? 'Europe/Istanbul';
      const today = dayIn(now, firstZone);
      const day = q.day ?? today;
      const date = parseDay(day);
      if (!date) throw new BadRequestException('Gün geçersiz.');
      const shift = (n: number) => new Date(date.getTime() + n * DAY).toISOString().slice(0, 10);
      // Rol listesi süzgeç içindir; yalnızca görev yöneticisine verilir.
      const roles = access.has('TASK_MANAGE') ? await tx.role.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [];
      const meta = { day, today, isToday: day === today, previousDay: shift(-1), nextDay: shift(1), roles, acceptsApproval: true, files: TASK_FILES };
      const emptySummary = { total: 0, done: 0, open: 0, overdue: 0, urgent: 0, carried: 0, awaitingApproval: 0, reviewPending: 0, completionRate: 0, byKind: { TEAM: 0, PERSON: 0, ROLE: 0 } };
      if (!scope) return { ...meta, summary: emptySummary, tasks: [] };

      const windows: Prisma.TaskWhereInput[] = [];
      for (const [tz, ids] of zones) {
        const start = dayStartIn(date, tz);
        const end = dayStartIn(new Date(date.getTime() + DAY), tz);
        const inDay: Prisma.TaskWhereInput[] = [
          { occurrenceDate: date },
          { occurrenceDate: null, dueAt: { gte: start, lt: end } },
          { occurrenceDate: null, dueAt: null, createdAt: { gte: start, lt: end } },
        ];
        // Bugün: önceki günlerden kalan açık işler de görünür.
        if (day === dayIn(now, tz)) {
          inDay.push(
            { status: 'OPEN', dueAt: { lt: start } },
            { status: 'OPEN', dueAt: null, occurrenceDate: { lt: date } },
            { status: 'OPEN', dueAt: null, occurrenceDate: null, createdAt: { lt: start } },
          );
        }
        windows.push({ branchId: { in: ids }, OR: inDay });
      }
      let roleFilter: Prisma.TaskWhereInput = {};
      if (q.roleId) {
        const holders = await tx.membership.findMany({ where: { roleId: q.roleId }, select: { id: true } });
        roleFilter = { OR: [{ targetKind: 'ROLE', roleIds: { has: q.roleId } }, { assigneeId: { in: holders.map((h) => h.id) } }] };
      }
      const rows = windows.length
        ? await tx.task.findMany({
            where: { AND: [scope, { OR: windows }, q.branchId ? { branchId: q.branchId } : {}, q.targetKind ? { targetKind: q.targetKind } : {}, roleFilter] },
            include: TASK_INCLUDE,
            orderBy: [{ status: 'asc' }, { urgent: 'desc' }, { dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
            take: 1000,
          })
        : [];
      const startOf = new Map<string, Date>();
      for (const b of branches) startOf.set(b.id, dayStartIn(date, branchTimeZone(b)));
      const tasks = (await this.view(tx, access, rows, wp, now)).map((t, i) => {
        const row = rows[i];
        const start = startOf.get(t.branchId) ?? date;
        // Önceki günlerden kalan iş: o güne ait değil ama hâlâ açık.
        const carried = row.occurrenceDate ? row.occurrenceDate.getTime() < date.getTime() : row.dueAt ? row.dueAt < start : row.createdAt < start;
        return { ...t, carried };
      });
      const done = tasks.filter((t) => t.status === 'DONE').length;
      const summary = {
        total: tasks.length,
        done,
        open: tasks.length - done,
        overdue: tasks.filter((t) => t.overdueHours !== null).length,
        urgent: tasks.filter((t) => t.urgent && t.status === 'OPEN').length,
        carried: tasks.filter((t) => t.carried).length,
        awaitingApproval: tasks.filter((t) => t.awaitingApproval).length,
        reviewPending: tasks.filter((t) => t.reviewPending).length,
        completionRate: pct(done, tasks.length),
        byKind: {
          TEAM: tasks.filter((t) => t.targetKind === 'TEAM').length,
          PERSON: tasks.filter((t) => t.targetKind === 'PERSON').length,
          ROLE: tasks.filter((t) => t.targetKind === 'ROLE').length,
        },
      };
      return { ...meta, summary, tasks };
    });
  }
}
