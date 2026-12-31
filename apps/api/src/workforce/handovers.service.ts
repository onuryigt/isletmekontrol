import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { t } from '../i18n/dictionary';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import type { CreateHandoverDto, HandoverQueryDto } from './handovers.controller';
import { activeBranches, WorkBranch, workplacesOf } from './workplace';

const PAGE = 20;
/** Açık işler listesinde bir seferde gösterilen en çok satır. */
const OPEN_LIMIT = 200;
/** Okunmamış devir bu süreden sonra "yeni" sayılmaz; açık işleri yine listede kalır. */
const FRESH_MS = 36 * 3_600_000;
/** Haber, vardiyası bu kadar süre içinde başlayan ya da az önce başlamış kişilere gider. */
const NEXT_SHIFT_MS = 12 * 3_600_000;
const STARTED_MS = 2 * 3_600_000;

const INCLUDE = {
  items: { orderBy: { position: 'asc' } },
  receipts: { orderBy: { receivedAt: 'asc' } },
} satisfies Prisma.ShiftHandoverInclude;
type Row = Prisma.ShiftHandoverGetPayload<{ include: typeof INCLUDE }>;

/**
 * Vardiya devir notu: giden vardiya bitmeyen işleri yazar, gelen devralır.
 * İş, biri bitti diyene kadar şubenin açık listesinde kalır; kaç vardiya geçtiği önemli değildir.
 * Para tutarı ve sayım beklentisi taşımaz.
 */
