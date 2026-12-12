import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { DAY, parseRange } from './dates';
import { AttendanceQueryDto, ClockInDto, CreateAttendanceDto, PositionDto, UpdateAttendanceDto } from './dto';
import { checkGeofence, distanceToBranch, requiresLocation } from './geo';
import { shiftView } from './shifts.service';
import {
  assertCoversBranch,
  branchFilter,
  loadActiveMember,
  loadBranch,
  visibility,
  workplacesOf,
  worksAt,
} from './workplace';

const MAX_RECORD_HOURS = 24;
const MAX_RANGE_DAYS = 62;
/** Yöneticinin girdiği saatler için saat farkı payı. */
const FUTURE_SLACK_MS = 5 * 60_000;

const RECORD_INCLUDE = {
  membership: { select: { user: { select: { fullName: true } } } },
  branch: { select: { name: true } },
} as const;

type RecordRow = {
  id: string;
  branchId: string;
  membershipId: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  clockInDistanceM: number | null;
  clockOutDistanceM: number | null;
  source: 'SELF' | 'MANAGER';
  note: string | null;
  editedById: string | null;
  membership: { user: { fullName: string } };
  branch: { name: string };
};

function recordView(r: RecordRow) {
  return {
    id: r.id,
    branchId: r.branchId,
    branchName: r.branch.name,
    membershipId: r.membershipId,
    personName: r.membership.user.fullName,
    clockInAt: r.clockInAt,
    clockOutAt: r.clockOutAt,
    clockInDistanceM: r.clockInDistanceM,
    clockOutDistanceM: r.clockOutDistanceM,
    source: r.source,
    note: r.note,
    edited: r.editedById !== null,
  };
}

/**
 * Giriş-çıkış. Personel kendi girişini yapar (ATTENDANCE_SELF); şubede
 * konum çemberi tanımlıysa giriş yalnızca çemberin içinden kabul edilir.
 * Yönetici (ATTENDANCE_MANAGE) kayıt ekler, düzeltir ve siler.
 */
@Injectable()
export class AttendanceService {
  constructor(private readonly db: PrismaService) {}

