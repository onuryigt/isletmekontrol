import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, Public } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { AppConsentDto, AppOrderDto, AppProfileDto, AppRateDto, AppRedeemDto, AutoRuleDto, BranchInfoDto, BusinessQueryDto, GiftProductDto, RedeemCodeDto, ReplyDto, ReportQueryDto } from './mobile-app.dto';
import { AutoKind, MobileExtrasService } from './mobile-extras.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Müşteri uygulaması ikinci tur uçları (hediye kataloğu, değerlendirme, profil, sipariş bağı, şubeler). */
@Controller('mobile-app')
@Public()
@RateLimit({ name: 'musteri-uygulamasi', limit: 120, windowSec: 60, by: ['ip'] })
export class MobileExtrasAppController {
  constructor(private readonly x: MobileExtrasService) {}

  @Get('branches')
  branches(@Headers('x-app-token') token: string) {
    return this.x.branches(token);
  }

  @Get('extras')
  extras(@Headers('x-member-session') session: string) {
    return this.x.extras(session);
  }

  @Post('redemptions')
  @RateLimit({ name: 'musteri-uygulamasi-hediye', limit: 20, windowSec: 3600, by: ['ip'] })
  redeem(@Headers('x-member-session') session: string, @Body() dto: AppRedeemDto) {
    return this.x.redeem(session, dto.productId, dto.clientRequestId);
  }

  @Post('redemptions/:id/cancel')
  @HttpCode(200)
  cancel(@Headers('x-member-session') session: string, @Id() id: string) {
    return this.x.cancelRedemption(session, id);
  }

  @Post('ratings')
  rate(@Headers('x-member-session') session: string, @Body() dto: AppRateDto) {
    return this.x.rate(session, dto);
  }

  @Put('profile')
  profile(@Headers('x-member-session') session: string, @Body() dto: AppProfileDto) {
    return this.x.saveProfile(session, dto);
  }

  @Put('consent')
  consent(@Headers('x-member-session') session: string, @Body() dto: AppConsentDto) {
    return this.x.saveConsent(session, dto.consent);
  }

  @Post('orders')
  order(@Headers('x-member-session') session: string, @Body() dto: AppOrderDto) {
    return this.x.linkOrder(session, dto);
  }
}

/** Panel: hediye kataloğu ve teslim kodu, değerlendirmeler, otomatik bildirimler, şube bilgisi, siparişler, raporlar. */
@Controller('mobile-admin')
export class MobileExtrasAdminController {
  constructor(private readonly x: MobileExtrasService) {}

  @Get('menu-items')
  menuItems(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.x.menuItems(access, q.businessId);
  }

  @Get('catalog')
  catalog(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.x.catalog(access, q.businessId);
  }

  @Post('catalog')
  createProduct(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto, @Body() dto: GiftProductDto) {
    return this.x.saveProduct(access, q.businessId, dto);
  }

  @Patch('catalog/:id')
  updateProduct(@CurrentAccess() access: Access, @Id() id: string, @Query() q: BusinessQueryDto, @Body() dto: GiftProductDto) {
    return this.x.saveProduct(access, q.businessId, dto, id);
  }

  @Delete('catalog/:id')
  deleteProduct(@CurrentAccess() access: Access, @Id() id: string, @Query() q: BusinessQueryDto) {
    return this.x.deleteProduct(access, q.businessId, id);
  }

  @Post('redeem')
  @HttpCode(200)
  redeemCode(@CurrentAccess() access: Access, @Body() dto: RedeemCodeDto) {
    return this.x.redeemCode(access, dto.businessId, dto.code, dto.branchId);
  }

  @Get('ratings')
  ratings(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.x.ratings(access, q.businessId);
  }

  @Post('ratings/:id/reply')
  @HttpCode(200)
  reply(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReplyDto) {
    return this.x.replyRating(access, dto.businessId, id, dto.reply);
  }

  @Get('auto-rules')
  autoRules(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.x.autoRules(access, q.businessId);
  }

  @Put('auto-rules/:kind')
  saveAutoRule(@CurrentAccess() access: Access, @Param('kind') kind: string, @Query() q: BusinessQueryDto, @Body() dto: AutoRuleDto) {
    return this.x.saveAutoRule(access, q.businessId, kind as AutoKind, dto);
  }

  @Get('branches')
  branches(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.x.branchInfos(access, q.businessId);
  }

  @Put('branches/:branchId')
  saveBranch(@CurrentAccess() access: Access, @Id('branchId') branchId: string, @Query() q: BusinessQueryDto, @Body() dto: BranchInfoDto) {
    return this.x.saveBranchInfo(access, q.businessId, branchId, dto);
  }

  @Get('orders')
  orders(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.x.orders(access, q.businessId);
  }

  @Get('reports')
  reports(@CurrentAccess() access: Access, @Query() q: ReportQueryDto) {
    return this.x.reports(access, q.businessId, q.days ?? 30);
  }
}
