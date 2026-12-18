import { BadRequestException, Body, Controller, Get, Header, NotFoundException, Put } from '@nestjs/common';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { RateLimit } from '../common/rate-limit';
import { PrismaService } from '../db/prisma.service';
import { Diagnostics } from '../observability/diagnostics';
import { CurrentPlatformAdmin, type PlatformActor, PlatformOnly } from './decorators';
import { platformAudit } from './platform-audit';

class DebugMode {
  @IsUUID() accountId!: string;
  @IsIn([0, 5, 15, 30]) minutes!: number;
  @IsOptional() @IsUUID() windowId?: string;
  @IsIn(['pos', 'performance', 'access', 'integration', 'stop']) reason!: string;
}

@Controller('platform/diagnostics')
export class DiagnosticsController {
  constructor(private db: PrismaService, private diagnostics: Diagnostics) {}

  @Get()
  @PlatformOnly('SUPPORT')
  @RateLimit({name:'platform-diagnostics',limit:30,windowSec:60,by:['user']})
  @Header('Cache-Control', 'no-store')
  async read(@CurrentPlatformAdmin() actor: PlatformActor) {
    const started = performance.now();
    await this.db.run(actor, tx => platformAudit(tx,actor.userId,{action:'diagnostics.viewed'}));
    const databaseMs = Math.round(performance.now() - started);
    const release = process.env.APP_RELEASE ?? '';
    return { ...this.diagnostics.snapshot(), databaseMs, uptime: Math.floor(process.uptime()),
      release: /^[a-zA-Z0-9][\w.-]{0,39}$/.test(release) ? release : null };
  }

  @Put('debug')
  @PlatformOnly('ADMIN')
  @RateLimit({name:'platform-debug',limit:12,windowSec:60,by:['user']})
  @Header('Cache-Control', 'no-store')
  toggle(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: DebugMode) {
    if ((dto.reason === 'stop') !== (dto.minutes === 0)) throw new BadRequestException('İzleme amacı ve süre uyuşmuyor.');
    const accountId = dto.accountId.toLowerCase();
    return this.diagnostics.toggle(accountId, dto.minutes, dto.windowId, id =>
      this.db.run({userId:actor.userId,accountId}, async tx => {
        const account = await tx.account.findUnique({ where:{id:accountId}, select:{id:true} });
        if (!account && dto.minutes) throw new NotFoundException('Hesap bulunamadı.');
        await platformAudit(tx, actor.userId, {
          accountId: account?.id, targetType:'debug_window',targetId:id,
          action: dto.minutes ? 'diagnostics.started' : 'diagnostics.stopped',
          meta:{minutes:dto.minutes,reason:dto.reason},
        });
      }));
  }
}
