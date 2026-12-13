import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { fitBreaksToRecord, recordDurations } from './breaks';
import { BREAK_VIEW_INCLUDE, breakTypeView, breakView, endAfter } from './breaks.service';
import { EARLY_WINDOW_MS } from '../reports/punctuality';
import { missedShifts, planForRecords } from './attendance-plan';
import { DAY, dayIn, parseDay, parseRange } from './dates';
import { AttendanceQueryDto, ClockInDto, CreateAttendanceDto, PositionDto, QrScanDto, UpdateAttendanceDto } from './dto';
import { checkGeofence, distanceToBranch, requiresLocation } from './geo';
import { extractQrToken, qrKeyFromEnv, verifyQr } from './kiosk-qr';
import { isForgottenOpen, isMissingClockOutRecord, MISSING_CLOCK_OUT_HOURS } from './open-record';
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
/** Geç giriş / erken çıkış toleransı (dakika): geç kalma raporunun varsayılanıyla aynı. */
export const PLAN_GRACE_MINUTES = 5;
/** Yöneticinin girdiği saatler için saat farkı payı. */
const FUTURE_SLACK_MS = 5 * 60_000;
/**
 * Kamera aynı kodu art arda okuyabilir: "otomatik" modda bu süre içinde
 * yapılan ikinci okutma, az önceki girişi çıkışa (ya da tersine) çevirmez.
 */
export const QR_DOUBLE_SCAN_MS = 60_000;

function qrError(status: 'bad' | 'forbidden' | 'conflict', code: string, message: string) {
  const body = { statusCode: status === 'bad' ? 400 : status === 'forbidden' ? 403 : 409, code, message };
  if (status === 'bad') return new BadRequestException(body);
  if (status === 'forbidden') return new ForbiddenException(body);
  return new ConflictException(body);
}

const RECORD_INCLUDE = {
  membership: { select: { user: { select: { fullName: true } } } },
  branch: { select: { name: true } },
  breaks: { include: BREAK_VIEW_INCLUDE, orderBy: { startedAt: 'asc' } },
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
  clockInMethod: 'APP' | 'QR';
  clockOutMethod: 'APP' | 'QR' | null;
  clockOutMissing: boolean;
  note: string | null;
  editedById: string | null;
  membership: { user: { fullName: string } };
  branch: { name: string };
  breaks: Parameters<typeof breakView>[0][];
};

function recordView(r: RecordRow) {
  const now = new Date();
  const breaks = r.breaks.map((b) => breakView(b, now));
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
    clockInMethod: r.clockInMethod,
    clockOutMethod: r.clockOutMethod,
    note: r.note,
    edited: r.editedById !== null,
    // 29. aşama: molalar ve net süre (ücretsiz molalar düşülmüş).
    ...recordDurations(r, now),
    breaks,
    openBreak: breaks.find((b) => b.open) ?? null,
    longBreaks: breaks.filter((b) => b.long).length,
  };
}

/**
 * Giriş-çıkış. Personel kendi girişini yapar (ATTENDANCE_SELF); şubede
 * konum çemberi tanımlıysa giriş yalnızca çemberin içinden kabul edilir.
 * Yönetici (ATTENDANCE_MANAGE) kayıt ekler, düzeltir ve siler.
 */
@Injectable()
export class AttendanceService {
  private qrKey: Buffer | null = null;

  constructor(private readonly db: PrismaService) {}

