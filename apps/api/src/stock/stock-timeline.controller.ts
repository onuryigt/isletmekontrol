import { Controller, Get, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess } from '../common/decorators';
import { BreakdownQueryDto, TimelineQueryDto } from './stock-timeline.dto';
import { StockTimelineService } from './stock-timeline.service';
import { requestLanguage } from '../i18n/language';

/**
 * İkinci tur (stok2): ürün ayrıntısında zamana göre giriş / tüketim / zayi
 * grafiği. STOCK_VIEW serviste denetlenir (modül kapalıysa MODULE_DISABLED).
 */
@Controller('stock')
export class StockTimelineController {
  constructor(
    private readonly timelines: StockTimelineService,
    private readonly audit: AuditService,
  ) {}

  @Get('products/:id/timeline')
  timeline(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string, @Query() q: TimelineQueryDto) {
    return this.timelines.timeline(access, id, q);
  }

  /** Malzemenin satış tüketiminin ürünlere dağılımı. */
  @Get('products/:id/consumption-breakdown')
  breakdown(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string, @Query() q: BreakdownQueryDto) {
    return this.timelines.breakdown(access, id, q);
  }

  /** Malzemenin gerçek kullanımı önceki eşit döneme göre neden değişti. */
  @Get('products/:id/usage-why')
  usageWhy(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string, @Query() q: BreakdownQueryDto) {
    return this.timelines.usageWhy(access, id, q);
  }

  @Get('products/:id/timeline/export')
  async export(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string, @Query() q: TimelineQueryDto, @Res() res: Response) {
    const file = await this.timelines.export(access, id, q, await requestLanguage());
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'stock-product-timeline', meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }
}
