import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { multiFileUpload, sendStoredFile, SUPPORT_FILE_MAX_BYTES, uploadedFiles, type UploadedFileFields } from '../account/account-files';
import { CurrentAccess } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { CurrentPlatformAdmin, PlatformActor, PlatformOnly } from '../platform/decorators';
import { CreateFeedbackDto, HqAssigneeDto, HqDueDto, HqListQueryDto, HqMessageDto, HqTargetDto, HqToTaskDto, HqToTicketDto, PlatformFeedbackQueryDto, PlatformFeedbackUpdateDto, StartConversationDto, StartPeerConversationDto } from './dto';
import { FeedbackService } from './feedback.service';
import { HQ_MESSAGE_FILES, HqMessagesService } from './hq-messages.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Genel merkez ↔ şube yazışması. Yetki hizmette: kişinin yanı şubeye göre belirlenir. */
@Controller('hq-messages')
export class HqMessagesController {
  constructor(private readonly service: HqMessagesService) {}

  @Get('branches')
  branches(@CurrentAccess() access: Access) {
    return this.service.branches(access);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentAccess() access: Access, @Query() q: HqListQueryDto) {
    return this.service.list(access, q);
  }

  @Post()
  @RateLimit({ name: 'hq-message-start', limit: 30, windowSec: 300, by: ['user'] })
  @UseInterceptors(multiFileUpload(SUPPORT_FILE_MAX_BYTES, HQ_MESSAGE_FILES))
  start(@CurrentAccess() access: Access, @Body() dto: StartConversationDto, @UploadedFiles() files?: UploadedFileFields) {
    return this.service.start(access, dto, uploadedFiles(files));
  }

  /** Şubeler arası yazışma: kişinin adına yazabildiği şubeler ve yazılabilecek şubeler. */
  @Get('peers')
  peers(@CurrentAccess() access: Access) {
    return this.service.peers(access);
  }

  @Post('peer')
  @RateLimit({ name: 'hq-message-start', limit: 30, windowSec: 300, by: ['user'] })
  @UseInterceptors(multiFileUpload(SUPPORT_FILE_MAX_BYTES, HQ_MESSAGE_FILES))
  startPeer(@CurrentAccess() access: Access, @Body() dto: StartPeerConversationDto, @UploadedFiles() files?: UploadedFileFields) {
    return this.service.startPeer(access, dto, uploadedFiles(files));
  }

  @Get('attachments/:id')
  async attachment(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    sendStoredFile(res, await this.service.attachment(access, id));
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.detail(access, id);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.markRead(access, id);
  }

  @Post(':id/messages')
  @HttpCode(200)
  @RateLimit({ name: 'hq-message-reply', limit: 60, windowSec: 300, by: ['user'] })
  @UseInterceptors(multiFileUpload(SUPPORT_FILE_MAX_BYTES, HQ_MESSAGE_FILES))
  reply(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: HqMessageDto, @UploadedFiles() files?: UploadedFileFields) {
    return this.service.reply(access, id, dto.body, uploadedFiles(files));
  }

  /** Kişinin kendi yanında sorumlu olabilecekler. */
  @Get(':id/assignees')
  assignees(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.assignees(access, id);
  }

  @Post(':id/assignee')
  @HttpCode(200)
  assign(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: HqAssigneeDto) {
    return this.service.assign(access, id, dto.membershipId);
  }

  @Post(':id/target')
  @HttpCode(200)
  target(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: HqTargetDto) {
    return this.service.setTarget(access, id, dto.resolveDueAt);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.setStatus(access, id, 'CLOSED');
  }

  @Post(':id/reopen')
  @HttpCode(200)
  reopen(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.setStatus(access, id, 'OPEN');
  }

  @Post(':id/due')
  @HttpCode(200)
  due(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: HqDueDto) {
    return this.service.setDue(access, id, dto.replyDueAt);
  }

  @Post(':id/task')
  @HttpCode(200)
  toTask(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: HqToTaskDto) {
    return this.service.toTask(access, id, dto);
  }

  @Post(':id/support-ticket')
  @HttpCode(200)
  toTicket(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: HqToTicketDto) {
    return this.service.toTicket(access, id, dto);
  }
}

/** Panelden ürün ekibine öneri ve geri bildirim. */
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly service: FeedbackService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentAccess() access: Access) {
    return this.service.list(access);
  }

  @Post()
  @RateLimit({ name: 'feedback-create', limit: 10, windowSec: 300, by: ['user'] })
  create(@CurrentAccess() access: Access, @Body() dto: CreateFeedbackDto) {
    return this.service.create(access, dto);
  }
}

/** Platform panelindeki öneri kutusu. */
@Controller('platform/feedback')
export class PlatformFeedbackController {
  constructor(private readonly service: FeedbackService) {}

  @PlatformOnly('SUPPORT')
  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentPlatformAdmin() actor: PlatformActor, @Query() q: PlatformFeedbackQueryDto) {
    return this.service.platformList(actor, q);
  }

  @PlatformOnly('SUPPORT')
  @Post(':id')
  @HttpCode(200)
  update(@CurrentPlatformAdmin() actor: PlatformActor, @Id() id: string, @Body() dto: PlatformFeedbackUpdateDto) {
    return this.service.platformUpdate(actor, id, dto);
  }
}

export const ILETISIM_CONTROLLERS = [HqMessagesController, FeedbackController, PlatformFeedbackController];
export const ILETISIM_PROVIDERS = [HqMessagesService, FeedbackService];
