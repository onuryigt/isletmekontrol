import {
  Body, ConflictException, Controller, Get, Header, Injectable, Logger, OnModuleDestroy, OnModuleInit, Put,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsInt, IsString, Length, Matches, Max, Min } from 'class-validator';
import { apiRateLimitPerMinute } from '../api-access/api-key.guard';
import { PrismaService, type Tx } from '../db/prisma.service';
import { appName } from '../mail/mail';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { applyOperatingSettings, type OperatingSettings } from './operating-settings';
import { platformAudit } from './platform-audit';
import { platformIssuer } from './platform-auth.service';
import { platformSessionMinutes } from './platform-tokens';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
const printable = /^[^<>:\p{Cc}\p{Cf}]+$/u;

class OperatingUpdate implements OperatingSettings {
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
  @Transform(trim) @IsString() @Length(12, 300) reason!: string;
  @Transform(trim) @IsString() @Length(2, 60) @Matches(printable) appName!: string;
  @Transform(trim) @IsString() @Length(2, 60) @Matches(printable) issuer!: string;
  @IsInt() @Min(5) @Max(720) sessionMinutes!: number;
  @IsInt() @Min(1) @Max(10000) apiPerMinute!: number;
  @IsInt() @Min(1) @Max(10) supportFileMb!: number;
  @IsInt() @Min(1) @Max(25) slideVideoMb!: number;
}

interface Snapshot extends OperatingSettings { revision: number; updatedAt: Date | null }

async function read(tx: Tx): Promise<Snapshot> {
  const [row] = await tx.$queryRaw<Snapshot[]>`
    SELECT revision, updated_at AS "updatedAt", app_name AS "appName", issuer,
      session_minutes AS "sessionMinutes", api_per_minute AS "apiPerMinute",
      support_file_mb AS "supportFileMb", slide_video_mb AS "slideVideoMb"
    FROM platform_operating_settings WHERE singleton`;
  if (!row) throw new Error('Çalışma ayarları okunamadı.');
  return row.revision ? row : {
    revision: 0, updatedAt: null, appName: appName(process.env), issuer: platformIssuer(process.env),
    sessionMinutes: platformSessionMinutes(process.env), apiPerMinute: apiRateLimitPerMinute(process.env),
    supportFileMb: 10, slideVideoMb: 25,
  };
}

@Injectable()
export class SettingsRuntime implements OnModuleInit, OnModuleDestroy {
  private revision = -1;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  constructor(private readonly db: PrismaService) {}

  apply(snapshot: Snapshot) {
    if (this.stopped || snapshot.revision <= this.revision) return;
    this.revision = snapshot.revision;
    applyOperatingSettings(snapshot.revision ? snapshot : undefined);
  }

  async refresh() {
    this.apply(await this.db.run({}, read));
  }

  async onModuleInit() {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh().catch(() => Logger.error('OPERATING_SETTINGS_REFRESH_FAILED')), 15000);
    this.timer.unref();
  }

  onModuleDestroy() {
    this.stopped = true;
    clearInterval(this.timer);
    applyOperatingSettings();
  }
}

@Controller('platform/settings')
@PlatformOnly('ADMIN')
export class PlatformSettingsController {
  constructor(private readonly db: PrismaService, private readonly runtime: SettingsRuntime) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async get(@CurrentPlatformAdmin() actor: PlatformActor) {
    const settings = await this.db.run({ userId: actor.userId }, async tx => {
      const row = await read(tx);
      await platformAudit(tx, actor.userId, { action: 'settings.viewed', meta: { revision: row.revision } });
      return row;
    });
    this.runtime.apply(settings);
    return settings;
  }

  @Put()
  @Header('Cache-Control', 'no-store')
  async save(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: OperatingUpdate) {
    const row = await this.db.run({ userId: actor.userId }, async tx => {
      const before = await read(tx);
      const changed = await tx.$executeRaw`UPDATE platform_operating_settings SET
        app_name=${dto.appName}, issuer=${dto.issuer}, session_minutes=${dto.sessionMinutes},
        api_per_minute=${dto.apiPerMinute}, support_file_mb=${dto.supportFileMb},
        slide_video_mb=${dto.slideVideoMb}, revision=revision+1, updated_at=clock_timestamp()
        WHERE singleton AND revision=${dto.revision}`;
      if (changed !== 1) throw new ConflictException('Ayarlar değişti. Sayfayı yenileyip tekrar deneyin.');
      const after = await read(tx);
      await platformAudit(tx, actor.userId, {
        action: 'settings.updated', targetType: 'operating_settings', reason: dto.reason, meta: { before, after },
      });
      return after;
    });
    this.runtime.apply(row);
    return row;
  }
}
