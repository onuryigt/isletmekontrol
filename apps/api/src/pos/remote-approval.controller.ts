import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { IsDateString, IsOptional, IsUUID } from 'class-validator';
import type { Response } from 'express';
import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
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
  constructor(private readonly service: RemoteApprovalService, private readonly events: PosEventsService) {}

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
  async stream(@CurrentAccess() access: Access, @Res() res: Response) {
    const branches = await this.service.branches(access);
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write('event: hello\ndata: {}\n\n');
    const off = branches.map(b => this.events.subscribe(b.id, e => {
      if (e.type === 'approval') res.write('event: approval\ndata: {}\n\n');
    }));
    const ping = setInterval(() => res.write(': canlı\n\n'), 15000);
    const end = setTimeout(() => res.end(), 300000);
    res.once('close', () => { off.forEach(stop => stop()); clearInterval(ping); clearTimeout(end); });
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
