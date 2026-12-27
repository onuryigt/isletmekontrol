import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { IsDateString, IsOptional, IsUUID } from 'class-validator';
import type { Response } from 'express';
import { Access } from '../access/access';
import { LiveSessionsService } from '../account/live-sessions.service';
import type { UsedSession } from '../account/member-session-gate';
import { CurrentAccess, CurrentSession, Public, RequirePermission } from '../common/decorators';
import { openLiveResponse } from '../common/live-response';
import { PosEventsService } from './events.service';
import { PosAuthService } from './pos-auth.service';
import { ApprovalPinDto, TicketCommandDto } from './pos.dto';
import { RemoteApprovalService } from './remote-approval.service';
import { DecisionDto, RemotePolicyDto, requireVersion } from './remote-policy';

const Id = () => Param('id', new ParseUUIDPipe());

/** Panel listesi süzgeci: bekleyenler her zaman gelir; geçmiş tarih aralığı ve talep edenle daralır. */
export class ApprovalRequestsQueryDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsUUID() requester?: string;
}

@Controller('pos/approvals')
export class ApprovalPanelController {
  constructor(private readonly service: RemoteApprovalService, private readonly events: PosEventsService, private readonly liveSessions: LiveSessionsService) {}

  @Get()
  @RequirePermission('POS_APPROVE')
  list(@CurrentAccess() access: Access, @Query() q: ApprovalRequestsQueryDto) { return this.service.list(access, undefined, q); }

  @Get('settings/:id')
  @RequirePermission('POS_MANAGE')
  settings(@CurrentAccess() access: Access, @Id() id: string) { return this.service.settings(access, id); }

  @Put('settings/:id')
  @RequirePermission('POS_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RemotePolicyDto) { return this.service.settings(access, id, dto); }

  @Post(':id/decision')
  @HttpCode(200)
  @RequirePermission('POS_APPROVE')
  decide(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecisionDto) { return this.service.decide(access, id, dto); }

  @Get('stream')
  @RequirePermission('POS_APPROVE')
  async stream(@CurrentAccess() access: Access, @CurrentSession() session: UsedSession | undefined, @Res() res: Response) {
    const branches = await this.service.branches(access);
    openLiveResponse(res, (send, end) => {
      const unfollow = this.liveSessions.follow(access, session, end);
      const off = branches.map(b => this.events.subscribe(b.id, e => { if (e.type === 'approval') send('approval'); }));
      return () => { unfollow(); off.forEach(stop => stop()); };
    });
  }
}

export type PosHeaders = { authorization?: string; 'x-pos-session'?: string; 'x-pos-version'?: string };

@Public()
@Controller('pos/terminal/approvals')
export class ApprovalTerminalController {
  constructor(private readonly auth: PosAuthService, private readonly service: RemoteApprovalService) {}

  private async staff(h: PosHeaders, write = true) {
    const ctx = await this.auth.staff(h.authorization, h['x-pos-session'], { write });
    if (write) requireVersion(h['x-pos-version']);
    return ctx;
  }

  @Get()
  async list(@Headers() h: PosHeaders) {
    const ctx = await this.staff(h, false);
    return this.service.list(ctx.access, ctx);
  }

  @Post('ticket/:id')
  async request(@Headers() h: PosHeaders, @Id() id: string, @Body() dto: TicketCommandDto) {
    return this.service.request(await this.staff(h), id, dto);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  async withdraw(@Headers() h: PosHeaders, @Id() id: string) {
    return this.service.withdraw(await this.staff(h), id);
  }

  @Post(':id/pin')
  @HttpCode(200)
  async pin(@Headers() h: PosHeaders, @Id() id: string, @Body() dto: ApprovalPinDto) {
    return this.service.pin(await this.staff(h), id, dto);
  }

  @Post(':id/decision')
  @HttpCode(200)
  async decide(@Headers() h: PosHeaders, @Id() id: string, @Body() dto: DecisionDto) {
    const ctx = await this.staff(h);
    return this.service.decide(ctx.access, id, dto, 'TERMINAL', ctx);
  }
}
