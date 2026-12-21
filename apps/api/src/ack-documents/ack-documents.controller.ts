import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import {
  AckDocumentListQueryDto,
  AckRecordsQueryDto,
  AnswerAckResponseDto,
  ConfirmAckDocumentDto,
  CreateAckDocumentDto,
  CreateAckTypeDto,
  OpenAckDocumentDto,
  PublishAckDocumentDto,
  RespondAckDocumentDto,
  UpdateAckDocumentDto,
} from './ack-documents.dto';
import { AckDocumentsService, UploadedDocumentFile } from './ack-documents.service';
import { AckFileUploadInterceptor } from './ack-file-upload.interceptor';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

function sendFile(res: Response, file: { data: Buffer; mime: string; name: string }) {
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Length', String(file.data.length));
  // Kişiye özel: ortak önbelleklerde tutulmaz.
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Dosya doğrudan açılırsa içindeki betikler çalışmasın (PDF dahil).
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  res.end(file.data);
}

/**
 * Belge ve sözleşme onayı (45. aşama): personelin kendi belgeleri. İzin
 * istemez; hesabın her etkin üyesi yalnızca kendi belgelerini görür.
 */
@Controller('ack-documents/my')
export class MyAckDocumentsController {
  constructor(private readonly service: AckDocumentsService) {}

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.service.my(access);
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.myDetail(access, id);
  }

  @Get(':id/file')
  async file(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    sendFile(res, await this.service.myFile(access, id));
  }

  /** Belge açıldı: ilk açılış anı saklanır. */
  @Post(':id/open')
  @HttpCode(200)
  open(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: OpenAckDocumentDto) {
    return this.service.myOpen(access, id, dto);
  }

  /** Okundu onayı (parola yeniden girilir). Parola denemeleri sınırlıdır. */
  @Post(':id/confirm')
  @RateLimit({ name: 'ack-confirm', limit: 10, windowSec: 600, by: ['user'] })
  confirm(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ConfirmAckDocumentDto) {
    return this.service.myConfirm(access, id, dto);
  }

  @Post(':id/respond')
  respond(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RespondAckDocumentDto) {
    return this.service.myRespond(access, id, dto);
  }
}

/** Yönetici tarafı: belgeler, sürümler, hedef kitle, onay kayıtları. */
@Controller('ack-documents')
export class AckDocumentsController {
  constructor(private readonly service: AckDocumentsService) {}

  /** Türler ve hedef kitle seçenekleri. Belgeyi yöneten ya da kayıtları gören kişi. */
  @Get('options')
  options(@CurrentAccess() access: Access) {
    return this.service.options(access);
  }

  @Post('types')
  @RequirePermission('DOC_ACK_MANAGE')
  createType(@CurrentAccess() access: Access, @Body() dto: CreateAckTypeDto) {
    return this.service.createType(access, dto);
  }

  @Delete('types/:id')
  @HttpCode(204)
  @RequirePermission('DOC_ACK_MANAGE')
  async archiveType(@CurrentAccess() access: Access, @Id() id: string) {
    await this.service.archiveType(access, id);
  }

  /** Belgeler ve ilerleme. Yöneten ya da kayıtları gören kişi (serviste denetlenir). */
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: AckDocumentListQueryDto) {
    return this.service.list(access, q);
  }

  @Post()
  @RequirePermission('DOC_ACK_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: CreateAckDocumentDto) {
    return this.service.create(access, dto);
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.detail(access, id);
  }

  @Put(':id')
  @RequirePermission('DOC_ACK_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateAckDocumentDto) {
    return this.service.update(access, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('DOC_ACK_MANAGE')
  async remove(@CurrentAccess() access: Access, @Id() id: string) {
    await this.service.remove(access, id);
  }

  /** Ek dosya (multipart, alan adı `file`): PDF ya da resim. */
  @Post(':id/file')
  @RequirePermission('DOC_ACK_MANAGE')
  @UseInterceptors(AckFileUploadInterceptor)
  attachFile(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: UploadedDocumentFile | undefined) {
    return this.service.attachFile(access, id, file);
  }

  @Delete(':id/file')
  @RequirePermission('DOC_ACK_MANAGE')
  removeFile(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.removeFile(access, id);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermission('DOC_ACK_MANAGE')
  publish(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PublishAckDocumentDto) {
    return this.service.publish(access, id, dto);
  }

  @Post(':id/discard-draft')
  @HttpCode(200)
  @RequirePermission('DOC_ACK_MANAGE')
  discardDraft(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.discardDraft(access, id);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('DOC_ACK_MANAGE')
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archive(access, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('DOC_ACK_MANAGE')
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.restore(access, id);
  }

  /** Onay bekleyenlere hatırlatma (belge başına 6 saatte bir). */
  @Post(':id/remind')
  @HttpCode(200)
  @RequirePermission('DOC_ACK_MANAGE')
  remind(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.remind(access, id);
  }

  @Post(':id/responses/:responseId/answer')
  @HttpCode(200)
  @RequirePermission('DOC_ACK_MANAGE')
  answer(@CurrentAccess() access: Access, @Id() id: string, @Id('responseId') responseId: string, @Body() dto: AnswerAckResponseDto) {
    return this.service.answer(access, id, responseId, dto);
  }

  @Get(':id/versions/:versionId')
  version(@CurrentAccess() access: Access, @Id() id: string, @Id('versionId') versionId: string) {
    return this.service.version(access, id, versionId);
  }

  @Get(':id/versions/:versionId/file')
  async versionFile(@CurrentAccess() access: Access, @Id() id: string, @Id('versionId') versionId: string, @Res() res: Response) {
    sendFile(res, await this.service.versionFile(access, id, versionId));
  }

  /** Kişi kişi durum tablosu. */
  @Get(':id/records')
  @RequirePermission('DOC_ACK_VIEW')
  records(@CurrentAccess() access: Access, @Id() id: string, @Query() q: AckRecordsQueryDto) {
    return this.service.records(access, id, q);
  }

  /** Onay kayıtları CSV. */
  @Get(':id/records/export')
  @RequirePermission('DOC_ACK_VIEW')
  async recordsCsv(@CurrentAccess() access: Access, @Id() id: string, @Query() q: AckRecordsQueryDto, @Res({ passthrough: true }) res: Response) {
    const out = await this.service.recordsCsv(access, id, q, await requestLanguage());
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return out.csv;
  }

  /** Bir kişinin yazdırılabilir onay kaydı. */
  @Get(':id/records/:membershipId')
  @RequirePermission('DOC_ACK_VIEW')
  personRecord(@CurrentAccess() access: Access, @Id() id: string, @Id('membershipId') membershipId: string) {
    return this.service.personRecord(access, id, membershipId);
  }
}
