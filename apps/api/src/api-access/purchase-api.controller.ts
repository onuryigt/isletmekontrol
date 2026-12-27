import { BadRequestException, Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';

import { Public } from '../common/decorators';
import { tmsg } from '../i18n/msg';
import { ApiData, ApiKeyContext, ApiKeyGuard, ApiReasonInterceptor } from './api-key.guard';
import { PurchaseOrdersQueryDto } from './purchase-api.dto';
import { PurchaseApiService } from './purchase-api.service';

type ApiRequest = Request & { apiKey: ApiKeyContext };
const OrderId = new ParseUUIDPipe({ exceptionFactory: () => new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: tmsg('{alan} geçerli bir kimlik olmalı.', { alan: 'id' }) }) });

/** Dış programın satınalma siparişleri (docs/sozlesme/dis-satinalma.md). */
@Controller('v1/purchase-orders')
@Public()
@UseGuards(ApiKeyGuard)
@UseInterceptors(ApiReasonInterceptor)
export class PurchaseApiController {
  constructor(private readonly purchases: PurchaseApiService) {}

  @Get()
  @ApiData('PURCHASES')
  @Header('Cache-Control', 'no-store')
  list(@Req() req: ApiRequest, @Query() q: PurchaseOrdersQueryDto) {
    return this.purchases.list(req.apiKey, q);
  }

  @Get(':id')
  @ApiData('PURCHASES')
  @Header('Cache-Control', 'no-store')
  one(@Req() req: ApiRequest, @Param('id', OrderId) id: string) {
    return this.purchases.one(req.apiKey, id);
  }

  /** Aynı durum yeniden gönderilirse bir şey değişmez; bu yüzden tekrar kimliği istemez. */
  @Post(':id/status')
  @ApiData('PURCHASES')
  @HttpCode(200)
  status(@Req() req: ApiRequest, @Param('id', OrderId) id: string, @Body() body: unknown) {
    return this.purchases.setStatus(req.apiKey, id, body);
  }
}
