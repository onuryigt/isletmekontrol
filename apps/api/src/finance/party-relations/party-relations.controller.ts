import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../../access/access';
import { AuditService } from '../../audit/audit.service';
import { CurrentAccess } from '../../common/decorators';
import { sendCaseFile, UploadedCaseFile } from '../case-files';
import { FinanceDocumentUploadInterceptor } from '../finance-document-upload.interceptor';
import { LedgerFile } from '../ledger-common';
import { InvoiceDisputesService } from './invoice-disputes.service';
import {
  CancelDto,
  CreateDisputeDto,
  CreatePlanDto,
  CreatePromiseDto,
  CreateRoundDto,
  DisputeListQueryDto,
  DisputeMessageDto,
  ExportQueryDto,
  LetterResponseDto,
  LetterSentDto,
  PromiseListQueryDto,
  ResolveDisputeDto,
  RoundListQueryDto,
  RoundPreviewQueryDto,
  UpdateInstallmentsDto,
} from './party-relations.dto';
import { PartyRelationsService } from './party-relations.service';
import { requestLanguage } from '../../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/**
 * Cari ilişkileri: taksitli ödeme planı, ödeme sözü, mutabakat turları,
 * fatura itirazı (FINANCE modülü). İzin denetimleri serviste yapılır
 * (birkaç izinden biri yeter; modül kapalıysa 403 MODULE_DISABLED).
 */
@Controller('finance')
export class PartyRelationsController {
  constructor(
    private readonly svc: PartyRelationsService,
    private readonly disputeSvc: InvoiceDisputesService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: LedgerFile) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  // --- Taksitli ödeme planı ---

  @Get('parties/:id/payment-plans')
  plans(@CurrentAccess() access: Access, @Id() id: string) {
    return this.svc.listPlans(access, id);
  }

  @Get('parties/:id/payment-plans/candidates')
  candidates(@CurrentAccess() access: Access, @Id() id: string, @Query('side') side?: string) {
    return this.svc.planCandidates(access, id, side === 'PAYABLE' || side === 'RECEIVABLE' ? side : undefined);
  }

  @Post('parties/:id/payment-plans')
  createPlan(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CreatePlanDto) {
    return this.svc.createPlan(access, id, dto);
  }

  @Put('payment-plans/:id/installments')
  updateInstallments(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateInstallmentsDto) {
    return this.svc.updateInstallments(access, id, dto);
  }

  @Post('payment-plans/:id/cancel')
  @HttpCode(200)
  cancelPlan(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CancelDto) {
    return this.svc.cancelPlan(access, id, dto);
  }

  // --- Ödeme sözü ---

  @Get('payment-promises')
  promises(@CurrentAccess() access: Access, @Query() q: PromiseListQueryDto) {
    return this.svc.promiseList(access, q);
  }

  @Get('parties/:id/payment-promises')
  partyPromises(@CurrentAccess() access: Access, @Id() id: string) {
    return this.svc.listPromises(access, id);
  }

  @Post('parties/:id/payment-promises')
  createPromise(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CreatePromiseDto) {
    return this.svc.createPromise(access, id, dto);
  }

  @Post('payment-promises/:id/cancel')
  @HttpCode(200)
  cancelPromise(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CancelDto) {
    return this.svc.cancelPromise(access, id, dto);
  }

  // --- Mutabakat turları ---

  @Get('statement-rounds')
  rounds(@CurrentAccess() access: Access, @Query() q: RoundListQueryDto) {
    return this.svc.listRounds(access, q);
  }

  @Get('statement-rounds/preview')
  preview(@CurrentAccess() access: Access, @Query() q: RoundPreviewQueryDto) {
    return this.svc.roundPreview(access, q.businessId, q.cutoffDate);
  }

  @Post('statement-rounds')
  createRound(@CurrentAccess() access: Access, @Body() dto: CreateRoundDto) {
    return this.svc.createRound(access, dto);
  }

  @Get('statement-rounds/:id')
  round(@CurrentAccess() access: Access, @Id() id: string) {
    return this.svc.roundDetail(access, id);
  }

  @Get('statement-rounds/:id/export')
  async exportRound(@CurrentAccess() access: Access, @Id() id: string, @Query() q: ExportQueryDto, @Res() res: Response) {
    await this.send(access, res, 'ledger-statement-round', await this.svc.roundExport(access, id, q.format, await requestLanguage()));
  }

  @Post('statement-rounds/:id/close')
  @HttpCode(200)
  closeRound(@CurrentAccess() access: Access, @Id() id: string) {
    return this.svc.closeRound(access, id);
  }

  @Get('statement-letters/:id/pdf')
  async letterPdf(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    await this.send(access, res, 'ledger-statement-letter', await this.svc.letterPdf(access, id));
  }

  @Post('statement-letters/:id/sent')
  @HttpCode(200)
  markSent(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: LetterSentDto) {
    return this.svc.markSent(access, id, dto.sent ?? true);
  }

  @Post('statement-letters/:id/response')
  @HttpCode(200)
  respond(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: LetterResponseDto) {
    return this.svc.respond(access, id, dto);
  }

  // --- Fatura itirazı ---

  @Get('invoice-disputes')
  disputes(@CurrentAccess() access: Access, @Query() q: DisputeListQueryDto) {
    return this.disputeSvc.disputeList(access, q);
  }

  @Get('parties/:id/invoice-disputes')
  partyDisputes(@CurrentAccess() access: Access, @Id() id: string) {
    return this.disputeSvc.partyDisputes(access, id);
  }

  @Get('invoices/:id/disputes')
  invoiceDisputes(@CurrentAccess() access: Access, @Id() id: string) {
    return this.disputeSvc.invoiceDisputes(access, id);
  }

  @Post('invoices/:id/disputes')
  createDispute(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CreateDisputeDto) {
    return this.disputeSvc.createDispute(access, id, dto);
  }

  @Post('invoice-disputes/:id/resolve')
  @HttpCode(200)
  resolveDispute(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ResolveDisputeDto) {
    return this.disputeSvc.resolveDispute(access, id, dto);
  }
  /** Şubeler arası itirazda iki tarafın yazışması. */
  @Post('invoice-disputes/:id/messages')
  disputeMessage(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DisputeMessageDto) {
    return this.disputeSvc.addMessage(access, id, dto);
  }

  /** Kanıt: görsel ya da PDF (multipart, alan adı `file`). */
  @Post('invoice-disputes/:id/files')
  @UseInterceptors(FinanceDocumentUploadInterceptor)
  disputeFile(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: UploadedCaseFile | undefined) {
    return this.disputeSvc.addFile(access, id, file);
  }

  @Get('invoice-disputes/:id/files/:fileId')
  async readDisputeFile(@CurrentAccess() access: Access, @Id() id: string, @Id('fileId') fileId: string, @Res() res: Response) {
    sendCaseFile(res, await this.disputeSvc.file(access, id, fileId));
  }

  @Delete('invoice-disputes/:id/files/:fileId')
  @HttpCode(204)
  async removeDisputeFile(@CurrentAccess() access: Access, @Id() id: string, @Id('fileId') fileId: string) {
    await this.disputeSvc.removeFile(access, id, fileId);
  }
}
