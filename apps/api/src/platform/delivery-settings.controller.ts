import {
  Body, ConflictException, Controller, Delete, ForbiddenException, Get, Header, HttpCode,
  NotFoundException, Param, ParseUUIDPipe, Post, Put,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsObject, IsString, Length, Matches, ValidateNested } from 'class-validator';
import { createHash } from 'node:crypto';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { AllowWhenReadOnly, CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService, type Tx } from '../db/prisma.service';
import type { BranchDto } from '../pos/delivery/delivery.dto';
import { DeliveryDrivers } from '../pos/delivery/drivers';
import { adminScope, change, json, settings } from '../pos/delivery/settings';
import { membersWithAccess } from '../pos/members';
import { CurrentPlatformAdmin, type PlatformActor, PlatformOnly } from './decorators';
import { platformAudit } from './platform-audit';

class Duration {
  @IsIn([15, 30, 60]) minutes!: number;
}
class Toggles {
  @IsBoolean() phone!: boolean;
  @IsBoolean() assign!: boolean;
  @IsBoolean() printOnAccept!: boolean;
  @IsBoolean() requireMinutes!: boolean;
  @IsBoolean() scheduledOrders!: boolean;
}
class Edit {
  @IsString() @Matches(/^[0-9a-f]{64}$/) revision!: string;
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(10, 300) reason!: string;
  @IsObject() @ValidateNested() @Type(() => Toggles) settings!: Toggles;
}

// Read and write through a fixed allowlist. No credentials, prices, courier
// identities, customer details or QR menu fields can cross this boundary.
function project({ phone, assign, printOnAccept, requireMinutes, scheduledOrders }: Toggles | BranchDto) {
  return { phone, assign, printOnAccept, requireMinutes, scheduledOrders: scheduledOrders ?? true };
}

async function activeGrants(tx: Tx, accountId: string, branches: { id: string; businessId: string }[]) {
  const rows = await tx.posDeliverySettings.findMany({
    where: { accountId, branchId: { in: branches.map(b => b.id) }, grantExpiresAt: { gt: new Date() } },
    select: { branchId: true, grantExpiresAt: true, grantMembershipId: true },
  });
  const grants = new Map<string, Date>();
  if (!rows.length) return grants;
  const members = await membersWithAccess(tx, accountId, { ids: rows.map(r => r.grantMembershipId!) });
  for (const row of rows) {
    const branch = branches.find(b => b.id === row.branchId);
    const member = members.find(m => m.membershipId === row.grantMembershipId);
    if (branch && member?.access.coversBranch('POS_MANAGE', branch) && row.grantExpiresAt! > new Date()) {
      grants.set(row.branchId, row.grantExpiresAt!);
    }
  }
  return grants;
}

@Controller('pos/onboarding/:branchId/delivery-grant')
@RequirePermission('POS_MANAGE')
export class DeliveryGrantController {
  constructor(private db: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) id: string) {
    return this.db.run(access, async tx => {
      const { accountId, businessId } = await adminScope(tx, access, id);
      const expiresAt = (await activeGrants(tx, accountId, [{ id, businessId }])).get(id) ?? null;
      return { active: !!expiresAt, expiresAt };
    });
  }

  @Post()
  @HttpCode(200)
  grant(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) id: string, @Body() dto: Duration) {
    return this.update(access, id, dto.minutes);
  }

  @Delete()
  @AllowWhenReadOnly()
  revoke(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) id: string) {
    return this.update(access, id, null);
  }

  private update(access: Access, branchId: string, minutes: number | null) {
    return this.db.run(access, async tx => {
      const scope = await adminScope(tx, access, branchId);
      const { accountId } = scope;
      // Same transaction lock as local delivery settings and remote edits.
      const cfg = await settings(tx, scope, true);
      const expiresAt = minutes ? new Date(Date.now() + minutes * 60_000) : null;
      const data = { grantMembershipId: minutes ? access.membershipId : null, grantExpiresAt: expiresAt };
      if (minutes) {
        await tx.posDeliverySettings.upsert({
          where: { accountId_branchId: { accountId, branchId } },
          create: { accountId, branchId, settings: json(cfg), ...data }, update: data,
        });
      } else {
        await tx.posDeliverySettings.updateMany({ where: { accountId, branchId }, data });
      }
      await audit(tx, access, {
        action: minutes ? 'pos.delivery_granted' : 'pos.delivery_revoked',
        entityType: 'branch', entityId: branchId, meta: { expiresAt: expiresAt?.toISOString() ?? null },
      });
      return { active: !!minutes, expiresAt };
    });
  }
}

