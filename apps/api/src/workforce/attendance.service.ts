import { attendanceBranch } from './attendance-branch';
import { tmsg } from '../i18n/msg';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { fitBreaksToRecord, recordDurations } from './breaks';
import { BreakPolicyService, policyOf, policyView } from './break-policy.service';
import { BREAK_VIEW_INCLUDE, BreaksService, breakTypeView, breakView, endAfter } from './breaks.service';
import { awayFor, leaveWindow } from './leave-rules';
import { EARLY_WINDOW_MS, recordsFrom } from '../reports/punctuality';
import { missedShifts, PLAN_GRACE_MINUTES, planForRecords } from './attendance-plan';
import { DAY, dayIn, parseRange } from './dates';
import { COVER_SELECT, coverView } from './shift-cover';
import { AttendanceQueryDto, ClockInDto, CreateAttendanceDto, PositionDto, QrScanDto, UpdateAttendanceDto } from './dto';
import { checkGeofence, distanceToBranch, requiresLocation } from './geo';
import { AUTO_REASON } from './correction-reason';
import { extractQrToken, matchesNumericCode, QrMode, qrKeyFromEnv, signConfirmTicket, verifyConfirmTicket, verifyQr } from './kiosk-qr';
import { OvertimeService } from './overtime.service';
import { activeDepartments, usableDepartment } from './departments.service';
import { CodeEntryDto } from './phase41.dto';
import { confirmForClockIn, confirmForClockOut, confirmMessage, ConfirmNeed, LOOKAHEAD_MS, minutesAfterShift } from './second-confirm';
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
/** Yöneticinin girdiği saatler için saat farkı payı. */
const FUTURE_SLACK_MS = 5 * 60_000;
/**
 * Kamera aynı kodu art arda okuyabilir: "otomatik" modda bu süre içinde
 * yapılan ikinci okutma, az önceki girişi çıkışa (ya da tersine) çevirmez.
 */
export const QR_DOUBLE_SCAN_MS = 60_000;
/** Sayısal kodda yanlış denemeler bu pencere içinde sayılır. */
const CODE_WINDOW_MS = 10 * 60_000;
/** Kişi girişinin bölümünü bu süre içinde kendisi seçer ya da değiştirir. */
const DEPARTMENT_CHOICE_MS = 10 * 60_000;

function qrError(status: 'bad' | 'forbidden' | 'conflict', code: string, message: string) {
  const body = { statusCode: status === 'bad' ? 400 : status === 'forbidden' ? 403 : 409, code, message };
  if (status === 'bad') return new BadRequestException(body);
  if (status === 'forbidden') return new ForbiddenException(body);
  return new ConflictException(body);
}

const RECORD_INCLUDE = {
  membership: { select: { roleId: true, role: { select: { name: true } }, user: { select: { fullName: true } } } },
  branch: { select: { name: true } },
  department: { select: { name: true } },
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
  clockInMethod: 'APP' | 'QR' | 'CODE';
  clockOutMethod: 'APP' | 'QR' | 'CODE' | null;
  clockOutMissing: boolean;
  clockInConfirm?: string | null;
  clockOutConfirm?: string | null;
  note: string | null;
  editedById: string | null;
  membership: { roleId?: string; role?: { name: string } | null; user: { fullName: string } };
  branch: { name: string };
  departmentId: string | null;
  department: { name: string } | null;
  breaks: Parameters<typeof breakView>[0][];
};

