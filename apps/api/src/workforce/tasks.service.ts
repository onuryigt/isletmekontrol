import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DAY } from './dates';
import { describeRule, RecurrenceFrequency } from './task-recurrence';
import { detectImage, MAX_PHOTOS_PER_TASK, maxPhotoBytes, TaskPhotoStorage } from './task-photo-storage';
import { CreateTaskDto, TaskQueryDto, UpdateTaskDto } from './dto';
import {
  assertCoversBranch,
  branchFilter,
  loadActiveMember,
  loadBranch,
  visibility,
  Workplaces,
  workplacesOf,
  worksAt,
} from './workplace';

export interface ChecklistItem {
  text: string;
  done: boolean;
}

const TASK_INCLUDE = {
  branch: { select: { name: true, businessId: true } },
  assignee: { select: { user: { select: { fullName: true } } } },
  photos: { select: { id: true, createdAt: true, uploadedById: true }, orderBy: { createdAt: 'asc' } },
  recurrence: { select: { frequency: true, weekdays: true, dueTime: true } },
} as const;

/** Yüklenen dosya (multer, bellekte). */
export interface UploadedPhoto {
  buffer: Buffer;
  size: number;
}

type TaskRow = {
  id: string;
  branchId: string;
  assigneeId: string | null;
  title: string;
  description: string | null;
  checklist: unknown;
  dueAt: Date | null;
  status: 'OPEN' | 'DONE';
  completedAt: Date | null;
  completedById: string | null;
  createdAt: Date;
  createdById: string;
  photoRequired: boolean;
  recurrenceId: string | null;
  occurrenceDate: Date | null;
  branch: { name: string; businessId: string };
  assignee: { user: { fullName: string } } | null;
  photos: { id: string; createdAt: Date; uploadedById: string }[];
  recurrence: { frequency: RecurrenceFrequency; weekdays: number[]; dueTime: string | null } | null;
};

function readChecklist(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((i): i is ChecklistItem => !!i && typeof i.text === 'string')
    .map((i) => ({ text: i.text, done: i.done === true }));
}

/** Kişi bu görevi tamamlayabilir / kontrol listesini işaretleyebilir mi? */
export function canActOnTask(
  access: Access,
  task: { branchId: string; assigneeId: string | null; branch: { businessId: string } },
  wp: Workplaces,
): boolean {
  const branch = { id: task.branchId, businessId: task.branch.businessId };
  if (access.coversBranch('TASK_MANAGE', branch)) return true;
  if (task.assigneeId) return task.assigneeId === access.membershipId;
  return worksAt(wp, task.branchId) || access.coversBranch('TASK_VIEW', branch);
}

/**
 * Görevler. Yönetici (TASK_MANAGE) bir şubeye görev açar, isterse bir
 * kişiye atar. Atanmamış görev o şubede çalışan herkese açıktır.
 */
