import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { CreateTaskPoolItemsDto, CreateTaskTemplateDto, TaskLibraryQueryDto, UpdateTaskPoolItemDto, UpdateTaskTemplateDto } from './dto';
import { readItemDefs } from './task-model';
import { escapeLike } from '../db/tr-search';

type TemplateRow = Prisma.TaskTemplateGetPayload<object>;
type PoolRow = Prisma.TaskPoolItemGetPayload<object>;

/**
 * Kontrol listesi şablon kitaplığı ve madde havuzu (43. aşama).
 *
 * Kitaplık hesabın ortak malıdır: görev yönetme izni (TASK_MANAGE) olan
 * herkes, kapsamı hangi şube olursa olsun, şablonları ve havuzu görür ve
 * düzenler. Şablon görev açılırken kopyalanır; şablon sonradan değişse ya da
 * arşivlense de açılmış görevler ve tekrar kuralları etkilenmez. Şablon ve
 * havuz maddesi silinmez: arşivlenir ve geri alınabilir.
 */
@Injectable()
export class TaskLibraryService {
  constructor(private readonly db: PrismaService) {}

  private templateView(t: TemplateRow, usage?: { tasks: number; recurrences: number }) {
    const items = readItemDefs(t.items);
    return {
      id: t.id,
      name: t.name,
      description: t.description,
      items,
      itemCount: items.length,
      photoItemCount: items.filter((i) => i.photoRequired).length,
      photoRequired: t.photoRequired,
      noteRequired: t.noteRequired,
      archived: !!t.archivedAt,
      archivedAt: t.archivedAt,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      /** Bu şablondan açılmış görev ve tekrar kuralı sayısı. */
      usedByTasks: usage?.tasks ?? 0,
      usedByRecurrences: usage?.recurrences ?? 0,
    };
  }

  private poolView(i: PoolRow) {
    return { id: i.id, text: i.text, category: i.category, photoRequired: i.photoRequired, archived: !!i.archivedAt, archivedAt: i.archivedAt, createdAt: i.createdAt };
  }

  // ---- Şablonlar ----

