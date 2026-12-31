import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { AiService } from './ai.service';
import { AskDto, ConnectionCallQueryDto, ConnectionQueryDto, RateMessageDto, RenameConnectionDto, ReportCommentDto, MonthlyAdviceDto, ConversationQueryDto, ConversationWindowDto, QuoteFileDto, RetryFileRunDto, RetryRunDto, StartFileRunDto, StartRunDto, CreateConnectionDto, InvoiceDraftQueryDto, ShiftExplainDto, UpdateAiSettingsDto, UpdateConversationDto, UsageQueryDto } from './ai.dto';
import type { UploadedXml } from '../finance/e-belge/einvoice.service';
import { QuestionFilesInterceptor } from './question-files.interceptor';
import { FinanceDocumentUploadInterceptor } from '../finance/finance-document-upload.interceptor';
import { AiInvoiceDraftService } from './invoice-draft.service';
import { MonthlyAdviceService } from './monthly-advice.service';
import { ReportCommentService } from './report-comment.service';
import { AiFileQuestionService } from './file-question.service';
import { RateLimit } from '../common/rate-limit';
import { AiConnectionsService } from './connections.service';
import { AiRunsService } from './runs.service';
import { requestLanguage } from '../i18n/language';

/** Kişi başına, 15 dakikada: tutar sorma ve dosya gönderme (dosya sunucuda çözülür). */
const FILE_QUOTES = { name: 'ai-dosya-tutar', limit: 60, windowSec: 900, by: ['user' as const] };
const REPORT_COMMENTS = { name: 'ai-rapor-yorum', limit: 30, windowSec: 900, by: ['user' as const] };
const FILE_RUNS = { name: 'ai-dosya-soru', limit: 20, windowSec: 900, by: ['user' as const] };

/** Metin belgesi yalnız `text/plain` diye gönderilirse öyle denetlenir; fotoğraf ve PDF'in türünü içeriği belirler. */
const uploads = (files: (UploadedXml & { mimetype?: string })[] | undefined) =>
  (files ?? []).map((f) => ({ bytes: f.buffer, text: f.mimetype === 'text/plain' }));

const Id = () => Param('id', new ParseUUIDPipe());

/** Yapay zekâ asistanı, ayarlar, kredi ve dış asistan bağlantıları. */
@Controller('ai')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly connections: AiConnectionsService,
    private readonly invoiceDraft: AiInvoiceDraftService,
    private readonly audit: AuditService,
    private readonly runs: AiRunsService,
    private readonly files: AiFileQuestionService,
    private readonly reportComments: ReportCommentService,
    private readonly monthly: MonthlyAdviceService,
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

  /** Soru arka planda yanıtlanır; ekran durumu yoklar. */
  @Post('runs')
  @HttpCode(202)
  @RequirePermission('AI_USE')
  startRun(@CurrentAccess() access: Access, @Body() dto: StartRunDto) {
    return this.runs.start(access, dto);
  }

  @Get('runs/:id')
  @RequirePermission('AI_USE')
  run(@CurrentAccess() access: Access, @Id() id: string) {
    return this.runs.get(access, id);
  }

  @Post('runs/:id/retry')
  @HttpCode(202)
  @RequirePermission('AI_USE')
  retryRun(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RetryRunDto) {
    return this.runs.retry(access, id, dto);
  }

  /** Fotoğraf ya da PDF ile sorunun en çok kaç kredi harcayacağı; ücretsizdir, dosya gönderilmez. */
  @Post('runs/file/quote')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  @RateLimit(FILE_QUOTES)
  quoteFileRun(@CurrentAccess() access: Access, @Body() dto: QuoteFileDto) {
    return this.files.quote(access, dto);
  }

  /** Fotoğraf ya da PDF ile soru (multipart, dosya alanı `file`; en çok üç kez). */
  @Post('runs/file')
  @HttpCode(202)
  @RequirePermission('AI_USE')
  @RateLimit(FILE_RUNS)
  @UseInterceptors(QuestionFilesInterceptor)
  startFileRun(@CurrentAccess() access: Access, @Body() dto: StartFileRunDto, @UploadedFiles() files: UploadedXml[] | undefined) {
    return this.runs.startFile(access, dto, uploads(files));
  }

  @Post('runs/:id/retry-file')
  @HttpCode(202)
  @RequirePermission('AI_USE')
  @RateLimit(FILE_RUNS)
  @UseInterceptors(QuestionFilesInterceptor)
  retryFileRun(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RetryFileRunDto, @UploadedFiles() files: UploadedXml[] | undefined) {
    return this.runs.retryFile(access, id, dto, uploads(files));
  }

  @Get('conversations')
  @RequirePermission('AI_USE')
  conversations(@CurrentAccess() access: Access, @Query() q: ConversationQueryDto) {
    return this.ai.conversations(access, q);
  }

  /** Okunmamış yanıtların toplamı (arşiv dışı). */
  @Get('unread-count')
  @RequirePermission('AI_USE')
  unreadCount(@CurrentAccess() access: Access) {
    return this.ai.unreadCount(access);
  }

  /** Bütün sohbetleri okundu sayar. */
  @Post('conversations/read')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  readAll(@CurrentAccess() access: Access) {
    return this.ai.markRead(access);
  }

  @Post('conversations/:id/read')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  readConversation(@CurrentAccess() access: Access, @Id() id: string) {
    return this.ai.markRead(access, id);
  }

  @Get('conversations/:id')
  @RequirePermission('AI_USE')
  conversation(@CurrentAccess() access: Access, @Id() id: string, @Query() q: ConversationWindowDto) {
    return this.ai.conversation(access, id, q.last);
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

  /** Ekranda açık satış raporunun yorumu; kişi adları modele gitmez. */
  @Post('report-comment')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  @RateLimit(REPORT_COMMENTS)
  async reportComment(@CurrentAccess() access: Access, @Body() dto: ReportCommentDto) {
    return this.reportComments.comment(access, dto, await requestLanguage());
  }

  /** Seçilen kapanmış ayın önerisi yeni sohbet olarak yazılır. */
  @Post('monthly-advice')
  @HttpCode(200)
  @RequirePermission('AI_USE')
  @RateLimit(REPORT_COMMENTS)
  async monthlyAdvice(@CurrentAccess() access: Access, @Body() dto: MonthlyAdviceDto) {
    return this.monthly.forMonth(access, dto, await requestLanguage());
  }

  // --- Dış asistan bağlantıları ---

  @Get('connections')
  @RequirePermission('AI_USE')
  listConnections(@CurrentAccess() access: Access, @Query() q: ConnectionQueryDto) {
    return this.connections.list(access, q);
  }

  @Get('connections/calls')
  @RequirePermission('AI_USE')
  connectionCalls(@CurrentAccess() access: Access, @Query() q: ConnectionCallQueryDto) {
    return this.connections.calls(access, q);
  }

  @Post('connections')
  @RequirePermission('AI_CONNECT')
  createConnection(@CurrentAccess() access: Access, @Body() dto: CreateConnectionDto) {
    return this.connections.create(access, dto);
  }

  @Patch('connections/:id')
  @RequirePermission('AI_USE')
  renameConnection(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RenameConnectionDto) {
    return this.connections.rename(access, id, dto.name);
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
