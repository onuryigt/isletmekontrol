import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { requestLanguage } from '../i18n/language';
import { AuditTrailExportDto, AuditTrailQueryDto, AuditTrailService } from './audit-trail.service';

/**
 * İşlem geçmişi (54. aşama). Eski `GET /account/audit-logs` (yalnız sahip)
 * geriye uyum için yerinde kalır; bu uçlar AUDIT_VIEW iznine açıktır.
 */
@Controller('audit-trail')
export class AuditTrailController {
  constructor(private readonly service: AuditTrailService) {}

  @RequirePermission('AUDIT_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: AuditTrailQueryDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('AUDIT_VIEW')
  @Get('facets')
  facets(@CurrentAccess() access: Access) {
    return this.service.facets(access);
  }

  @RequirePermission('AUDIT_VIEW')
  @Get('export')
  async export(@CurrentAccess() access: Access, @Query() q: AuditTrailExportDto, @Res({ passthrough: true }) res: Response) {
    const file = await this.service.export(access, q, new Date(), await requestLanguage());
    res.setHeader('Cache-Control', 'no-store');
    if (file.truncated) res.setHeader('X-Truncated', 'true');
    if (typeof file.body === 'string') {
      res.setHeader('Content-Type', file.mime);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      return file.body;
    }
    return new StreamableFile(file.body, { type: file.mime, disposition: `attachment; filename="${file.filename}"`, length: file.body.length });
  }
}
