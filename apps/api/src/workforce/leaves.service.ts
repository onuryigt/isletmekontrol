import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { formatDayRange, LEAVE_TYPE_LABEL } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringPerson } from '../notifications/recipients';
import { DAY, daysInclusive, parseDay } from './dates';
import { CreateLeaveDto, DecideLeaveDto, LeaveQueryDto } from './dto';
import { activeBranches, coversPerson, expandUnits } from './workplace';

const MAX_LEAVE_DAYS = 90;
/** Geriye dönük talep sınırı (gün). Unutulmuş raporlu günler için. */
const MAX_BACKDATE_DAYS = 30;

const LEAVE_INCLUDE = { membership: { select: { user: { select: { fullName: true } } } } } as const;

type LeaveRow = {
  id: string;
  membershipId: string;
  type: string;
  startDate: Date;
  endDate: Date;
  note: string | null;
  status: string;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
  membership: { user: { fullName: string } };
};

const day = (d: Date) => d.toISOString().slice(0, 10);

function leaveView(l: LeaveRow) {
  return {
    id: l.id,
    membershipId: l.membershipId,
    personName: l.membership.user.fullName,
    type: l.type,
    startDate: day(l.startDate),
    endDate: day(l.endDate),
    days: daysInclusive(l.startDate, l.endDate),
    note: l.note,
    status: l.status,
    decidedAt: l.decidedAt,
    decisionNote: l.decisionNote,
    createdAt: l.createdAt,
  };
}

/**
 * İzin talepleri. Personel kendi talebini açar ve bekleyen talebini geri
 * çeker; onay yetkisi (LEAVE_APPROVE) olan, kapsadığı kişilerin taleplerini
 * onaylar ya da reddeder. Kimse kendi talebini onaylayamaz (hesap sahibi hariç).
 */
