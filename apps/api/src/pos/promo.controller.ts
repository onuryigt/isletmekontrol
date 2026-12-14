/**
 * POS-4b: promosyon uçları (panel ve terminal). Panel denetleyicisi
 * `PosOpsAdminController`dan önce kayıtlı olmalı (`PUT promotions/order`,
 * `PUT promotions/:id`ten önce eşleşsin; bkz. pos.parts.ts).
 */
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { PatchPromotionDto, PromotionOrderDto, PromotionSummaryQueryDto, SimulatePromotionDto, TerminalPromotionsQueryDto } from './ops.dto';
import { PosPromoService } from './promo-admin';
import { PosAuthService } from './pos-auth.service';

const Id = () => Param('id', new ParseUUIDPipe());

@Controller('pos/ops/promotions')
export class PosPromoAdminController {
  constructor(private readonly promos: PosPromoService) {}

  @Put('order')
  @RequirePermission('POS_MANAGE')
  order(@CurrentAccess() access: Access, @Body() dto: PromotionOrderDto) {
    return this.promos.order(access, dto);
  }

  @Post('simulate')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  simulate(@CurrentAccess() access: Access, @Body() dto: SimulatePromotionDto) {
    return this.promos.simulate(access, dto);
  }

  @Get(':id')
  @RequirePermission('POS_MANAGE')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.promos.detail(access, id);
  }

  @Get(':id/summary')
  @RequirePermission('POS_MANAGE')
  summary(@CurrentAccess() access: Access, @Id() id: string, @Query() q: PromotionSummaryQueryDto) {
    return this.promos.summary(access, id, q.days);
  }

  @Delete(':id')
  @RequirePermission('POS_MANAGE')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.promos.remove(access, id);
  }

  @Patch(':id')
  @RequirePermission('POS_MANAGE')
  patch(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PatchPromotionDto) {
    return this.promos.patch(access, id, dto);
  }
}

/** Terminal: cihaz anahtarı + personel oturumu. */
@Controller('pos/terminal')
@Public()
export class PosPromoTerminalController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly promos: PosPromoService,
  ) {}

  /** Elle seçilebilir kampanyalar; `ticketId` ile her biri için uygun mu ve neden. */
  @Get('promotions')
  async promotions(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Query() q: TerminalPromotionsQueryDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.promos.terminalPromotions(ctx, q.ticketId);
  }
}
