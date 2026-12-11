import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DAY } from './dates';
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
} as const;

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
  branch: { name: string; businessId: string };
  assignee: { user: { fullName: string } } | null;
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
  ) {}

  private async view(tx: Tx, access: Access, rows: TaskRow[], wp: Workplaces) {
    const completerIds = [...new Set(rows.map((r) => r.completedById).filter((id): id is string => !!id))];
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
          : { OR: [branchFilter(vis)!, { assigneeId: access.membershipId }] };
      const status = q.status
        ? { status: q.status }
        : { OR: [{ status: 'OPEN' as const }, { status: 'DONE' as const, completedAt: { gte: new Date(Date.now() - 7 * DAY) } }] };
      const rows = await tx.task.findMany({
        where: { AND: [scope, status, q.branchId ? { branchId: q.branchId } : {}] },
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
        },
        include: TASK_INCLUDE,
      });
      if (updated.assigneeId && updated.assigneeId !== task.assigneeId) await this.notifyAssigned(tx, access, updated);
      const [view] = await this.view(tx, access, [updated], await workplacesOf(tx, access.membershipId));
      return view;
    });
  }

  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { task } = await this.one(tx, access, id);
      assertCoversBranch(access, 'TASK_MANAGE', { id: task.branchId, businessId: task.branch.businessId }, 'Bu görevi silme yetkiniz yok.');
      await tx.task.delete({ where: { id } });
      return { deleted: true };
    });
  }

  async setDone(access: Access, id: string, done: boolean) {
    return this.db.run(access, async (tx) => {
      const { task, wp } = await this.one(tx, access, id);
      if (!canActOnTask(access, task, wp)) throw new ForbiddenException('Bu görev size atanmamış.');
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
}
