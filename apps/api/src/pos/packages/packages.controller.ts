/** Önceden ödenen ürün paketi uçları (docs/sozlesme/urun-paketi.md). Kullanım adisyon komutuyladır: USE_PACKAGE. */
import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../../access/access';
import { AuditService } from '../../audit/audit.service';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { requestLanguage } from '../../i18n/language';
import { XLSX_MIME } from '../../stock/stock-products.service';
import { PosAuthService } from '../pos-auth.service';
import { ArchivePackageDto, GrantListQueryDto, PackageBusinessQueryDto, PackageReportExportQueryDto, PackageReportQueryDto, SavePackageDto, TerminalPackagesQueryDto, UpdateGrantDto } from './packages.dto';
import { packageReportXlsx } from './packages-report';
import { ItemPackagesService } from './packages.service';

const Id = () => Param('id', new ParseUUIDPipe());

@Controller('pos/packages')
export class ItemPackagesController {
  constructor(private readonly packages: ItemPackagesService, private readonly audit: AuditService) {}

  @Get()
  @RequirePermission('POS_MANAGE')
  list(@CurrentAccess() access: Access, @Query() q: PackageBusinessQueryDto) {
    return this.packages.list(access, q.businessId);
  }

  @Get('grants')
  @RequirePermission('POS_MANAGE')
  grants(@CurrentAccess() access: Access, @Query() q: GrantListQueryDto) {
    return this.packages.grants(access, q);
  }

  @Get('report')
  @RequirePermission('POS_MANAGE')
  async report(@CurrentAccess() access: Access, @Query() q: PackageReportQueryDto) {
    const { holders: _, ...report } = await this.packages.report(access, q);
    return report;
  }

  @Get('report/export')
  @RequirePermission('POS_MANAGE')
  async exportReport(@CurrentAccess() access: Access, @Query() q: PackageReportExportQueryDto, @Res() res: Response) {
    const report = await this.packages.report(access, q);
    const body = packageReportXlsx(report, await requestLanguage());
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'item-packages', meta: { businessId: q.businessId, from: q.from, to: q.to, format: 'xlsx', rows: report.holders.length } });
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="urun-paketi-raporu-${q.from}_${q.to}.xlsx"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  }

  @Patch('grants/:id')
  @RequirePermission('POS_MANAGE')
  updateGrant(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateGrantDto) {
    return this.packages.updateGrant(access, id, dto);
  }

  @Post()
  @RequirePermission('POS_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: SavePackageDto) {
    return this.packages.save(access, dto);
  }

  @Put(':id')
  @RequirePermission('POS_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SavePackageDto) {
    return this.packages.save(access, dto, id);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  archive(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ArchivePackageDto) {
    return this.packages.archive(access, id, dto.archived);
  }
}

@Controller('pos/terminal/packages')
@Public()
export class ItemPackagesTerminalController {
  constructor(private readonly auth: PosAuthService, private readonly packages: ItemPackagesService) {}

  @Get()
  async list(@Headers('authorization') a: string | undefined, @Headers('x-pos-session') s: string | undefined, @Query() q: TerminalPackagesQueryDto) {
    return this.packages.terminal(await this.auth.staff(a, s), q.ticketId);
  }
}
