import { marketPaused } from '../../modules/market-runtime';
import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, Headers, NotFoundException, Param, ParseUUIDPipe, Post, UnauthorizedException } from '@nestjs/common';
import { IsISO8601, IsString, IsUUID, Length, Matches } from 'class-validator';
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { effectiveAccountState } from '../../billing/account-state';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { RateLimit } from '../../common/rate-limit';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { loadModuleState } from '../../modules/module-state';
import { sealConnectionSecret } from '../../pos-hub/secret';
import { requirePosBranch } from '../branch-availability';
import { sha256 } from '../pos-auth.service';
import { phoneOf } from './customers';
import { connectionId, DeliveryDrivers, type Scope } from './drivers';
import { missedCallReport } from './missed-calls';
import { adminScope, settings } from './settings';

const invalid = () => new UnauthorizedException('Eşleştirme kodu veya cihaz bağlantısı geçersiz.');
const branchIdParam = () => Param('branchId', new ParseUUIDPipe());
const ttl = 5 * 60_000;

function codeHash(code: string) {
  const key = process.env.POS_SECRET_KEY || process.env.JWT_SECRET;
  if (!key || key.length < 32) throw new Error('Telefon eşleme anahtarı yapılandırılmadı.');
  return createHmac('sha256', key).update('pos-caller:pair:' + code).digest('hex');
}

async function checkPhone(tx: Tx, s: Scope) {
  await requirePosBranch(tx, s.accountId, s.branchId);
  if (await marketPaused(tx, s.accountId, s.branchId, 'ANDROID_CALLER_ID'))
    throw new ForbiddenException('Android Caller ID bu şubede Market üzerinden duraklatıldı.');
  if (!(await settings(tx, s, true)).branch.phone) throw new ForbiddenException('Telefon siparişi kapalı.');
}

async function revoke(tx: Tx, actor: Scope & { userId?: string }, id: string, tokenHash?: string) {
  const { accountId, branchId } = actor;
  const hit = await tx.posCallerDevice.updateMany({
    where: { id, branchId, accountId, tokenHash, revokedAt: null },
    data: { revokedAt: new Date(), tokenHash: null, codeHash: null, expiresAt: null },
  });
  if (!hit.count) throw new NotFoundException('Bağlantı bulunamadı.');
  await audit(tx, actor, { action: 'pos.caller_revoked', entityType: 'PosCallerDevice', entityId: id, meta: { branchId } });
  return { ok: true };
}

@Controller('pos/delivery/:branchId/caller')
@RequirePermission('POS_MANAGE')
export class CallerAdminController {
  constructor(private db: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentAccess() a: Access, @branchIdParam() branchId: string) {
    return this.db.run(a, async tx => {
      await adminScope(tx, a, branchId);
      return tx.posCallerDevice.findMany({
        where: { branchId, revokedAt: null, OR: [{ pairedAt: { not: null } }, { expiresAt: { gt: new Date() } }] },
        select: { id: true, name: true, pairedAt: true, expiresAt: true, lastSeenAt: true },
        orderBy: { pairedAt: 'desc' },
      });
    });
  }

  /** Son 30 günde kaçan telefonlar ve geri aranacaklar. */
  @Get('missed')
  @Header('Cache-Control', 'no-store')
  missed(@CurrentAccess() a: Access, @branchIdParam() branchId: string) {
    return this.db.run(a, async tx => missedCallReport(tx, await adminScope(tx, a, branchId)), { timeoutMs: 20_000 });
  }

  @Post('code')
  @Header('Cache-Control', 'no-store')
  @RateLimit({ name: 'caller-code', limit: 12, windowSec: 300, by: ['ip'] })
  code(@CurrentAccess() a: Access, @branchIdParam() branchId: string) {
    return this.db.run(a, async tx => {
      const s = await adminScope(tx, a, branchId);
      await checkPhone(tx, s);
      // One pending invitation per branch. Active devices are unaffected.
      await tx.posCallerDevice.deleteMany({ where: { branchId, pairedAt: null } });
      const code = randomInt(100_000_000).toString().padStart(8, '0');
      const expiresAt = new Date(Date.now() + ttl);
      const { id } = await tx.posCallerDevice.create({ data: { branchId, accountId: a.accountId, codeHash: codeHash(code), expiresAt } });
      await audit(tx, a, { action: 'pos.caller_code', entityType: 'PosCallerDevice', entityId: id, meta: { branchId } });
      return { id, code, expiresAt };
    });
  }

  @Post(':id/revoke')
  remove(@CurrentAccess() a: Access, @branchIdParam() branchId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.run(a, async tx => {
      const s = await adminScope(tx, a, branchId);
      return revoke(tx, { ...s, userId: a.userId }, id);
    });
  }
}

class PairDto {
  @Matches(/^\d{8}$/) code!: string;
  @IsString() @Length(1, 64) @Matches(/\S/) deviceName!: string;
}
class CallDto {
  @IsUUID() eventId!: string;
  @IsString() @Length(10, 32) phone!: string;
  @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d\d:\d\d)$/) occurredAt!: string;
}