  /** Personelin giriş-çıkış ekranı için her şey tek istekte. */
  async me(access: Access) {
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      const open = await tx.attendanceRecord.findFirst({
        where: { membershipId: access.membershipId, clockOutAt: null },
        include: RECORD_INCLUDE,
      });
      const now = Date.now();
      const recent = await tx.attendanceRecord.findMany({
        where: { membershipId: access.membershipId, clockInAt: { gte: new Date(now - 14 * DAY) } },
        include: RECORD_INCLUDE,
        orderBy: { clockInAt: 'desc' },
        take: 60,
      });
      const shifts = await tx.shift.findMany({
        where: { membershipId: access.membershipId, endsAt: { gt: new Date(now) }, startsAt: { lt: new Date(now + 7 * DAY) } },
        include: { membership: { select: { user: { select: { fullName: true } } } }, branch: { select: { name: true } } },
        orderBy: { startsAt: 'asc' },
        take: 20,
      });
      return {
        open: open ? recordView(open) : null,
        branches: wp.branches.map((b) => ({
          id: b.id,
          name: b.name,
          businessName: b.businessName,
          requiresLocation: requiresLocation(b),
          radiusM: requiresLocation(b) ? b.geofenceRadiusM : null,
        })),
        recent: recent.map(recordView),
        upcomingShifts: shifts.map((s) => shiftView(s)),
      };
    });
  }

  async clockIn(access: Access, dto: ClockInDto) {
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      let branchId = dto.branchId;
      if (branchId) {
        if (!worksAt(wp, branchId)) throw new BadRequestException('Bu şubede çalışmıyorsunuz.');
      } else if (wp.branches.length === 1) {
        branchId = wp.branches[0].id;
      } else if (wp.branches.length === 0) {
        throw new BadRequestException('Çalıştığınız bir şube yok.');
      } else {
        throw new BadRequestException('Hangi şubede olduğunuzu seçin.');
      }
      const branch = wp.branches.find((b) => b.id === branchId)!;

      const open = await tx.attendanceRecord.findFirst({ where: { membershipId: access.membershipId, clockOutAt: null } });
      if (open) throw new ConflictException('Zaten giriş yaptınız. Önce çıkış yapın.');

      const geo = checkGeofence(branch, dto);
      if (!geo.ok && geo.reason === 'LOCATION_REQUIRED') {
        throw new BadRequestException('Bu şubede giriş için konumunuz gerekiyor. Konum iznini açıp tekrar deneyin.');
      }
      if (!geo.ok && geo.reason === 'TOO_FAR') {
        throw new BadRequestException(
          `Şubeye yaklaşık ${geo.distanceM} m uzaktasınız. Giriş için ${geo.radiusM} m içinde olmalısınız.`,
        );
      }
      const record = await tx.attendanceRecord.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          membershipId: access.membershipId,
          clockInAt: new Date(),
          clockInLat: dto.latitude ?? null,
          clockInLng: dto.longitude ?? null,
          clockInDistanceM: geo.ok ? geo.distanceM : null,
          source: 'SELF',
        },
        include: RECORD_INCLUDE,
      });
      return recordView(record);
    });
  }

  /** Çıkışta konum kaydedilir ama çember zorunlu tutulmaz (işten çıkmak engellenmez). */
  async clockOut(access: Access, dto: PositionDto) {
    return this.db.run(access, async (tx) => {
      const open = await tx.attendanceRecord.findFirst({
        where: { membershipId: access.membershipId, clockOutAt: null },
        include: { branch: true },
      });
      if (!open) throw new ConflictException('Açık bir girişiniz yok.');
      const record = await tx.attendanceRecord.update({
        where: { id: open.id },
        data: {
          clockOutAt: new Date(),
          clockOutLat: dto.latitude ?? null,
          clockOutLng: dto.longitude ?? null,
          clockOutDistanceM: distanceToBranch(open.branch, dto),
        },
        include: RECORD_INCLUDE,
      });
      return recordView(record);
    });
  }

  async list(access: Access, q: AttendanceQueryDto) {
    const now = Date.now();
    const range = parseRange(q.from, q.to, { from: new Date(now - 7 * DAY), to: new Date(now + DAY) }, MAX_RANGE_DAYS);
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'ATTENDANCE_VIEW');
      if (vis.kind === 'none') return [];
      const rows = await tx.attendanceRecord.findMany({
        where: {
          AND: [
            { clockInAt: { gte: range.from, lt: range.to } },
            vis.kind === 'own' ? { membershipId: access.membershipId } : branchFilter(vis)!,
            q.branchId ? { branchId: q.branchId } : {},
            q.membershipId ? { membershipId: q.membershipId } : {},
          ],
        },
        include: RECORD_INCLUDE,
        orderBy: { clockInAt: 'desc' },
        take: 2000,
      });
      return rows.map(recordView);
    });
  }

  private parseTimes(clockInAt: string | Date, clockOutAt: string | Date | null | undefined) {
    const inAt = new Date(clockInAt);
    const outAt = clockOutAt ? new Date(clockOutAt) : null;
    const limit = Date.now() + FUTURE_SLACK_MS;
    if (inAt.getTime() > limit || (outAt && outAt.getTime() > limit)) {
      throw new BadRequestException('İleri bir saat girilemez.');
    }
    if (outAt) {
      if (outAt <= inAt) throw new BadRequestException('Çıkış, girişten sonra olmalı.');
      if (outAt.getTime() - inAt.getTime() > MAX_RECORD_HOURS * 3_600_000) {
        throw new BadRequestException(`Bir kayıt en fazla ${MAX_RECORD_HOURS} saat olabilir.`);
      }
    }
    return { inAt, outAt };
  }

  /** Aynı kişinin çakışan kaydı ya da (açık kayıt için) başka açık kaydı varsa 409. */
  private async assertNoOverlap(tx: Tx, membershipId: string, inAt: Date, outAt: Date | null, exceptId?: string) {
    const except = exceptId ? { id: { not: exceptId } } : {};
    if (!outAt) {
      const open = await tx.attendanceRecord.findFirst({ where: { membershipId, clockOutAt: null, ...except } });
      if (open) throw new ConflictException('Bu kişinin açık bir girişi zaten var.');
    }
    const overlap = await tx.attendanceRecord.findFirst({
      where: {
        membershipId,
        ...except,
        ...(outAt ? { clockInAt: { lt: outAt } } : {}),
        OR: [{ clockOutAt: null }, { clockOutAt: { gt: inAt } }],
      },
    });
    if (overlap) throw new ConflictException('Bu kişinin bu saatlerde başka bir kaydı var.');
  }

  /** Yönetici kendi kaydını düzenleyemez; hesap sahibi hariç. */
  private assertNotOwn(access: Access, membershipId: string) {
    if (membershipId === access.membershipId && !access.isOwner) {
      throw new ForbiddenException('Kendi giriş-çıkış kaydınızı değiştiremezsiniz.');
    }
  }

  async create(access: Access, dto: CreateAttendanceDto) {
    const { inAt, outAt } = this.parseTimes(dto.clockInAt, dto.clockOutAt);
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'ATTENDANCE_MANAGE', branch, 'Bu şubenin giriş-çıkış kayıtlarını yönetme yetkiniz yok.');
      this.assertNotOwn(access, dto.membershipId);
      await loadActiveMember(tx, dto.membershipId);
      if (!worksAt(await workplacesOf(tx, dto.membershipId), branch.id)) {
        throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
      }
      await this.assertNoOverlap(tx, dto.membershipId, inAt, outAt);
      const record = await tx.attendanceRecord.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          membershipId: dto.membershipId,
          clockInAt: inAt,
          clockOutAt: outAt,
          source: 'MANAGER',
          note: dto.note || null,
          editedById: access.userId,
        },
        include: RECORD_INCLUDE,
      });
      await audit(tx, access, {
        action: 'attendance.created',
        entityType: 'AttendanceRecord',
        entityId: record.id,
        meta: { membershipId: dto.membershipId, clockInAt: inAt, clockOutAt: outAt },
      });
      return recordView(record);
    });
  }

  async update(access: Access, id: string, dto: UpdateAttendanceDto) {
    return this.db.run(access, async (tx) => {
      const current = await tx.attendanceRecord.findUnique({ where: { id }, include: { branch: true } });
      if (!current) throw new NotFoundException('Kayıt bulunamadı.');
      assertCoversBranch(access, 'ATTENDANCE_MANAGE', current.branch, 'Bu şubenin giriş-çıkış kayıtlarını yönetme yetkiniz yok.');
      this.assertNotOwn(access, current.membershipId);
      const { inAt, outAt } = this.parseTimes(
        dto.clockInAt ?? current.clockInAt,
        dto.clockOutAt === undefined ? current.clockOutAt : dto.clockOutAt,
      );
      await this.assertNoOverlap(tx, current.membershipId, inAt, outAt, id);
      const record = await tx.attendanceRecord.update({
        where: { id },
        data: {
          clockInAt: inAt,
          clockOutAt: outAt,
          note: dto.note === undefined ? undefined : dto.note || null,
          editedById: access.userId,
        },
        include: RECORD_INCLUDE,
      });
      await audit(tx, access, {
        action: 'attendance.updated',
        entityType: 'AttendanceRecord',
        entityId: id,
        meta: {
          membershipId: current.membershipId,
          before: { clockInAt: current.clockInAt, clockOutAt: current.clockOutAt },
          after: { clockInAt: inAt, clockOutAt: outAt },
        },
      });
      return recordView(record);
    });
  }

  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const current = await tx.attendanceRecord.findUnique({ where: { id }, include: { branch: true } });
      if (!current) throw new NotFoundException('Kayıt bulunamadı.');
      assertCoversBranch(access, 'ATTENDANCE_MANAGE', current.branch, 'Bu şubenin giriş-çıkış kayıtlarını yönetme yetkiniz yok.');
      this.assertNotOwn(access, current.membershipId);
      await tx.attendanceRecord.delete({ where: { id } });
      await audit(tx, access, {
        action: 'attendance.deleted',
        entityType: 'AttendanceRecord',
        entityId: id,
        meta: { membershipId: current.membershipId, clockInAt: current.clockInAt, clockOutAt: current.clockOutAt },
      });
      return { deleted: true };
    });
  }
}
