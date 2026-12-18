import { BadRequestException, Body, ConflictException, Controller, Get, Header, Headers, HttpCode, Post, Put, Query, UnauthorizedException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, Min, ValidateNested } from 'class-validator';
import { createHash } from 'node:crypto';
import { Public } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { PosAuthService } from '../pos/pos-auth.service';
import { CurrentPlatformAdmin, type PlatformActor, PlatformOnly } from './decorators';
import { platformAudit } from './platform-audit';

const version = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const stages = ['paused','pilot','10','100'] as const;
class Flags {
  @IsBoolean() setupHints!: boolean;
  @IsBoolean() queueStatus!: boolean;
  @IsBoolean() releaseBanner!: boolean;
}
class RolloutDto {
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
  @IsIn(stages) stage!: typeof stages[number];
  @IsArray() @ArrayMaxSize(100) @ArrayUnique() @IsUUID('all', { each:true }) pilotAccountIds!: string[];
  @IsString() @Matches(version) targetVersion!: string;
  @IsObject() @ValidateNested() @Type(() => Flags) flags!: Flags;
}
class HeartbeatDto {
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) appliedRevision?: number;
  @IsString() @Matches(version) version!: string;
  @IsIn(['ok','error']) health!: 'ok'|'error';
}
class PageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000000) page = 1;
}

// Bucket by account so devices sharing an operation see the same flags across restarts.
export function inRollout(accountId: string, stage: string, pilot: boolean) {
  if (stage === '100') return true;
  if (stage === 'pilot') return pilot;
  if (stage !== '10') return false;
  return pilot || createHash('sha256').update('pos-rollout:v1:' + accountId.toLowerCase()).digest().readUInt32BE(0) % 100 < 10;
}

type VersionCount = { version:string; total:number; recent:number; errors:number };
type Report = { terminalId:string; accountId:string; branchId:string; version:string; health:string; lastSeenAt:Date };
const policy = (tx: Tx) => tx.platformPosRollout.findUniqueOrThrow({where:{id:1}});

async function readiness(tx: Tx, cfg: Awaited<ReturnType<typeof policy>>) {
  const pilots = new Set(cfg.pilotAccountIds);
  let pilotsReady = 0, errors = 0;
  if (cfg.stage !== 'paused') {
    const rows = await tx.$queryRaw<{account_id:string; applied:boolean|null; errors:number}[]>`
      SELECT * FROM platform_pos_readiness(${cfg.revision}::integer) WHERE applied OR errors > 0`;
    for (const row of rows) {
      const pilot = pilots.has(row.account_id);
      if (pilot && row.applied) pilotsReady++;
      if (row.errors && inRollout(row.account_id, cfg.stage, pilot)) errors += row.errors;
    }
  }
  return {pilotsTotal:pilots.size, pilotsReady, errors,
    ready:pilots.size > 0 && pilotsReady === pilots.size && !errors};
}

async function overview(tx: Tx) {
  const cfg = await policy(tx);
  const {revision,stage,pilotAccountIds,targetVersion,updatedAt,setupHints,queueStatus,releaseBanner} = cfg;
  const versions = await tx.$queryRaw<VersionCount[]>`
    SELECT version, count(*)::int AS total,
      (count(*) FILTER (WHERE seen_at >= CURRENT_TIMESTAMP - interval '15 minutes'))::int AS recent,
      (count(*) FILTER (WHERE health='error' AND seen_at >= CURRENT_TIMESTAMP - interval '15 minutes'))::int AS errors
    FROM platform_pos_reports() GROUP BY version ORDER BY total DESC, version`;
  const summary = versions.reduce((s, r) => ({
    total:s.total+r.total, recent:s.recent+r.recent, errors:s.errors+r.errors,
  }), {total:0,recent:0,errors:0});
  return {revision,stage,pilotAccountIds,targetVersion,updatedAt,flags:{setupHints,queueStatus,releaseBanner},summary,versions,readiness:await readiness(tx,cfg)};
}

@Controller('platform/pos-rollout')
export class PlatformRolloutController {
  constructor(private db: PrismaService) {}

  @Get()
  @PlatformOnly()
  @Header('Cache-Control','no-store')
  get(@CurrentPlatformAdmin() actor: PlatformActor) {
    return this.db.run(actor, async tx => {
      await platformAudit(tx,actor.userId,{action:'pos_rollout.viewed'});
      return overview(tx);
    });
  }

  @Get('terminals')
  @PlatformOnly()
  @Header('Cache-Control','no-store')
  terminals(@CurrentPlatformAdmin() actor: PlatformActor, @Query() {page}: PageDto) {
    return this.db.run(actor, async tx => {
      const pageSize = 50;
      const cfg = await policy(tx);
      const [count] = await tx.$queryRaw<{total:number}[]>`SELECT count(*)::int AS total FROM platform_pos_reports()`;
      const rows = await tx.$queryRaw<Report[]>`
        SELECT terminal_id AS "terminalId",account_id AS "accountId",branch_id AS "branchId",version,health,seen_at AS "lastSeenAt"
        FROM platform_pos_reports() ORDER BY seen_at DESC, terminal_id LIMIT 50 OFFSET ${(page-1)*pageSize}`;
      await platformAudit(tx,actor.userId,{action:'pos_rollout.terminals',meta:{page}});
      return {page,pageSize,total:count.total,items:rows.map(r => ({...r,
        enabled:r.health === 'ok' && inRollout(r.accountId,cfg.stage,cfg.pilotAccountIds.includes(r.accountId))}))};
    });
  }

