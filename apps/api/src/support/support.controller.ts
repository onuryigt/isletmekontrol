import { operatingSettings } from '../platform/operating-settings';
import { Body, Controller, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { sendStoredFile, singleFileUpload, SUPPORT_FILE_MAX_BYTES } from '../account/account-files';
import { RateLimit } from '../common/rate-limit';
import { IssueSupportCodeDto } from '../platform/dto';
import { PlatformViewService } from '../platform/view.service';
import { AllowWhenReadOnly, CurrentAccess, OwnerOnly, Public, RequirePermission, RequireVerifiedEmail } from '../common/decorators';
import { CurrentPlatformAdmin, PlatformActor, PlatformOnly } from '../platform/decorators';
import { PlatformSupportService } from './platform-support.service';
import { CreateTicketDto, InboundEmailDto, PlatformTicketQueryDto, PlatformTicketStatusDto, TicketListQueryDto, TicketMessageDto } from './support.dto';
import { SupportService, UploadedSupportFile } from './support.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Destek talepleri: hesap tarafı (54. aşama). */
@Controller('support')
export class SupportController {
  constructor(private readonly service: SupportService, private readonly views: PlatformViewService) {}

  @OwnerOnly()
  @Get('access')
  @Header('Cache-Control', 'no-store')
  accessStatus(@CurrentAccess() access: Access) {
    return this.views.status(access);
  }

  @OwnerOnly()
  @RequireVerifiedEmail()
  @AllowWhenReadOnly()
  @RateLimit({ name: 'issue-support-code', limit: 10, windowSec: 300, by: ['user'] })
  @Post('access')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  issueCode(@CurrentAccess() access: Access, @Body() dto: IssueSupportCodeDto) {
    return this.views.issue(access, dto.minutes, dto.businessId);
  }

  @OwnerOnly()
  @AllowWhenReadOnly()
  @Post('access/revoke')
  @HttpCode(200)
  revokeAccess(@CurrentAccess() access: Access) {
    return this.views.revoke(access);
  }

  @RequirePermission('SUPPORT_CREATE')
  @Get('limits')
  @Header('Cache-Control', 'no-store')
  limits() {
    return { supportFileMb: operatingSettings()?.supportFileMb ?? 10 };
  }

  @RequirePermission('SUPPORT_CREATE')
  @Get('tickets')
  list(@CurrentAccess() access: Access, @Query() q: TicketListQueryDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('SUPPORT_CREATE')
  @Post('tickets')
  @UseInterceptors(singleFileUpload(SUPPORT_FILE_MAX_BYTES))
  create(
    @CurrentAccess() access: Access,
    @Body() dto: CreateTicketDto,
    @Headers('user-agent') userAgent: string | undefined,
    @UploadedFile() file?: UploadedSupportFile,
  ) {
    return this.service.create(access, dto, file, userAgent);
  }

  @RequirePermission('SUPPORT_CREATE')
  @Get('tickets/:id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.detail(access, id);
  }

  @RequirePermission('SUPPORT_CREATE')
  @HttpCode(200)
  @Post('tickets/:id/messages')
  @UseInterceptors(singleFileUpload(SUPPORT_FILE_MAX_BYTES))
  message(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: TicketMessageDto, @UploadedFile() file?: UploadedSupportFile) {
    return this.service.addMessage(access, id, dto.body, file);
  }

  @RequirePermission('SUPPORT_CREATE')
  @HttpCode(200)
  @Post('tickets/:id/close')
  close(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.close(access, id);
  }

  /** Destek henüz yanıt vermemişse talebi açan kişi iptal eder. */
  @RequirePermission('SUPPORT_CREATE')
  @HttpCode(200)
  @Post('tickets/:id/cancel')
  cancel(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.cancel(access, id);
  }

  @RequirePermission('SUPPORT_CREATE')
  @Get('attachments/:id')
  async attachment(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    sendStoredFile(res, await this.service.attachment(access, id));
  }

  /** E-postayla gelen yanıt (sağlayıcıdan bağımsız). Varsayılan kapalı: 404. */
  @Public()
  @HttpCode(200)
  @RateLimit({ name: 'support-inbound-mail', limit: 180, windowSec: 60, by: ['ip'] })
  @Post('inbound-email')
  inbound(@Headers('x-support-inbound-secret') secret: string | undefined, @Body() dto: InboundEmailDto) {
    return this.service.inbound(secret, dto);
  }
}

/** Platform panelindeki destek kutusu. */
@Controller('platform/support')
export class PlatformSupportController {
  constructor(private readonly service: PlatformSupportService) {}

  @PlatformOnly('SUPPORT')
  @Get('limits')
  @Header('Cache-Control', 'no-store')
  limits() {
    return { supportFileMb: operatingSettings()?.supportFileMb ?? 10 };
  }

  @PlatformOnly('SUPPORT')
  @Get('tickets')
  list(@CurrentPlatformAdmin() actor: PlatformActor, @Query() q: PlatformTicketQueryDto) {
    return this.service.list(actor, q);
  }

  @PlatformOnly('SUPPORT')
  @Get('tickets/:id')
  detail(@CurrentPlatformAdmin() actor: PlatformActor, @Id() id: string) {
    return this.service.detail(actor, id);
  }

  @PlatformOnly('SUPPORT')
  @HttpCode(200)
  @Post('tickets/:id/reply')
  @UseInterceptors(singleFileUpload(SUPPORT_FILE_MAX_BYTES))
  reply(@CurrentPlatformAdmin() actor: PlatformActor, @Id() id: string, @Body() dto: TicketMessageDto, @UploadedFile() file?: UploadedSupportFile) {
    return this.service.reply(actor, id, dto.body, file);
  }

  @PlatformOnly('SUPPORT')
  @HttpCode(200)
  @Post('tickets/:id/status')
  status(@CurrentPlatformAdmin() actor: PlatformActor, @Id() id: string, @Body() dto: PlatformTicketStatusDto) {
    return this.service.setStatus(actor, id, dto.status);
  }

  @PlatformOnly('SUPPORT')
  @Get('tickets/:id/attachments/:attachmentId')
  async attachment(@CurrentPlatformAdmin() actor: PlatformActor, @Id() id: string, @Id('attachmentId') attachmentId: string, @Res() res: Response) {
    sendStoredFile(res, await this.service.attachment(actor, id, attachmentId));
  }
}
