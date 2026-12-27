import type { Response } from 'express';
import { AccountFileStorage, LOGO_MAX_BYTES, singleFileUpload, sendStoredFile } from '../account/account-files';
import { managedPinCover, PIN_COVER_MAX_BYTES, pinCover } from './pin-cover';
import { detectImage } from '../workforce/task-photo-storage';
import { Delete, Res, Body, Controller, Inject, ForbiddenException, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, UnauthorizedException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { IsString, Length, Matches } from 'class-validator';
import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';

import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { recordDurations } from '../workforce/breaks';
import { qrKeyFromEnv, signQr } from '../workforce/kiosk-qr';
import { effectiveSettings } from './settings';
import { startOfLocalDay } from './approvals';
import { AttendanceService } from '../workforce/attendance.service';
import { PositionDto, TaskDoneDto, TaskStartDto } from '../workforce/dto';
import { TaskPhotoUploadInterceptor } from '../workforce/task-photo-upload.interceptor';
import { TasksService, UploadedPhoto } from '../workforce/tasks.service';
import { membersWithAccess } from './members';
import { isQrOnly } from './pin';
import { lockPin, pinLockedUntil } from './pin-guard';
import { requirePosBranch } from './branch-availability';
import { PosAuthService, sha256 } from './pos-auth.service';
import type { PosHeaders } from './remote-approval.controller';
import { PosStaffService } from './staff.service';

import { RateLimit } from '../common/rate-limit';
import { CreateTerminalDto } from './pos.dto';
import { PosTerminalsService } from './terminals.service';
import { customerUrl } from '../platform/portal';

class DeviceCodeDto {
  @IsString() @Matches(/^\d{6}$/) code!: string;
}

class ActivateDto extends CreateTerminalDto {
  @IsString() @Matches(/^\d{6}$/) code!: string;
}

class DeviceStatusDto {
  @IsString() @Matches(/^ipt_[A-Za-z0-9_-]{43}$/) deviceToken!: string;
}

class CodeDto {
  @IsString() @Length(43, 43) token!: string;
}

const expired = () => new UnauthorizedException({ statusCode: 401, code: 'POS_QR_EXPIRED', message: 'Kod geçersiz veya süresi doldu. Yeni kodu okutun.' });

function sendCover(res: Response, data: Buffer | null) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!data) return res.status(204).end();
  sendStoredFile(res, { data, mime: 'image/webp', name: 'pin-cover.webp' });
}

@Controller('pos/terminal')
export class TerminalAccessController {
  @Inject(AccountFileStorage) private readonly logoFiles!: AccountFileStorage;

  // The device is already paired, even before a staff PIN has been entered.
  @Public()
  @Get('logo')
  async logo(@Headers() h: PosHeaders, @Res() res: Response) {
    const { accountId, businessId } = await this.auth.terminal(h.authorization);
    const business = await this.db.run({ accountId }, tx => tx.business.findUnique({
      where: { id: businessId }, select: { logoKey: true, logoMime: true },
    }));
    res.setHeader('Cache-Control', 'private, no-store');
    const key = business?.logoKey;
    if (!key?.startsWith(`${accountId}/settings/logo/${businessId}/`)) return res.status(204).end();
    const data = await this.logoFiles.read(key).catch(() => null);
    if (!data) return res.status(503).end(); // Geçici okuma hatası, logo silinmedi.
    const image = data.length <= LOGO_MAX_BYTES && detectImage(data);
    if (!image || image.mime !== business?.logoMime) return res.status(204).end();
    sendStoredFile(res, { data, mime: image.mime, name: `logo.${image.ext}` });
  }

  @Public()
  @Get('pin-cover')
  async cover(@Headers() h: PosHeaders, @Res() res: Response) {
    const { accountId, branchId } = await this.auth.terminal(h.authorization);
    return sendCover(res, await pinCover(accountId, branchId).read());
  }

  @RequirePermission('POS_MANAGE')
  @Get('branches/:id/pin-cover')
  async previewCover(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    return sendCover(res, await managedPinCover(this.db, access, id));
  }