@Injectable()
export class TasksService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly storage: TaskPhotoStorage,
  ) {}

  private async view(tx: Tx, access: Access, rows: TaskRow[], wp: Workplaces) {
    const completerIds = [
      ...new Set([...rows.map((r) => r.completedById), ...rows.flatMap((r) => r.photos.map((p) => p.uploadedById))].filter((id): id is string => !!id)),
    ];
    const completers = completerIds.length
      ? await tx.membership.findMany({ where: { userId: { in: completerIds } }, select: { userId: true, user: { select: { fullName: true } } } })
      : [];
    const names = new Map(completers.map((m) => [m.userId, m.user.fullName]));
    return rows.map((t) => ({
      id: t.id,
      branchId: t.branchId,
      branchName: t.branch.name,
      assigneeId: t.assigneeId,
      assigneeName: t.assignee?.user.fullName ?? null,
      title: t.title,
      description: t.description,
      checklist: readChecklist(t.checklist),
      dueAt: t.dueAt,
      status: t.status,
      completedAt: t.completedAt,
      completedByName: t.completedById ? (names.get(t.completedById) ?? null) : null,
      createdAt: t.createdAt,
      canManage: access.coversBranch('TASK_MANAGE', { id: t.branchId, businessId: t.branch.businessId }),
      canComplete: canActOnTask(access, t, wp),
      photoRequired: t.photoRequired,
      photos: t.photos.map((p) => ({
        id: p.id,
        createdAt: p.createdAt,
        uploadedByName: names.get(p.uploadedById) ?? null,
        mine: p.uploadedById === access.userId,
      })),
      recurrenceId: t.recurrenceId,
      occurrenceDate: t.occurrenceDate ? t.occurrenceDate.toISOString().slice(0, 10) : null,
      recurrenceLabel: t.recurrence ? describeRule(t.recurrence) : null,
    }));
  }

  async list(access: Access, q: TaskQueryDto) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'TASK_VIEW');
      if (vis.kind === 'none') return [];
      const wp = await workplacesOf(tx, access.membershipId);
      const scope =
        vis.kind === 'own'
          ? {
              OR: [
                { assigneeId: access.membershipId },
                { assigneeId: null, branchId: { in: wp.branches.map((b) => b.id) } },
              ],
            }
          : vis.branchIds === 'ALL'
            ? // Hesabın tamamı: süzgeç yok. (Prisma `OR` içindeki boş koşulu yok sayar;
              // `{ OR: [{}, { assigneeId }] }` hesap sahibine yalnızca kendi görevlerini döndürüyordu.)
              {}
            : { OR: [branchFilter(vis)!, { assigneeId: access.membershipId }] };
      const status = q.status
        ? { status: q.status }
        : { OR: [{ status: 'OPEN' as const }, { status: 'DONE' as const, completedAt: { gte: new Date(Date.now() - (q.assigneeId ? 90 : 7) * DAY) } }] };
      const rows = await tx.task.findMany({
        where: { AND: [scope, status, q.branchId ? { branchId: q.branchId } : {}, q.assigneeId ? { assigneeId: q.assigneeId } : {}] },
        include: TASK_INCLUDE,
        orderBy: [{ status: 'asc' }, { dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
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

  private async one(tx: Tx, access: Access, id: string) {
    const task = await tx.task.findUnique({ where: { id }, include: TASK_INCLUDE });
    if (!task) throw new NotFoundException('Görev bulunamadı.');
    const wp = await workplacesOf(tx, access.membershipId);
    const branch = { id: task.branchId, businessId: task.branch.businessId };
    const visible =
      access.coversBranch('TASK_VIEW', branch) ||
      task.assigneeId === access.membershipId ||
      (task.assigneeId === null && worksAt(wp, task.branchId) && access.has('TASK_VIEW'));
    if (!visible) throw new NotFoundException('Görev bulunamadı.');
    return { task, wp };
  }

  async create(access: Access, dto: CreateTaskDto) {
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'TASK_MANAGE', branch, 'Bu şubeye görev verme yetkiniz yok.');
      if (dto.assigneeId) await this.assertAssignee(tx, dto.assigneeId, branch.id);
      const task = await tx.task.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          assigneeId: dto.assigneeId ?? null,
          title: dto.title,
          description: dto.description || null,
          checklist: (dto.checklist ?? []).filter((t) => t).map((text) => ({ text, done: false })),
          dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
          photoRequired: dto.photoRequired ?? false,
          createdById: access.userId,
        },
        include: TASK_INCLUDE,
      });
      await this.notifyAssigned(tx, access, task);
      const [view] = await this.view(tx, access, [task], await workplacesOf(tx, access.membershipId));
      return view;
    });
  }

  async update(access: Access, id: string, dto: UpdateTaskDto) {
    return this.db.run(access, async (tx) => {
      const { task } = await this.one(tx, access, id);
      assertCoversBranch(access, 'TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId }, 'Bu görevi değiştirme yetkiniz yok.');
      if (dto.assigneeId && dto.assigneeId !== task.assigneeId) await this.assertAssignee(tx, dto.assigneeId, task.branchId);
      const updated = await tx.task.update({
        where: { id },
        data: {
          title: dto.title,
          description: dto.description === undefined ? undefined : dto.description || null,
          assigneeId: dto.assigneeId === undefined ? undefined : dto.assigneeId,
          dueAt: dto.dueAt === undefined ? undefined : dto.dueAt ? new Date(dto.dueAt) : null,
          checklist: dto.checklist?.map((i) => ({ text: i.text, done: i.done })),
          photoRequired: dto.photoRequired,
        },
        include: TASK_INCLUDE,
      });
      if (updated.assigneeId && updated.assigneeId !== task.assigneeId) await this.notifyAssigned(tx, access, updated);
      const [view] = await this.view(tx, access, [updated], await workplacesOf(tx, access.membershipId));
      return view;
    });
  }

  async remove(access: Access, id: string) {
    const result = await this.db.run(access, async (tx) => {
      const { task } = await this.one(tx, access, id);
      assertCoversBranch(access, 'TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId }, 'Bu görevi silme yetkiniz yok.');
      await tx.task.delete({ where: { id } });
      return { deleted: true };
    });
    // Kayıt silindi: dosyalar da gider (silme başarısız olsa bile görev silinmiştir).
    await this.storage.removeTask(access.accountId, id);
    return result;
  }

  async setDone(access: Access, id: string, done: boolean) {
    return this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id);
      if (!canActOnTask(access, task, wp)) throw new ForbiddenException('Bu görev size atanmamış.');
      if (done && task.status !== 'DONE' && task.photoRequired && task.photos.length === 0) {
        throw new BadRequestException({ statusCode: 400, code: 'PHOTO_REQUIRED', message: 'Bu görev fotoğraf istiyor. Tamamlamadan önce fotoğraf ekleyin.' });
      }
      const updated = await tx.task.update({
        where: { id },
        data: done
          ? task.status === 'DONE'
            ? {}
            : { status: 'DONE', completedAt: new Date(), completedById: access.userId }
          : { status: 'OPEN', completedAt: null, completedById: null },
        include: TASK_INCLUDE,
      });
      if (done && task.status !== 'DONE') {
        const creator = await tx.membership.findFirst({ where: { userId: updated.createdById, status: 'ACTIVE' }, select: { id: true } });
        const by = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
        await this.notifications.notify(tx, access.accountId, {
          kind: 'TASK_COMPLETED',
          title: `Görev tamamlandı: ${updated.title}`,
          body: `${by?.user.fullName ?? 'Bir kişi'} · ${updated.branch.name}`,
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

  private async notifyAssigned(tx: Tx, access: Access, task: TaskRow & { assigneeId: string | null }) {
    if (!task.assigneeId) return;
    const due = task.dueAt
      ? ` · Son: ${new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(task.dueAt)}`
      : '';
    await this.notifications.notify(tx, access.accountId, {
      kind: 'TASK_ASSIGNED',
      title: `Size görev verildi: ${task.title}`,
      body: `${task.branch.name}${due}`,
      entityType: 'TASK',
      entityId: task.id,
      branchId: task.branchId,
      recipients: [task.assigneeId],
      exclude: access.membershipId,
    });
  }

  async setChecklistItem(access: Access, id: string, index: number, done: boolean) {
    return this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id);
      if (!canActOnTask(access, task, wp)) throw new ForbiddenException('Bu görev size atanmamış.');
      const items = readChecklist(task.checklist);
      if (index < 0 || index >= items.length) throw new BadRequestException('Kontrol listesinde böyle bir madde yok.');
      items[index] = { ...items[index], done };
      const updated = await tx.task.update({ where: { id }, data: { checklist: items.map((i) => ({ ...i })) }, include: TASK_INCLUDE });
      const [view] = await this.view(tx, access, [updated], wp);
      return view;
    });
  }

  // ---------------------------------------------------------------------------
  // Fotoğraflar (31. aşama)
  // ---------------------------------------------------------------------------

  /** Göreve fotoğraf ekler. Görevi tamamlayabilen kişi, görev açıkken ekleyebilir. */
  async addPhoto(access: Access, id: string, file: UploadedPhoto | undefined) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Fotoğraf seçin.');
    if (file.size > maxPhotoBytes()) throw new BadRequestException(`Fotoğraf en fazla ${Math.round(maxPhotoBytes() / 1024 / 1024)} MB olabilir.`);
    const image = detectImage(file.buffer);
    if (!image) throw new BadRequestException({ statusCode: 400, code: 'PHOTO_TYPE', message: 'Yalnızca JPEG, PNG ya da WebP fotoğraf yüklenebilir.' });
    const photoId = randomUUID();
    const key = TaskPhotoStorage.keyFor(access.accountId, id, photoId, image.ext);
    let written = false;
    try {
      return await this.db.run(access, async (tx) => {
        const { task, wp } = await this.one(tx, access, id);
        if (!canActOnTask(access, task, wp)) throw new ForbiddenException('Bu görev size atanmamış.');
        if (task.status === 'DONE') throw new BadRequestException('Tamamlanan göreve fotoğraf eklenemez. Önce yeniden açın.');
        if (task.photos.length >= MAX_PHOTOS_PER_TASK) throw new BadRequestException(`Bir göreve en fazla ${MAX_PHOTOS_PER_TASK} fotoğraf eklenebilir.`);
        await tx.taskPhoto.create({
          data: { id: photoId, accountId: access.accountId, taskId: id, storageKey: key, mimeType: image.mime, sizeBytes: file.size, uploadedById: access.userId },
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
      const { task, wp } = await this.one(tx, access, id);
      const photo = await tx.taskPhoto.findFirst({ where: { id: photoId, taskId: id } });
      if (!photo) throw new NotFoundException('Fotoğraf bulunamadı.');
      const manager = access.coversBranch('TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId });
      if (!manager && (photo.uploadedById !== access.userId || !canActOnTask(access, task, wp))) {
        throw new ForbiddenException('Bu fotoğrafı yalnızca yükleyen kişi ya da yönetici kaldırabilir.');
      }
      if (task.status === 'DONE') throw new BadRequestException('Tamamlanan görevin fotoğrafı kaldırılamaz. Önce yeniden açın.');
      await tx.taskPhoto.delete({ where: { id: photo.id } });
      key = photo.storageKey;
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
}
