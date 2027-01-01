/**
 * POS-4b: promosyon uçları (panel ve terminal). Panel denetleyicisi
 * `PosOpsAdminController`dan önce kayıtlı olmalı (`PUT promotions/order`,
 * `PUT promotions/:id`ten önce eşleşsin; bkz. pos.parts.ts).
 */
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { requestLanguage } from '../i18n/language';
import { PosCouponCodesService } from './coupon-codes.service';
import { CancelCouponsDto, CouponExportQueryDto, CouponListQueryDto, CouponResultQueryDto, GenerateCouponsDto, PatchPromotionDto, PromotionOrderDto, PromotionSummaryQueryDto, SimulatePromotionDto, TerminalPromotionsQueryDto } from './ops.dto';
import { PosPromoService } from './promo-admin';
import { PosAuthService } from './pos-auth.service';

const Id = () => Param('id', new ParseUUIDPipe());

@Controller('pos/ops/promotions')
export class PosPromoAdminController {
  constructor(private readonly promos: PosPromoService, private readonly coupons: PosCouponCodesService) {}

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

  /** Üyenin kampanyaları ve kalan hakkı. */
  @Get('members/:id')
  @RequirePermission('POS_MANAGE')
  memberRights(@CurrentAccess() access: Access, @Id() id: string) {
    return this.promos.memberRights(access, id);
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

  /** Tek kullanımlık kodlar: üretim, süzülen liste, dışa aktarım, iptal. */
  @Post(':id/coupons')
  @RequirePermission('POS_MANAGE')
  generateCoupons(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: GenerateCouponsDto) {
    return this.coupons.generate(access, id, dto);
  }

  @Get(':id/coupons')
  @RequirePermission('POS_MANAGE')
  couponList(@CurrentAccess() access: Access, @Id() id: string, @Query() q: CouponListQueryDto) {
    return this.coupons.list(access, id, q);
  }

  @Get(':id/coupons/result')
  @RequirePermission('POS_MANAGE')
  couponResult(@CurrentAccess() access: Access, @Id() id: string, @Query() q: CouponResultQueryDto) {
    return this.coupons.result(access, id, q.batchId);
  }

  @Get(':id/coupons/export')
  @RequirePermission('POS_MANAGE')
  async exportCoupons(@CurrentAccess() access: Access, @Id() id: string, @Query() q: CouponExportQueryDto, @Res({ passthrough: true }) res: Response) {
    const file = await this.coupons.export(access, id, q, await requestLanguage());
    res.setHeader('Cache-Control', 'no-store');
    if (typeof file.body === 'string') {
      res.setHeader('Content-Type', file.mime);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      return file.body;
    }
    return new StreamableFile(file.body, { type: file.mime, disposition: `attachment; filename="${file.filename}"`, length: file.body.length });
  }

  @Post(':id/coupons/cancel')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  cancelCoupons(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CancelCouponsDto) {
    return this.coupons.cancel(access, id, dto);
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