  @Put()
  @PlatformOnly('ADMIN')
  @Header('Cache-Control','no-store')
  update(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: RolloutDto) {
    return this.db.run(actor, async tx => {
      const current = await policy(tx);
      const conflict = () => new ConflictException('Yayın ayarları değişti. Yenileyip yeniden deneyin.');
      if (current.revision !== dto.revision) throw conflict();
      if (stages.indexOf(dto.stage) > stages.findIndex(s => s === current.stage) + 1)
        throw new BadRequestException('Önce pilot hesaplar, sonra yüzde on ve tüm hesaplar sırasını izleyin.');
      if (dto.targetVersion !== current.targetVersion && !['paused','pilot'].includes(dto.stage))
        throw new BadRequestException('Yeni sürüm için yayını duraklatın veya pilot kapsamına dönün.');
      const pilotAccountIds = dto.pilotAccountIds.map(id => id.toLowerCase());
      if (dto.stage === 'pilot' && !pilotAccountIds.length) throw new BadRequestException('En az bir pilot hesap seçin.');
      const samePilots = current.pilotAccountIds.length === pilotAccountIds.length &&
        current.pilotAccountIds.every(id => pilotAccountIds.includes(id));
      // A pilot may have been deleted. Never let an obsolete saved ID block emergency pause.
      if (pilotAccountIds.length && !(samePilots && dto.stage === 'paused')) {
        const [result] = await tx.$queryRaw<{ok:boolean}[]>`SELECT platform_pos_pilots_valid(${pilotAccountIds}::uuid[]) AS ok`;
        if (!result.ok) throw new BadRequestException('Pilot hesap kimliklerini ve tekrarları kontrol edin.');
      }
      const {setupHints,queueStatus,releaseBanner} = dto.flags;
      if (dto.stage === '10' || dto.stage === '100') {
        if (current.setupHints !== setupHints || current.queueStatus !== queueStatus ||
            current.releaseBanner !== releaseBanner || !samePilots)
          throw new BadRequestException('Pilot hesapları veya özellikleri değiştirmek için pilot aşamasına dönün.');
        if (stages.indexOf(dto.stage) > stages.findIndex(s => s === current.stage) && !(await readiness(tx,current)).ready)
          throw new BadRequestException('Her pilot hesaptan son ayarlar için 15 dakika içinde sağlıklı bildirim bekleniyor. Kapsamdaki kasa hatalarını kontrol edin.');
      }
      const count = await tx.platformPosRollout.updateMany({
        where:{id:1,revision:dto.revision},
        data:{stage:dto.stage,targetVersion:dto.targetVersion,revision:{increment:1},pilotAccountIds,
          setupHints,queueStatus,releaseBanner,updatedAt:new Date()},
      });
      if (!count.count) throw conflict();
      await platformAudit(tx,actor.userId,{action:'pos_rollout.updated',meta:{
        revision:dto.revision+1,previousStage:current.stage,stage:dto.stage,targetVersion:dto.targetVersion,
        flags:{setupHints,queueStatus,releaseBanner},pilotCount:pilotAccountIds.length,
      }});
      return overview(tx);
    });
  }
}

type Rule = {
  revision:number; stage:string; pilot:boolean; target_version:string;
  setup_hints:boolean; queue_status:boolean; release_banner:boolean;
};

@Controller('pos/terminal')
export class TerminalRolloutController {
  constructor(private db: PrismaService, private auth: PosAuthService) {}

  // No account login needed on the PIN screen. Always authenticate the paired device instead.
  @Public()
  @Post('rollout')
  @RateLimit({name:'pos-rollout',limit:240,windowSec:60,by:['ip']})
  @HttpCode(200)
  @Header('Cache-Control','no-store')
  async report(@Headers('authorization') authorization:string, @Body() dto: HeartbeatDto) {
    const {accountId,branchId,terminalId} = await this.auth.terminal(authorization,{write:true});
    return this.db.run({accountId},async tx => {
      const [r] = await tx.$queryRaw<Rule[]>`SELECT * FROM pos_rollout_for_account()`;
      const enabled = dto.health === 'ok' && inRollout(accountId,r.stage,r.pilot);
      const applied = enabled && dto.appliedRevision === r.revision ? r.revision : null;
      const changed = await tx.$executeRaw`
        UPDATE pos_terminals SET release_version=${dto.version},release_health=${dto.health},
          release_applied_revision=${applied}::integer,
          release_seen_at=clock_timestamp() AT TIME ZONE 'UTC'
        WHERE id=${terminalId}::uuid AND branch_id=${branchId}::uuid AND account_id=${accountId}::uuid
          AND revoked_at IS NULL AND paired_at IS NOT NULL`;
      if (changed !== 1) throw new UnauthorizedException('Terminal eşlemesi geçersiz.');
      return {revision:r.revision,enabled,targetVersion:enabled ? r.target_version : null,
        flags:{setupHints:enabled && r.setup_hints,queueStatus:enabled && r.queue_status,releaseBanner:enabled && r.release_banner}};
    });
  }
}
