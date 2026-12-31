import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess } from '../common/decorators';
import { TaskPhotoUploadInterceptor } from '../workforce/task-photo-upload.interceptor';
import { ExportFile } from './stock-products.service';
import { StockRequestRulesService } from './stock-request-rules.service';
import { StockRequestsService } from './stock-requests.service';
import {
  ApproveRequestDto,
  CreateRequestDto,
  DifferenceDecisionDto,
  DifferenceQueryDto, RepeatQueryDto,
  DispatchTransferDto,
  PendingDemandQueryDto,
  RequestBodyDto,
  RequestCatalogQueryDto,
  RequestIdsDto,
  RequestNoteDto,
  RequestQueryDto,
  RequestRuleDto,
  RequestShareQueryDto,
  RequestSourcesQueryDto,
  ShipmentPlanDto,
  ShipRequestsDto,
  TransferPhotoQueryDto,
} from './stock-shipping.dto';
import { StockShippingService } from './stock-shipping.service';
import { StockTransfersService } from './stock-transfers.service';
import { seesTransferCost } from './cost-access';
import { differenceNotePdf } from './stock-difference-note';
import { StockDifferenceInvoiceService } from './stock-difference-invoice.service';
import type { UploadedPhoto } from './stock-wastes.service';
import { ReasonDto } from './stock2.dto';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/**
 * Kardo üstünlük turu (sevkiyat): şubeden ürün talebi, transfer teslim
 * farkının fotoğrafı ve fark raporu. Yetki denetimi serviste yapılır (birkaç
 * izinden biri yeter; şube kapsamı ayrıca denetlenir).
 */
@Controller('stock')
export class StockShippingController {
  constructor(
    private readonly requests: StockRequestsService,
    private readonly rules: StockRequestRulesService,
    private readonly shipping: StockShippingService,
    private readonly audit: AuditService,
    private readonly transfers: StockTransfersService,
    private readonly differenceInvoices: StockDifferenceInvoiceService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: ExportFile) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  // --- Sevkiyat aşamaları ---

  /** Hazırlanan sevkiyatı gönderir: stok bu anda düşer, talep edene bildirilir. */
  @Post('transfers/:id/dispatch')
  @HttpCode(200)
  dispatchTransfer(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DispatchTransferDto) {
    return this.requests.dispatch(access, id, dto);
  }

  @Patch('transfers/:id/plan')
  planTransfer(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ShipmentPlanDto) {
    return this.transfers.plan(access, id, dto);
  }

  /** Teslim farkında gönderenin kararı. */
  @Post('transfers/:id/difference-decision')
  @HttpCode(200)
  decideDifference(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DifferenceDecisionDto) {
    return this.transfers.decideDifference(access, id, dto);
  }

  // --- Transfer teslim farkı ---

  @Get('transfer-differences')
  differences(@CurrentAccess() access: Access, @Query() q: DifferenceQueryDto) {
    return this.shipping.differences(access, q);
  }

  /** Aynı ürünün aynı yönde tekrar tekrar eksik ya da hasarlı gelmesi. */
  @Get('transfer-differences/repeats')
  repeatedDifferences(@CurrentAccess() access: Access, @Query() q: RepeatQueryDto) {
    return this.shipping.repeats(access, q);
  }

  @Get('transfer-differences/export')
  async exportDifferences(@CurrentAccess() access: Access, @Query() q: DifferenceQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-transfer-differences', await this.shipping.exportDifferences(access, q, await requestLanguage()));
  }

  /** Teslim farkı iade tutanağı (PDF): eksik ve hasarlı satırlar, gönderene iade için. */
  @Get('transfers/:id/difference-note')
  async differenceNote(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    const t = await this.transfers.fullDetail(access, id);
    const file = await differenceNotePdf({ ...t, transferDate: String(t.transferDate).slice(0, 10) }, { showValue: seesTransferCost(access, t), timeZone: 'Europe/Istanbul' });
    await this.send(access, res, 'stock-transfer-difference-note', file);
  }

  /** Faturalı transferde teslim farkından iki taraflı taslak iade faturası (onay kullanıcıda); tutanak PDF'i taslağa eklenir. */
  @Post('transfers/:id/difference-invoice')
  differenceInvoice(@CurrentAccess() access: Access, @Id() id: string) {
    return this.differenceInvoices.createDraft(access, id);
  }

  /** Fark fotoğrafı (`multipart/form-data`, alan adı `photo`; isteğe bağlı `?lineId=`). */
  @Post('transfers/:id/photos')
  @UseInterceptors(TaskPhotoUploadInterceptor)
  addTransferPhoto(@CurrentAccess() access: Access, @Id() id: string, @Query() q: TransferPhotoQueryDto, @UploadedFile() file: UploadedPhoto | undefined) {
    return this.shipping.addPhoto(access, id, q.lineId, file);
  }