  @RequirePermission('POS_MANAGE')
  @Post('branches/:id/pin-cover')
  @HttpCode(204)
  @UseInterceptors(singleFileUpload(PIN_COVER_MAX_BYTES))
  async uploadCover(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: { buffer: Buffer }) {
    await managedPinCover(this.db, access, id, { upload: file?.buffer });
  }

  @RequirePermission('POS_MANAGE')
  @Delete('branches/:id/pin-cover')
  @HttpCode(204)
  async removeCover(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await managedPinCover(this.db, access, id, 'remove');
  }

  @Inject(PosTerminalsService) private readonly terminals!: PosTerminalsService;

  constructor(
    private readonly db: PrismaService,
    private readonly auth: PosAuthService,
    private readonly staff: PosStaffService,
    private readonly tasks: TasksService,
    private readonly attendance: AttendanceService,
  ) {}

  @Public()
  @Post('activation')
  @RateLimit({ name: 'pos-activation', limit: 20, windowSec: 900, by: ['ip'] })
  startActivation(@Body() dto: DeviceCodeDto) {
    return this.terminals.startActivation(dto.code);
  }

  @Public()
  @Post('activation/status')
  @HttpCode(200)
  activationStatus(@Body() dto: DeviceStatusDto) {
    return this.terminals.activationStatus(dto.deviceToken);
  }

  @RequirePermission('POS_MANAGE')
  @Post('activation/confirm')
  @RateLimit({ name: 'pos-activate', limit: 20, windowSec: 900, by: ['ip'] })
  activate(@CurrentAccess() access: Access, @Body() dto: ActivateDto) {
    return this.terminals.activate(access, dto, dto.code);
  }

  @Public()
  @Post('qr')
  async generate(@Headers() h: PosHeaders) {
    const { accountId, terminalId } = await this.auth.terminal(h.authorization, { write: true });
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 30000);
    await this.db.run({ accountId }, async tx => {
      await tx.posAccessGrant.deleteMany({ where: { terminalId, kind: 'QR' } });
      await tx.posAccessGrant.create({ data: { accountId, terminalId, kind: 'QR', digest: sha256(token), expiresAt } });
    });
    const svg = await QRCode.toString(customerUrl() + '/m/pos-giris#' + token, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    return { token, svg, expiresAt };
  }

  /** Telefonda oturum açmış üye yalnız kendi hesabı ve yetkili olduğu şube için izin verir. */
  @RequirePermission('POS_SELL')
  @Post('qr/confirm')
  @HttpCode(200)
  confirm(@CurrentAccess() access: Access, @Body() dto: CodeDto) {
    return this.db.run(access, async tx => {
      const digest = sha256(dto.token);
      const code = await tx.posAccessGrant.findFirst({ where: { digest, kind: 'QR', membershipId: null, expiresAt: { gt: new Date() } } });
      if (!code) throw expired();
      const terminal = await tx.posTerminal.findFirst({ where: { id: code.terminalId, revokedAt: null, tokenHash: { not: null } }, include: { branch: true } });
      // Üyelik PIN satırı kilitlendikten sonra okunur: bu arada pasif yapılan kişi onaylayamaz.
      const pin = await lockPin(tx, access.membershipId);
      const [member] = await membersWithAccess(tx, access.accountId, { ids: [access.membershipId] });
      if (!terminal || !pin || pinLockedUntil(pin, Date.now()) || !member || !access.coversBranch('POS_SELL', terminal.branch)) throw new ForbiddenException();
      await requirePosBranch(tx, access.accountId, terminal.branchId);
      const hit = await tx.posAccessGrant.updateMany({ where: { digest, membershipId: null, expiresAt: { gt: new Date() } }, data: { membershipId: access.membershipId } });
      if (!hit.count) throw expired();
      return { terminal: terminal.name, branch: terminal.branch.name };
    });
  }

