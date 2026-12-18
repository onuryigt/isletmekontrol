import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get,
  Header, NotFoundException, Param, ParseUUIDPipe, Put,
} from '@nestjs/common';
import { IsIn, IsInt, Matches, Max, Min, ValidateIf } from 'class-validator';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService, type Tx } from '../db/prisma.service';
import { branchPolicy } from './branch-policy';
import { MARKET_INTEGRATIONS } from './market';

const actions = ['install', 'pause', 'resume', 'upgrade', 'rollback'] as const;
const release = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
export class InstallationChange {
  @IsIn(actions) action!: typeof actions[number];
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
  @ValidateIf((_, value) => value !== undefined) @Matches(release) version?: string;
}

interface State { version: string; previousVersion: string | null; enabled: boolean; revision: number }
interface Installation extends State { key: string; updatedAt: Date }

function conflict(): never {
  throw new ConflictException('Kurulum veya katalog sürümü değişti. Şubeyi yenileyip tekrar deneyin.');
}

function newer(version: string, previous: string) {
  const parts = previous.split('.').map(Number);
  const diff = version.split('.').map((part, index) => Number(part) - parts[index]);
  return (diff.find(n => n !== 0) ?? 0) > 0;
}

/** Only a catalog release can be installed. Rollback uses the last server-recorded version, never client input. */
export function transition(change: InstallationChange, current: State | undefined, latest: string): State {
  const { action, revision, version } = change;
  if (revision !== (current?.revision ?? 0)) conflict();
  if (action === 'install' || action === 'upgrade') {
    if (!version || !release.test(version)) throw new BadRequestException('Katalog sürümünü belirtin.');
    if (version !== latest) conflict();
  } else if (version !== undefined) throw new BadRequestException('Bu işlemde sürüm belirtmeyin.');
  if (action === 'install') {
    if (current) conflict();
    return { version: latest, previousVersion: null, enabled: true, revision: 1 };
  }
  if (!current) conflict();
  const next = { version: current.version, previousVersion: current.previousVersion, enabled: current.enabled, revision: revision + 1 };
  switch (action) {
    case 'pause':
    case 'resume':
      if (current.enabled === (action === 'resume')) conflict();
      return { ...next, enabled: action === 'resume' };
    case 'upgrade':
      if (!newer(latest, current.version)) conflict();
      return { ...next, version: latest, previousVersion: current.version };
    case 'rollback':
      if (!current.previousVersion || !newer(current.version, current.previousVersion)) conflict();
      return { ...next, version: current.previousVersion, previousVersion: null };
  }
}

async function list(tx: Tx, accountId: string, branchId: string) {
  const items = await tx.$queryRaw<Installation[]>`SELECT integration_key AS "key", version,
    previous_version AS "previousVersion", enabled, revision, updated_at AS "updatedAt"
    FROM market_installations WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid
    ORDER BY integration_key`;
  return { branchId, items };
}

@Controller('modules/branches/:branchId/market/installations')
@RequirePermission('ACCOUNT_MANAGE')
export class MarketInstallController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) id: string) {
    return this.db.run(access, async tx => {
      const { branchId } = await branchPolicy(tx, access, id.toLowerCase());
      return list(tx, access.accountId, branchId);
    });
  }

  @Put(':key')
  change(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) id: string,
    @Param('key') key: string, @Body() body: InstallationChange) {
    const catalog = MARKET_INTEGRATIONS.find(i => i.key === key);
    if (!catalog) throw new NotFoundException('Entegrasyon katalogda bulunamadı.');
    const { accountId } = access;
    return this.db.run(access, async tx => {
      const { branchId, modules } = await branchPolicy(tx, access, id.toLowerCase());
      if (body.action !== 'pause') {
        if (body.action === 'install') {
          const [tariff] = await tx.$queryRaw<{ closed: string[] }[]>`SELECT closed FROM platform_market_tariff WHERE singleton`;
          if (!tariff || tariff.closed.includes(key)) throw new ForbiddenException('Bu entegrasyon yeni kurulumlara kapalı.');
        }
        if (catalog.status === 'unverified') throw new ForbiddenException('Bu entegrasyon henüz doğrulanmadı.');
        if (!catalog.requires.every(k => modules.some(m => m.key === k && m.enabled)))
          throw new ForbiddenException('Gerekli modülleri önce hesapta ve şubede açın.');
      }
      const current = (await list(tx, accountId, branchId)).items.find(i => i.key === key);
      const next = transition(body, current, catalog.version);
      const affected = current
        ? await tx.$executeRaw`UPDATE market_installations SET version=${next.version}, previous_version=${next.previousVersion},
          enabled=${next.enabled}, revision=revision+1, updated_at=clock_timestamp()
          WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid AND integration_key=${key} AND revision=${body.revision}`
        : await tx.$executeRaw`INSERT INTO market_installations(account_id, branch_id, integration_key, version, enabled, revision)
          VALUES(${accountId}::uuid,${branchId}::uuid,${key},${next.version},true,1) ON CONFLICT DO NOTHING`;
      if (affected !== 1) conflict();
      await audit(tx, access, {
        action: 'module.market_install', entityType: 'branch', entityId: branchId,
        meta: { key, operation: body.action, fromVersion: current?.version ?? null, ...next },
      });
      return list(tx, accountId, branchId);
    });
  }
}
