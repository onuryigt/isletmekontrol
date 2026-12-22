import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { CreateReportFileDto, ReportFileListQueryDto, SaveReportSubscriptionDto, ToggleReportSubscriptionDto } from './report-delivery.dto';
import { ReportFilesService } from './report-files.service';
import { ReportSubscriptionsService } from './report-subscriptions.service';

/**
 * Arka planda hazırlanan rapor dosyaları. Dosyalar satış raporlarından
 * üretildiği için anında indirmeyle aynı izin (satışları görme) istenir.
 */
@Controller('report-files')
@RequirePermission('SALES_VIEW')
export class ReportFilesController {
  constructor(private readonly files: ReportFilesService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: ReportFileListQueryDto) {
    return this.files.list(access, q);
  }

  /** Kişinin dosya hazırlatabileceği raporlar (tür süzgeci için). */
  @Get('catalog')
  catalog(@CurrentAccess() access: Access) {
    return this.files.catalog(access);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateReportFileDto) {
    return this.files.create(access, dto);
  }

  @Get(':id')
  get(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.files.get(access, id);
  }

  @Get(':id/download')
  async download(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const file = await this.files.download(access, id);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/[^\w.-]/g, '_')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.files.remove(access, id);
  }
}

/**
 * E-postayla rapor aboneliği. Görmek ve kurmak için satışları görme izni
 * yeter; kişi yalnız kendi aboneliğini yönetir. Hesap sahibi ve satış
 * yöneticisi hepsini görür; hesap dışı adres yalnız onların aboneliğine
 * eklenebilir.
 */
@Controller('report-subscriptions')
@RequirePermission('SALES_VIEW')
export class ReportSubscriptionsController {
  constructor(private readonly subs: ReportSubscriptionsService) {}

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.subs.list(access);
  }

  @Get('catalog')
  catalog() {
    return this.subs.catalog();
  }

  @Get('recipients')
  recipients(@CurrentAccess() access: Access) {
    return this.subs.recipientOptions(access);
  }

  /** Kaydedilmemiş taslağın e-posta gövdesi; gönderilmez. */
  @Post('preview')
  @HttpCode(200)
  previewDraft(@CurrentAccess() access: Access, @Body() dto: SaveReportSubscriptionDto) {
    return this.subs.previewDraft(access, dto);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: SaveReportSubscriptionDto) {
    return this.subs.create(access, dto);
  }

  @Put(':id')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveReportSubscriptionDto) {
    return this.subs.update(access, id, dto);
  }

  @Patch(':id/active')
  toggle(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ToggleReportSubscriptionDto) {
    return this.subs.toggle(access, id, dto.active);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.subs.remove(access, id);
  }

  @Get(':id/preview')
  preview(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.subs.preview(access, id);
  }

  @Post(':id/test')
  @HttpCode(200)
  sendTest(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.subs.sendTest(access, id);
  }

  @Get(':id/deliveries')
  deliveries(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.subs.deliveries(access, id);
  }
}