  @Public()
  @Post('qr/session')
  @HttpCode(200)
  async consume(@Headers() h: PosHeaders, @Body() dto: CodeDto) {
    const ctx = await this.auth.terminal(h.authorization, { write: true });
    const { accountId, terminalId } = ctx;
    return this.db.run({ accountId }, async tx => {
      const digest = sha256(dto.token);
      const code = await tx.posAccessGrant.findFirst({ where: { digest, kind: 'QR', terminalId, expiresAt: { gt: new Date() } } });
      if (!code) throw expired();
      if (!code.membershipId) return { pending: true };
      // Üyelik PIN satırı kilitlendikten sonra okunur: bu arada pasif yapılan kişiye oturum açılmaz.
      const pin = await lockPin(tx, code.membershipId);
      const [member] = await membersWithAccess(tx, accountId, { ids: [code.membershipId] });
      if (!member || !pin || pinLockedUntil(pin, Date.now()) ||
        !member.access.coversBranch('POS_SELL', { id: ctx.branchId, businessId: ctx.businessId })) throw expired();
      const hit = await tx.posAccessGrant.deleteMany({ where: { digest, terminalId, expiresAt: { gt: new Date() } } });
      if (!hit.count) throw expired();
      // Telefondan onay PIN değildir: yerel merkezin personel kanıtı yalnız başka girişi olmayan kişide yazılır.
      return this.staff.issue(tx, ctx, member, pin.pinHash, Date.now(), isQrOnly(pin));
    });
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Headers() h: PosHeaders) {
    return this.auth.logout(h.authorization, h['x-pos-session']);
  }