function tokenDigest(auth?: string) {
  const token = /^Bearer (ipc_[a-zA-Z0-9_-]{43})$/.exec(auth ?? '')?.[1];
  if (!token) throw invalid();
  return sha256(token);
}

@Controller('pos/caller')
@Public()
export class CallerController {
  constructor(private db: PrismaService, private drivers: DeliveryDrivers) {}

  private async resolve(hash: string, pairing: boolean) {
    const [s] = await this.db.run({}, tx => tx.$queryRaw<(Scope & { id: string })[]>
      `SELECT id, account_id AS "accountId", branch_id AS "branchId" FROM pos_caller_resolve(${hash}, ${pairing})`);
    if (!s) throw invalid();
    return s;
  }

  private async active(tx: Tx, s: Scope) {
    const branch = await tx.branch.findFirst({ where: { id: s.branchId, archivedAt: null, business: { archivedAt: null } }, select: { name: true } });
    const account = await tx.account.findUniqueOrThrow({ where: { id: s.accountId } });
    const modules = await loadModuleState(tx, s.accountId, new Date());
    if (!branch || !['TRIAL', 'ACTIVE'].includes(effectiveAccountState(account, new Date()).status) ||
        !modules.active.includes('POS') || !modules.active.includes('SALES')) throw new ForbiddenException('Şube satışa kapalı.');
    await checkPhone(tx, s);
    return branch.name;
  }

  @Post('pair')
  @Header('Cache-Control', 'no-store')
  @RateLimit({ name: 'caller-pair', limit: 8, windowSec: 300, by: ['ip'] })
  async pair(@Body() dto: PairDto) {
    const digest = codeHash(dto.code);
    const s = await this.resolve(digest, true);
    return this.db.run(s, async tx => {
      const branchName = await this.active(tx, s);
      const token = 'ipc_' + randomBytes(32).toString('base64url');
      const claimed = await tx.posCallerDevice.updateMany({
        where: { ...s, codeHash: digest, expiresAt: { gt: new Date() }, revokedAt: null },
        data: { codeHash: null, expiresAt: null, pairedAt: new Date(), name: dto.deviceName.trim(), tokenHash: sha256(token) },
      });
      if (claimed.count !== 1) throw invalid();
      await audit(tx, s, { action: 'pos.caller_paired', entityType: 'PosCallerDevice', entityId: s.id, meta: { branchId: s.branchId } });
      return { token, branchName, deviceId: s.id };
    });
  }

  // Pairing can be verified before assigning Android's sole call-screening role.
  @Get('status')
  @Header('Cache-Control', 'no-store')
  @RateLimit({ name: 'caller-status', limit: 30, windowSec: 60, by: ['ip'] })
  async status(@Headers('authorization') auth: string) {
    const tokenHash = tokenDigest(auth);
    const s = await this.resolve(tokenHash, false);
    return this.db.run(s, async tx => {
      const branchName = await this.active(tx, s);
      const device = await tx.posCallerDevice.findFirst({
        where: { ...s, tokenHash, revokedAt: null }, select: { id: true },
      });
      if (!device) throw invalid();
      return { deviceId: device.id, branchName };
    });
  }

  @Post('events')
  @RateLimit({ name: 'caller-events', limit: 120, windowSec: 60, by: ['ip'] })
  async event(@Headers('authorization') auth: string, @Body() dto: CallDto) {
    const tokenHash = tokenDigest(auth);
    const s = await this.resolve(tokenHash, false);
    const createdAt = new Date(dto.occurredAt);
    const age = Date.now() - createdAt.getTime();
    if (!Number.isFinite(age) || age > ttl || age < -60_000) throw new BadRequestException('Arama tarihi geçersiz.');
    const phone = phoneOf(dto.phone);
    return this.db.run(s, async tx => {
      await this.active(tx, s);
      const seen = await tx.posCallerDevice.updateMany({ where: { ...s, tokenHash, revokedAt: null }, data: { lastSeenAt: new Date() } });
      if (!seen.count) throw invalid();
      // Stable, device-scoped UUID. A retry after an answer must never reopen a call.
      const digest = sha256(connectionId(s, s.id) + ':' + dto.eventId.toLowerCase());
      const id = [digest.slice(0, 8), digest.slice(8, 12), '8' + digest.slice(13, 16), 'a' + digest.slice(17, 20), digest.slice(20, 32)].join('-');
      const phoneCipher = sealConnectionSecret(connectionId(s, id), phone);
      const inserted = await tx.posServiceCall.createMany({
        data: [{ id, accountId: s.accountId, branchId: s.branchId, createdAt, phoneCipher, kind: 'PHONE' }],
        skipDuplicates: true,
      });
      if (inserted.count) await this.drivers.notify(tx, s, 'PHONE', id);
      return { ok: true, duplicate: inserted.count === 0 };
    });
  }

  @Post('revoke')
  @RateLimit({ name: 'caller-revoke', limit: 20, windowSec: 300, by: ['ip'] })
  async remove(@Headers('authorization') auth: string) {
    const tokenHash = tokenDigest(auth);
    const s = await this.resolve(tokenHash, false);
    return this.db.run(s, tx => revoke(tx, s, s.id, tokenHash));
  }
}
