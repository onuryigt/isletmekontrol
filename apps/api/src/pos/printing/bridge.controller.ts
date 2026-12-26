/**
 * POS-6: cihaz köprüsü uçları (docs/pos-6.md §4). Yalnız terminal cihaz
 * anahtarı (`Authorization: Bearer ipt_...`); personel oturumu istenmez.
 */
import { Body, Controller, Get, Headers, HttpCode, Logger, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';

import { DatabaseBusy } from '../../db/pool';
import { Public } from '../../common/decorators';
import { PosHubService } from '../hub.service';
import { PosAuthService } from '../pos-auth.service';
import { PosBridgeRegistry } from './bridge-registry';
import { BridgeAckDto, BridgeCommandResultDto, BridgeEventDto, BridgeHelloDto } from './bridge.dto';
import { PosBridgeService } from './bridge.service';

/** Canlılık sinyali (köprü 2 sinyal kaçırırsa yeniden bağlanır). */
export const BRIDGE_PING_MS = 15_000;
/** Cihaz anahtarı bu aralıkla yeniden denetlenir (eşleme kaldırılınca akış kapanır). */
const BRIDGE_RECHECK_MS = 5 * 60_000;

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('pos/bridge')
@Public()
export class PosBridgeController {
  private readonly log = new Logger('PosBridge');

  constructor(
    private readonly auth: PosAuthService,
    private readonly bridge: PosBridgeService,
    private readonly registry: PosBridgeRegistry,
    private readonly hub: PosHubService,
  ) {}

  @Post('hello')
  @HttpCode(200)
  async hello(@Headers('authorization') authorization: string | undefined, @Body() dto: BridgeHelloDto) {
    const ctx = await this.auth.terminal(authorization, { write: true });
    const res = await this.bridge.hello(ctx, dto);
    // Yerel merkez (§23.9): `hub` yeteneği ve ana kasanın yerel adresi (rendezvous). Sır dönmez.
    // Burada çıkan hata yazdırma köprüsünün tanışmasını düşürmez; günlüğe yalnız hata adı ve kodu yazılır.
    let hub: Awaited<ReturnType<PosHubService['noteHello']>> | null = null;
    try {
      hub = await this.hub.noteHello(ctx, dto.capabilities);
    } catch (e) {
      const err = e as { name?: unknown; code?: unknown } | null;
      this.log.error(`Yerel merkez notu yazılamadı (terminal ${ctx.terminalId}): ${typeof err?.name === 'string' ? err.name : 'Error'}${typeof err?.code === 'string' ? ' ' + err.code : ''}`);
    }
    return { ...res, hub };
  }

  /** Bu köprünün bekleyen ve gönderilmiş işleri (bağlanınca ve her yeniden bağlanmada). */
  @Get('jobs')
  async jobs(@Headers('authorization') authorization: string | undefined) {
    const ctx = await this.auth.terminal(authorization, { write: true });
    return this.bridge.jobs(ctx);
  }

  @Post('jobs/:id/ack')
  @HttpCode(200)
  async ack(@Headers('authorization') authorization: string | undefined, @Id() id: string, @Body() dto: BridgeAckDto) {
    const ctx = await this.auth.terminal(authorization, { write: true });
    return this.bridge.ack(ctx, id, dto);
  }

  @Post('commands/:id/result')
  @HttpCode(200)
  async commandResult(@Headers('authorization') authorization: string | undefined, @Id() id: string, @Body() dto: BridgeCommandResultDto) {
    const ctx = await this.auth.terminal(authorization, { write: true });
    return this.bridge.commandResult(ctx, id, dto);
  }

  @Post('events')
  @HttpCode(200)
  async events(@Headers('authorization') authorization: string | undefined, @Body() dto: BridgeEventDto) {
    const ctx = await this.auth.terminal(authorization, { write: true });
    return this.bridge.event(ctx, dto);
  }

  /**
   * Canlı akış (SSE): `hello`, `job`, `command`, `ping` (15 sn). Bağlanınca
   * bu köprünün onaylanmamış işleri ve basabileceği bekleyen işler itilir.
   */
  @Get('stream')
  async stream(@Headers('authorization') authorization: string | undefined, @Req() req: Request, @Res() res: Response) {
    const ctx = await this.auth.terminal(authorization, { write: true });
    const conn = await this.bridge.connFor(ctx);
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    let closed = false;
    const send = (type: string, data: unknown) => {
      if (closed) return;
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    res.write('retry: 3000\n\n');
    send('hello', {
      serverNow: new Date().toISOString(),
      terminalId: ctx.terminalId,
      branchId: ctx.branchId,
      bridgeId: conn.bridgeId,
    });
    const detach = this.registry.attach(ctx.terminalId, send);
    const ping = setInterval(() => {
      send('ping', { serverNow: new Date().toISOString() });
      this.registry.touch(ctx.terminalId);
      void this.bridge.seen(ctx);
    }, BRIDGE_PING_MS);
    const recheck = setInterval(() => {
      this.auth.terminal(authorization).catch((err: unknown) => { if (!(err instanceof DatabaseBusy)) end(); });
    }, BRIDGE_RECHECK_MS);
    const end = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      clearInterval(recheck);
      detach();
      void this.bridge.seen(ctx);
      res.end();
    };
    req.on('close', end);
    void this.bridge.connected(ctx);
  }
}
