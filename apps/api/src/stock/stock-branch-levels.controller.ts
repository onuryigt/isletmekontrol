import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { ApplyLevelAdviceDto, BulkAdjustDto, CriticalQueryDto, CriticalTransferDto, CriticalTransferQueryDto, MatrixQueryDto, SetBranchLevelsDto } from './stock-branch-levels.dto';
import { StockBranchLevelsService } from './stock-branch-levels.service';
import { ExportFile } from './stock-products.service';
import { requestLanguage } from '../i18n/language';

/** İkinci tur (stok2): şubeye özel kritik/azami seviye, şube × ürün matrisi, şubeler geneli kritik liste, toplu düzeltme. */
@Controller('stock')
export class StockBranchLevelsController {
  constructor(
    private readonly levels: StockBranchLevelsService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: ExportFile) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  /** Ürünün şube şube kritik/azami seviyeleri (ezme, etkin değer, şimdiki miktar). */
  @Get('products/:id/branch-levels')
  branchLevels(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.levels.branchLevels(access, id);
  }

  /** Şube ezmelerini yazar; boş alan kart değerine düşer, 0 o şubede izlemeyi kapatır. */
  @Put('products/:id/branch-levels')
  @RequirePermission('STOCK_MANAGE')
  setBranchLevels(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SetBranchLevelsDto) {
    return this.levels.setBranchLevels(access, id, dto);
  }

  @Get('levels/matrix')
  matrix(@CurrentAccess() access: Access, @Query() q: MatrixQueryDto) {
    return this.levels.matrix(access, q);
  }

  @Get('levels/matrix/export')
  async matrixExport(@CurrentAccess() access: Access, @Query() q: MatrixQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-branch-matrix', await this.levels.matrixExport(access, q, await requestLanguage()));
  }

  /** Kritik hücre için sevk seçenekleri (fazlası olan şubeler, önerilen miktar). */
  @Get('levels/matrix/transfer-options')
  criticalTransferOptions(@CurrentAccess() access: Access, @Query() q: CriticalTransferQueryDto) {
    return this.levels.criticalTransferOptions(access, q);
  }

  /** Kritik hücreden şubeler arası sevk talebi aç. */
  @Post('levels/matrix/transfer-request')
  criticalTransfer(@CurrentAccess() access: Access, @Body() dto: CriticalTransferDto) {
    return this.levels.criticalTransfer(access, dto);
  }

  @Get('levels/critical')
  critical(@CurrentAccess() access: Access, @Query() q: CriticalQueryDto) {
    return this.levels.critical(access, q);
  }

  /** Kullanıma ve malın geliş süresine göre az, çok ya da hiç yazılmamış kritik seviyeler. */
  @Get('levels/advice')
  advice(@CurrentAccess() access: Access, @Query() q: CriticalQueryDto) {
    return this.levels.advice(access, q);
  }

  /** Seçilen önerileri şubeye (tek şubeli işletmede ürün kartına) yazar. */
  @Put('levels/advice')
  @RequirePermission('STOCK_MANAGE')
  applyAdvice(@CurrentAccess() access: Access, @Body() dto: ApplyLevelAdviceDto) {
    return this.levels.applyAdvice(access, dto);
  }

  @Get('levels/critical/export')
  async criticalExport(@CurrentAccess() access: Access, @Query() q: CriticalQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-critical-branches', await this.levels.criticalExport(access, q, await requestLanguage()));
  }

  /** Toplu düzeltme: değişen satırlar tek gerekçeyle, ortak kaynak kimliğiyle tek seferde yazılır. */
  @Post('levels/bulk-adjust')
  @HttpCode(200)
  @RequirePermission('STOCK_ADJUST')
  bulkAdjust(@CurrentAccess() access: Access, @Body() dto: BulkAdjustDto) {
    return this.levels.bulkAdjust(access, dto);
  }
}
