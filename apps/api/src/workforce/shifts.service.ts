import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { formatShiftRange } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { DAY, dayIn, parseRange } from './dates';
import { CreateShiftDto, ShiftQueryDto, UpdateShiftDto } from './dto';
import { assertCoversBranch, branchFilter, branchTimeZone, loadActiveMember, loadBranch, visibility, workplacesOf, worksAt } from './workplace';

const MAX_SHIFT_HOURS = 24;
const MAX_RANGE_DAYS = 62;

const SHIFT_INCLUDE = {
  membership: { select: { id: true, user: { select: { fullName: true } } } },
  branch: { select: { id: true, name: true, businessId: true } },
} as const;

type ShiftRow = {
  id: string;
  branchId: string;
  membershipId: string;
  startsAt: Date;
  endsAt: Date;
  note: string | null;
  membership: { user: { fullName: string } };
  branch: { name: string };
};

export function shiftView(s: ShiftRow) {
  return {
    id: s.id,
    branchId: s.branchId,
    branchName: s.branch.name,
    membershipId: s.membershipId,
    personName: s.membership.user.fullName,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    note: s.note,
  };
}

/** Vardiya planı. Planlama SHIFT_MANAGE, görüntüleme SHIFT_VIEW ister. */
@Injectable()
export class ShiftsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(access: Access, q: ShiftQueryDto) {
    const now = Date.now();
    const range = parseRange(q.from, q.to, { from: new Date(now - DAY), to: new Date(now + 14 * DAY) }, MAX_RANGE_DAYS);
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'SHIFT_VIEW');
      if (vis.kind === 'none') return [];
      const rows = await tx.shift.findMany({
        where: {
          AND: [
            { startsAt: { lt: range.to }, endsAt: { gt: range.from } },
            vis.kind === 'own' ? { membershipId: access.membershipId } : branchFilter(vis)!,
            q.branchId ? { branchId: q.branchId } : {},
            q.membershipId ? { membershipId: q.membershipId } : {},
          ],
        },
        include: SHIFT_INCLUDE,
        orderBy: { startsAt: 'asc' },
        take: 2000,
      });
      return rows.map(shiftView);
    });
  }

  private parseTimes(startsAt: string, endsAt: string) {
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    if (end <= start) throw new BadRequestException('Vardiyanın bitişi başlangıcından sonra olmalı.');
    if (end.getTime() - start.getTime() > MAX_SHIFT_HOURS * 3_600_000) {
      throw new BadRequestException(`Bir vardiya en fazla ${MAX_SHIFT_HOURS} saat olabilir.`);
    }
    return { start, end };
  }

  /** Aynı kişinin çakışan vardiyası ya da onaylı izni varsa 409. */
  private async assertNoConflict(tx: Tx, membershipId: string, start: Date, end: Date, timeZone: string, exceptId?: string) {
    const overlap = await tx.shift.findFirst({
      where: { membershipId, startsAt: { lt: end }, endsAt: { gt: start }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (overlap) throw new ConflictException('Bu kişinin aynı saatlerde başka bir vardiyası var.');
    const firstDay = new Date(`${dayIn(start, timeZone)}T00:00:00.000Z`);
    const lastDay = new Date(`${dayIn(new Date(end.getTime() - 1), timeZone)}T00:00:00.000Z`);
    const leave = await tx.leaveRequest.findFirst({
      where: { membershipId, status: 'APPROVED', startDate: { lte: lastDay }, endDate: { gte: firstDay } },
    });
    if (leave) throw new ConflictException('Bu kişi o tarihte onaylı izinde.');
  }

  async create(access: Access, dto: CreateShiftDto) {
    const { start, end } = this.parseTimes(dto.startsAt, dto.endsAt);
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'SHIFT_MANAGE', branch, 'Bu şubenin vardiyasını planlama yetkiniz yok.');
      await loadActiveMember(tx, dto.membershipId);
      if (!worksAt(await workplacesOf(tx, dto.membershipId), branch.id)) {
        throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
      }
      await this.assertNoConflict(tx, dto.membershipId, start, end, branchTimeZone(branch));
      const shift = await tx.shift.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          membershipId: dto.membershipId,
          startsAt: start,
          endsAt: end,
          note: dto.note || null,
          createdById: access.userId,
        },
        include: SHIFT_INCLUDE,
      });
      await this.notifications.notify(tx, access.accountId, {
        kind: 'SHIFT_ASSIGNED',
        title: 'Yeni vardiya',
        body: `${formatShiftRange(start, end, branchTimeZone(branch))} · ${branch.name}`,
        entityType: 'SHIFT',
        entityId: shift.id,
        branchId: branch.id,
        recipients: [shift.membershipId],
        exclude: access.membershipId,
      });
      return shiftView(shift);
    });
  }

  async update(access: Access, id: string, dto: UpdateShiftDto) {
    return this.db.run(access, async (tx) => {
      const current = await tx.shift.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Vardiya bulunamadı.');
      const branch = await loadBranch(tx, current.branchId);
      assertCoversBranch(access, 'SHIFT_MANAGE', branch, 'Bu şubenin vardiyasını planlama yetkiniz yok.');
      const membershipId = dto.membershipId ?? current.membershipId;
      if (membershipId !== current.membershipId) {
        await loadActiveMember(tx, membershipId);
        if (!worksAt(await workplacesOf(tx, membershipId), branch.id)) {
          throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
        }
      }
      const { start, end } = this.parseTimes(dto.startsAt ?? current.startsAt.toISOString(), dto.endsAt ?? current.endsAt.toISOString());
      await this.assertNoConflict(tx, membershipId, start, end, branchTimeZone(branch), id);
      const shift = await tx.shift.update({
        where: { id },
        data: { membershipId, startsAt: start, endsAt: end, note: dto.note === undefined ? undefined : dto.note || null },
        include: SHIFT_INCLUDE,
      });
      const tz = branchTimeZone(branch);
      const timeChanged = start.getTime() !== current.startsAt.getTime() || end.getTime() !== current.endsAt.getTime();
      if (membershipId !== current.membershipId) {
        await this.notifications.notify(tx, access.accountId, {
          kind: 'SHIFT_CANCELLED',
          title: 'Vardiyanız kaldırıldı',
          body: `${formatShiftRange(current.startsAt, current.endsAt, tz)} · ${branch.name}`,
          entityType: 'SHIFT',
          entityId: shift.id,
          branchId: branch.id,
          recipients: [current.membershipId],
          exclude: access.membershipId,
        });
        await this.notifications.notify(tx, access.accountId, {
          kind: 'SHIFT_ASSIGNED',
          title: 'Yeni vardiya',
          body: `${formatShiftRange(start, end, tz)} · ${branch.name}`,
          entityType: 'SHIFT',
          entityId: shift.id,
          branchId: branch.id,
          recipients: [membershipId],
          exclude: access.membershipId,
        });
      } else if (timeChanged) {
        await this.notifications.notify(tx, access.accountId, {
          kind: 'SHIFT_CHANGED',
          title: 'Vardiyanız değişti',
          body: `Yeni: ${formatShiftRange(start, end, tz)} (önce ${formatShiftRange(current.startsAt, current.endsAt, tz)}) · ${branch.name}`,
          entityType: 'SHIFT',
          entityId: shift.id,
          branchId: branch.id,
          recipients: [membershipId],
          exclude: access.membershipId,
        });
      }
      return shiftView(shift);
    });
  }

  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const current = await tx.shift.findUnique({ where: { id }, include: { branch: { include: { business: { select: { timezone: true } } } } } });
      if (!current) throw new NotFoundException('Vardiya bulunamadı.');
      assertCoversBranch(access, 'SHIFT_MANAGE', current.branch, 'Bu şubenin vardiyasını planlama yetkiniz yok.');
      await tx.shift.delete({ where: { id } });
      if (current.endsAt.getTime() > Date.now()) {
        await this.notifications.notify(tx, access.accountId, {
          kind: 'SHIFT_CANCELLED',
          title: 'Vardiyanız kaldırıldı',
          body: `${formatShiftRange(current.startsAt, current.endsAt, branchTimeZone(current.branch))} · ${current.branch.name}`,
          entityType: 'SHIFT',
          entityId: null,
          branchId: current.branchId,
          recipients: [current.membershipId],
          exclude: access.membershipId,
        });
      }
      return { deleted: true };
    });
  }
}