  @Get('transfers/:id/photos/:photoId')
  async transferPhoto(@CurrentAccess() access: Access, @Id() id: string, @Id('photoId') photoId: string, @Res() res: Response) {
    const file = await this.shipping.photo(access, id, photoId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.end(file.data);
  }

  @Delete('transfers/:id/photos/:photoId')
  @HttpCode(204)
  async removeTransferPhoto(@CurrentAccess() access: Access, @Id() id: string, @Id('photoId') photoId: string) {
    await this.shipping.removePhoto(access, id, photoId);
  }

  // --- Ürün talepleri ---

  @Get('product-requests')
  requestList(@CurrentAccess() access: Access, @Query() q: RequestQueryDto) {
    return this.requests.list(access, q);
  }

  @Get('product-requests/export')
  async requestExport(@CurrentAccess() access: Access, @Query() q: RequestQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-product-requests', await this.requests.export(access, q, await requestLanguage()));
  }

  @Get('product-requests/pending-demands')
  pendingDemands(@CurrentAccess() access: Access, @Query() q: PendingDemandQueryDto) {
    return this.requests.pendingDemands(access, q);
  }

  @Get('product-requests/pending-demands/export')
  async pendingDemandsExport(@CurrentAccess() access: Access, @Query() q: PendingDemandQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-pending-demands', await this.requests.exportDemands(access, q, await requestLanguage()));
  }

  @Get('product-requests/share')
  shareRequests(@CurrentAccess() access: Access, @Query() q: RequestShareQueryDto) {
    return this.requests.share(access, q);
  }

  @Get('product-requests/sources')
  requestSources(@CurrentAccess() access: Access, @Query() q: RequestSourcesQueryDto) {
    return this.requests.sources(access, q);
  }

  @Get('product-requests/catalog')
  requestCatalog(@CurrentAccess() access: Access, @Query() q: RequestCatalogQueryDto) {
    return this.requests.catalog(access, q);
  }

  @Post('product-requests')
  createRequest(@CurrentAccess() access: Access, @Body() dto: CreateRequestDto) {
    return this.requests.create(access, dto);
  }

  /** Talebi yazmadan sipariş kurallarına göre denetler. */
  @Post('product-requests/check')
  @HttpCode(200)
  checkRequest(@CurrentAccess() access: Access, @Body() dto: CreateRequestDto) {
    return this.requests.check(access, dto);
  }

  @Get('product-requests/rules')
  requestRules(@CurrentAccess() access: Access) {
    return this.rules.list(access);
  }

  @Put('product-requests/rules')
  saveRequestRule(@CurrentAccess() access: Access, @Body() dto: RequestRuleDto) {
    return this.rules.save(access, dto);
  }

  @Delete('product-requests/rules/:id')
  @HttpCode(204)
  async removeRequestRule(@CurrentAccess() access: Access, @Id() id: string) {
    await this.rules.remove(access, id);
  }

  @Post('product-requests/archive')
  @HttpCode(200)
  archiveRequests(@CurrentAccess() access: Access, @Body() dto: RequestIdsDto) {
    return this.requests.archive(access, dto, true);
  }

  @Post('product-requests/unarchive')
  @HttpCode(200)
  unarchiveRequests(@CurrentAccess() access: Access, @Body() dto: RequestIdsDto) {
    return this.requests.archive(access, dto, false);
  }

  @Post('product-requests/merge')
  @HttpCode(200)
  mergeRequests(@CurrentAccess() access: Access, @Body() dto: RequestIdsDto) {
    return this.requests.merge(access, dto);
  }

  @Post('product-requests/ship')
  @HttpCode(200)
  shipRequests(@CurrentAccess() access: Access, @Body() dto: ShipRequestsDto) {
    return this.requests.ship(access, dto);
  }

  @Get('product-requests/:id')
  request(@CurrentAccess() access: Access, @Id() id: string) {
    return this.requests.detail(access, id);
  }

  @Put('product-requests/:id')
  updateRequest(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RequestBodyDto) {
    return this.requests.update(access, id, dto);
  }

  @Post('product-requests/:id/approve')
  @HttpCode(200)
  approveRequest(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ApproveRequestDto) {
    return this.requests.approve(access, id, dto);
  }

  @Post('product-requests/:id/reject')
  @HttpCode(200)
  rejectRequest(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.requests.reject(access, id, dto);
  }

  @Post('product-requests/:id/revert')
  @HttpCode(200)
  revertRequest(@CurrentAccess() access: Access, @Id() id: string) {
    return this.requests.revert(access, id);
  }

  @Post('product-requests/:id/cancel')
  @HttpCode(200)
  cancelRequest(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RequestNoteDto) {
    return this.requests.cancel(access, id, dto);
  }
}
