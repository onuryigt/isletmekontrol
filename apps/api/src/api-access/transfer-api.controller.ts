import { BadRequestException, Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';

import { Public } from '../common/decorators';
import { tmsg } from '../i18n/msg';
import { ApiData, ApiKeyContext, ApiKeyGuard, ApiReasonInterceptor } from './api-key.guard';
import { TransfersQueryDto } from './transfer-api.dto';
import { TransferApiService } from './transfer-api.service';

type ApiRequest = Request & { apiKey: ApiKeyContext };
const TransferId = new ParseUUIDPipe({ exceptionFactory: () => new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: tmsg('{alan} geçerli bir kimlik olmalı.', { alan: 'id' }) }) });

/** Dış programın depo transferleri (docs/sozlesme/dis-transfer.md). */
@Controller('v1/stock-transfers')
@Public()
@UseGuards(ApiKeyGuard)
@UseInterceptors(ApiReasonInterceptor)
export class TransferApiController {
  constructor(private readonly transfers: TransferApiService) {}

  @Get()
  @ApiData('TRANSFERS')
  @Header('Cache-Control', 'no-store')
  list(@Req() req: ApiRequest, @Query() q: TransfersQueryDto) {
    return this.transfers.list(req.apiKey, q);
  }

  @Get(':id')
  @ApiData('TRANSFERS')
  @Header('Cache-Control', 'no-store')
  one(@Req() req: ApiRequest, @Param('id', TransferId) id: string) {
    return this.transfers.one(req.apiKey, id);
  }

  /** Teslim alınmış transfer yeniden gönderilirse stok ikinci kez girmez; bu yüzden tekrar kimliği istemez. */
  @Post(':id/receive')
  @ApiData('TRANSFERS')
  @HttpCode(200)
  receive(@Req() req: ApiRequest, @Param('id', TransferId) id: string, @Body() body: unknown) {
    return this.transfers.receive(req.apiKey, id, body);
  }

  @Post(':id/despatch')
  @ApiData('TRANSFERS')
  @HttpCode(200)
  despatch(@Req() req: ApiRequest, @Param('id', TransferId) id: string, @Body() body: unknown) {
    return this.transfers.setDespatch(req.apiKey, id, body);
  }
}
