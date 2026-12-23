/** POS-6: müşteri ekranı uçları. Bkz. customer-display.service.ts. */
import { Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Req, Res } from '@nestjs/common';
import { IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import type { Request, Response } from 'express';

import { DatabaseBusy } from '../../db/pool';
import { Access } from '../../access/access';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { PosAuthService } from '../pos-auth.service';
import { PosCustomerDisplayEvents } from './customer-display-events';
import { DISPLAY_MODES, PosCustomerDisplayService, type DisplayMode } from './customer-display.service';

const nullable = (_: unknown, v: unknown) => v !== null;
const PING_MS = 15_000;
const RECHECK_MS = 5 * 60_000;

export class DisplayPushDto {
  @IsOptional() @IsUUID() displayId?: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() ticketId?: string | null;
  @IsIn([...DISPLAY_MODES]) mode!: DisplayMode;
  /** Ödeme QR içeriği (60 sn sonra ekrandan kalkar). */
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(1000) qr?: string | null;
  /** Para üstü (kuruş). */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000_000) changeDue?: number | null;
}

export class DisplaysQueryDto {
  @IsUUID() businessId!: string;
}

export class DisplayDesignDto extends DisplaysQueryDto {
  @IsObject() design!: Record<string, unknown>;
}

export class AssignDisplayDto {
  @IsUUID() terminalId!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() sourceTerminalId!: string | null;
}

/** Cihaz uçları: müşteri ekranı (cihaz anahtarı) ve satış terminali (cihaz + personel). */
@Controller('pos/customer-display')
@Public()
export class PosCustomerDisplayController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly display: PosCustomerDisplayService,
    private readonly events: PosCustomerDisplayEvents,
  ) {}

  /** Aynı kasanın ikinci penceresi. Kaynak şube yalnız cihaz oturumundan gelir. */
  @Get('local')
  async local(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    const ctx = await this.auth.staff(authorization, session);
    return this.display.local(ctx);
  }

  @Get('state')
  async state(@Headers('authorization') authorization: string | undefined) {
    const ctx = await this.auth.terminal(authorization);
    await this.display.assertDisplay(ctx);
    return this.display.state(ctx);
  }

  /** Canlı akış (SSE): `state`/`config` olayında ekran durumu tazeler; 15 sn'de bir `ping`. */
  @Get('stream')
  async stream(@Headers('authorization') authorization: string | undefined, @Req() req: Request, @Res() res: Response) {
    const ctx = await this.auth.terminal(authorization);
    await this.display.assertDisplay(ctx);
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    let closed = false;
    const send = (type: string, data: unknown, id?: number) => {
      if (!closed) res.write(`${id !== undefined ? `id: ${id}\n` : ''}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    res.write('retry: 3000\n\n');
    send('hello', { serverNow: new Date().toISOString(), terminalId: ctx.terminalId });
    const unsubscribe = this.events.subscribe(ctx.terminalId, (e) => send(e.type, e, e.seq));
    const ping = setInterval(() => send('ping', { serverNow: new Date().toISOString() }), PING_MS);
    const recheck = setInterval(() => {
      this.auth
        .terminal(authorization)
        .then(() => this.display.assertDisplay(ctx))
        .catch((err: unknown) => {
          // Yoğunlukta denetlenemedi: oturum düşmüş sayılmaz, sonraki turda yeniden denetlenir.
          if (err instanceof DatabaseBusy) return;
          send('session', (err as { getResponse?: () => unknown }).getResponse?.() ?? {});
          end();
        });
    }, RECHECK_MS);
    const end = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      clearInterval(recheck);
      unsubscribe();
      res.end();
    };
    req.on('close', end);
  }

  /** Satış terminali: bağlı müşteri ekranlarına kip/adisyon/QR/para üstü. */
  @Post('push')
  @HttpCode(200)
  async push(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Body() dto: DisplayPushDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.display.push(ctx, dto);
  }
}

/** Panel: müşteri ekranlarını satış terminaline bağlama. */
@Controller('pos/customer-displays')
export class PosCustomerDisplaysAdminController {
  constructor(private readonly display: PosCustomerDisplayService) {}

  @Get()
  @RequirePermission('POS_MANAGE')
  list(@CurrentAccess() access: Access, @Query() q: DisplaysQueryDto) {
    return this.display.list(access, q.businessId);
  }

  @Put('design')
  @RequirePermission('POS_MANAGE')
  design(@CurrentAccess() access: Access, @Body() dto: DisplayDesignDto) {
    return this.display.saveDesign(access, dto.businessId, dto.design);
  }

  @Put()
  @RequirePermission('POS_MANAGE')
  assign(@CurrentAccess() access: Access, @Body() dto: AssignDisplayDto) {
    return this.display.assign(access, { terminalId: dto.terminalId, sourceTerminalId: dto.sourceTerminalId ?? null });
  }
}
