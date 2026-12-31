import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { RevenueWhyQueryDto, CreateKeyDto, CreateSourceDto, FileRowsDto, SalesExportQueryDto, SalesListExportQueryDto, SalesListQueryDto, SalesProductQueryDto, SalesQueryDto, SalesSummaryQueryDto, UpdateSourceDto } from './dto';
import { FIELD_LABEL, MAPPING_FIELDS } from './mapping';
import { RevenueWhyService } from './revenue-why.service';
import { SalesReportsService } from './sales-reports.service';
import { SalesSourcesService } from './sources.service';
import { requestLanguage } from '../i18n/language';
import { labelText } from '../i18n/label-text';

/** Satış kaynakları, kasa anahtarları ve dosya içe aktarma. */
@Controller('sales-sources')
@RequirePermission('SALES_MANAGE')
export class SalesSourcesController {
  constructor(private readonly sources: SalesSourcesService) {}

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.sources.list(access);
  }

  /** Eşlenebilecek alanlar (arayüz bunları gösterir). */
  @Get('fields')
  fields() {
    return MAPPING_FIELDS.map((key) => ({ key, label: labelText(FIELD_LABEL[key]) }));
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateSourceDto) {
    return this.sources.create(access, dto);
  }

  @Patch(':id')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSourceDto) {
    return this.sources.update(access, id, dto);
  }

  @Delete(':id')
  archive(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.sources.archive(access, id);
  }

  @Post(':id/keys')
  createKey(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateKeyDto) {
    return this.sources.createKey(access, id, dto);
  }

  @Delete(':id/keys/:keyId')
  revokeKey(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Param('keyId', ParseUUIDPipe) keyId: string) {
    return this.sources.revokeKey(access, id, keyId);
  }

  @Post(':id/preview')
  @HttpCode(200)
  preview(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FileRowsDto) {
    return this.sources.preview(access, id, dto);
  }

  @Post(':id/imports')
  import(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FileRowsDto) {
    return this.sources.import(access, id, dto);
  }

  @Get(':id/imports')
  imports(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.sources.imports(access, id);
  }

  @Post('imports/:importId/undo')
  @HttpCode(200)
  undo(@CurrentAccess() access: Access, @Param('importId', ParseUUIDPipe) importId: string) {
    return this.sources.undoImport(access, importId);
  }
}

/** Satış raporları. */
@Controller('sales')
@RequirePermission('SALES_VIEW')
export class SalesController {
  constructor(
    private readonly why: RevenueWhyService,
    private readonly reports: SalesReportsService,
    private readonly audit: AuditService,
  ) {}

  @Get('summary')
  summary(@CurrentAccess() access: Access, @Query() q: SalesSummaryQueryDto) {
    return q.byCurrency ? this.reports.summaryByCurrency(access, q) : this.reports.summary(access, q);
  }

  /** Ciro neden değişti: iki dönemin farkı, nedenlerine ayrılmış. */
  @Get('why')
  whyRevenue(@CurrentAccess() access: Access, @Query() q: RevenueWhyQueryDto) {
    return this.why.why(access, q);
  }

  /** Yoğunluk (gün × saat), garson, KDV ve indirim kırılımları. */
  @Get('breakdown')
  breakdown(@CurrentAccess() access: Access, @Query() q: SalesQueryDto) {
    return this.reports.breakdown(access, q);
  }

  /** Tek ürünün satış ayrıntısı. */
  @Get('product')
  product(@CurrentAccess() access: Access, @Query() q: SalesProductQueryDto) {
    return this.reports.product(access, q);
  }

  @Get('export')
  async export(@CurrentAccess() access: Access, @Query() q: SalesExportQueryDto, @Res({ passthrough: true }) res: Response) {
    const out = await this.reports.exportCsv(access, q, undefined, await requestLanguage());
    await this.audit.record(
      { accountId: access.accountId, userId: access.userId },
      { action: 'report.exported', entityType: 'REPORT', entityId: `sales-${q.table}`, meta: { from: q.from ?? null, to: q.to ?? null, businessId: q.businessId ?? null, branchId: q.branchId ?? null } },
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return out.csv;
  }

  /** Fiş listesi Excel / CSV (57. aşama): listedeki süzgeç ve sıralamayla. */
  @Get('receipts/export')
  async listExport(@CurrentAccess() access: Access, @Query() q: SalesListExportQueryDto, @Res() res: Response) {
    const { format, ...rest } = q;
    const file = await this.reports.listExport(access, rest, format ?? 'csv', undefined, await requestLanguage());
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'sales-receipts', meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    if (file.truncated) res.setHeader('X-Truncated', 'true');
    res.send(file.body);
  }

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: SalesListQueryDto) {
    return this.reports.list(access, q);
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.detail(access, id);
  }
}
