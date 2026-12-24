import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess } from '../common/decorators';
import { ExportFile } from '../stock/stock-products.service';
import {
  AssetFromInvoiceDto,
  AssetQueryDto,
  AssigneeQueryDto,
  AssignAssetDto,
  ClosePeriodDto,
  CreateAssetDto,
  DisposeAssetDto,
  ExportBatchQueryDto,
  InvoiceLineQueryDto,
  JournalQueryDto,
  PeriodQueryDto,
  ReopenPeriodDto,
  ReturnAssetDto,
  SaveMapsDto,
  UnmarkExportsDto,
  UpdateAssetDto,
} from './accounting.dto';
import { AccountingService } from './accounting.service';
import { FixedAssetsService } from './fixed-assets.service';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Muhasebe kapanışı: ay sonu maliyet kapanışı, hesap planı eşlemesi, aktarım ve demirbaşlar (izin denetimi serviste). */
@Controller('accounting')
export class AccountingController {
  constructor(
    private readonly accounting: AccountingService,
    private readonly assets: FixedAssetsService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: ExportFile) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  @Get('periods')
  periods(@CurrentAccess() access: Access, @Query() q: PeriodQueryDto) {
    return this.accounting.periods(access, q);
  }

  @Get('periods/preview')
  preview(@CurrentAccess() access: Access, @Query() q: PeriodQueryDto) {
    return this.accounting.preview(access, q);
  }

  @Post('periods/close')
  close(@CurrentAccess() access: Access, @Body() dto: ClosePeriodDto) {
    return this.accounting.close(access, dto);
  }

  @Get('periods/:id')
  period(@CurrentAccess() access: Access, @Id() id: string) {
    return this.accounting.detail(access, id);
  }

  @Get('periods/:id/export')
  async periodExport(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    await this.send(access, res, 'accounting-period', await this.accounting.periodExport(access, id));
  }

  @Post('periods/:id/reopen')
  reopen(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReopenPeriodDto) {
    return this.accounting.reopen(access, id, dto);
  }

  @Get('maps')
  maps(@CurrentAccess() access: Access, @Query() q: PeriodQueryDto) {
    return this.accounting.maps(access, q);
  }

  @Put('maps')
  saveMaps(@CurrentAccess() access: Access, @Body() dto: SaveMapsDto) {
    return this.accounting.saveMaps(access, dto);
  }

  @Get('journal')
  journal(@CurrentAccess() access: Access, @Query() q: JournalQueryDto) {
    return this.accounting.journal(access, q);
  }

  @Get('journal/export')
  async journalExport(@CurrentAccess() access: Access, @Query() q: JournalQueryDto, @Res() res: Response) {
    await this.send(access, res, 'accounting-journal', await this.accounting.journalExport(access, q));
  }

  /** Alınan muhasebe dosyaları (belge işaretlerinden). */
  @Get('journal/batches')
  batches(@CurrentAccess() access: Access, @Query() q: ExportBatchQueryDto) {
    return this.accounting.exportBatches(access, q.businessId);
  }

  /** Belgenin muhasebeye geçti işaretini kaldırır (yanlış alınan dosya, muhasebede silinen belge). */
  @Post('journal/unmark')
  @HttpCode(200)
  unmark(@CurrentAccess() access: Access, @Body() dto: UnmarkExportsDto) {
    return this.accounting.unmark(access, dto);
  }

  @Get('fixed-assets')
  assetList(@CurrentAccess() access: Access, @Query() q: AssetQueryDto) {
    return this.assets.list(access, q);
  }

  @Get('fixed-assets/export')
  async assetExport(@CurrentAccess() access: Access, @Query() q: AssetQueryDto, @Res() res: Response) {
    await this.send(access, res, 'fixed-assets', await this.assets.export(access, q, await requestLanguage()));
  }

  @Get('fixed-assets/invoice-lines')
  invoiceLines(@CurrentAccess() access: Access, @Query() q: InvoiceLineQueryDto) {
    return this.assets.invoiceLines(access, q);
  }

  @Post('fixed-assets')
  createAsset(@CurrentAccess() access: Access, @Body() dto: CreateAssetDto) {
    return this.assets.create(access, dto);
  }

  @Post('fixed-assets/from-invoice')
  fromInvoice(@CurrentAccess() access: Access, @Body() dto: AssetFromInvoiceDto) {
    return this.assets.fromInvoice(access, dto);
  }

  /** Zimmet kişi seçicisi (k-cihaz). */
  @Get('fixed-assets/assignees')
  assignees(@CurrentAccess() access: Access, @Query() q: AssigneeQueryDto) {
    return this.assets.assignees(access, q.branchId);
  }

  @Get('fixed-assets/:id')
  asset(@CurrentAccess() access: Access, @Id() id: string) {
    return this.assets.detail(access, id);
  }

  @Patch('fixed-assets/:id')
  updateAsset(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateAssetDto) {
    return this.assets.update(access, id, dto);
  }

  @Post('fixed-assets/:id/assign')
  assign(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: AssignAssetDto) {
    return this.assets.assign(access, id, dto);
  }

  @Post('fixed-assets/:id/return')
  returnAsset(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReturnAssetDto) {
    return this.assets.returnAsset(access, id, dto);
  }

  @Post('fixed-assets/:id/dispose')
  dispose(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DisposeAssetDto) {
    return this.assets.dispose(access, id, dto);
  }
}
