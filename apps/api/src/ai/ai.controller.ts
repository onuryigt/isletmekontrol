import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { AiService } from './ai.service';
import { AskDto, ConnectionQueryDto, FileQuestionDto, RunFileQuestionDto, RateMessageDto, ConversationQueryDto, CreateConnectionDto, InvoiceDraftQueryDto, ShiftExplainDto, UpdateAiSettingsDto, UpdateConversationDto, UsageQueryDto } from './ai.dto';
import type { UploadedXml } from '../finance/e-belge/einvoice.service';
import { FinanceDocumentUploadInterceptor } from '../finance/finance-document-upload.interceptor';
import { AiInvoiceDraftService } from './invoice-draft.service';
import { AiFileQuestionService } from './file-question.service';
import { RateLimit } from '../common/rate-limit';
import { AiConnectionsService } from './connections.service';
import { requestLanguage } from '../i18n/language';

/** Kişi başına, 15 dakikada. */
const FILE_QUESTION_CHECKS = { name: 'ai-dosya-denetim', limit: 30, windowSec: 900, by: ['user' as const] };
const FILE_QUESTION_RUNS = { name: 'ai-dosya-calistir', limit: 20, windowSec: 900, by: ['user' as const] };

const Id = () => Param('id', new ParseUUIDPipe());

/** Yapay zekâ asistanı, ayarlar, kredi ve dış asistan bağlantıları. */
@Controller('ai')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly connections: AiConnectionsService,
    private readonly invoiceDraft: AiInvoiceDraftService,
    private readonly audit: AuditService,
    private readonly fileQuestions: AiFileQuestionService,
  ) {}

  @Get()
  @RequirePermission('AI_USE')
  overview(@CurrentAccess() access: Access) {
    return this.ai.overview(access);
  }

  @Put('settings')
  @RequirePermission('AI_MANAGE')
  updateSettings(@CurrentAccess() access: Access, @Body() dto: UpdateAiSettingsDto) {
    return this.ai.updateSettings(access, dto);
  }

  @Post('ask')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  ask(@CurrentAccess() access: Access, @Body() dto: AskDto) {
    return this.ai.ask(access, dto);
  }

  @Get('conversations')
  @RequirePermission('AI_USE')
  conversations(@CurrentAccess() access: Access, @Query() q: ConversationQueryDto) {
    return this.ai.conversations(access, q);
  }

  @Get('conversations/:id')
  @RequirePermission('AI_USE')
  conversation(@CurrentAccess() access: Access, @Id() id: string) {
    return this.ai.conversation(access, id);
  }

  @Patch('conversations/:id')
  @RequirePermission('AI_USE')
  updateConversation(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateConversationDto) {
    return this.ai.updateConversation(access, id, dto);
  }

  /** s-ai: sohbete yüklenen fotoğraf / PDF faturadan taslak (multipart, alan adı `file`). */
  @Post('invoice-draft')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  @UseInterceptors(FinanceDocumentUploadInterceptor)
  invoiceDraftFromUpload(@CurrentAccess() access: Access, @Query() q: InvoiceDraftQueryDto, @UploadedFile() file: UploadedXml | undefined) {
    return this.invoiceDraft.fromUpload(access, q, file);
  }

  /** Dosyaya soru, 1. adım: ücretsiz denetim ve onaylanacak azami kredi. Dosya gönderilmez. */
  @Post('file-questions')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  @RateLimit(FILE_QUESTION_CHECKS)
  checkFileQuestion(@CurrentAccess() access: Access, @Body() dto: FileQuestionDto) {
    return this.fileQuestions.check(access, dto);
  }

  /** 2. adım: onaylanan soruyu bir kez çalıştırır (multipart, dosya alanı `file`). */
  @Post('file-questions/:id/run')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  @RateLimit(FILE_QUESTION_RUNS)
  @UseInterceptors(FinanceDocumentUploadInterceptor)
  runFileQuestion(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RunFileQuestionDto, @UploadedFile() file: UploadedXml | undefined) {
    return this.fileQuestions.run(access, id, dto, file?.buffer);
  }

  /** Onayın durumu; bağlantı koptuğunda sonuç buradan öğrenilir. */
  @Get('file-questions/:id')
  @RequirePermission('AI_USE')
  fileQuestion(@CurrentAccess() access: Access, @Id() id: string) {
    return this.fileQuestions.status(access, id);
  }

  @Delete('conversations/:id')
  @RequirePermission('AI_USE')
  deleteConversation(@CurrentAccess() access: Access, @Id() id: string) {
    return this.ai.deleteConversation(access, id);
  }

  @Get('usage')
  @RequirePermission('AI_MANAGE')
  usage(@CurrentAccess() access: Access, @Query() q: UsageQueryDto) {
    return this.ai.usage(access, q);
  }

  @Get('usage/export')
  @RequirePermission('AI_MANAGE')
  async usageExport(@CurrentAccess() access: Access, @Query() q: UsageQueryDto, @Res() res: Response) {
    const file = await this.ai.usageExport(access, q, await requestLanguage());
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'ai-credits', meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  @Post('messages/:id/rating')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  rate(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RateMessageDto) {
    return this.ai.rate(access, id, dto.rating, dto.note);
  }

  @Post('shift-explain')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  shiftExplain(@CurrentAccess() access: Access, @Body() dto: ShiftExplainDto) {
    return this.ai.shiftExplain(access, dto);
  }

  // --- Dış asistan bağlantıları ---

  @Get('connections')
  @RequirePermission('AI_USE')
  listConnections(@CurrentAccess() access: Access, @Query() q: ConnectionQueryDto) {
    return this.connections.list(access, q);
  }

  @Post('connections')
  @RequirePermission('AI_USE')
  createConnection(@CurrentAccess() access: Access, @Body() dto: CreateConnectionDto) {
    return this.connections.create(access, dto);
  }

  @Post('connections/archive-inactive')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  archiveInactive(@CurrentAccess() access: Access, @Query() q: ConnectionQueryDto) {
    return this.connections.archiveInactive(access, q.all === 'true');
  }

  @Post('connections/:id/revoke')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  revoke(@CurrentAccess() access: Access, @Id() id: string) {
    return this.connections.revoke(access, id);
  }

  @Post('connections/:id/archive')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.connections.archive(access, id);
  }
}
