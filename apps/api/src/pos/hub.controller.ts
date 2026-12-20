/**
 * Yerel merkez uçları (docs/pos-cevrimdisi.md §23.9).
 *
 * Panel (oturum, POS_MANAGE şube kapsamında):
 *  - `GET  /pos/branches/:id/hub`  ana kasa ve seçilebilir terminaller (sır yok)
 *  - `PUT  /pos/branches/:id/hub`  `{ terminalId | null, force? }`
 *
 * Terminal (`Authorization: Bearer ipt_...`, personel oturumu gerekmez):
 *  - `GET  /pos/hub`         ana kasaya sır, öteki terminale türetilmiş anahtar
 *  - `POST /pos/hub/replay`  ana kasanın taşıdığı işlemler (gövde `ReplayDto` + her işlemde `origin`)
 *  - `POST /pos/hub/tickets` `{ ids }` (en çok 100): bu şubenin adisyonlarının yalnız `id`, `version`, `status`
 */
import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { HubTicketsDto, SetBranchHubDto } from './hub.dto';
import { PosHubService } from './hub.service';
import { ReplayDto } from './offline.dto';
import { PosAuthService } from './pos-auth.service';

@Controller('pos')
export class PosHubAdminController {
  constructor(private readonly hub: PosHubService) {}

  @Get('branches/:id/hub')
  @RequirePermission('POS_MANAGE')
  get(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.hub.panel(access, id);
  }

  @Put('branches/:id/hub')
  @RequirePermission('POS_MANAGE')
  set(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SetBranchHubDto) {
    return this.hub.set(access, id, dto.terminalId, dto.force);
  }
}

@Controller('pos/hub')
@Public()
export class PosHubTerminalController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly hub: PosHubService,
  ) {}

  @Get()
  async get(@Headers('authorization') authorization: string | undefined) {
    const ctx = await this.auth.terminal(authorization);
    return this.hub.forTerminal(ctx);
  }

  /** Her işlemin sonucu ayrı (`ok`, `duplicate`, `error`, `skipped`); imza ham gövde üzerinden doğrulanır. */
  @Post('replay')
  @HttpCode(200)
  async replay(@Headers('authorization') authorization: string | undefined, @Body() dto: ReplayDto, @Req() req: Request) {
    const ctx = await this.auth.terminal(authorization, { write: true });
    return this.hub.replay(ctx, dto, req.body);
  }

  /** Aktarım için adisyon sürümü ve durumu (yalnız `id`, `version`, `status`); personel oturumu gerekmez. */
  @Post('tickets')
  @HttpCode(200)
  async tickets(@Headers('authorization') authorization: string | undefined, @Body() dto: HubTicketsDto) {
    const ctx = await this.auth.terminal(authorization);
    return this.hub.ticketHeads(ctx, dto.ids);
  }
}
