import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, Public } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import {
  AppCodeDto,
  AppGiftDto,
  AppJoinDto,
  AppOpenedDto,
  AppPayDto,
  AppSubscribeDto,
  AppUnsubscribeDto,
  AppVerifyDto,
  AudienceDto,
  BusinessQueryDto,
  CampaignDto,
  ClosePaymentDto,
  PartialRefundDto,
  ContentDto,
  DeliveriesQueryDto,
} from './mobile-app.dto';
import { MobilePosService } from './mobile-pos.service';
import { MobileAppService } from './mobile-app.service';

const Id = () => Param('id', new ParseUUIDPipe());

/**
 * Müşteri uygulaması (`/uye`). Uygulama bağlantısı `x-app-token` (işletmenin
 * imzalı katılım belirteci), üye oturumu `x-member-session` başlığıyla gelir.
 */
@Controller('mobile-app')
@Public()
@RateLimit({ name: 'musteri-uygulamasi', limit: 120, windowSec: 60, by: ['ip'] })
export class MobileAppController {
  constructor(private readonly app: MobileAppService) {}

  @Get('home')
  home(@Headers('x-app-token') token: string) {
    return this.app.home(token);
  }

  @Post('contents/:id/view')
  @HttpCode(200)
  view(@Headers('x-app-token') token: string, @Id() id: string) {
    return this.app.viewed(token, id);
  }

  @Post('join')
  @RateLimit({ name: 'musteri-uygulamasi-katilim', limit: 10, windowSec: 600, by: ['ip'] })
  join(@Headers('x-app-token') token: string, @Body() dto: AppJoinDto) {
    return this.app.join(token, dto.name);
  }

  @Post('login/code')
  @HttpCode(200)
  @RateLimit({ name: 'musteri-uygulamasi-kod', limit: 10, windowSec: 3600, by: ['ip'] })
  code(@Headers('x-app-token') token: string, @Body() dto: AppCodeDto) {
    return this.app.requestCode(token, dto.phone);
  }

  @Post('login/verify')
  @HttpCode(200)
  @RateLimit({ name: 'musteri-uygulamasi-dogrula', limit: 20, windowSec: 600, by: ['ip'] })
  verify(@Headers('x-app-token') token: string, @Body() dto: AppVerifyDto) {
    return this.app.verifyCode(token, dto.phone, dto.code);
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Headers('x-member-session') session: string) {
    return this.app.logout(session);
  }

  @Get('me')
  me(@Headers('x-member-session') session: string) {
    return this.app.me(session);
  }

  @Post('gifts')
  gift(@Headers('x-member-session') session: string, @Body() dto: AppGiftDto) {
    return this.app.gift(session, dto);
  }

  @Post('push')
  @HttpCode(200)
  subscribe(@Headers('x-member-session') session: string, @Body() dto: AppSubscribeDto) {
    return this.app.subscribe(session, dto);
  }

  @Post('push/off')
  @HttpCode(200)
  unsubscribe(@Headers('x-member-session') session: string, @Body() dto: AppUnsubscribeDto) {
    return this.app.unsubscribe(session, dto.endpoint);
  }

  @Post('push/opened')
  @HttpCode(200)
  opened(@Body() dto: AppOpenedDto) {
    return this.app.opened(dto.token);
  }

  @Post('payments')
  pay(@Headers('x-member-session') session: string, @Body() dto: AppPayDto) {
    return this.app.payNow(session, dto);
  }
}

/** Panel: içerik, bildirim kampanyası, gönderim kaydı, hediyeler ve ödemeler (LOYALTY_MANAGE). */
@Controller('mobile-admin')
export class MobileAdminController {
  constructor(private readonly app: MobileAppService, private readonly pos: MobilePosService) {}

  @Get()
  overview(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.app.overview(access, q.businessId);
  }

  @Post('contents')
  createContent(@CurrentAccess() access: Access, @Body() dto: ContentDto) {
    return this.app.saveContent(access, dto.businessId, dto);
  }

  @Patch('contents/:id')
  updateContent(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ContentDto) {
    return this.app.saveContent(access, dto.businessId, dto, id);
  }

  @Delete('contents/:id')
  deleteContent(@CurrentAccess() access: Access, @Id() id: string, @Query() q: BusinessQueryDto) {
    return this.app.deleteContent(access, q.businessId, id);
  }

  @Get('audience')
  audience(@CurrentAccess() access: Access, @Query() q: AudienceDto) {
    return this.app.audienceCount(access, q.businessId, q);
  }

  @Post('campaigns')
  createCampaign(@CurrentAccess() access: Access, @Body() dto: CampaignDto) {
    return this.app.createCampaign(access, dto.businessId, dto);
  }

  @Delete('campaigns/:id')
  deleteCampaign(@CurrentAccess() access: Access, @Id() id: string, @Query() q: BusinessQueryDto) {
    return this.app.deleteCampaign(access, q.businessId, id);
  }

  @Post('campaigns/:id/send')
  @HttpCode(200)
  send(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: BusinessQueryDto) {
    return this.app.sendCampaign(access, dto.businessId, id);
  }

  @Get('deliveries')
  deliveries(@CurrentAccess() access: Access, @Query() q: DeliveriesQueryDto) {
    return this.app.deliveries(access, q.businessId, q);
  }

  @Get('gifts')
  gifts(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.app.gifts(access, q.businessId);
  }

  @Get('payments')
  payments(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.app.payments(access, q.businessId);
  }

  @Post('payments/:id/close')
  @HttpCode(200)
  async closePayment(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ClosePaymentDto) {
    // Adisyona işlenmiş ödeme önce adisyondan silinir (kullanıcının kendi yetkisiyle), sonra iade edilir.
    const prepared = await this.pos.beforeRefund(access, dto.businessId, id, dto.reason, dto.action, dto.clientRequestId, dto.approval);
    return this.app.closePayment(access, dto.businessId, id, dto.action, dto.reason, dto.clientRequestId, prepared);
  }

  /** k4-sadakat 6: kısmi iade penceresi bilgisi (kalan, kalemler, geçmiş). */
  @Get('payments/:id/refunds')
  refundInfo(@CurrentAccess() access: Access, @Id() id: string, @Query() q: BusinessQueryDto) {
    return this.pos.refundInfo(access, q.businessId, id);
  }

  /** k4-sadakat 6: tutar ya da kalem bazında kısmi iade. */
  @Post('payments/:id/refunds')
  @HttpCode(200)
  partialRefund(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PartialRefundDto) {
    return this.pos.partialRefund(access, dto.businessId, id, dto);
  }

  /** Adisyonda iade edilmiş, sağlayıcının reddettiği tutarı yeniden geri vermeyi dener. */
  @Post('payments/:id/refunds/:refundId/retry')
  @HttpCode(200)
  retryRefund(@CurrentAccess() access: Access, @Id() id: string, @Param('refundId', new ParseUUIDPipe()) refundId: string, @Body() dto: BusinessQueryDto) {
    return this.pos.retryRefund(access, dto.businessId, id, refundId);
  }
}