  /** Personelin giriş-çıkış ekranı için her şey tek istekte. */
  async me(access: Access) {
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      const openRow = await tx.attendanceRecord.findFirst({
        where: { membershipId: access.membershipId, clockOutAt: null },
        include: RECORD_INCLUDE,
      });
      // Çıkışı unutulmuş kayıt "içeride" sayılmaz: kişi yeniden giriş yapabilsin,
      // eski kayıt girişte kapatılır ve yöneticiye düşer (cila 4).
      const forgotten = openRow && isForgottenOpen(openRow, new Date()) ? openRow : null;
      const open = forgotten ? null : openRow;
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
      const businessIds = [...new Set(wp.branches.map((b) => b.businessId))];
      const breakTypes = businessIds.length
        ? await tx.breakType.findMany({ where: { businessId: { in: businessIds }, archivedAt: null }, orderBy: { createdAt: 'asc' } })
        : [];
      return {
        open: open ? recordView(open) : null,
        breakTypes: breakTypes.map(breakTypeView),
        branches: wp.branches.map((b) => ({
          id: b.id,
          businessId: b.businessId,
          name: b.name,
          businessName: b.businessName,
          requiresLocation: requiresLocation(b),
          radiusM: requiresLocation(b) ? b.geofenceRadiusM : null,
        })),
        recent: recent.map(recordView),
        upcomingShifts: shifts.map((s) => shiftView(s)),
        missingClockOut: forgotten ? { clockInAt: forgotten.clockInAt, branchName: forgotten.branch.name } : null,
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
      if (open && !isForgottenOpen(open, new Date())) throw new ConflictException('Zaten giriş yaptınız. Önce çıkış yapın.');

      const geo = checkGeofence(branch, dto);
      if (!geo.ok && geo.reason === 'LOCATION_REQUIRED') {
        throw new BadRequestException('Bu şubede giriş için konumunuz gerekiyor. Konum iznini açıp tekrar deneyin.');
      }
      if (!geo.ok && geo.reason === 'TOO_FAR') {
        throw new BadRequestException(
          `Şubeye yaklaşık ${geo.distanceM} m uzaktasınız. Giriş için ${geo.radiusM} m içinde olmalısınız.`,
        );
      }
      if (open) await closeAsMissing(tx, access, open);
      const record = await createOnce(() =>
        tx.attendanceRecord.create({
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
        }),
        () => new ConflictException('Zaten giriş yaptınız. Önce çıkış yapın.'),
      );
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
      // 14 saati geçmiş açık kayıt: çıkış saati bilinmiyor, süre sayılmaz.
      if (isForgottenOpen(open, new Date())) return recordView(await closeAsMissing(tx, access, open));
      const clockOutAt = await endRunningBreak(tx, open.id, new Date());
      const record = await tx.attendanceRecord.update({
        where: { id: open.id },
        data: {
          clockOutAt,
          clockOutLat: dto.latitude ?? null,
          clockOutLng: dto.longitude ?? null,
          clockOutDistanceM: distanceToBranch(open.branch, dto),
          clockOutMethod: 'APP',
        },
        include: RECORD_INCLUDE,
      });
      return recordView(record);
    });
  }

  /**
   * QR ile giriş-çıkış (28. aşama). Kod şubedeki kioskun ekranından
   * okunur; imzası ve zaman penceresi geçerliyse kişinin o anda o şubede
   * olduğu kabul edilir, konum çemberi ayrıca istenmez (konum gelirse
   * kaydedilir). Kod başka hesabın ya da kişinin çalışmadığı şubenin
   * kioskuna aitse reddedilir.
   */
  async qr(access: Access, dto: QrScanDto) {
    const token = extractQrToken(dto.token);
    if (!token) throw qrError('bad', 'QR_INVALID', 'Bu bir giriş-çıkış QR kodu değil.');
    this.qrKey ??= qrKeyFromEnv();
    const v = verifyQr(this.qrKey, token, Date.now());
    if (!v.ok && v.reason === 'EXPIRED') throw qrError('bad', 'QR_EXPIRED', 'QR kodun süresi doldu. Ekrandaki güncel kodu okutun.');
    if (!v.ok) throw qrError('bad', 'QR_INVALID', 'QR kod geçersiz.');
    const action = dto.action ?? 'auto';

    return this.db.run(access, async (tx) => {
      // Başka hesabın kioskü RLS yüzünden hiç görünmez.
      const device = await tx.kioskDevice.findUnique({ where: { id: v.deviceId } });
      if (!device) throw qrError('forbidden', 'QR_OTHER_ACCOUNT', 'Bu QR kod sizin işletmenize ait değil.');
      if (device.revokedAt || !device.tokenHash) throw qrError('bad', 'QR_KIOSK_REVOKED', 'Bu kiosk artık kullanılmıyor. Yöneticinize haber verin.');
      const wp = await workplacesOf(tx, access.membershipId);
      const branch = wp.branches.find((b) => b.id === device.branchId);
      if (!branch) {
        const exists = await tx.branch.findUnique({ where: { id: device.branchId }, select: { name: true, archivedAt: true } });
        if (!exists || exists.archivedAt) throw qrError('bad', 'QR_KIOSK_REVOKED', 'Bu kioskün şubesi kapatılmış.');
        throw qrError('forbidden', 'QR_OTHER_BRANCH', `${exists.name} şubesinde çalışmıyorsunuz; bu QR ile giriş yapamazsınız.`);
      }

      const now = new Date();
      let open = await tx.attendanceRecord.findFirst({ where: { membershipId: access.membershipId, clockOutAt: null }, include: { branch: true } });
      // Çıkışı unutulmuş eski kayıt: kapatılır (süre sayılmaz), okutma yeni giriş olur.
      let closedMissing = false;
      if (open && isForgottenOpen(open, now)) {
        const closed = await closeAsMissing(tx, access, open);
        if (action === 'out') return { action: 'out' as const, record: recordView(closed), closedMissingClockOut: true };
        open = null;
        closedMissing = true;
      }
      const position = {
        lat: dto.latitude ?? null,
        lng: dto.longitude ?? null,
      };

      if (open) {
        if (action === 'in') throw qrError('conflict', 'ALREADY_IN', 'Zaten giriş yaptınız. Önce çıkış yapın.');
        if (open.branchId !== branch.id) {
          throw qrError('conflict', 'OPEN_ELSEWHERE', `Açık girişiniz ${open.branch.name} şubesinde. Önce oradan çıkış yapın ya da yöneticinize düzelttirin.`);
        }
        if (action === 'auto' && now.getTime() - open.clockInAt.getTime() < QR_DOUBLE_SCAN_MS) {
          throw qrError('conflict', 'QR_DUPLICATE', 'Girişiniz az önce kaydedildi. Çıkış için biraz sonra tekrar okutun.');
        }
        const clockOutAt = await endRunningBreak(tx, open.id, now);
        const record = await tx.attendanceRecord.update({
          where: { id: open.id },
          data: {
            clockOutAt,
            clockOutLat: position.lat,
            clockOutLng: position.lng,
            clockOutDistanceM: distanceToBranch(open.branch, dto),
            clockOutMethod: 'QR',
            clockOutKioskId: device.id,
          },
          include: RECORD_INCLUDE,
        });
        return { action: 'out' as const, record: recordView(record) };
      }

      if (action === 'out') throw qrError('conflict', 'NOT_IN', 'Açık bir girişiniz yok.');
      if (action === 'auto' && !closedMissing) {
        const last = await tx.attendanceRecord.findFirst({
          where: { membershipId: access.membershipId, clockOutAt: { gt: new Date(now.getTime() - QR_DOUBLE_SCAN_MS) } },
          orderBy: { clockOutAt: 'desc' },
        });
        if (last) throw qrError('conflict', 'QR_DUPLICATE', 'Çıkışınız az önce kaydedildi. Yeniden giriş için biraz sonra tekrar okutun.');
      }
      const record = await createOnce(
        () =>
          tx.attendanceRecord.create({
            data: {
              accountId: access.accountId,
              branchId: branch.id,
              membershipId: access.membershipId,
              clockInAt: now,
              clockInLat: position.lat,
              clockInLng: position.lng,
              clockInDistanceM: distanceToBranch(branch, dto),
              source: 'SELF',
              clockInMethod: 'QR',
              clockInKioskId: device.id,
            },
            include: RECORD_INCLUDE,
          }),
        () => qrError('conflict', 'QR_DUPLICATE', 'Girişiniz az önce kaydedildi. Çıkış için biraz sonra tekrar okutun.'),
      );
      return { action: 'in' as const, record: recordView(record), ...(closedMissing ? { closedMissingClockOut: true } : {}) };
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
      // Her kaydın planlanan vardiyası: geç giriş, erken çıkış (geç kalma raporuyla aynı kural).
      const memberIds = [...new Set(rows.map((r) => r.membershipId))];
      const shifts = memberIds.length
        ? await tx.shift.findMany({
            where: {
              AND: [
                { membershipId: { in: memberIds } },
                { startsAt: { gte: new Date(range.from.getTime() - DAY), lt: new Date(range.to.getTime() + EARLY_WINDOW_MS) } },
                vis.kind === 'own' ? {} : branchFilter(vis)!,
              ],
            },
            select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true },
          })
        : [];
      const plans = planForRecords(
        rows.map((r) => ({ id: r.id, membershipId: r.membershipId, clockInAt: r.clockInAt, clockOutAt: r.clockOutAt, missingClockOut: isMissingClockOutRecord(r, new Date(now)) })),
        shifts,
        { graceMinutes: PLAN_GRACE_MINUTES, now: new Date(now) },
      );
      return rows.map((r) => {
        const p = plans.get(r.id);
        return {
          ...recordView(r),
          plan: p
            ? { shiftId: p.shiftId, startsAt: p.startsAt, endsAt: p.endsAt, lateMinutes: p.lateMinutes, earlyLeaveMinutes: p.earlyLeaveMinutes }
            : null,
        };
      });
    });
  }

  /**
   * Başlamış ama girişi yapılmamış vardiyalar: gelmedi / henüz gelmedi.
   * Kişi başka şubede giriş yaptıysa gelmiş sayılır; onaylı izindeyse dönmez.
   */
  async missed(access: Access, q: AttendanceQueryDto) {
    const now = new Date();
    const range = parseRange(q.from, q.to, { from: new Date(now.getTime() - 7 * DAY), to: new Date(now.getTime() + DAY) }, MAX_RANGE_DAYS);
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'ATTENDANCE_VIEW');
      if (vis.kind === 'none') return [];
      const shifts = await tx.shift.findMany({
        where: {
          AND: [
            { startsAt: { gte: range.from, lt: range.to < now ? range.to : now } },
            vis.kind === 'own' ? { membershipId: access.membershipId } : branchFilter(vis)!,
            q.branchId ? { branchId: q.branchId } : {},
            q.membershipId ? { membershipId: q.membershipId } : {},
          ],
        },
        include: { membership: { select: { user: { select: { fullName: true } } } }, branch: { select: { name: true, timezone: true } } },
        orderBy: { startsAt: 'desc' },
        take: 1000,
      });
      if (!shifts.length) return [];
      const memberIds = [...new Set(shifts.map((s) => s.membershipId))];
      const minStart = new Date(Math.min(...shifts.map((s) => s.startsAt.getTime())) - EARLY_WINDOW_MS);
      const maxEnd = new Date(Math.max(...shifts.map((s) => s.endsAt.getTime())));
      const [records, leaves] = await Promise.all([
        // Başka şubede yapılan giriş de sayılır.
        tx.attendanceRecord.findMany({
          where: { membershipId: { in: memberIds }, clockInAt: { gte: minStart, lt: maxEnd } },
          select: { membershipId: true, clockInAt: true },
        }),
        tx.leaveRequest.findMany({
          where: { membershipId: { in: memberIds }, status: 'APPROVED', startDate: { lte: new Date(maxEnd.getTime() + DAY) }, endDate: { gte: new Date(minStart.getTime() - DAY) } },
          select: { membershipId: true, startDate: true, endDate: true },
        }),
      ]);
      const byId = new Map(shifts.map((s) => [s.id, s]));
      const onLeave = (s: { id: string; membershipId: string; startsAt: Date }) => {
        const d = parseDay(dayIn(s.startsAt, byId.get(s.id)!.branch.timezone ?? 'Europe/Istanbul'))!;
        return leaves.some((l) => l.membershipId === s.membershipId && l.startDate <= d && l.endDate >= d);
      };
      return missedShifts(shifts, records, { graceMinutes: PLAN_GRACE_MINUTES, now, onLeave }).map(({ shift, state }) => {
        const s = byId.get(shift.id)!;
        return {
          shiftId: s.id,
          membershipId: s.membershipId,
          personName: s.membership.user.fullName,
          branchId: s.branchId,
          branchName: s.branch.name,
          startsAt: s.startsAt,
          endsAt: s.endsAt,
          state,
        };
      });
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
      // Molalar yeni saatlere sığdırılır (29. aşama).
      const fit = fitBreaksToRecord(
        await tx.attendanceBreak.findMany({ where: { attendanceRecordId: id }, select: { id: true, startedAt: true, endedAt: true } }),
        inAt,
        outAt,
      );
      if (fit.remove.length) await tx.attendanceBreak.deleteMany({ where: { id: { in: fit.remove } } });
      for (const b of fit.update) {
        await tx.attendanceBreak.update({ where: { id: b.id }, data: { startedAt: b.startedAt, endedAt: b.endedAt } });
      }
      const record = await tx.attendanceRecord.update({
        where: { id },
        data: {
          clockInAt: inAt,
          clockOutAt: outAt,
          // Yönetici çıkış saatini girdiyse "çıkış eksik" işareti kalkar.
          clockOutMissing: dto.clockOutAt !== undefined || dto.clockInAt !== undefined ? false : undefined,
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

/**
 * Moladayken çıkış (uygulama ya da QR): açık mola çıkış anında biter
 * (29. aşama). Dönen saat çıkış saatidir; molanın bitişinden önce olamaz.
 */
async function endRunningBreak(tx: Tx, recordId: string, now: Date): Promise<Date> {
  const running = await tx.attendanceBreak.findFirst({ where: { attendanceRecordId: recordId, endedAt: null } });
  if (!running) return now;
  const endedAt = endAfter(running.startedAt, now);
  await tx.attendanceBreak.update({ where: { id: running.id }, data: { endedAt } });
  return new Date(Math.max(now.getTime(), endedAt.getTime()));
}

/**
 * Çıkışı unutulmuş açık kaydı kapatır (cila 4): çıkış saati bilinmediği için
 * giriş anına eşitlenir, süre sıfır sayılır, açık mola silinir ve kayıt
 * "çıkış eksik" işaretlenir. Yönetici saatleri girince işaret kalkar.
 */
async function closeAsMissing(tx: Tx, access: Access, open: { id: string; clockInAt: Date; membershipId: string }) {
  await tx.attendanceBreak.deleteMany({ where: { attendanceRecordId: open.id } });
  const record = await tx.attendanceRecord.update({
    where: { id: open.id },
    data: { clockOutAt: open.clockInAt, clockOutMissing: true },
    include: RECORD_INCLUDE,
  });
  await audit(tx, access, {
    action: 'attendance.clock_out_missing',
    entityType: 'AttendanceRecord',
    entityId: open.id,
    meta: { membershipId: open.membershipId, clockInAt: open.clockInAt, afterHours: MISSING_CLOCK_OUT_HOURS },
  });
  return record;
}

/**
 * Aynı anda gelen iki giriş isteğinden (çift dokunuş, çift QR okutma) ikincisi
 * "kişi başına tek açık kayıt" benzersiz dizinine takılır; genel "kayıt zaten
 * var" yerine kişiye anlamlı bir yanıt döner.
 */
async function createOnce<T>(create: () => Promise<T>, conflict: () => Error): Promise<T> {
  try {
    return await create();
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw conflict();
    throw e;
  }
}
