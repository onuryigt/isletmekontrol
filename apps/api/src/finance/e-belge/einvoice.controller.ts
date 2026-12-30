import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../../access/access';
import { CurrentAccess } from '../../common/decorators';
import { FinanceDocumentUploadInterceptor } from '../finance-document-upload.interceptor';
import { AcceptSuggestionsDto, ArchiveUnusedDto, LineMatchQueryDto, ResolveDto, SaveLineMatchDto, UnmatchedQueryDto } from '../line-matches.dto';
import { LineMatchesService } from '../line-matches.service';
import { BusinessQueryDto, ConvertAmountsDto, ConvertDto, EInvoiceSettingsDto, IncomingExportQueryDto, IncomingQueryDto, LinkInvoiceDto, ReadDocumentQueryDto, RespondDto } from './einvoice.dto';
import { EInvoiceService, UploadedXml } from './einvoice.service';
import { requestLanguage } from '../../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/**
 * e-Belge, fatura satırı eşleşmeleri ve belgeden okuma (55. aşama,
 * Gider ve kasa modülü). İzin denetimi serviste yapılır; modül kapalıysa
 * 403 MODULE_DISABLED döner. Satır eşleşmeleri ayrıca Stok modülünü ister.
 */
@Controller('finance')
export class EInvoiceController {
  constructor(
    private readonly einvoice: EInvoiceService,
    private readonly matches: LineMatchesService,
  ) {}

  // --- e-Belge ayarları ---

  @Get('e-belge/settings')
  settings(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.einvoice.settings(access, q.businessId);
  }

  @Put('e-belge/settings')
  saveSettings(@CurrentAccess() access: Access, @Body() dto: EInvoiceSettingsDto) {
    return this.einvoice.saveSettings(access, dto);
  }

  @Post('e-belge/test')
  test(@CurrentAccess() access: Access, @Body() dto: BusinessQueryDto) {
    return this.einvoice.testConnection(access, dto.businessId);
  }

  @Post('e-belge/sync')
  sync(@CurrentAccess() access: Access, @Body() dto: BusinessQueryDto) {
    return this.einvoice.sync(access, dto.businessId);
  }

  // --- Gelen e-Faturalar ---

  @Get('e-belge/incoming/export')
  async exportIncoming(@CurrentAccess() access: Access, @Query() q: IncomingExportQueryDto, @Res() res: Response) {
    const file = await this.einvoice.exportIncoming(access, q, q.format ?? 'xlsx', await requestLanguage());
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  @Get('e-belge/incoming')
  list(@CurrentAccess() access: Access, @Query() q: IncomingQueryDto) {
    return this.einvoice.list(access, q);
  }

  @Post('e-belge/upload')
  @UseInterceptors(FinanceDocumentUploadInterceptor)
  upload(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto, @UploadedFile() file: UploadedXml | undefined) {
    return this.einvoice.upload(access, q.businessId, file);
  }

  @Get('e-belge/by-invoice/:invoiceId')
  byInvoice(@CurrentAccess() access: Access, @Id('invoiceId') invoiceId: string) {
    return this.einvoice.byInvoice(access, invoiceId);
  }

  @Get('e-belge/incoming/:id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.einvoice.detail(access, id);
  }

  @Get('e-belge/incoming/:id/xml')
  async xml(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    const file = await this.einvoice.xml(access, id);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.xml);
  }

  @Post('e-belge/incoming/:id/convert')
  convert(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ConvertDto) {
    return this.einvoice.convert(access, id, dto);
  }

  @Post('e-belge/incoming/:id/ignore')
  ignore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.einvoice.setIgnored(access, id, true);
  }

  @Post('e-belge/incoming/:id/restore')
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.einvoice.setIgnored(access, id, false);
  }

  @Post('e-belge/incoming/:id/link')
  link(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: LinkInvoiceDto) {
    return this.einvoice.linkInvoice(access, id, dto);
  }

  /** Ticari faturaya kabul ya da ret yanıtı (retde gerekçe zorunlu). */
  @Post('e-belge/incoming/:id/respond')
  respond(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RespondDto) {
    return this.einvoice.respond(access, id, dto);
  }

  /** Yanıtı geri alır (GİB'e ulaşmamışsa). */
  @Post('e-belge/incoming/:id/response/revert')
  revertResponse(@CurrentAccess() access: Access, @Id() id: string) {
    return this.einvoice.revertResponse(access, id);
  }

  // --- Belgeden okuma ---

  @Get('invoice-reader')
  reader(@CurrentAccess() access: Access) {
    return this.einvoice.readerStatus(access);
  }

  @Post('invoice-reader/read')
  @UseInterceptors(FinanceDocumentUploadInterceptor)
  read(@CurrentAccess() access: Access, @Query() q: ReadDocumentQueryDto, @UploadedFile() file: UploadedXml | undefined) {
    return this.einvoice.readDocument(access, q.businessId, file, q.model);
  }

  @Post('invoice-reader/convert')
  @HttpCode(200)
  convertAmounts(@CurrentAccess() access: Access, @Body() dto: ConvertAmountsDto) {
    return this.einvoice.convertAmounts(access, dto);
  }

  // --- Fatura satırı eşleşmeleri ---

  @Get('line-matches')
  matchList(@CurrentAccess() access: Access, @Query() q: LineMatchQueryDto) {
    return this.matches.list(access, q);
  }

  @Get('line-matches/unmatched')
  unmatched(@CurrentAccess() access: Access, @Query() q: UnmatchedQueryDto) {
    return this.matches.unmatched(access, q);
  }

  @Post('line-matches/resolve')
  resolve(@CurrentAccess() access: Access, @Body() dto: ResolveDto) {
    return this.matches.resolve(access, dto);
  }

  @Post('line-matches/accept-suggestions')
  @HttpCode(200)
  acceptSuggestions(@CurrentAccess() access: Access, @Body() dto: AcceptSuggestionsDto) {
    return this.matches.acceptSuggestions(access, dto);
  }

  @Post('line-matches/archive-unused')
  @HttpCode(200)
  archiveUnused(@CurrentAccess() access: Access, @Body() dto: ArchiveUnusedDto) {
    return this.matches.archiveUnused(access, dto);
  }

  @Post('line-matches')
  createMatch(@CurrentAccess() access: Access, @Body() dto: SaveLineMatchDto) {
    return this.matches.create(access, dto);
  }

  @Put('line-matches/:id')
  updateMatch(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SaveLineMatchDto) {
    return this.matches.update(access, id, dto);
  }

  @Post('line-matches/:id/archive')
  archiveMatch(@CurrentAccess() access: Access, @Id() id: string) {
    return this.matches.setArchived(access, id, true);
  }

  @Post('line-matches/:id/restore')
  restoreMatch(@CurrentAccess() access: Access, @Id() id: string) {
    return this.matches.setArchived(access, id, false);
  }
}