  /** PIN ekranında da kullanılabilir. Satış oturumu vermez, telefonun mesai yetkisi gerekir. */
  @Public()
  @Post('attendance-qr')
  @HttpCode(200)
  async attendanceQr(@Headers() h: PosHeaders) {
    const { accountId, businessId, terminalId } = await this.auth.terminal(h.authorization, { write: true });
    const row = await this.db.run({ accountId }, tx => tx.posSettings.findFirst({
      where: { accountId, businessId }, select: { settings: true },
    }));
    const { breakQr } = effectiveSettings({ business: row?.settings }).values;
    const now = Date.now();
    const key = qrKeyFromEnv();
    const shift = signQr(key, terminalId, now, 'shift');
    const pause = breakQr && signQr(key, terminalId, now, 'break');
    const draw = (token: string) => QRCode.toString(customerUrl() + '/m/qr#' + token, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    return { shift: await draw(shift.token), pause: pause ? await draw(pause.token) : null, refreshMs: shift.refreshAt.getTime() - now };
  }

  /** Fatura yalnız başarılı ödemede kesilir. Borç için aynı dönemin son yenilemesini göster. */
  @Public()
  @Get('subscription')
  async subscription(@Headers() h: PosHeaders) {
    const { access, accountId } = await this.auth.staff(h.authorization, h['x-pos-session']);
    if (!access.isOwner) return { visible: false };
    return this.db.run({ accountId }, async tx => {
      const sub = await tx.subscription.findUnique({ where: { accountId }, select: { status: true, currentPeriodEnd: true } });
      const profile = await tx.billingProfile.findUnique({ where: { accountId }, select: {
        name: true, taxId: true, address: true, city: true, email: true,
      } });
      const missing = !profile || Object.values(profile).some(value => !value?.trim());
      const due = sub?.status === 'PAST_DUE';
      const payment = due ? await tx.payment.findFirst({
        where: { accountId, kind: 'RENEWAL', status: 'FAILED', periodStart: sub.currentPeriodEnd },
        orderBy: { createdAt: 'desc' },
        select: { totalKurus: true, currency: true, periodStart: true, periodEnd: true },
      }) : null;
      return { visible: true, missing, due, payment };
    });
  }

  @Public()
  @Get('work')
  async work(@Headers() h: PosHeaders) {
    const { access, accountId, businessId, branchId, membershipId, timezone } = await this.auth.staff(h.authorization, h['x-pos-session']);
    const now = new Date();
    const since = startOfLocalDay(timezone, now);
    const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone });
    const today = calendar.format(now);
    const visible = access.has('TASK_VIEW') ? await this.tasks.list(access, { branchId }) : [];
    const tasks = visible.filter(t => t.status === 'OPEN' && t.canComplete && (!t.dueAt || calendar.format(t.dueAt) <= today))
      .map(t => ({ id: t.id, title: t.title, dueAt: t.dueAt, plannedStartAt: t.plannedStartAt, startedAt: t.startedAt, photoRequired: t.photoRequired, noteRequired: t.noteRequired, checklist: t.checklist.map(i => i.id) }));
    const completed = visible.filter(t => t.status === 'DONE' && t.completedAt && t.completedAt >= since)
      .map(t => ({ id: t.id, title: t.title, dueAt: t.dueAt, at: t.completedAt, by: t.completedByName }));
    return this.db.run(access, async tx => {
      const team = access.coversBranch('ATTENDANCE_VIEW', { id: branchId, businessId });
      const self = access.has('ATTENDANCE_SELF');
      // Şube mevcudu için ad, süre ve geçmiş okunmaz.
      const open = await tx.attendanceRecord.findMany({
        where: { accountId, branchId, clockOutAt: null },
        select: { membershipId: true, breaks: { where: { endedAt: null }, select: { endedAt: true } } },
      });
      const records = !team && !self ? [] : await tx.attendanceRecord.findMany({
        where: { accountId, branchId, ...(!team && { membershipId }), OR: [{ clockOutAt: null }, { clockOutAt: { gte: since } }] },
        select: { membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true,
          membership: { select: { user: { select: { fullName: true } } } },
          breaks: { select: { startedAt: true, endedAt: true, paid: true } } },
        orderBy: { clockInAt: 'desc' },
      });
      const attendance = records.map(r => {
        const duration = recordDurations(r, now);
        return { name: r.membership.user.fullName, start: r.clockInAt, end: duration.missingClockOut ? null : r.clockOutAt,
          minutes: duration.netMinutes, pause: duration.breakMinutes, resting: r.breaks.some(b => !b.endedAt) };
      });
      const shift = self && await tx.shift.findFirst({ where: { accountId, membershipId, branchId, startsAt: { lte: now }, endsAt: { gt: now } } });
      return { present: open.length, onBreak: open.filter(a => a.breaks.some(b => !b.endedAt)).length,
        start: !!shift && !open.some(a => a.membershipId === membershipId), timezone, tasks, completed, attendance };
    });
  }

  @Public()
  @Post('clock-in')
  async clockIn(@Headers() h: PosHeaders, @Body() dto: PositionDto) {
    const ctx = await this.auth.staff(h.authorization, h['x-pos-session'], { write: true });
    if (!ctx.access.has('ATTENDANCE_SELF')) throw new ForbiddenException();
    return this.attendance.clockIn(ctx.access, { ...dto, branchId: ctx.branchId });
  }

  private async taskAccess(h: PosHeaders, id: string) {
    const ctx = await this.auth.staff(h.authorization, h['x-pos-session'], { write: true });
    if (!ctx.access.has('TASK_VIEW')) throw new ForbiddenException();
    const task = await this.tasks.get(ctx.access, id);
    // Onay bekleyen görevde yanıtı kaybolan "bitir" isteğinin tekrarı da geçer; sonucu değişmez.
    if (task.branchId !== ctx.branchId || !(task.canComplete || task.canWithdraw)) throw new ForbiddenException();
    return ctx.access;
  }

  @Public()
  @Post('tasks/:id/start')
  @HttpCode(200)
  async startTask(@Headers() h: PosHeaders, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TaskStartDto) {
    return this.tasks.setStarted(await this.taskAccess(h, id), id, dto.started !== false);
  }

  @Public()
  @Post('tasks/:id/complete')
  async done(@Headers() h: PosHeaders, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TaskDoneDto) {
    return this.tasks.setDone(await this.taskAccess(h, id), id, true, dto.note);
  }

  @Public()
  @Post('tasks/:id/photos')
  @UseInterceptors(TaskPhotoUploadInterceptor)
  async photo(@Headers() h: PosHeaders, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: UploadedPhoto | undefined) {
    return this.tasks.addPhoto(await this.taskAccess(h, id), id, file);
  }
}
