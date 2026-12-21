/**
 * Genel merkez ↔ şube yazışması.
 *
 *  - Her yazışma tek şubeyle genel merkez arasındadır; genel merkez aynı
 *    konuyu birden çok şubeye tek seferde açabilir (her şubeye ayrı dizi,
 *    ortak `groupId`).
 *  - İki yön de yazar; her mesajda isteğe bağlı tek dosya eki (JPG, PNG,
 *    GIF, WebP, PDF).
 *  - Okundu bilgisi yan başına tutulur (kim, ne zaman); mesajın karşı yanca
 *    görüldüğü buna göre gösterilir.
 *  - "Yanıt beklenen zaman" verilebilir; geçince yazışma "gecikti" olur.
 *  - Genel merkez yazışmayı şubeye göreve çevirebilir; her iki yan da destek
 *    ekibine talebe çevirebilir (destek talebi izni gerekir).
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access, BranchRef } from '../access/access';
import { AccountFileStorage } from '../account/account-files';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { storeSupportFile, SupportService, UploadedSupportFile } from '../support/support.service';
import { TasksService } from '../workforce/tasks.service';
import { HqListQueryDto, HqToTaskDto, HqToTicketDto, StartConversationDto } from './dto';
import { HQ_CATEGORY_LABELS, HqSide, otherSide, sideFor, unreadFor, waitState } from './hq-side';
import { t, type Lang } from '../i18n/dictionary';
import { notifyLocalized, type Localized } from '../notices/localized-notify';

type ConvRow = Prisma.HqConversationGetPayload<object>;
type BranchInfo = BranchRef & { name: string };

const SIDE_NAME: Record<HqSide, string> = { HQ: 'Genel merkez', BRANCH: 'Şube' };

@Injectable()
export class HqMessagesService {
  constructor(
    private readonly db: PrismaService,
    private readonly files: AccountFileStorage,
    private readonly notifications: NotificationsService,
    private readonly tasks: TasksService,
    private readonly support: SupportService,
  ) {}

  /** Kişinin yazışabildiği şubeler ve her birinde hangi yanda olduğu. */
  private async myBranches(tx: Tx, access: Access): Promise<Map<string, BranchInfo & { side: HqSide }>> {
    const rows = await tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, businessId: true, name: true }, orderBy: { name: 'asc' } });
    const out = new Map<string, BranchInfo & { side: HqSide }>();
    for (const b of rows) {
      const side = sideFor(access, b);
      if (side) out.set(b.id, { ...b, side });
    }
    return out;
  }

  private async userName(tx: Tx, access: Access) {
    const u = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
    return u?.fullName ?? 'Kişi';
  }

  private async load(tx: Tx, access: Access, id: string) {
    const c = await tx.hqConversation.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Yazışma bulunamadı.');
    const branch = await tx.branch.findUnique({ where: { id: c.branchId }, select: { id: true, businessId: true, name: true } });
    const side = branch && sideFor(access, branch);
    if (!branch || !side) throw new NotFoundException('Yazışma bulunamadı.');
    return { c, branch, side };
  }

  private view(c: ConvRow, side: HqSide, branchName: string, now = new Date()) {
    return {
      id: c.id,
      number: c.number,
      branchId: c.branchId,
      branchName,
      subject: c.subject,
      category: c.category,
      categoryLabel: HQ_CATEGORY_LABELS[c.category as keyof typeof HQ_CATEGORY_LABELS] ?? c.category,
      urgent: c.priority === 'URGENT',
      status: c.status,
      startedBy: c.startedBy,
      createdByName: c.createdByName,
      groupId: c.groupId,
      replyDueAt: c.replyDueAt,
      messageCount: c.messageCount,
      lastMessageAt: c.lastMessageAt,
      lastMessageSide: c.lastMessageSide,
      hqReadAt: c.hqReadAt,
      hqReadByName: c.hqReadByName,
      branchReadAt: c.branchReadAt,
      branchReadByName: c.branchReadByName,
      taskId: c.taskId,
      supportTicketId: c.supportTicketId,
      closedAt: c.closedAt,
      createdAt: c.createdAt,
      mySide: side,
      unread: unreadFor(c, side),
      ...waitState(c, side, now),
    };
  }

  /** Yazışmanın karşı yanındaki kişiler (bildirim alıcıları). */
  private async sideMembers(tx: Tx, accountId: string, branch: BranchRef, side: HqSide) {
    const all = await memberAccesses(tx, accountId);
    return all.filter((a) => sideFor(a, branch) === side).map((a) => a.membershipId);
  }

  private async notifyOther(tx: Tx, access: Access, c: ConvRow, branch: BranchInfo, from: HqSide, title: Localized, body: string) {
    const to = otherSide(from);
    const recipients = await this.sideMembers(tx, access.accountId, branch, to);
    await notifyLocalized(this.notifications, tx, access.accountId, {
      kind: 'HQ_MESSAGE',
      title,
      body: body.slice(0, 200),
      link: `/panel/sube-yazismalari/${c.id}`,
      entityType: 'BRANCH',
      entityId: branch.id,
      branchId: to === 'BRANCH' ? branch.id : null,
      recipients,
      exclude: access.membershipId,
    });
  }

  async branches(access: Access) {
    return this.db.run(access, async (tx) => {
      const mine = await this.myBranches(tx, access);
      return { items: [...mine.values()].map((b) => ({ id: b.id, name: b.name, side: b.side })) };
    });
  }

  async list(access: Access, q: HqListQueryDto) {
    return this.db.run(access, async (tx) => {
      const mine = await this.myBranches(tx, access);
      if (q.branchId && !mine.has(q.branchId)) throw new NotFoundException('Şube bulunamadı.');
      const ids = q.branchId ? [q.branchId] : [...mine.keys()];
      const status = q.status ?? 'active';
      const rows = await tx.hqConversation.findMany({
        where: {
          branchId: { in: ids },
          ...(status === 'closed' ? { status: 'CLOSED' } : status === 'all' ? {} : { status: 'OPEN' }),
          ...(q.q ? { OR: [{ subject: { contains: q.q, mode: 'insensitive' } }, { createdByName: { contains: q.q, mode: 'insensitive' } }] } : {}),
        },
        orderBy: [{ lastMessageAt: 'desc' }],
        take: 300,
      });
      const now = new Date();
      let items = rows.map((c) => {
        const b = mine.get(c.branchId)!;
        return this.view(c, b.side, b.name, now);
      });
      // Sayaçlar süzgeçten bağımsız: kişinin bütün açık yazışmaları.
      const open = await tx.hqConversation.findMany({
        where: { branchId: { in: [...mine.keys()] }, status: 'OPEN' },
        select: { branchId: true, status: true, lastMessageSide: true, lastMessageAt: true, hqReadAt: true, branchReadAt: true, replyDueAt: true },
      });
      const counts = { open: open.length, unread: 0, waitingOnMe: 0, overdue: 0 };
      for (const c of open) {
        const side = mine.get(c.branchId)!.side;
        const w = waitState(c, side, now);
        if (unreadFor(c, side)) counts.unread++;
        if (w.waitingOnMe) counts.waitingOnMe++;
        if (w.overdue && w.waitingOnMe) counts.overdue++;
      }
      if (status === 'waiting') items = items.filter((i) => i.waitingOnMe);
      if (status === 'unread') items = items.filter((i) => i.unread);
      const sides = new Set([...mine.values()].map((b) => b.side));
      return { items, counts, sides: [...sides] };
    });
  }

  async detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { c, branch, side } = await this.load(tx, access, id);
      const messages = await tx.hqMessage.findMany({ where: { conversationId: c.id }, orderBy: { createdAt: 'asc' } });
      const otherRead = side === 'HQ' ? c.branchReadAt : c.hqReadAt;
      const otherReadBy = side === 'HQ' ? c.branchReadByName : c.hqReadByName;
      const canTask = side === 'HQ' && access.coversBranch('TASK_MANAGE', branch);
      const canTicket = access.isOwner || access.has('SUPPORT_CREATE');
      return {
        ...this.view(c, side, branch.name),
        canConvertToTask: canTask && !c.taskId,
        canConvertToTicket: canTicket && !c.supportTicketId,
        messages: messages.map((m) => ({
          id: m.id,
          side: m.side,
          sideLabel: SIDE_NAME[m.side as HqSide] ?? m.side,
          mine: m.side === side,
          authorName: m.authorName,
          body: m.body,
          createdAt: m.createdAt,
          file: m.fileKey ? { name: m.fileName, mime: m.fileMime, size: m.fileSize } : null,
          // Karşı yan bu mesajı gördü mü (yalnız kendi yanımızın mesajları için).
          seenAt: m.side === side && otherRead && otherRead.getTime() >= m.createdAt.getTime() ? otherRead : null,
          seenBy: m.side === side && otherRead && otherRead.getTime() >= m.createdAt.getTime() ? otherReadBy : null,
        })),
      };
    });
  }

  async markRead(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { c, side } = await this.load(tx, access, id);
      const name = await this.userName(tx, access);
      const now = new Date();
      await tx.hqConversation.update({
        where: { id: c.id },
        data: side === 'HQ' ? { hqReadAt: now, hqReadByName: name } : { branchReadAt: now, branchReadByName: name },
      });
      return { readAt: now };
    });
  }

  async start(access: Access, dto: StartConversationDto, file: UploadedSupportFile | undefined) {
    const branchIds = [...new Set(dto.branchIds)];
    const replyDueAt = dto.replyDueAt ? new Date(dto.replyDueAt) : null;
    if (replyDueAt && replyDueAt.getTime() < Date.now()) throw new BadRequestException('Yanıt beklenen zaman geçmişte olamaz.');
    // Dosya her şubenin dizisine ayrı kopyalanır (bir dizi silinse öbürü etkilenmez).
    const ids = branchIds.map(() => randomUUID());
    const stored: (Awaited<ReturnType<typeof storeSupportFile>>)[] = [];
    try {
      for (const cid of ids) stored.push(await storeSupportFile(this.files, access.accountId, cid, file));
      return await this.db.run(access, async (tx) => {
        const mine = await this.myBranches(tx, access);
        const targets = branchIds.map((b) => mine.get(b));
        if (targets.some((t) => !t)) throw new ForbiddenException('Bu şubeyle yazışma yetkiniz yok.');
        const sides = new Set(targets.map((t) => t!.side));
        if (sides.size > 1) throw new BadRequestException('Genel merkez ve şube yazışmaları ayrı açılmalı.');
        const side = targets[0]!.side;
        if (side === 'BRANCH' && branchIds.length > 1) throw new BadRequestException('Şube yalnız kendi adına yazışma açar.');
        await tx.$queryRaw`SELECT id FROM accounts WHERE id = ${access.accountId}::uuid FOR UPDATE`;
        const last = await tx.hqConversation.aggregate({ _max: { number: true } });
        let number = last._max.number ?? 0;
        const name = await this.userName(tx, access);
        const groupId = branchIds.length > 1 ? randomUUID() : null;
        const now = new Date();
        const created: ConvRow[] = [];
        for (let i = 0; i < targets.length; i++) {
          const b = targets[i]!;
          const s = stored[i];
          number += 1;
          const c = await tx.hqConversation.create({
            data: {
              id: ids[i],
              accountId: access.accountId,
              branchId: b.id,
              number,
              subject: dto.subject,
              category: dto.category ?? 'GENERAL',
              priority: dto.urgent ? 'URGENT' : 'NORMAL',
              startedBy: side,
              createdById: access.membershipId,
              createdByName: name,
              groupId,
              replyDueAt,
              messageCount: 1,
              lastMessageAt: now,
              lastMessageSide: side,
              ...(side === 'HQ' ? { hqReadAt: now, hqReadByName: name } : { branchReadAt: now, branchReadByName: name }),
            },
          });
          await tx.hqMessage.create({
            data: {
              accountId: access.accountId,
              conversationId: c.id,
              side,
              authorMembershipId: access.membershipId,
              authorName: name,
              body: dto.body,
              ...(s ? { fileKey: s.key, fileName: s.name, fileMime: s.mime, fileSize: s.size } : {}),
            },
          });
          await audit(tx, access, { action: 'hq_message.started', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: b.id,  number, title: dto.subject } });
          const title = (l: Lang) =>
            (dto.urgent ? t(l, 'Acil · ') : '') +
            (side === 'HQ' ? t(l, 'Genel merkezden yeni yazışma: {konu}', { konu: dto.subject }) : t(l, '{sube} şubesinden yeni yazışma: {konu}', { sube: b.name, konu: dto.subject }));
          await this.notifyOther(tx, access, c, b, side, title, dto.body);
          created.push(c);
        }
        return { items: created.map((c) => this.view(c, side, mine.get(c.branchId)!.name)), count: created.length };
      });
    } catch (e) {
      for (const s of stored) if (s) await this.files.remove(s.key);
      throw e;
    }
  }

  async reply(access: Access, id: string, body: string, file: UploadedSupportFile | undefined) {
    await this.db.run(access, (tx) => this.load(tx, access, id));
    const stored = await storeSupportFile(this.files, access.accountId, id, file);
    try {
      return await this.db.run(access, async (tx) => {
        const { c, branch, side } = await this.load(tx, access, id);
        const name = await this.userName(tx, access);
        const now = new Date();
        await tx.hqMessage.create({
          data: {
            accountId: access.accountId,
            conversationId: c.id,
            side,
            authorMembershipId: access.membershipId,
            authorName: name,
            body,
            ...(stored ? { fileKey: stored.key, fileName: stored.name, fileMime: stored.mime, fileSize: stored.size } : {}),
          },
        });
        const reopened = c.status === 'CLOSED';
        const u = await tx.hqConversation.update({
          where: { id: c.id },
          data: {
            messageCount: { increment: 1 },
            lastMessageAt: now,
            lastMessageSide: side,
            // Yanıt gelince beklenen zaman yerine geldi; yeni bir bekleme yoksa temizlenir.
            ...(c.lastMessageSide !== side ? { replyDueAt: null } : {}),
            ...(side === 'HQ' ? { hqReadAt: now, hqReadByName: name } : { branchReadAt: now, branchReadByName: name }),
            ...(reopened ? { status: 'OPEN', closedAt: null } : {}),
          },
        });
        await audit(tx, access, { action: reopened ? 'hq_message.reopened' : 'hq_message.replied', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: branch.id,  number: c.number } });
        const title = (l: Lang) =>
          side === 'HQ' ? t(l, 'Genel merkez yanıt yazdı: {konu}', { konu: c.subject }) : t(l, '{sube} şubesi yanıt yazdı: {konu}', { sube: branch.name, konu: c.subject });
        await this.notifyOther(tx, access, u, branch, side, title, body);
        return this.view(u, side, branch.name);
      });
    } catch (e) {
      if (stored) await this.files.remove(stored.key);
      throw e;
    }
  }

  async setStatus(access: Access, id: string, status: 'OPEN' | 'CLOSED') {
    return this.db.run(access, async (tx) => {
      const { c, branch, side } = await this.load(tx, access, id);
      if (c.status === status) return this.view(c, side, branch.name);
      const name = await this.userName(tx, access);
      const now = new Date();
      await tx.hqMessage.create({
        data: { accountId: access.accountId, conversationId: c.id, side, authorMembershipId: access.membershipId, authorName: name, body: status === 'CLOSED' ? 'Yazışma kapatıldı.' : 'Yazışma yeniden açıldı.' },
      });
      const u = await tx.hqConversation.update({
        where: { id: c.id },
        data: { status, closedAt: status === 'CLOSED' ? now : null, messageCount: { increment: 1 }, lastMessageAt: now, lastMessageSide: side },
      });
      await audit(tx, access, { action: status === 'CLOSED' ? 'hq_message.closed' : 'hq_message.reopened', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: branch.id,  number: c.number } });
      return this.view(u, side, branch.name);
    });
  }

  async setDue(access: Access, id: string, replyDueAt: string | null | undefined) {
    return this.db.run(access, async (tx) => {
      const { c, branch, side } = await this.load(tx, access, id);
      const due = replyDueAt ? new Date(replyDueAt) : null;
      const u = await tx.hqConversation.update({ where: { id: c.id }, data: { replyDueAt: due } });
      return this.view(u, side, branch.name);
    });
  }

  /** Genel merkez yazışmayı şubeye göreve çevirir; görev şubedeki ekibe açılır. */
  async toTask(access: Access, id: string, dto: HqToTaskDto) {
    const { c, branch, last } = await this.db.run(access, async (tx) => {
      const r = await this.load(tx, access, id);
      if (r.side !== 'HQ') throw new ForbiddenException('Yazışmayı göreve yalnız genel merkez çevirir.');
      if (r.c.taskId) throw new BadRequestException('Bu yazışmadan zaten görev açıldı.');
      const msgs = await tx.hqMessage.findMany({ where: { conversationId: r.c.id }, orderBy: { createdAt: 'desc' }, take: 3 });
      return { ...r, last: msgs.reverse() };
    });
    const description = [`Genel merkez yazışması #${c.number}: ${c.subject}`, ...last.map((m) => `${m.authorName}: ${m.body}`)].join('\n\n').slice(0, 2000);
    const task = await this.tasks.create(access, {
      branchId: branch.id,
      title: (dto.title ?? c.subject).slice(0, 160),
      description,
      dueAt: dto.dueAt,
      urgent: dto.urgent ?? c.priority === 'URGENT',
    });
    return this.db.run(access, async (tx) => {
      const name = await this.userName(tx, access);
      const now = new Date();
      await tx.hqMessage.create({
        data: { accountId: access.accountId, conversationId: c.id, side: 'HQ', authorMembershipId: access.membershipId, authorName: name, body: `Yazışmadan şubeye görev açıldı: ${task.title}` },
      });
      await tx.hqConversation.update({ where: { id: c.id }, data: { taskId: task.id, messageCount: { increment: 1 }, lastMessageAt: now, lastMessageSide: 'HQ', hqReadAt: now, hqReadByName: name } });
      await audit(tx, access, { action: 'hq_message.to_task', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: branch.id,  number: c.number, taskId: task.id } });
      return { taskId: task.id };
    });
  }

  /** Yazışmayı destek ekibine talebe çevirir; son mesajlar talebin açıklaması olur. */
  async toTicket(access: Access, id: string, dto: HqToTicketDto) {
    const { c, branch, side, last } = await this.db.run(access, async (tx) => {
      const r = await this.load(tx, access, id);
      if (r.c.supportTicketId) throw new BadRequestException('Bu yazışmadan zaten destek talebi açıldı.');
      const msgs = await tx.hqMessage.findMany({ where: { conversationId: r.c.id }, orderBy: { createdAt: 'desc' }, take: 5 });
      return { ...r, last: msgs.reverse() };
    });
    const body = [`Şube: ${branch.name}`, ...last.map((m) => `${SIDE_NAME[m.side as HqSide] ?? m.side} · ${m.authorName}: ${m.body}`)].join('\n\n').slice(0, 5000);
    const ticket = await this.support.create(
      access,
      { category: dto.category, subject: c.subject.length >= 3 ? c.subject : `Yazışma #${c.number}`, body, context: { page: `/panel/sube-yazismalari/${c.id}` } },
      undefined,
      undefined,
    );
    return this.db.run(access, async (tx) => {
      const name = await this.userName(tx, access);
      const now = new Date();
      await tx.hqMessage.create({
        data: { accountId: access.accountId, conversationId: c.id, side, authorMembershipId: access.membershipId, authorName: name, body: `Yazışma destek ekibine talep olarak iletildi (#${ticket.number}).` },
      });
      await tx.hqConversation.update({ where: { id: c.id }, data: { supportTicketId: ticket.id, messageCount: { increment: 1 }, lastMessageAt: now, lastMessageSide: side } });
      await audit(tx, access, { action: 'hq_message.to_ticket', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: branch.id,  number: c.number, ticket: ticket.number } });
      return { ticketId: ticket.id, ticketNumber: ticket.number };
    });
  }

  async attachment(access: Access, messageId: string) {
    const m = await this.db.run(access, async (tx) => {
      const row = await tx.hqMessage.findUnique({ where: { id: messageId } });
      if (!row?.fileKey) throw new NotFoundException('Dosya bulunamadı.');
      await this.load(tx, access, row.conversationId);
      return row;
    });
    const data = await this.files.read(m.fileKey!).catch(() => null);
    if (!data) throw new NotFoundException('Dosya bulunamadı.');
    return { data, mime: m.fileMime ?? 'application/octet-stream', name: m.fileName ?? 'ek' };
  }
}