  async templates(access: Access, q: TaskLibraryQueryDto) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.taskTemplate.findMany({
        where: q.archived === 'true' ? { archivedAt: { not: null } } : { archivedAt: null },
        orderBy: [{ name: 'asc' }],
        take: 500,
      });
      const ids = rows.map((r) => r.id);
      const [tasks, rules] = ids.length
        ? await Promise.all([
            tx.task.groupBy({ by: ['templateId'], where: { templateId: { in: ids } }, _count: { _all: true } }),
            tx.taskRecurrence.groupBy({ by: ['templateId'], where: { templateId: { in: ids }, archivedAt: null }, _count: { _all: true } }),
          ])
        : [[], []];
      const taskCount = new Map(tasks.map((t) => [t.templateId, t._count._all]));
      const ruleCount = new Map(rules.map((t) => [t.templateId, t._count._all]));
      return rows.map((r) => this.templateView(r, { tasks: taskCount.get(r.id) ?? 0, recurrences: ruleCount.get(r.id) ?? 0 }));
    });
  }

  private async template(tx: Tx, id: string) {
    const t = await tx.taskTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Şablon bulunamadı.');
    return t;
  }

  private async assertTemplateName(tx: Tx, name: string, exceptId?: string) {
    const clash = await tx.taskTemplate.findFirst({
      where: { name: { equals: escapeLike(name), mode: 'insensitive' }, archivedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (clash) throw new ConflictException('Aynı adla bir şablon var. Başka bir ad verin ya da var olan şablonu düzenleyin.');
  }

  async createTemplate(access: Access, dto: CreateTaskTemplateDto) {
    return this.db.run(access, async (tx) => {
      const items = readItemDefs(dto.items);
      if (items.length === 0) throw new BadRequestException('Şablona en az bir madde ekleyin.');
      await this.assertTemplateName(tx, dto.name);
      const created = await tx.taskTemplate.create({
        data: {
          accountId: access.accountId,
          name: dto.name,
          description: dto.description || null,
          items: items as unknown as Prisma.InputJsonValue,
          photoRequired: dto.photoRequired ?? false,
          noteRequired: dto.noteRequired ?? false,
          createdById: access.userId,
        },
      });
      return this.templateView(created);
    });
  }

  async updateTemplate(access: Access, id: string, dto: UpdateTaskTemplateDto) {
    return this.db.run(access, async (tx) => {
      const t = await this.template(tx, id);
      if (t.archivedAt) throw new BadRequestException('Arşivdeki şablon değiştirilemez. Önce arşivden geri alın.');
      const items = dto.items ? readItemDefs(dto.items) : undefined;
      if (items && items.length === 0) throw new BadRequestException('Şablona en az bir madde ekleyin.');
      if (dto.name && dto.name.toLocaleLowerCase('tr') !== t.name.toLocaleLowerCase('tr')) await this.assertTemplateName(tx, dto.name, id);
      const updated = await tx.taskTemplate.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description === undefined ? undefined : dto.description || null,
          items: items as unknown as Prisma.InputJsonValue | undefined,
          photoRequired: dto.photoRequired,
          noteRequired: dto.noteRequired,
        },
      });
      return this.templateView(updated);
    });
  }

  async archiveTemplate(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const t = await this.template(tx, id);
      if (t.archivedAt) return this.templateView(t);
      const updated = await tx.taskTemplate.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit(tx, access, { action: 'task.template_archived', entityType: 'TASK_TEMPLATE', entityId: id, meta: { name: t.name } });
      return this.templateView(updated);
    });
  }

  async restoreTemplate(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const t = await this.template(tx, id);
      if (!t.archivedAt) return this.templateView(t);
      await this.assertTemplateName(tx, t.name, id);
      const updated = await tx.taskTemplate.update({ where: { id }, data: { archivedAt: null } });
      await audit(tx, access, { action: 'task.template_restored', entityType: 'TASK_TEMPLATE', entityId: id, meta: { name: t.name } });
      return this.templateView(updated);
    });
  }

  // ---- Madde havuzu ----

  async poolItems(access: Access, q: TaskLibraryQueryDto) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.taskPoolItem.findMany({
        where: q.archived === 'true' ? { archivedAt: { not: null } } : { archivedAt: null },
        orderBy: [{ category: { sort: 'asc', nulls: 'last' } }, { text: 'asc' }],
        take: 1000,
      });
      return rows.map((r) => this.poolView(r));
    });
  }

  /**
   * Havuza madde ekler ("her satır ayrı madde"). Havuzda zaten bulunan
   * (arşivde olmayan) aynı metin yeniden eklenmez; yanıt eklenen ve atlanan
   * sayısını verir.
   */
  async addPoolItems(access: Access, dto: CreateTaskPoolItemsDto) {
    return this.db.run(access, async (tx) => {
      const given = dto.texts.filter((t) => t);
      if (given.length === 0) throw new BadRequestException('En az bir madde yazın.');
      // Aynı metin (büyük küçük harf ayrımı olmadan) bir kez eklenir; ilk yazılış korunur.
      const unique = new Map<string, string>();
      for (const t of given) if (!unique.has(t.toLocaleLowerCase('tr'))) unique.set(t.toLocaleLowerCase('tr'), t);
      const texts = [...unique.values()];
      const existing = await tx.taskPoolItem.findMany({ where: { archivedAt: null }, select: { text: true } });
      const known = new Set(existing.map((e) => e.text.toLocaleLowerCase('tr')));
      const fresh = texts.filter((t) => !known.has(t.toLocaleLowerCase('tr')));
      const created = [];
      for (const text of fresh) {
        created.push(
          await tx.taskPoolItem.create({
            data: { accountId: access.accountId, text, category: dto.category || null, photoRequired: dto.photoRequired ?? false, createdById: access.userId },
          }),
        );
      }
      return { added: created.length, skipped: given.length - created.length, items: created.map((c) => this.poolView(c)) };
    });
  }

  private async poolItem(tx: Tx, id: string) {
    const i = await tx.taskPoolItem.findUnique({ where: { id } });
    if (!i) throw new NotFoundException('Madde bulunamadı.');
    return i;
  }

  async updatePoolItem(access: Access, id: string, dto: UpdateTaskPoolItemDto) {
    return this.db.run(access, async (tx) => {
      const i = await this.poolItem(tx, id);
      if (i.archivedAt) throw new BadRequestException('Arşivdeki madde değiştirilemez. Önce arşivden geri alın.');
      if (dto.text && dto.text.toLocaleLowerCase('tr') !== i.text.toLocaleLowerCase('tr')) {
        const clash = await tx.taskPoolItem.findFirst({ where: { text: { equals: escapeLike(dto.text), mode: 'insensitive' }, archivedAt: null, id: { not: id } }, select: { id: true } });
        if (clash) throw new ConflictException('Havuzda aynı madde var.');
      }
      const updated = await tx.taskPoolItem.update({
        where: { id },
        data: { text: dto.text, category: dto.category === undefined ? undefined : dto.category || null, photoRequired: dto.photoRequired },
      });
      return this.poolView(updated);
    });
  }

  async archivePoolItem(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const i = await this.poolItem(tx, id);
      if (!!i.archivedAt === archived) return this.poolView(i);
      if (!archived) {
        const clash = await tx.taskPoolItem.findFirst({ where: { text: { equals: escapeLike(i.text), mode: 'insensitive' }, archivedAt: null, id: { not: id } }, select: { id: true } });
        if (clash) throw new ConflictException('Havuzda aynı madde var; bu madde arşivde kalabilir.');
      }
      const updated = await tx.taskPoolItem.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      return this.poolView(updated);
    });
  }
}
