import { Body, Controller, Get, Headers, HttpCode, Post, Query, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';

import { Public } from '../common/decorators';
import { ApiData, ApiKeyContext, ApiKeyGuard, ApiReasonInterceptor } from './api-key.guard';
import { CatalogReadQueryDto } from './catalog-write.dto';
import { CatalogWriteService, WriteQuery } from './catalog-write.service';

type ApiRequest = Request & { apiKey: ApiKeyContext };

/** Dış programdan ürün, seçenek ve fiyat (docs/sozlesme/dis-programdan-urun-yazma.md). `CATALOG` okur, `CATALOG_WRITE` yazar. */
@Controller('v1/catalog')
@Public()
@UseGuards(ApiKeyGuard)
@UseInterceptors(ApiReasonInterceptor)
export class CatalogWriteController {
  constructor(private readonly catalog: CatalogWriteService) {}

  @Get('items')
  @ApiData('CATALOG')
  readItems(@Req() req: ApiRequest, @Query() q: CatalogReadQueryDto) {
    return this.catalog.readItems(req.apiKey, q);
  }

  @Get('option-groups')
  @ApiData('CATALOG')
  readOptionGroups(@Req() req: ApiRequest, @Query() q: CatalogReadQueryDto) {
    return this.catalog.readOptionGroups(req.apiKey, q);
  }

  @Post('items')
  @ApiData('CATALOG_WRITE')
  @HttpCode(200)
  items(@Req() req: ApiRequest, @Body() body: unknown, @Query() q: Record<string, unknown>, @Headers('idempotency-key') requestId?: string) {
    return this.catalog.items(req.apiKey, q as WriteQuery, body, requestId);
  }

  @Post('option-groups')
  @ApiData('CATALOG_WRITE')
  @HttpCode(200)
  optionGroups(@Req() req: ApiRequest, @Body() body: unknown, @Query() q: Record<string, unknown>, @Headers('idempotency-key') requestId?: string) {
    return this.catalog.optionGroups(req.apiKey, q as WriteQuery, body, requestId);
  }

  /** `?businessId=` varsayılan fiyat, `?branchId=` yalnız o şubenin fiyatı ve satış durumu. */
  @Post('prices')
  @ApiData('CATALOG_WRITE')
  @HttpCode(200)
  prices(@Req() req: ApiRequest, @Body() body: unknown, @Query() q: Record<string, unknown>, @Headers('idempotency-key') requestId?: string) {
    return this.catalog.prices(req.apiKey, q as WriteQuery, body, requestId);
  }
}
