import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';

import { Public } from '../common/decorators';
import { V1BranchQueryDto, V1PageQueryDto, V1RangeQueryDto, V1StaffQueryDto } from './api-access.dto';
import { ApiData, ApiKeyContext, ApiKeyGuard, ApiReasonInterceptor } from './api-key.guard';
import { DataApiService } from './v1.service';

type ApiRequest = Request & { apiKey: ApiKeyContext };

/**
 * Veri API'si (52. aşama). Oturum yerine hesap düzeyindeki API anahtarıyla
 * çağrılır (`Authorization: Bearer ika_...` ya da `ikr_...`). Belgesi: docs/asama-52.md.
 */
@Controller('v1')
@Public()
@UseGuards(ApiKeyGuard)
@UseInterceptors(ApiReasonInterceptor)
export class DataApiController {
  constructor(private readonly api: DataApiService) {}

  @Get('me')
  @ApiData('ANY')
  me(@Req() req: ApiRequest) {
    return this.api.me(req.apiKey);
  }

  @Get('branches')
  @ApiData('ANY')
  branches(@Req() req: ApiRequest, @Query() q: V1PageQueryDto) {
    return this.api.branches(req.apiKey, q);
  }

  /** Personel listesi: ad, rol, durum, işe giriş ve çıkış; iletişim ve kimlik bilgisi dönmez. */
  @Get('staff')
  @ApiData('STAFF')
  staff(@Req() req: ApiRequest, @Query() q: V1StaffQueryDto) {
    return this.api.staff(req.apiKey, q);
  }

  @Get('shifts')
  @ApiData('STAFF')
  shifts(@Req() req: ApiRequest, @Query() q: V1RangeQueryDto) {
    return this.api.shifts(req.apiKey, q);
  }

  @Get('attendance')
  @ApiData('STAFF')
  attendance(@Req() req: ApiRequest, @Query() q: V1RangeQueryDto) {
    return this.api.attendance(req.apiKey, q);
  }

  @Get('sales/summary')
  @ApiData('SALES')
  salesSummary(@Req() req: ApiRequest, @Query() q: V1RangeQueryDto) {
    return this.api.salesSummary(req.apiKey, q);
  }

  @Get('sales/receipts')
  @ApiData('SALES')
  receipts(@Req() req: ApiRequest, @Query() q: V1RangeQueryDto) {
    return this.api.receipts(req.apiKey, q);
  }

  @Get('stock/levels')
  @ApiData('STOCK')
  stockLevels(@Req() req: ApiRequest, @Query() q: V1BranchQueryDto) {
    return this.api.stockLevels(req.apiKey, q);
  }

  /** Satış yazma: okuma ve yazma anahtarı gerekir. Gövde kasa bağlantısıyla aynı biçimde; `?branchId=` zorunlu, `?dryRun=1` yazmadan dener. */
  @Post('sales')
  @ApiData('SALES')
  @HttpCode(200)
  writeSales(@Req() req: ApiRequest, @Body() body: unknown, @Query('branchId') branchId?: string, @Query('dryRun') dryRun?: string) {
    return this.api.writeSales(req.apiKey, branchId, body, dryRun);
  }
}
