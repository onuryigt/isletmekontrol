import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { sendStoredFile, singleFileUpload } from '../account/account-files';
import { CurrentAccess, Public } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { PrismaService } from '../db/prisma.service';
import {
  AppCodeDto,
  AppGiftDto,
  AppJoinDto,
  AppOpenedDto,
  AppPayDto,
  AppSubscribeDto,
  AppUnsubscribeDto,
  AppVerifyDto,
  ArticlesQueryDto,
  AudienceDto,
  BusinessQueryDto,
  CampaignDto,
  ClosePaymentDto,
  PartialRefundDto,
  ContentDto,
  ContentOrderDto,
  DeliveriesQueryDto,
  SelectedMembersDto,
  SendCampaignDto,
} from './mobile-app.dto';
import { MobilePosService } from './mobile-pos.service';
import { MobileAppService } from './mobile-app.service';
import { MOBILE_IMAGE_MAX_BYTES, MOBILE_VIDEO_MAX_BYTES, mobileVideoPath, readMobileImage } from './mobile-files';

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

  @Get('articles')
  articles(@Headers('x-app-token') token: string, @Query() q: ArticlesQueryDto) {
    return this.app.articles(token, q.page, q.pageSize);
  }

  @Get('articles/:id')
  article(@Headers('x-app-token') token: string, @Id() id: string) {
    return this.app.article(token, id);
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

function sendVideo(res: Response, f: { path: string; mime: string; size: number }) {
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  // iPhone ilk iki baytı ayrıca ister; parça parça gönderilen video belleğe alınmaz.
  res.sendFile(f.path, { acceptRanges: true, cacheControl: false }, (error) => {
    if (!error || res.destroyed) return;
    if (res.headersSent) return res.destroy();
    res.setHeader('Cache-Control', 'no-store');
    if ('status' in error && error.status === 416) res.status(416).setHeader('Content-Range', `bytes */${f.size}`).end();
    else res.status(404).end();
  });
}

/** Yüklenen görseller: uygulama `<img>` ile oturumsuz okur. Dosya adı her yüklemede değişir. */
@Controller('mobile-app/files')
@Public()
// Aynı ağdaki onlarca telefon ilk açılışta bütün görselleri ister; sonrası telefonun önbelleğindedir.
@RateLimit({ name: 'musteri-uygulamasi-gorsel', limit: 1200, windowSec: 60, by: ['ip'] })
export class MobileFilesController {
  constructor(private readonly db: PrismaService) {}

  @Get(':accountId/:file')
  async file(@Param('accountId') accountId: string, @Param('file') name: string, @Res() res: Response) {
    if (/\.(mp4|webm)$/.test(name)) return sendVideo(res, await mobileVideoPath(this.db, accountId, name));
    const img = await readMobileImage(this.db, accountId, name);
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    sendStoredFile(res, { ...img, name }, 'public, max-age=31536000, immutable');
  }
}

/** Panel: içerik (MOBILE_CONTENT), bildirim (MOBILE_NOTIFY), ödeme (MOBILE_PAYMENT) ve hediyeler (LOYALTY_MANAGE). */
@Controller('mobile-admin')
export class MobileAdminController {
  constructor(private readonly app: MobileAppService, private readonly pos: MobilePosService) {}

  @Get()
  overview(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.app.overview(access, q.businessId);
  }

  @Post('files')
  @UseInterceptors(singleFileUpload(MOBILE_IMAGE_MAX_BYTES))
  upload(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto, @UploadedFile() file: { buffer: Buffer } | undefined) {
    return this.app.uploadImage(access, q.businessId, file?.buffer);
  }

  @Post('videos')
  @UseInterceptors(singleFileUpload(MOBILE_VIDEO_MAX_BYTES))
  uploadVideo(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto, @UploadedFile() file: { buffer: Buffer } | undefined) {
    return this.app.uploadVideo(access, q.businessId, file?.buffer);
  }

  @Put('contents/order')
  orderContents(@CurrentAccess() access: Access, @Body() dto: ContentOrderDto) {
    return this.app.orderContents(access, dto.businessId, dto.kind, dto.ids);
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

  @Post('audience')
  @HttpCode(200)
  selectedMembers(@CurrentAccess() access: Access, @Body() dto: SelectedMembersDto) {
    return this.app.audienceCount(access, dto.businessId, { audience: 'MEMBERS', memberIds: dto.memberIds });
  }

  @Get('campaigns/:id')
  campaign(@CurrentAccess() access: Access, @Id() id: string, @Query() q: BusinessQueryDto) {
    return this.app.campaign(access, q.businessId, id);
  }

  @Get('campaigns/:id/result')
  campaignResult(@CurrentAccess() access: Access, @Id() id: string, @Query() q: BusinessQueryDto) {
    return this.app.campaignResult(access, q.businessId, id);
  }

  @Patch('campaigns/:id')
  updateCampaign(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CampaignDto) {
    return this.app.updateCampaign(access, dto.businessId, id, dto);
  }

  @Post('campaigns/:id/unschedule')
  @HttpCode(200)
  unschedule(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: BusinessQueryDto) {
    return this.app.unscheduleCampaign(access, dto.businessId, id);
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
  send(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SendCampaignDto) {
    return this.app.sendCampaign(access, dto.businessId, id, dto.scheduledAt);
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
