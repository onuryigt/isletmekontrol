import { Controller, Get, Query, Res } from '@nestjs/common';
import { requestLanguage } from '../i18n/language';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { LaborReportQueryDto, WeakHoursQueryDto } from './dto';
import { LaborReportService } from './labor-report.service';
import { WeakHoursService } from './weak-hours.service';

/** Haftalık/aylık personel maliyeti raporu (ücret verisi içerir: PAYROLL_VIEW). */
@Controller('reports/labor-cost')
@RequirePermission('PAYROLL_VIEW')
export class LaborReportController {
  constructor(
    private readonly report: LaborReportService,
    private readonly audit: AuditService,
    private readonly weak: WeakHoursService,
  ) {}

  /** Satıştan kalanın personel maliyetini karşılamadığı gün ve saatler. */
  @Get('weak-hours')
  weakHours(@CurrentAccess() access: Access, @Query() q: WeakHoursQueryDto) {
    return this.weak.find(access, q.branchId);
  }

  @Get()
  async get(@CurrentAccess() access: Access, @Query() q: LaborReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.report.report(access, q);
    if (q.format !== 'csv') return r;
    const by = q.by ?? 'branch';
    const out = this.report.csv(r, by, await requestLanguage());
    await this.audit.record(
      { accountId: access.accountId, userId: access.userId },
      {
        action: 'report.exported',
        entityType: 'REPORT',
        entityId: 'labor-cost',
        meta: { from: r.from, to: r.to, groupBy: r.groupBy, by, businessId: q.businessId ?? null, branchId: q.branchId ?? null, membershipId: q.membershipId ?? null },
      },
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return out.csv;
  }
}