@Injectable()
export class LeavesService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async mine(access: Access) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.leaveRequest.findMany({
        where: { membershipId: access.membershipId },
        include: LEAVE_INCLUDE,
        orderBy: { startDate: 'desc' },
        take: 50,
      });
      return rows.map(leaveView);
    });
  }

  async create(access: Access, dto: CreateLeaveDto) {
    const start = parseDay(dto.startDate);
    const end = parseDay(dto.endDate);
    if (!start || !end) throw new BadRequestException('Tarih geçersiz.');
    if (end < start) throw new BadRequestException('İznin bitişi başlangıcından önce olamaz.');
    if (daysInclusive(start, end) > MAX_LEAVE_DAYS) {
      throw new BadRequestException(`Bir talep en fazla ${MAX_LEAVE_DAYS} gün olabilir.`);
    }
    if (start.getTime() < Date.now() - MAX_BACKDATE_DAYS * DAY) {
      throw new BadRequestException(`En fazla ${MAX_BACKDATE_DAYS} gün geriye dönük izin istenebilir.`);
    }
    return this.db.run(access, async (tx) => {
      const overlap = await tx.leaveRequest.findFirst({
        where: {
          membershipId: access.membershipId,
          status: { in: ['PENDING', 'APPROVED'] },
          startDate: { lte: end },
          endDate: { gte: start },
        },
      });
      if (overlap) throw new ConflictException('Bu tarihlerde zaten bir izin talebiniz var.');
      const leave = await tx.leaveRequest.create({
        data: {
          accountId: access.accountId,
          membershipId: access.membershipId,
          type: dto.type,
          startDate: start,
          endDate: end,
          note: dto.note || null,
        },
        include: LEAVE_INCLUDE,
      });
      const approvers = await membersCoveringPerson(tx, access.accountId, 'LEAVE_APPROVE', access.membershipId);
      await this.notifications.notify(tx, access.accountId, {
        kind: 'LEAVE_REQUESTED',
        title: `${leave.membership.user.fullName} izin istedi`,
        body: `${LEAVE_TYPE_LABEL[leave.type] ?? 'İzin'} · ${formatDayRange(start, end)} (${daysInclusive(start, end)} gün)`,
        entityType: 'LEAVE',
        entityId: leave.id,
        recipients: approvers,
        exclude: access.membershipId,
      });
      return leaveView(leave);
    });
  }

  async cancel(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const leave = await tx.leaveRequest.findUnique({ where: { id } });
      if (!leave || leave.membershipId !== access.membershipId) throw new NotFoundException('Talep bulunamadı.');
      if (leave.status !== 'PENDING') throw new ConflictException('Yalnızca bekleyen talep geri çekilebilir.');
      const updated = await tx.leaveRequest.update({
        where: { id },
        data: { status: 'CANCELLED' },
        include: LEAVE_INCLUDE,
      });
      return leaveView(updated);
    });
  }

  /** Onaylayanın kapsadığı kişilerin talepleri. Bekleyenlerde vardiya çakışması sayısı da gelir. */
  async list(access: Access, q: LeaveQueryDto) {
    return this.db.run(access, async (tx) => {
      const byStatus = q.status
        ? { status: q.status as 'PENDING' }
        : q.membershipId
          ? {}
          : {
              OR: [
                { status: 'PENDING' as const },
                { endDate: { gte: new Date(Date.now() - 60 * DAY) } },
              ],
            };
      const where = { ...byStatus, ...(q.membershipId ? { membershipId: q.membershipId } : {}) };
      const rows = await tx.leaveRequest.findMany({
        where,
        include: LEAVE_INCLUDE,
        orderBy: [{ startDate: 'asc' }],
        take: 1000,
      });
      const ids = [...new Set(rows.map((r) => r.membershipId))];
      const units = await tx.membershipUnit.findMany({
        where: { membershipId: { in: ids } },
        select: { membershipId: true, businessId: true, branchId: true },
      });
      const branches = await activeBranches(tx);
      const covered = new Set(
        ids.filter((id) =>
          coversPerson(access, 'LEAVE_APPROVE', expandUnits(units.filter((u) => u.membershipId === id), branches)),
        ),
      );
      const visible = rows.filter((r) => covered.has(r.membershipId));
      // Karar için bağlam: kişinin şubeleri, bu yıl kullandığı onaylı gün,
      // aynı şubeden aynı günlerde izinli/izin isteyen başkaları.
      // Aynı günlere düşen geçerli izinler (liste süzülmüş olsa da hepsine bakılır).
      const liveHere = visible.filter((r) => r.status === 'PENDING' || r.status === 'APPROVED');
      const candidates = liveHere.length
        ? await tx.leaveRequest.findMany({
            where: {
              status: { in: ['PENDING', 'APPROVED'] },
              startDate: { lte: new Date(Math.max(...liveHere.map((r) => r.endDate.getTime()))) },
              endDate: { gte: new Date(Math.min(...liveHere.map((r) => r.startDate.getTime()))) },
            },
            include: LEAVE_INCLUDE,
            take: 2000,
          })
        : [];
      const extraIds = [...new Set(candidates.map((c) => c.membershipId))].filter((id) => !ids.includes(id));
      if (extraIds.length) {
        units.push(
          ...(await tx.membershipUnit.findMany({
            where: { membershipId: { in: extraIds } },
            select: { membershipId: true, businessId: true, branchId: true },
          })),
        );
        for (const id of extraIds) {
          if (coversPerson(access, 'LEAVE_APPROVE', expandUnits(units.filter((u) => u.membershipId === id), branches))) covered.add(id);
        }
      }
      const branchesOf = new Map<string, Set<string>>();
      const branchName = new Map(branches.map((b) => [b.id, b.name]));
      for (const id of covered) {
        const wp = expandUnits(units.filter((u) => u.membershipId === id), branches);
        branchesOf.set(id, new Set(wp.branches.map((b) => b.id)));
      }
      const years = [...new Set(visible.map((r) => r.startDate.getUTCFullYear()))];
      const approvedInYears = years.length
        ? await tx.leaveRequest.findMany({
            where: {
              membershipId: { in: [...covered] },
              status: 'APPROVED',
              OR: years.map((y) => ({
                startDate: { lte: new Date(Date.UTC(y, 11, 31)) },
                endDate: { gte: new Date(Date.UTC(y, 0, 1)) },
              })),
            },
            select: { id: true, membershipId: true, startDate: true, endDate: true },
          })
        : [];
      const usedInYear = (membershipId: string, year: number, exceptId: string) => {
        const from = Date.UTC(year, 0, 1);
        const to = Date.UTC(year, 11, 31);
        let n = 0;
        for (const a of approvedInYears) {
          if (a.membershipId !== membershipId || a.id === exceptId) continue;
          const s = Math.max(a.startDate.getTime(), from);
          const e = Math.min(a.endDate.getTime(), to);
          if (e >= s) n += Math.round((e - s) / DAY) + 1;
        }
        return n;
      };
      const live = candidates.filter((c) => covered.has(c.membershipId));
      const result = [];
      for (const r of visible) {
        let shiftConflicts = 0;
        if (r.status === 'PENDING') {
          shiftConflicts = await tx.shift.count({
            where: {
              membershipId: r.membershipId,
              startsAt: { lt: new Date(r.endDate.getTime() + DAY) },
              endsAt: { gt: r.startDate },
            },
          });
        }
        const mine = branchesOf.get(r.membershipId) ?? new Set<string>();
        const overlaps =
          r.status === 'PENDING' || r.status === 'APPROVED'
            ? live
                .filter(
                  (o) =>
                    o.membershipId !== r.membershipId &&
                    o.startDate <= r.endDate &&
                    o.endDate >= r.startDate &&
                    [...(branchesOf.get(o.membershipId) ?? [])].some((b) => mine.has(b)),
                )
                .map((o) => ({ membershipId: o.membershipId, personName: o.membership.user.fullName, type: o.type, status: o.status, startDate: day(o.startDate), endDate: day(o.endDate) }))
            : [];
        result.push({
          ...leaveView(r),
          shiftConflicts,
          canDecide: r.status === 'PENDING' && (r.membershipId !== access.membershipId || access.isOwner),
          branchNames: [...mine].map((id) => branchName.get(id) ?? '').filter(Boolean),
          usedDaysThisYear: usedInYear(r.membershipId, r.startDate.getUTCFullYear(), r.id),
          overlaps,
        });
      }
      return result;
    });
  }

  async decide(access: Access, id: string, dto: DecideLeaveDto) {
    return this.db.run(access, async (tx) => {
      const leave = await tx.leaveRequest.findUnique({ where: { id } });
      if (!leave) throw new NotFoundException('Talep bulunamadı.');
      const units = await tx.membershipUnit.findMany({
        where: { membershipId: leave.membershipId },
        select: { businessId: true, branchId: true },
      });
      if (!coversPerson(access, 'LEAVE_APPROVE', expandUnits(units, await activeBranches(tx)))) {
        throw new NotFoundException('Talep bulunamadı.');
      }
      if (leave.membershipId === access.membershipId && !access.isOwner) {
        throw new ForbiddenException('Kendi izin talebinizi onaylayamazsınız.');
      }
      if (leave.status !== 'PENDING') throw new ConflictException('Bu talep zaten sonuçlanmış.');
      const updated = await tx.leaveRequest.update({
        where: { id },
        data: {
          status: dto.decision,
          decidedById: access.userId,
          decidedAt: new Date(),
          decisionNote: dto.note || null,
        },
        include: LEAVE_INCLUDE,
      });
      const approved = dto.decision === 'APPROVED';
      await this.notifications.notify(tx, access.accountId, {
        kind: approved ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
        title: approved ? 'İzin talebiniz onaylandı' : 'İzin talebiniz reddedildi',
        body: `${LEAVE_TYPE_LABEL[updated.type] ?? 'İzin'} · ${formatDayRange(updated.startDate, updated.endDate)}${dto.note ? ` · Not: ${dto.note}` : ''}`,
        entityType: 'LEAVE',
        entityId: updated.id,
        recipients: [updated.membershipId],
        exclude: access.membershipId,
      });
      await audit(tx, access, {
        action: 'leave.decided',
        entityType: 'LeaveRequest',
        entityId: updated.id,
        meta: { decision: dto.decision, person: updated.membership.user.fullName },
      });
      return leaveView(updated);
    });
  }
}
