import { Body, Controller, Get, Header, HttpCode, Post, Query, Req, UseGuards, UseInterceptors } from '@nestjs/common';
import type { Request } from 'express';

import { Public } from '../common/decorators';
import { ActivityApiService } from './activity-api.service';
import { V1RangeQueryDto } from './api-access.dto';
import { ApiData, ApiKeyContext, ApiKeyGuard, ApiReasonInterceptor } from './api-key.guard';
import { StaffWriteService } from './staff-write.service';

type ApiRequest = Request & { apiKey: ApiKeyContext };

/** Dış programdan kasa personeli; kasa ve adisyon hareketleri (docs/sozlesme/dis-personel.md). */
@Controller('v1')
@Public()
@UseGuards(ApiKeyGuard)
@UseInterceptors(ApiReasonInterceptor)
export class StaffWriteController {
  constructor(
    private readonly staff: StaffWriteService,
    private readonly activity: ActivityApiService,
  ) {}

  @Get('staff/roles')
  @ApiData('STAFF_WRITE')
  roles(@Req() req: ApiRequest) {
    return this.staff.roles(req.apiKey);
  }

  @Post('staff')
  @ApiData('STAFF_WRITE')
  @HttpCode(200)
  write(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.staff.write(req.apiKey, body);
  }

  @Get('cash-movements')
  @ApiData('POS_ACTIVITY')
  @Header('Cache-Control', 'no-store')
  cash(@Req() req: ApiRequest, @Query() q: V1RangeQueryDto) {
    return this.activity.cash(req.apiKey, q);
  }

  @Get('ticket-events')
  @ApiData('POS_ACTIVITY')
  @Header('Cache-Control', 'no-store')
  tickets(@Req() req: ApiRequest, @Query() q: V1RangeQueryDto) {
    return this.activity.tickets(req.apiKey, q);
  }
}