function snapshot(branchId: string, expiresAt: Date, branch: BranchDto) {
  const settings = project(branch);
  const revision = createHash('sha256').update(JSON.stringify([branchId, expiresAt, settings])).digest('hex');
  return { settings, revision, expiresAt };
}

async function assertActive(tx: Tx, id: string) {
  const account = await tx.account.findUnique({ where: { id } });
  if (!account) throw new NotFoundException('Hesap bulunamadı.');
  if (!['ACTIVE', 'TRIAL'].includes(effectiveAccountState(account).status)) {
    throw new ForbiddenException('Bu hesapta uzaktan ayar yapılamaz.');
  }
}

@Controller('platform/accounts/:id/delivery-settings')
@PlatformOnly('OPERATIONS')
export class PlatformDeliverySettingsController {
  constructor(private db: PrismaService, private drivers: DeliveryDrivers) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) accountId: string) {
    return this.db.run({ userId: actor.userId, accountId }, async tx => {
      await assertActive(tx, accountId);
      const rows = await tx.branch.findMany({
        where: { accountId, archivedAt: null, business: { archivedAt: null } },
        select: { id: true, name: true, businessId: true, business: { select: { name: true } } },
        orderBy: { name: 'asc' },
      });
      const grants = await activeGrants(tx, accountId, rows);
      const branches = await Promise.all(rows.map(async row => {
        const branchId = row.id;
        const expiresAt = grants.get(branchId);
        const info = { branchId, name: row.name, businessName: row.business.name };
        if (!expiresAt) return { ...info, settings: null, revision: null, expiresAt: null };
        const cfg = await settings(tx, { accountId, branchId });
        return { ...info, ...snapshot(branchId, expiresAt, cfg.branch) };
      }));
      await platformAudit(tx, actor.userId, { action: 'delivery.listed', accountId });
      return { branches };
    });
  }

  @Put(':branchId')
  write(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) accountId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: Edit) {
    return this.db.run({ userId: actor.userId, accountId }, async tx => {
      const cfg = await settings(tx, { accountId, branchId }, true);
      await assertActive(tx, accountId);
      const branch = await tx.branch.findFirst({
        where: { id: branchId, accountId, archivedAt: null, business: { archivedAt: null } },
        include: { business: { select: { timezone: true } } },
      });
      if (!branch) throw new NotFoundException('Şube bulunamadı.');
      const expiresAt = (await activeGrants(tx, accountId, [branch])).get(branchId);
      if (!expiresAt) throw new ForbiddenException('Şubenin etkin uzaktan ayar izni yok.');
      const before = snapshot(branchId, expiresAt, cfg.branch);
      if (before.revision !== dto.revision) throw new ConflictException('Ayarlar veya izin değişti. Yenileyip tekrar deneyin.');
      const after = project(dto.settings);
      const scope = { accountId, branchId, businessId: branch.businessId, timezone: branch.timezone ?? branch.business.timezone ?? 'Europe/Istanbul' };
      // Reuse local courier validation, including open shifts. Roll back if the
      // permission expired or operator was revoked while the write was waiting.
      await change(tx, scope, { ...cfg.branch, ...after }, this.drivers);
      const operator = await tx.platformAdmin.findUnique({ where: { userId: actor.userId } });
      if (expiresAt <= new Date() || !operator || operator.disabledAt || operator.sessionVersion !== actor.sessionVersion ||
          !['ADMIN', 'OPERATIONS'].includes(operator.role)) throw new ForbiddenException('Yetki süresi sona erdi.');
      const meta = { before: before.settings, after };
      await platformAudit(tx, actor.userId, {
        action: 'delivery.updated', accountId, targetType: 'branch', targetId: branchId, reason: dto.reason, meta,
      });
      await audit(tx, { accountId, userId: null }, {
        action: 'platform.delivery_updated', entityType: 'branch', entityId: branchId,
        meta: { ...meta, platform: true, reason: dto.reason },
      });
      return { ok: true };
    });
  }
}
