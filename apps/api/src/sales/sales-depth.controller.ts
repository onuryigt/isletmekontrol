import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { DepthExportQueryDto, DepthQueryDto, SaveReportGroupDto, SetDayRuleDto } from './dto';
import { screenEntry, screenReport } from './report-screen';
import { SalesDepthAdminService } from './sales-depth-admin.service';
import { SalesDepthService } from './sales-depth.service';
import { requestLanguage } from '../i18n/language';

/** Derin satış raporları (38. aşama). Hepsi Satış modülündedir. */
@Controller('sales-reports')
@RequirePermission('SALES_VIEW')
export class SalesDepthController {
  constructor(
    private readonly depth: SalesDepthService,
    private readonly admin: SalesDepthAdminService,
    private readonly audit: AuditService,
  ) {}

  /** Rapor listesi: başlık, açıklama, grup ve kullandığı süzgeçler. */
  @Get()
  async catalog(@CurrentAccess() access: Access) {
    const [list, lang] = [await this.depth.catalog(access), await requestLanguage()];
    return list.map((e) => screenEntry(e, lang));
  }

  @Get('options')
  options(@CurrentAccess() access: Access, @Query() q: DepthQueryDto) {
    return this.depth.options(access, q);
  }

  @Get('day-rule')
  dayRules(@CurrentAccess() access: Access) {
    return this.admin.dayRules(access);
  }

  @Put('day-rule/:branchId')
  @RequirePermission('SALES_MANAGE')
  setDayRule(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: SetDayRuleDto) {
    return this.admin.setDayRule(access, branchId, dto);
  }

  @Get(':slug/export')
  async export(@CurrentAccess() access: Access, @Param('slug') slug: string, @Query() q: DepthExportQueryDto, @Res() res: Response) {
    const { format, ...rest } = q;
    const file = await this.depth.export(access, slug, rest, format ?? 'csv', await requestLanguage());
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: `sales-${slug}`, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.body);
  }

  @Get(':slug')
  async run(@CurrentAccess() access: Access, @Param('slug') slug: string, @Query() q: DepthQueryDto) {
    const lang = await requestLanguage();
    return screenReport(await this.depth.run(access, slug, q, lang), lang);
  }
}

/** Ürün rapor grupları: kendi ürün kümeleriniz ve muhasebe grup kodu. */
@Controller('sales-report-groups')
@RequirePermission('SALES_VIEW')
export class SalesReportGroupsController {
  constructor(private readonly admin: SalesDepthAdminService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query('archived') archived?: string) {
    return this.admin.groups(access, archived === 'true');
  }

  /** Gruba eklenebilecek ürünler (satışlarda geçenler). */
  @Get('products')
  products(@CurrentAccess() access: Access, @Query('q') q?: string) {
    return this.admin.products(access, typeof q === 'string' ? q.slice(0, 80) : undefined);
  }

  @Post()
  @RequirePermission('SALES_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: SaveReportGroupDto) {
    return this.admin.createGroup(access, dto);
  }

  @Patch(':id')
  @RequirePermission('SALES_MANAGE')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveReportGroupDto) {
    return this.admin.updateGroup(access, id, dto);
  }

  @Delete(':id')
  @RequirePermission('SALES_MANAGE')
  archive(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.archiveGroup(access, id, true);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('SALES_MANAGE')
  restore(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.archiveGroup(access, id, false);
  }
}