function recordView(r: RecordRow) {
  const now = new Date();
  const breaks = r.breaks.map((b) => breakView(b, now));
  return {
    id: r.id,
    branchId: r.branchId,
    branchName: r.branch.name,
    departmentId: r.departmentId,
    departmentName: r.department?.name ?? null,
    membershipId: r.membershipId,
    personName: r.membership.user.fullName,
    // 41. aşama: listede role göre süzmek için.
    roleId: r.membership.roleId ?? null,
    roleName: r.membership.role?.name ?? null,
    clockInAt: r.clockInAt,
    clockOutAt: r.clockOutAt,
    clockInDistanceM: r.clockInDistanceM,
    clockOutDistanceM: r.clockOutDistanceM,
    source: r.source,
    clockInMethod: r.clockInMethod,
    clockOutMethod: r.clockOutMethod,
    // 41. aşama: çalışanın ikinci onayla kabul ettiği durum (erken giriş, geç ya da erken çıkış).
    clockInConfirm: r.clockInConfirm ?? null,
    clockOutConfirm: r.clockOutConfirm ?? null,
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
/** Düzeltme geçmişi en az üç harflik neden ister (veritabanı kuralı). */
const MIN_REASON = 3;
function assertReason(reason: string | undefined) {
  if (reason && reason.length < MIN_REASON) throw new BadRequestException('Değişikliğin nedenini yazın (en az 3 karakter).');
}

@Injectable()
export class AttendanceService {
  private qrKey: Buffer | null = null;

  constructor(
    private readonly db: PrismaService,
    private readonly breaks: BreaksService,
    private readonly breakPolicy: BreakPolicyService,
    private readonly overtime: OvertimeService,
  ) {}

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
      });
      const businessIds = [...new Set(wp.branches.map((b) => b.businessId))];
      const breakTypes = businessIds.length
        ? await tx.breakType.findMany({ where: { businessId: { in: businessIds }, archivedAt: null }, orderBy: { createdAt: 'asc' } })
        : [];
      const departments = businessIds.length ? await activeDepartments(tx, businessIds) : [];
      // 41. aşama: bugünkü mola hakkı ve kullanımı (açık kayıt varsa onun günü).
      const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { roleId: true } });
      const suggestedBranchId = open?.branchId ?? attendanceBranch(wp.branches, shifts, new Date(now));
      const home = wp.branches.find(b => b.id === suggestedBranchId);
      const breakAllowance =
        me && home
          ? await this.breakPolicy.usage(
              tx,
              { membershipId: access.membershipId, roleId: me.roleId, businessId: home.businessId, timeZone: home.timezone, clockInAt: open?.clockInAt ?? new Date(now) },
              new Date(now),
            )
          : null;
      // Şu an süren saatlik izin: vardiya kişide kalır ama giriş beklenmez.
      const hourly = await tx.leaveRequest.findMany({
        where: { membershipId: access.membershipId, status: 'APPROVED', startMinute: { not: null }, startDate: { gte: new Date(now - 2 * DAY), lte: new Date(now + DAY) } },
        select: { startDate: true, startMinute: true, endMinute: true },
      });
      const zone = home?.timezone ?? wp.branches[0]?.timezone ?? 'Europe/Istanbul';
      const onLeave = hourly
        .map((l) => { const day = l.startDate.toISOString().slice(0, 10); return leaveWindow(day, day, l, zone); })
        .find((w) => w.from.getTime() <= now && w.to.getTime() > now);
      const policies = new Map((await tx.attendancePolicy.findMany({
        where: { businessId: { in: businessIds } },
      })).map(p => [p.businessId, p]));
      const policy = home ? policyView(policies.get(home.businessId) ?? null) : null;
      return {
        suggestedBranchId,
        open: open ? recordView(open) : null,
        breakAllowance,
        policy: policy ? { breaksEnabled: policy.breaksEnabled, breakBlockOnExhausted: policy.breakBlockOnExhausted, secondConfirmEnabled: policy.secondConfirmEnabled, codeEntryEnabled: policy.codeEntryEnabled } : null,
        breakTypes: breakTypes.map(breakTypeView),
        branches: wp.branches.map((b) => ({
          id: b.id,
          businessId: b.businessId,
          name: b.name,
          businessName: b.businessName,
          timezone: b.timezone,
          codeEntryEnabled: policyView(policies.get(b.businessId) ?? null).codeEntryEnabled,
          requiresLocation: requiresLocation(b),
          radiusM: requiresLocation(b) ? b.geofenceRadiusM : null,
          /** Girişte seçilebilecek bölümler; boşsa sorulmaz. */
          departments: departments.filter((d) => d.businessId === b.businessId).map((d) => ({ id: d.id, name: d.name })),
        })),
        recent: recent.map(recordView),
        hourlyLeaveUntil: onLeave?.to ?? null,
        upcomingShifts: shifts.slice(0,20).map((s) => shiftView(s)),
        missingClockOut: forgotten ? { clockInAt: forgotten.clockInAt, branchName: forgotten.branch.name } : null,
      };
    });
  }

  async clockIn(access: Access, dto: ClockInDto) {
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      if (!wp.branches.length) throw new BadRequestException('Çalıştığınız bir şube yok.');
      if (dto.branchId && !worksAt(wp, dto.branchId)) throw new BadRequestException('Bu şubede çalışmıyorsunuz.');
      let branchId = dto.branchId;
      if (!branchId || dto.automaticBranch) {
        const now = new Date();
        const shifts = wp.branches.length === 1 ? [] : await tx.shift.findMany({
          where: { membershipId: access.membershipId, endsAt: { gt: now },
            startsAt: { lt: new Date(now.getTime() + 2 * DAY) } },
          select: { branchId: true, startsAt: true, endsAt: true },
        });
        const suggestion = attendanceBranch(wp.branches, shifts, now);
        if (branchId && branchId !== suggestion) throw new ConflictException({
          code: 'ATTENDANCE_BRANCH_CHANGED', message: 'Vardiya değişti. Şubenizi kontrol edip tekrar giriş yapın.',
        });
        if (!suggestion) throw new BadRequestException('Hangi şubede olduğunuzu seçin.');
        branchId = suggestion;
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
          tmsg('Şubeye yaklaşık {mesafe} m uzaktasınız. Giriş için {yaricap} m içinde olmalısınız.', { mesafe: geo.distanceM, yaricap: geo.radiusM }),
        );
      }
      const departmentId = await usableDepartment(tx, dto.departmentId, branch.businessId);
      const need = await this.confirmGate(tx, access, { direction: 'in', branchId: branch.id, now: new Date(), confirm: dto.confirm });
      if (open) await closeAsMissing(tx, access, open);
      const record = await createOnce(() =>
        tx.attendanceRecord.create({
          data: {
            accountId: access.accountId,
            branchId: branch.id,
            membershipId: access.membershipId,
            clockInAt: new Date(),
            clockInConfirm: need?.kind ?? null,
            clockInLat: dto.latitude ?? null,
            clockInLng: dto.longitude ?? null,
            clockInDistanceM: geo.ok ? geo.distanceM : null,
            departmentId,
            source: 'SELF',
          },
          include: RECORD_INCLUDE,
        }),
        () => new ConflictException('Zaten giriş yaptınız. Önce çıkış yapın.'),
      );
      return recordView(record);
    });
  }

  /** Girişten hemen sonra bölüm seçimi: bölüm sormayan ekrandan ya da satış terminalinden giren kişi için. */
  async chooseDepartment(access: Access, departmentId: string | null) {
    return this.db.run(access, async (tx) => {
      const open = await tx.attendanceRecord.findFirst({
        where: { membershipId: access.membershipId, clockOutAt: null },
        select: { id: true, clockInAt: true, branch: { select: { businessId: true } } },
      });
      if (!open) throw new ConflictException({ statusCode: 409, code: 'NOT_IN', message: 'Açık bir girişiniz yok.' });
      if (Date.now() - open.clockInAt.getTime() > DEPARTMENT_CHOICE_MS) {
        throw new ConflictException({
          statusCode: 409,
          code: 'DEPARTMENT_CHOICE_CLOSED',
          message: 'Çalışma bölümü girişten sonraki 10 dakika içinde seçilebilir. Düzeltme için yöneticinize haber verin.',
        });
      }
      const record = await tx.attendanceRecord.update({
        where: { id: open.id },
        data: { departmentId: await usableDepartment(tx, departmentId, open.branch.businessId) },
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
      // 14 saati geçmiş açık kayıt: çıkış saati bilinmiyor, süre sayılmaz.
      if (isForgottenOpen(open, new Date())) return recordView(await closeAsMissing(tx, access, open));
      const need = await this.confirmGate(tx, access, { direction: 'out', branchId: open.branchId, now: new Date(), clockInAt: open.clockInAt, confirm: dto.confirm });
      const clockOutAt = await this.endRunningBreak(tx, access.accountId, open.id, new Date());
      const record = await tx.attendanceRecord.update({
        where: { id: open.id },
        data: {
          clockOutAt,
          clockOutConfirm: need?.kind ?? null,
          clockOutLat: dto.latitude ?? null,
          clockOutLng: dto.longitude ?? null,
          clockOutDistanceM: distanceToBranch(open.branch, dto),
          clockOutMethod: 'APP',
        },
        include: RECORD_INCLUDE,
      });
      return { ...recordView(record), ...(await this.declareOnLateOut(tx, access, record, need, dto)) };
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
    this.qrKey ??= qrKeyFromEnv();
    // İkinci onay yanıtı: kod yenilenmiş olabilir; sunucunun verdiği kısa ömürlü bilet kodun yerine geçer.
    if (dto.token.startsWith('T1.')) {
      const t = verifyConfirmTicket(this.qrKey, dto.token, access.membershipId, Date.now());
      if (!t.ok) throw qrError('bad', 'QR_EXPIRED', tmsg('Onay süresi doldu. Kodu yeniden okutun.'));
      return this.db.run(access, (tx) => this.scan(tx, access, { deviceId: t.deviceId, mode: 'shift', method: 'QR' }, dto));
    }
    const token = extractQrToken(dto.token);
    if (!token) throw qrError('bad', 'QR_INVALID', tmsg('Bu bir giriş-çıkış QR kodu değil.'));
    const v = verifyQr(this.qrKey, token, Date.now());
    if (!v.ok && v.reason === 'EXPIRED') throw qrError('bad', 'QR_EXPIRED', tmsg('QR kodun süresi doldu. Ekrandaki güncel kodu okutun.'));
    if (!v.ok) throw qrError('bad', 'QR_INVALID', tmsg('QR kod geçersiz.'));
    return this.db.run(access, (tx) => this.scan(tx, access, { deviceId: v.deviceId, mode: v.mode, method: 'QR' }, dto));
  }

  /**
   * Sayısal kodla giriş-çıkış (41. aşama): kamerası olmayan telefon kioskta
   * dönen dört haneli kodu yazar. Kod QR ile aynı pencerede yenilenir ve
   * hiçbir yerde saklanmaz. Art arda yanlış denemede giriş kısa süre kilitlenir.
   */
  async code(access: Access, dto: CodeEntryDto) {
    this.qrKey ??= qrKeyFromEnv();
    const key = this.qrKey;
    const nowMs = Date.now();
    if (dto.ticket) {
      const t = verifyConfirmTicket(key, dto.ticket, access.membershipId, nowMs);
      if (!t.ok) throw qrError('bad', 'CODE_INVALID', tmsg('Onay süresi doldu. Kodu yeniden girin.'));
      return this.db.run(access, (tx) => this.scan(tx, access, { deviceId: t.deviceId, mode: 'shift', method: 'CODE' }, dto));
    }
    if (!dto.code) throw new BadRequestException('Kioskta görünen dört haneli kodu girin.');
    const code = dto.code;
    // Sayaç ayrı işlemde yazılır: yanlış deneme hata dönse de kaydı kalır.
    const res = await this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      const branches = dto.branchId ? wp.branches.filter((b) => b.id === dto.branchId) : wp.branches;
      if (!branches.length) return { kind: 'no-branch' as const };
      // Sayaç satırı ilk yanlışta oluşur; paralel denemeler kişinin kaydında sıraya girer.
      await lockRow(tx, 'memberships', access.membershipId);
      const lock = await tx.attendanceCodeLock.findUnique({ where: { membershipId: access.membershipId } });
      if (lock?.lockedUntil && lock.lockedUntil.getTime() > nowMs) return { kind: 'locked' as const, until: lock.lockedUntil };
      const policies = new Map<string, Awaited<ReturnType<typeof policyOf>>>();
      for (const b of branches) if (!policies.has(b.businessId)) policies.set(b.businessId, await policyOf(tx, b.businessId));
      const enabled = branches.filter((b) => policies.get(b.businessId)!.codeEntryEnabled);
      if (!enabled.length) return { kind: 'disabled' as const };
      const devices = await tx.kioskDevice.findMany({
        where: { branchId: { in: enabled.map((b) => b.id) }, revokedAt: null, tokenHash: { not: null } },
        select: { id: true },
      });
      const matches: { deviceId: string; mode: QrMode }[] = [];
      for (const d of devices) {
        for (const mode of ['shift', 'break'] as const) if (matchesNumericCode(key, d.id, code, nowMs, mode)) matches.push({ deviceId: d.id, mode });
      }
      if (matches.length === 1) {
        if (lock) await tx.attendanceCodeLock.update({ where: { id: lock.id }, data: { failedCount: 0, lockedUntil: null, windowStartedAt: new Date(nowMs) } });
        return { kind: 'match' as const, ...matches[0] };
      }
      // İki kiosk aynı anda aynı kodu gösteriyorsa (çok seyrek) hangisi olduğu bilinemez.
      if (matches.length > 1) return { kind: 'ambiguous' as const };
      const policy = policies.get(enabled[0].businessId)!;
      const fresh = !lock || nowMs - lock.windowStartedAt.getTime() > CODE_WINDOW_MS;
      const failed = (fresh ? 0 : lock.failedCount) + 1;
      const until = failed >= policy.codeMaxAttempts ? new Date(nowMs + policy.codeLockSeconds * 1000) : null;
      const data = { failedCount: until ? 0 : failed, lockedUntil: until, windowStartedAt: fresh || until ? new Date(nowMs) : lock.windowStartedAt };
      if (lock) await tx.attendanceCodeLock.update({ where: { id: lock.id }, data });
      else await tx.attendanceCodeLock.create({ data: { accountId: access.accountId, membershipId: access.membershipId, ...data } });
      if (until) {
        await audit(tx, access, { action: 'attendance.code_locked', entityType: 'Membership', entityId: access.membershipId, meta: { attempts: failed, lockSeconds: policy.codeLockSeconds } });
      }
      return { kind: 'wrong' as const, remaining: Math.max(0, policy.codeMaxAttempts - failed), until };
    });
    const locked = (until: Date) => {
      const seconds = Math.max(1, Math.ceil((until.getTime() - nowMs) / 1000));
      return new HttpException({ statusCode: 429, code: 'CODE_LOCKED', message: tmsg('Çok fazla yanlış deneme. {sn} sn sonra tekrar deneyin.', { sn: seconds }), lockedUntil: until, retryAfterSeconds: seconds }, 429);
    };
    if (res.kind === 'no-branch') throw new BadRequestException(dto.branchId ? 'Bu şubede çalışmıyorsunuz.' : 'Çalıştığınız bir şube yok.');
    if (res.kind === 'disabled') throw qrError('forbidden', 'CODE_DISABLED', tmsg('İşletmenizde sayısal kodla giriş kapalı. QR kodu okutun.'));
    if (res.kind === 'locked') throw locked(res.until);
    if (res.kind === 'ambiguous') throw qrError('conflict', 'CODE_RETRY', tmsg('Kod yenilenmek üzere. Ekrandaki yeni kodu girin.'));
    if (res.kind === 'wrong') {
      if (res.until) throw locked(res.until);
      throw new BadRequestException({ statusCode: 400, code: 'CODE_INVALID', message: tmsg('Kod yanlış ya da süresi dolmuş. Ekrandaki güncel kodu girin. Kalan deneme: {kalan}.', { kalan: res.remaining }), remaining: res.remaining });
    }
    return this.db.run(access, (tx) => this.scan(tx, access, { deviceId: res.deviceId, mode: res.mode, method: 'CODE' }, dto));
  }

  /** Kiosk kodu (QR ya da sayısal) doğrulandıktan sonraki ortak akış. */
  private async scan(
    tx: Tx,
    access: Access,
    src: { deviceId: string; mode: QrMode; method: 'QR' | 'CODE' },
    dto: { action?: 'auto' | 'in' | 'out'; breakTypeId?: string; departmentId?: string; latitude?: number; longitude?: number; confirm?: string; overtime?: boolean; overtimeNote?: string },
  ) {
    const action = dto.action ?? 'auto';
    {
      // Başka hesabın kioskü RLS yüzünden hiç görünmez.
      // Eşlenmiş satış terminali de süreli mesai QR'ı gösterebilir. Sayısal kod yalnız kioska aittir.
      const device = await tx.kioskDevice.findUnique({ where: { id: src.deviceId } }) ??
        (src.method === 'QR' ? await tx.posTerminal.findFirst({
          where: { accountId: access.accountId, id: src.deviceId },
          select: { id: true, branchId: true, revokedAt: true, tokenHash: true },
        }) : null);
      if (!device) throw qrError('forbidden', 'QR_OTHER_ACCOUNT', tmsg('Bu QR kod sizin işletmenize ait değil.'));
      if (device.revokedAt || !device.tokenHash) throw qrError('bad', 'QR_KIOSK_REVOKED', tmsg('Bu kiosk artık kullanılmıyor. Yöneticinize haber verin.'));
      const wp = await workplacesOf(tx, access.membershipId);
      const branch = wp.branches.find((b) => b.id === device.branchId);
      if (!branch) {
        const exists = await tx.branch.findUnique({ where: { id: device.branchId }, select: { name: true, archivedAt: true } });
        if (!exists || exists.archivedAt) throw qrError('bad', 'QR_KIOSK_REVOKED', tmsg('Bu kioskün şubesi kapatılmış.'));
        throw qrError('forbidden', 'QR_OTHER_BRANCH', tmsg('{sube} şubesinde çalışmıyorsunuz; bu QR ile giriş yapamazsınız.', { sube: exists.name }));
      }

      const now = new Date();
      if (src.mode === 'break') return this.breakScan(tx, access, branch, dto, src.method, now);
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
        if (action === 'in') throw qrError('conflict', 'ALREADY_IN', tmsg('Zaten giriş yaptınız. Önce çıkış yapın.'));
        if (open.branchId !== branch.id) {
          throw qrError('conflict', 'OPEN_ELSEWHERE', tmsg('Açık girişiniz {sube} şubesinde. Önce oradan çıkış yapın ya da yöneticinize düzelttirin.', { sube: open.branch.name }));
        }
        if (action === 'auto' && now.getTime() - open.clockInAt.getTime() < QR_DOUBLE_SCAN_MS) {
          throw qrError('conflict', 'QR_DUPLICATE', tmsg('Girişiniz az önce kaydedildi. Çıkış için biraz sonra tekrar okutun.'));
        }
        const need = await this.confirmGate(tx, access, { direction: 'out', branchId: open.branchId, now, clockInAt: open.clockInAt, confirm: dto.confirm, deviceId: device.id });
        const clockOutAt = await this.endRunningBreak(tx, access.accountId, open.id, now);
        const record = await tx.attendanceRecord.update({
          where: { id: open.id },
          data: {
            clockOutAt,
            clockOutConfirm: need?.kind ?? null,
            clockOutLat: position.lat,
            clockOutLng: position.lng,
            clockOutDistanceM: distanceToBranch(open.branch, dto),
            clockOutMethod: src.method,
            clockOutKioskId: device.id,
          },
          include: RECORD_INCLUDE,
        });
        return { action: 'out' as const, record: recordView(record), ...(await this.declareOnLateOut(tx, access, record, need, dto)) };
      }

      if (action === 'out') throw qrError('conflict', 'NOT_IN', tmsg('Açık bir girişiniz yok.'));
      if (action === 'auto' && !closedMissing) {
        const last = await tx.attendanceRecord.findFirst({
          where: { membershipId: access.membershipId, clockOutAt: { gt: new Date(now.getTime() - QR_DOUBLE_SCAN_MS) } },
          orderBy: { clockOutAt: 'desc' },
        });
        if (last) throw qrError('conflict', 'QR_DUPLICATE', tmsg('Çıkışınız az önce kaydedildi. Yeniden giriş için biraz sonra tekrar okutun.'));
      }
      const departmentId = await usableDepartment(tx, dto.departmentId, branch.businessId);
      const need = await this.confirmGate(tx, access, { direction: 'in', branchId: branch.id, now, confirm: dto.confirm, deviceId: device.id });
      const record = await createOnce(
        () =>
          tx.attendanceRecord.create({
            data: {
              accountId: access.accountId,
              branchId: branch.id,
              membershipId: access.membershipId,
              clockInAt: now,
              clockInConfirm: need?.kind ?? null,
              clockInLat: position.lat,
              clockInLng: position.lng,
              clockInDistanceM: distanceToBranch(branch, dto),
              departmentId,
              source: 'SELF',
              clockInMethod: src.method,
              clockInKioskId: device.id,
            },
            include: RECORD_INCLUDE,
          }),
        () => qrError('conflict', 'QR_DUPLICATE', tmsg('Girişiniz az önce kaydedildi. Çıkış için biraz sonra tekrar okutun.')),
      );
      return { action: 'in' as const, record: recordView(record), ...(closedMissing ? { closedMissingClockOut: true } : {}) };
    }
  }

  /**
   * İkinci onay (41. aşama): işletme açtıysa, vardiyasına göre erken giriş,
   * geç çıkış ya da erken çıkış yapan kişiden onay istenir. Onay gelmediyse
   * 409 `CONFIRM_REQUIRED` döner; istemci soruyu gösterip aynı isteği
   * `confirm` ile yineler. Yöneticinin onayladığı erken çıkış izni varsa
   * erken çıkış sorulmaz.
   */
  private async confirmGate(
    tx: Tx,
    access: Access,
    p: { direction: 'in' | 'out'; branchId: string; now: Date; clockInAt?: Date; confirm?: string; deviceId?: string },
  ): Promise<ConfirmNeed | null> {
    const branch = await tx.branch.findUnique({ where: { id: p.branchId }, select: { businessId: true, timezone: true, business: { select: { timezone: true } } } });
    if (!branch) return null;
    const policy = await policyOf(tx, branch.businessId);
    if (!policy.secondConfirmEnabled) return null;
    const from = p.clockInAt ?? p.now;
    const shifts = await tx.shift.findMany({
      where: { membershipId: access.membershipId, branchId: p.branchId, startsAt: { lt: new Date(p.now.getTime() + LOOKAHEAD_MS) }, endsAt: { gt: new Date(from.getTime() - LOOKAHEAD_MS) } },
      select: { id: true, startsAt: true, endsAt: true },
    });
    const need = p.direction === 'in' ? confirmForClockIn(shifts, p.now, policy) : confirmForClockOut(shifts, p.clockInAt!, p.now, policy);
    if (!need) return null;
    const timeZone = branch.timezone ?? branch.business.timezone;
    if (need.kind === 'EARLY_OUT') {
      const allowed = await tx.operationalRequest.findFirst({
        where: { membershipId: access.membershipId, kind: 'EARLY_LEAVE', status: 'APPROVED', workDate: new Date(dayIn(from, timeZone)) },
      });
      if (allowed) return need;
    }
    if (p.confirm === need.kind) return need;
    this.qrKey ??= qrKeyFromEnv();
    throw new ConflictException({
      statusCode: 409,
      code: 'CONFIRM_REQUIRED',
      kind: need.kind,
      minutes: need.minutes,
      message: confirmMessage(need, timeZone),
      shift: { startsAt: need.shift.startsAt, endsAt: need.shift.endsAt },
      ticket: p.deviceId ? signConfirmTicket(this.qrKey, access.membershipId, p.deviceId, p.now.getTime()) : null,
    });
  }

  /** Geç çıkışı onaylarken "fazla mesai olarak bildir" denmişse bildirimi açar. */
  private async declareOnLateOut(
    tx: Tx,
    access: Access,
    record: { id: string; branchId: string; membershipId: string; clockInAt: Date; clockOutAt: Date | null },
    need: ConfirmNeed | null,
    dto: { overtime?: boolean; overtimeNote?: string },
  ) {
    if (!need || need.kind !== 'LATE_OUT' || !dto.overtime || !record.clockOutAt) return {};
    const minutes = minutesAfterShift(need.shift, record.clockInAt, record.clockOutAt);
    if (minutes < 1) return {};
    const branch = await tx.branch.findUnique({ where: { id: record.branchId }, select: { timezone: true, business: { select: { timezone: true } } } });
    const row = await this.overtime.declareIn(tx, access, {
      record,
      timeZone: branch?.timezone ?? branch?.business.timezone ?? 'Europe/Istanbul',
      minutes,
      plannedEndAt: need.shift.endsAt,
      note: dto.overtimeNote,
      source: 'CLOCK_OUT',
    });
    return { overtime: { id: row.id, declaredMinutes: row.declaredMinutes, status: row.status } };
  }

  /**
   * Kioskun mola kodu (QR ya da sayısal): süren mola varsa bitirir, yoksa
   * başlatır. Mola türü tanımlıysa mola hemen (türsüz) başlar ve türler
   * yanıtla döner; kişi türü birkaç dakika içinde seçer.
   */
  private async breakScan(
    tx: Tx,
    access: Access,
    branch: { id: string; name: string; businessId: string },
    dto: { action?: string; breakTypeId?: string },
    method: 'QR' | 'CODE',
    now: Date,
  ) {
    const open = await tx.attendanceRecord.findFirst({ where: { membershipId: access.membershipId, clockOutAt: null }, include: { branch: true } });
    if (!open || isForgottenOpen(open, now)) throw qrError('conflict', 'NOT_IN', tmsg('Mola için önce giriş yapın. Kioskun giriş-çıkış kodunu okutun.'));
    if (open.branchId !== branch.id) {
      throw qrError('conflict', 'OPEN_ELSEWHERE', tmsg('Açık girişiniz {sube} şubesinde; mola kodunu o şubenin kioskundan okutun.', { sube: open.branch.name }));
    }
    const running = await tx.attendanceBreak.findFirst({ where: { membershipId: access.membershipId, endedAt: null } });
    if (running) {
      if (dto.action === 'in') throw qrError('conflict', 'ALREADY_ON_BREAK', tmsg('Zaten moladasınız.'));
      if (now.getTime() - running.startedAt.getTime() < QR_DOUBLE_SCAN_MS) {
        throw qrError('conflict', 'QR_DUPLICATE', tmsg('Molanız az önce başladı. Bitirmek için biraz sonra tekrar okutun.'));
      }
      const ended = await this.breaks.endIn(tx, access, now);
      return { action: 'break-end' as const, break: ended, allowance: ended.allowance };
    }
    if (dto.action === 'out') throw qrError('conflict', 'NOT_ON_BREAK', tmsg('Açık bir molanız yok.'));
    const last = await tx.attendanceBreak.findFirst({
      where: { membershipId: access.membershipId, endedAt: { gt: new Date(now.getTime() - QR_DOUBLE_SCAN_MS) } },
    });
    if (last) throw qrError('conflict', 'QR_DUPLICATE', tmsg('Molanız az önce bitti. Yeni mola için biraz sonra tekrar okutun.'));
    const started = await this.breaks.startIn(tx, access, { breakTypeId: dto.breakTypeId }, { method, now });
    const types = await tx.breakType.findMany({ where: { businessId: branch.businessId, archivedAt: null }, orderBy: { createdAt: 'asc' } });
    return { action: 'break-start' as const, break: started, allowance: started.allowance, breakTypes: types.map(breakTypeView) };
  }

  /**
   * Moladayken çıkış (uygulama ya da QR): açık mola çıkış anında biter
   * (29. aşama) ve günlük mola hakkı aşıldıysa bildirim gider (41. aşama).
   * Dönen saat çıkış saatidir; molanın bitişinden önce olamaz.
   */
  private async endRunningBreak(tx: Tx, accountId: string, recordId: string, now: Date): Promise<Date> {
    const running = await tx.attendanceBreak.findFirst({
      where: { attendanceRecordId: recordId, endedAt: null },
      include: { record: { select: { branchId: true, clockInAt: true } } },
    });
    if (!running) return now;
    const endedAt = endAfter(running.startedAt, now);
    await tx.attendanceBreak.update({ where: { id: running.id }, data: { endedAt } });
    await this.breakPolicy.notifyIfExceeded(tx, accountId, { ...running, endedAt }, now);
    return new Date(Math.max(now.getTime(), endedAt.getTime()));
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
            select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true, branch: { select: { timezone: true, business: { select: { timezone: true } } } } },
          })
        : [];
      // Saatlik izinle geç gelen ya da erken çıkan, geç ya da erken sayılmaz.
      const hourly = memberIds.length
        ? await tx.leaveRequest.findMany({
            where: { membershipId: { in: memberIds }, status: 'APPROVED', startMinute: { not: null }, startDate: { gte: new Date(range.from.getTime() - 2 * DAY), lte: new Date(range.to.getTime() + 2 * DAY) } },
            select: { membershipId: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
          })
        : [];
      const zoneOf = new Map(shifts.map((s) => [s.branchId, s.branch.timezone ?? s.branch.business.timezone]));
      const plans = planForRecords(
        rows.map((r) => ({ id: r.id, membershipId: r.membershipId, clockInAt: r.clockInAt, clockOutAt: r.clockOutAt, missingClockOut: isMissingClockOutRecord(r, new Date(now)) })),
        shifts,
        { graceMinutes: PLAN_GRACE_MINUTES, now: new Date(now), away: (s) => awayFor(hourly, s, zoneOf.get(s.branchId)!) },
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
        include: { membership: { select: { roleId: true, user: { select: { fullName: true } } } }, branch: { select: { name: true, timezone: true, business: { select: { timezone: true } } } }, coveredBy: { select: COVER_SELECT } },
        orderBy: { startsAt: 'desc' },
        take: 1000,
      });
      if (!shifts.length) return [];
      const memberIds = [...new Set(shifts.map((s) => s.membershipId))];
      const minStart = recordsFrom(new Date(Math.min(...shifts.map((s) => s.startsAt.getTime()))));
      const maxEnd = new Date(Math.max(...shifts.map((s) => s.endsAt.getTime())));
      const [records, leaves] = await Promise.all([
        // Başka şubede yapılan giriş de sayılır.
        tx.attendanceRecord.findMany({
          where: { membershipId: { in: memberIds }, clockInAt: { gte: minStart, lt: maxEnd } },
          select: { membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true },
        }),
        tx.leaveRequest.findMany({
          where: { membershipId: { in: memberIds }, status: 'APPROVED', startDate: { lte: new Date(maxEnd.getTime() + DAY) }, endDate: { gte: new Date(minStart.getTime() - DAY) } },
          select: { membershipId: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
        }),
      ]);
      const byId = new Map(shifts.map((s) => [s.id, s]));
      const onLeave = (s: { id: string; membershipId: string; startsAt: Date; endsAt: Date }) => {
        const { branch } = byId.get(s.id)!;
        return awayFor(leaves, s, branch.timezone ?? branch.business.timezone);
      };
      return missedShifts(shifts, records, { graceMinutes: PLAN_GRACE_MINUTES, now, onLeave }).map(({ shift, state }) => {
        const s = byId.get(shift.id)!;
        return {
          shiftId: s.id,
          membershipId: s.membershipId,
          personName: s.membership.user.fullName,
          roleId: s.membership.roleId,
          branchId: s.branchId,
          branchName: s.branch.name,
          startsAt: s.startsAt,
          endsAt: s.endsAt,
          state,
          /** Yerine yazılan kişi. */
          cover: coverView(s.coveredBy),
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
        throw new BadRequestException(tmsg('Bir kayıt en fazla {saat} saat olabilir.', { saat: MAX_RECORD_HOURS }));
      }
    }
    return { inAt, outAt };
  }

  /** Aynı kişinin çakışan kaydı ya da (açık kayıt için) başka açık kaydı varsa 409. */
  /** Aynı kişinin kayıtları sırayla yazılır: iki yönetici aynı anda yazarsa ikincisi birincinin kaydını görür. */
  private lockPerson(tx: Tx, membershipId: string) {
    return tx.$queryRaw`SELECT id FROM memberships WHERE id = ${membershipId}::uuid FOR NO KEY UPDATE`;
  }

  private async assertNoOverlap(tx: Tx, membershipId: string, inAt: Date, outAt: Date | null, exceptId?: string) {
    await this.lockPerson(tx, membershipId);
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
    assertReason(dto.reason);
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'ATTENDANCE_MANAGE', branch, tmsg('Bu şubenin giriş-çıkış kayıtlarını yönetme yetkiniz yok.'));
      this.assertNotOwn(access, dto.membershipId);
      await loadActiveMember(tx, dto.membershipId);
      if (!worksAt(await workplacesOf(tx, dto.membershipId), branch.id)) {
        throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
      }
      await this.assertNoOverlap(tx, dto.membershipId, inAt, outAt);
      const departmentId = await usableDepartment(tx, dto.departmentId, branch.businessId);
      const record = await tx.attendanceRecord.create({
        data: {
          accountId: access.accountId,
          branchId: branch.id,
          membershipId: dto.membershipId,
          clockInAt: inAt,
          clockOutAt: outAt,
          departmentId,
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
        meta: { membershipId: dto.membershipId, clockInAt: inAt, clockOutAt: outAt, ...(record.department ? { department: record.department.name } : {}) },
      });
      await this.writeHistory(tx, access, {
        record,
        kind: 'CREATE',
        oldValues: null,
        newValues: { clockInAt: inAt, clockOutAt: outAt, note: record.note, ...(record.department ? { department: record.department.name } : {}) },
        reason: dto.reason || (dto.note && dto.note.length >= MIN_REASON ? dto.note : AUTO_REASON.CREATED),
      });
      return recordView(record);
    });
  }

  /** Düzeltme geçmişi satırı: eski ve yeni değerler, neden, kim yaptı. */
  private async writeHistory(
    tx: Tx,
    access: Access,
    p: { record: { id: string; branchId: string; membershipId: string }; kind: 'CREATE' | 'UPDATE' | 'DELETE'; oldValues: object | null; newValues: object | null; reason: string },
  ) {
    await tx.attendanceCorrection.create({
      data: {
        accountId: access.accountId,
        branchId: p.record.branchId,
        membershipId: p.record.membershipId,
        attendanceRecordId: p.kind === 'DELETE' ? null : p.record.id,
        kind: p.kind,
        status: 'APPLIED',
        oldValues: (p.oldValues ?? undefined) as never,
        newValues: (p.newValues ?? undefined) as never,
        reason: p.reason,
        requestedById: access.userId,
        decidedById: access.userId,
        decidedAt: new Date(),
      },
    });
  }

  /**
   * Kaydın saatlerini yazar; molaları yeni saatlere sığdırır (29. aşama).
   * Yalnız değişen saat yazılır: açık kaydın bölümü ya da notu düzeltilirken
   * kişi çıkış yaparsa çıkışı silinmesin.
   */
  private async writeTimes(tx: Tx, access: Access, current: { id: string; clockInAt: Date; clockOutAt: Date | null }, inAt: Date, outAt: Date | null, note: string | null | undefined, timesTouched: boolean, departmentId?: string | null) {
    const id = current.id;
    const fit = fitBreaksToRecord(
      await tx.attendanceBreak.findMany({ where: { attendanceRecordId: id }, select: { id: true, startedAt: true, endedAt: true } }),
      inAt,
      outAt,
    );
    if (fit.remove.length) await tx.attendanceBreak.deleteMany({ where: { id: { in: fit.remove } } });
    for (const b of fit.update) {
      await tx.attendanceBreak.update({ where: { id: b.id }, data: { startedAt: b.startedAt, endedAt: b.endedAt } });
    }
    return tx.attendanceRecord.update({
      where: { id },
      data: {
        clockInAt: inAt.getTime() === current.clockInAt.getTime() ? undefined : inAt,
        clockOutAt: outAt?.getTime() === current.clockOutAt?.getTime() ? undefined : outAt,
        // Yönetici çıkış saatini girdiyse "çıkış eksik" işareti kalkar.
        clockOutMissing: timesTouched ? false : undefined,
        note: note === undefined ? undefined : note || null,
        departmentId,
        editedById: access.userId,
      },
      include: RECORD_INCLUDE,
    });
  }

  /**
   * Onaylanan düzeltme talebini kayda uygular (41. aşama). Yetki ve durum
   * denetimini çağıran yapar; burada saat kuralları ve çakışma denetlenir.
   */
  async applyCorrection(
    tx: Tx,
    access: Access,
    c: { kind: string; attendanceRecordId: string | null; membershipId: string; branchId: string; newValues: { clockInAt: string; clockOutAt: string | null }; reason: string },
  ): Promise<string> {
    const { inAt, outAt } = this.parseTimes(c.newValues.clockInAt, c.newValues.clockOutAt);
    if (c.kind === 'CREATE') {
      await this.assertNoOverlap(tx, c.membershipId, inAt, outAt);
      const record = await tx.attendanceRecord.create({
        data: { accountId: access.accountId, branchId: c.branchId, membershipId: c.membershipId, clockInAt: inAt, clockOutAt: outAt, source: 'MANAGER', note: `Düzeltme talebi: ${c.reason}`.slice(0, 200), editedById: access.userId },
      });
      await audit(tx, access, { action: 'attendance.created', entityType: 'AttendanceRecord', entityId: record.id, meta: { membershipId: c.membershipId, clockInAt: inAt, clockOutAt: outAt, viaCorrection: true } });
      return record.id;
    }
    const current = c.attendanceRecordId ? await tx.attendanceRecord.findUnique({ where: { id: c.attendanceRecordId } }) : null;
    if (!current) throw new ConflictException('Düzeltilmek istenen kayıt silinmiş. Talebi reddedin.');
    await this.assertNoOverlap(tx, current.membershipId, inAt, outAt, current.id);
    await this.writeTimes(tx, access, current, inAt, outAt, undefined, true);
    await audit(tx, access, {
      action: 'attendance.updated',
      entityType: 'AttendanceRecord',
      entityId: current.id,
      meta: { membershipId: current.membershipId, before: { clockInAt: current.clockInAt, clockOutAt: current.clockOutAt }, after: { clockInAt: inAt, clockOutAt: outAt }, viaCorrection: true },
    });
    return current.id;
  }

  async update(access: Access, id: string, dto: UpdateAttendanceDto) {
    return this.db.run(access, async (tx) => {
      const owner = await tx.attendanceRecord.findUnique({ where: { id }, select: { membershipId: true } });
      if (owner) await this.lockPerson(tx, owner.membershipId);
      // Kilitten sonra okunur: bu arada yazılan çıkış görülür.
      const current = owner && (await tx.attendanceRecord.findUnique({ where: { id }, include: { branch: true, department: { select: { name: true } } } }));
      if (!current) throw new NotFoundException('Kayıt bulunamadı.');
      assertCoversBranch(access, 'ATTENDANCE_MANAGE', current.branch, tmsg('Bu şubenin giriş-çıkış kayıtlarını yönetme yetkiniz yok.'));
      this.assertNotOwn(access, current.membershipId);
      if (dto.onlyIfMissing && !isMissingClockOutRecord(current, new Date())) {
        throw new ConflictException({ statusCode: 409, code: 'ATTENDANCE_COMPLETED', message: tmsg('Bu kaydın çıkışı bu arada yazılmış. Güncel saatlere bakın.') });
      }
      const { inAt, outAt } = this.parseTimes(
        dto.clockInAt ?? current.clockInAt,
        dto.clockOutAt === undefined ? current.clockOutAt : dto.clockOutAt,
      );
      const timesTouched = dto.clockInAt !== undefined || dto.clockOutAt !== undefined;
      const timesChanged = inAt.getTime() !== current.clockInAt.getTime() || (outAt?.getTime() ?? null) !== (current.clockOutAt?.getTime() ?? null);
      const reason = dto.reason?.trim() ?? '';
      assertReason(reason);
      if (timesChanged && !reason) throw new BadRequestException('Saatleri değiştirirken düzeltme nedenini yazın.');
      await this.assertNoOverlap(tx, current.membershipId, inAt, outAt, id);
      // Arşivlenmiş bölümü değişmeden gönderilen kayıt reddedilmez.
      const departmentChanged = dto.departmentId !== undefined && dto.departmentId !== current.departmentId;
      const departmentId = departmentChanged ? await usableDepartment(tx, dto.departmentId, current.branch.businessId) : undefined;
      const record = await this.writeTimes(tx, access, current, inAt, outAt, dto.note, timesTouched, departmentId);
      const noteChanged = dto.note !== undefined && (dto.note || null) !== current.note;
      const department = (name: string | undefined) => (departmentChanged ? { department: name ?? null } : {});
      if (timesChanged || noteChanged || departmentChanged) {
        await this.writeHistory(tx, access, {
          record: current,
          kind: 'UPDATE',
          oldValues: { clockInAt: current.clockInAt, clockOutAt: current.clockOutAt, note: current.note, clockOutMissing: current.clockOutMissing, ...department(current.department?.name) },
          newValues: { clockInAt: inAt, clockOutAt: outAt, note: record.note, ...department(record.department?.name) },
          reason: reason || (departmentChanged && !noteChanged ? AUTO_REASON.DEPARTMENT : AUTO_REASON.NOTE),
        });
      }
      await audit(tx, access, {
        action: 'attendance.updated',
        entityType: 'AttendanceRecord',
        entityId: id,
        meta: {
          membershipId: current.membershipId,
          before: { clockInAt: current.clockInAt, clockOutAt: current.clockOutAt, ...department(current.department?.name) },
          after: { clockInAt: inAt, clockOutAt: outAt, ...department(record.department?.name) },
        },
      });
      return recordView(record);
    });
  }

  async remove(access: Access, id: string, reasonText?: string) {
    return this.db.run(access, async (tx) => {
      const current = await tx.attendanceRecord.findUnique({ where: { id }, include: { branch: true } });
      if (!current) throw new NotFoundException('Kayıt bulunamadı.');
      assertCoversBranch(access, 'ATTENDANCE_MANAGE', current.branch, tmsg('Bu şubenin giriş-çıkış kayıtlarını yönetme yetkiniz yok.'));
      this.assertNotOwn(access, current.membershipId);
      const reason = reasonText?.trim() ?? '';
      if (reason.length < 3) throw new BadRequestException('Kaydı silerken nedenini yazın.');
      await this.writeHistory(tx, access, {
        record: current,
        kind: 'DELETE',
        oldValues: { clockInAt: current.clockInAt, clockOutAt: current.clockOutAt, note: current.note },
        newValues: null,
        reason,
      });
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
