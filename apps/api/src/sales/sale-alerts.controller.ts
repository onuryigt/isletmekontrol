import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { OddReceiptsQueryDto, ReviewSaleDto, SaleAlertsExportQueryDto, SaleAlertsQueryDto, SaleAlertsSummaryQueryDto, SetSaleAlertSettingsDto, StaffDeviationQueryDto } from './dto';
import { SaleAlertsService } from './sale-alerts.service';
import { requestLanguage } from '../i18n/language';

/** Şüpheli işlemler, indirim raporu, şube kuralları ve fiş incelemesi (37. aşama). Kapsam serviste denetlenir. */
@Controller('sales-alerts')
export class SaleAlertsController {
  constructor(
    private readonly alerts: SaleAlertsService,
    private readonly audit: AuditService,
  ) {}

  @RequirePermission('SALES_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: SaleAlertsQueryDto) {
    return this.alerts.list(access, q);
  }

  @RequirePermission('SALES_VIEW')
  @Get('summary')
  summary(@CurrentAccess() access: Access, @Query() q: SaleAlertsSummaryQueryDto) {
    return this.alerts.summary(access, q);
  }

  @RequirePermission('SALES_VIEW')
  @Get('discounts')
  discounts(@CurrentAccess() access: Access, @Query() q: SaleAlertsSummaryQueryDto) {
    return this.alerts.discounts(access, q);
  }

  /** Personelin oranlarını kendi ve şube geçmişiyle karşılaştırır; az veride puan yerine neden döner. */
  @RequirePermission('SALES_VIEW')
  @Get('deviations')
  async deviations(@CurrentAccess() access: Access, @Query() q: StaffDeviationQueryDto) {
    return this.alerts.deviations(access, q, undefined, await requestLanguage());
  }

  /** Her fişe sıra dışılık puanı; en az `minScore` alanlar, puanı yüksek olan önce, nedenleriyle. */
  @RequirePermission('SALES_VIEW')
  @Get('oddities')
  async oddities(@CurrentAccess() access: Access, @Query() q: OddReceiptsQueryDto) {
    return this.alerts.oddities(access, q, undefined, await requestLanguage());
  }

  @RequirePermission('SALES_VIEW')
  @Get('export')
  async export(@CurrentAccess() access: Access, @Query() q: SaleAlertsExportQueryDto, @Res({ passthrough: true }) res: Response) {
    const out = await this.alerts.exportCsv(access, q, undefined, await requestLanguage());
    await this.audit.record(
      { accountId: access.accountId, userId: access.userId },
      { action: 'report.exported', entityType: 'REPORT', entityId: `sales-alerts-${q.table}`, meta: { from: q.from ?? null, to: q.to ?? null, businessId: q.businessId ?? null, branchId: q.branchId ?? null } },
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return out.csv;
  }

  @RequirePermission('SALES_VIEW')
  @Get('settings')
  settings(@CurrentAccess() access: Access) {
    return this.alerts.settings(access);
  }

  @RequirePermission('SALES_MANAGE')
  @Get('settings/:branchId/recipients')
  recipients(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string) {
    return this.alerts.recipients(access, branchId);
  }

  @RequirePermission('SALES_MANAGE')
  @Put('settings/:branchId')
  setSettings(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: SetSaleAlertSettingsDto) {
    return this.alerts.setSettings(access, branchId, dto);
  }

  @RequirePermission('SALES_MANAGE')
  @Delete('settings/:branchId')
  resetSettings(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string) {
    return this.alerts.resetSettings(access, branchId);
  }

  @RequirePermission('SALES_VIEW')
  @Put(':saleId/review')
  review(@CurrentAccess() access: Access, @Param('saleId', ParseUUIDPipe) saleId: string, @Body() dto: ReviewSaleDto) {
    return this.alerts.review(access, saleId, dto);
  }

  @RequirePermission('SALES_VIEW')
  @Delete(':saleId/review')
  clearReview(@CurrentAccess() access: Access, @Param('saleId', ParseUUIDPipe) saleId: string) {
    return this.alerts.clearReview(access, saleId);
  }
}