@Injectable()
export class HandoversService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Kişinin devir yazıp okuyabildiği şubeler: çalıştığı yerler ve görev izninin kapsadıkları. */
  private async branches(tx: Tx, access: Access): Promise<WorkBranch[]> {
    const all = await activeBranches(tx);
    const own = new Set((await workplacesOf(tx, access.membershipId, all)).branches.map((b) => b.id));
    return all.filter((b) => own.has(b.id) || access.coversBranch('TASK_VIEW', b));
  }

  private async names(tx: Tx, ids: (string | null)[]): Promise<Map<string, string>> {
    const userIds = [...new Set(ids.filter((id): id is string => !!id))];
    if (!userIds.length) return new Map();
    const rows = await tx.membership.findMany({ where: { userId: { in: userIds } }, select: { userId: true, user: { select: { fullName: true } } } });
    return new Map(rows.map((m) => [m.userId, m.user.fullName]));
  }

  private async view(tx: Tx, access: Access, branch: WorkBranch, rows: Row[]) {
    const names = await this.names(tx, rows.flatMap((r) => [r.createdById, r.withdrawnById, ...r.items.map((i) => i.doneById), ...r.receipts.map((x) => x.userId)]));
    const manage = access.coversBranch('TASK_MANAGE', branch);
    const nameOf = (id: string | null) => (id ? (names.get(id) ?? null) : null);
    return rows.map((r) => {
      const mine = r.createdById === access.userId;
      return {
        id: r.id,
        branchId: r.branchId,
        note: r.note,
        createdAt: r.createdAt,
        createdByName: nameOf(r.createdById),
        mine,
        withdrawnAt: r.withdrawnAt,
        withdrawnByName: nameOf(r.withdrawnById),
        items: r.items.map((i) => ({ id: i.id, text: i.text, urgent: i.urgent, doneAt: i.doneAt, doneByName: nameOf(i.doneById) })),
        receipts: r.receipts.map((x) => ({ name: nameOf(x.userId), at: x.receivedAt })),
        canReceive: !r.withdrawnAt && !mine && !r.receipts.some((x) => x.userId === access.userId),
        canWithdraw: !r.withdrawnAt && (manage || (mine && !r.receipts.length)),
      };
    });
  }

  list(access: Access, q: HandoverQueryDto) {
    return this.db.run(access, async (tx) => {
      const branches = await this.branches(tx, access);
      const branch = q.branchId ? branches.find((b) => b.id === q.branchId) : branches[0];
      if (q.branchId && !branch) throw new NotFoundException('Şube bulunamadı.');
      const list = branches.map((b) => ({ id: b.id, name: b.name, businessName: b.businessName }));
      if (!branch) return { branches: list, branchId: null, open: [], handovers: [], nextBefore: null };
      const [rows, open] = await Promise.all([
        tx.shiftHandover.findMany({
          where: { branchId: branch.id, ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}) },
          include: INCLUDE,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: PAGE + 1,
        }),
        q.before
          ? []
          : tx.shiftHandoverItem.findMany({
              where: { doneAt: null, handover: { branchId: branch.id, withdrawnAt: null } },
              include: { handover: { select: { createdAt: true, createdById: true } } },
              orderBy: [{ urgent: 'desc' }, { handover: { createdAt: 'asc' } }, { position: 'asc' }],
              take: OPEN_LIMIT,
            }),
      ]);
      const page = rows.slice(0, PAGE);
      const names = await this.names(tx, open.map((i) => i.handover.createdById));
      return {
        branches: list,
        branchId: branch.id,
        open: open.map((i) => ({ id: i.id, text: i.text, urgent: i.urgent, since: i.handover.createdAt, fromName: names.get(i.handover.createdById) ?? null })),
        handovers: await this.view(tx, access, branch, page),
        nextBefore: rows.length > PAGE ? page[PAGE - 1].createdAt : null,
      };
    });
  }

  summary(access: Access) {
    return this.db.run(access, async (tx) => {
      const { branches } = await workplacesOf(tx, access.membershipId);
      const branchId = { in: branches.map((b) => b.id) };
      const unread = {
        branchId, withdrawnAt: null, createdById: { not: access.userId },
        createdAt: { gte: new Date(Date.now() - FRESH_MS) },
        receipts: { none: { userId: access.userId } },
      };
      const [open, fresh, newest, waiting] = await Promise.all([
        tx.shiftHandoverItem.count({ where: { doneAt: null, handover: { branchId, withdrawnAt: null } } }),
        tx.shiftHandover.count({ where: unread }),
        tx.shiftHandover.findFirst({ where: unread, orderBy: { createdAt: 'desc' }, select: { branchId: true } }),
        tx.shiftHandoverItem.findFirst({ where: { doneAt: null, handover: { branchId, withdrawnAt: null } }, orderBy: { handover: { createdAt: 'desc' } }, select: { handover: { select: { branchId: true } } } }),
      ]);
      // Kart, sayının geldiği şubeyi açar: iki şubede çalışan boş şubeye düşmesin.
      return { open, fresh, branchId: newest?.branchId ?? waiting?.handover.branchId ?? null };
    });
  }

  create(access: Access, dto: CreateHandoverDto) {
    const items = dto.items ?? [];
    const note = dto.note || null;
    const request = requestKey(access, ['shift-handover'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const branch = (await this.branches(tx, access)).find((b) => b.id === dto.branchId);
      if (!branch) throw new NotFoundException('Şube bulunamadı.');
      if (request && (await seenRequest(tx, access, request))) {
        const old = await tx.shiftHandover.findUnique({ where: { id: request.id }, include: INCLUDE });
        return old ? (await this.view(tx, access, branch, [old]))[0] : requestReused();
      }
      if (!note && !items.length) throw new BadRequestException('Not yazın ya da devredilecek bir iş ekleyin.');
      const row = await tx.shiftHandover.create({
        data: { id: request?.id, accountId: access.accountId, branchId: branch.id, note, createdById: access.userId },
      });
      if (items.length) {
        await tx.shiftHandoverItem.createMany({
          data: items.map((i, position) => ({ accountId: access.accountId, handoverId: row.id, position, text: i.text, urgent: i.urgent ?? false })),
        });
      }
      await audit(tx, access, { action: 'shift_handover.created', entityType: 'SHIFT_HANDOVER', entityId: row.id, meta: { branch: branch.name, items: items.length, ...(request ? { request } : {}) } });
      await this.tellNext(tx, access, branch, row.id, items.length);
      return this.load(tx, access, branch, row.id);
    }));
  }

  receive(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { row, branch } = await this.lock(tx, access, id);
      if (row.withdrawnAt) throw new ConflictException('Bu devir notu geri alınmış.');
      if (row.createdById === access.userId) throw new BadRequestException('Kendi yazdığınız devri devralamazsınız.');
      const { count } = await tx.shiftHandoverReceipt.createMany({ data: [{ accountId: access.accountId, handoverId: id, userId: access.userId }], skipDuplicates: true });
      if (count) await audit(tx, access, { action: 'shift_handover.received', entityType: 'SHIFT_HANDOVER', entityId: id, meta: { branch: branch.name } });
      return this.load(tx, access, branch, id);
    });
  }

  withdraw(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { row, branch } = await this.lock(tx, access, id);
      if (row.withdrawnAt) return this.load(tx, access, branch, id);
      if (!access.coversBranch('TASK_MANAGE', branch)) {
        if (row.createdById !== access.userId) throw new ForbiddenException('Bu devir notunu geri alma yetkiniz yok.');
        if (await tx.shiftHandoverReceipt.count({ where: { handoverId: id } })) throw new ConflictException('Devralınan not geri alınamaz. Yöneticinizden isteyin.');
      }
      await tx.shiftHandover.update({ where: { id }, data: { withdrawnAt: new Date(), withdrawnById: access.userId } });
      await audit(tx, access, { action: 'shift_handover.withdrawn', entityType: 'SHIFT_HANDOVER', entityId: id, meta: { branch: branch.name } });
      return this.load(tx, access, branch, id);
    });
  }

  done(access: Access, itemId: string, done: boolean) {
    return this.db.run(access, async (tx) => {
      const item = await tx.shiftHandoverItem.findUnique({ where: { id: itemId } });
      if (!item) throw new NotFoundException('İş bulunamadı.');
      const { row, branch } = await this.lock(tx, access, item.handoverId, 'İş bulunamadı.');
      if (row.withdrawnAt) throw new ConflictException('Bu devir notu geri alınmış.');
      // İki kişi aynı anda basarsa ilk işaretleyenin adı kalır.
      const { count } = await tx.shiftHandoverItem.updateMany({
        where: { id: itemId, doneAt: done ? null : { not: null } },
        data: done ? { doneAt: new Date(), doneById: access.userId } : { doneAt: null, doneById: null },
      });
      if (count) {
        await audit(tx, access, {
          action: done ? 'shift_handover.item_done' : 'shift_handover.item_reopened',
          entityType: 'SHIFT_HANDOVER', entityId: row.id, meta: { branch: branch.name, title: item.text },
        });
      }
      return this.load(tx, access, branch, row.id);
    });
  }

  private async load(tx: Tx, access: Access, branch: WorkBranch, id: string) {
    const row = await tx.shiftHandover.findUniqueOrThrow({ where: { id }, include: INCLUDE });
    return (await this.view(tx, access, branch, [row]))[0];
  }

  /** Aynı devirdeki işlemler sıraya girer: geri alma ile devralma birlikte geçemez. */
  private async lock(tx: Tx, access: Access, id: string, missing = 'Devir notu bulunamadı.') {
    await tx.$queryRaw`SELECT id FROM shift_handovers WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.shiftHandover.findUnique({ where: { id } });
    const branch = row && (await this.branches(tx, access)).find((b) => b.id === row.branchId);
    if (!row || !branch) throw new NotFoundException(missing);
    return { row, branch };
  }

  /** Sıradaki vardiyaya haber. Notun kendisi bildirime yazılmaz. */
  private async tellNext(tx: Tx, access: Access, branch: WorkBranch, id: string, count: number) {
    const now = Date.now();
    const shifts = await tx.shift.findMany({
      where: { branchId: branch.id, startsAt: { gt: new Date(now - STARTED_MS), lt: new Date(now + NEXT_SHIFT_MS) }, endsAt: { gt: new Date(now) } },
      select: { membershipId: true },
    });
    if (!shifts.length) return;
    const next = new Set(shifts.map((s) => s.membershipId));
    const recipients = (await memberAccesses(tx, access.accountId, true)).filter((a) => next.has(a.membershipId) && a.has('TASK_VIEW')).map((a) => a.membershipId);
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind: 'SHIFT_HANDOVER',
      title: (lang) => t(lang, 'Vardiya devir notu var'),
      body: (lang) => (count ? t(lang, '{sube}: {n} iş devredildi', { sube: branch.name, n: count }) : branch.name),
      entityType: 'SHIFT_HANDOVER',
      entityId: id,
      link: `/m/devir?sube=${branch.id}`,
      branchId: branch.id,
      recipients,
      exclude: access.membershipId,
    });
  }
}
