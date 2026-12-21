import { Body, Controller, Get, ParseUUIDPipe, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { requestLanguage } from '../i18n/language';
import { PDF_MIME } from '../pdf/pdf';
import { HrScoreQueryDto, HrScoreService, HrScoreSettingsDto, HrSelfQueryDto, hrScoreFilename, hrScorePdf, hrScoreXlsx } from './hr-score.service';

/** İK karnesi (54. aşama). */
@Controller('hr-score')
export class HrScoreController {
  constructor(private readonly service: HrScoreService) {}

  @RequirePermission('REPORT_VIEW')
  @Get()
  async report(@CurrentAccess() access: Access, @Query() q: HrScoreQueryDto, @Res({ passthrough: true }) res: Response) {
    const now = new Date();
    const r = await this.service.report(access, q, now);
    if (!q.format || q.format === 'json') return r;
    const lang = await requestLanguage();
    const body = q.format === 'pdf' ? await hrScorePdf(r, now, lang) : hrScoreXlsx(r, lang);
    const mime = q.format === 'pdf' ? PDF_MIME : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(body, { type: mime, disposition: `attachment; filename="${hrScoreFilename(r, q.format)}"`, length: body.length });
  }

  /** Kişinin kendi karnesi: işletme açmadıysa 403. */
  @Get('me')
  mine(@CurrentAccess() access: Access, @Query() q: HrSelfQueryDto) {
    return this.service.mine(access, q);
  }

  @RequirePermission('BUSINESS_VIEW')
  @Get('settings')
  settings(@CurrentAccess() access: Access, @Query('businessId', ParseUUIDPipe) businessId: string) {
    return this.service.settings(access, businessId);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Put('settings')
  update(@CurrentAccess() access: Access, @Body() dto: HrScoreSettingsDto) {
    return this.service.updateSettings(access, dto);
  }
}
