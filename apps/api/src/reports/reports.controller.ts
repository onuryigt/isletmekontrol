import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import type { Lang } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { CsvResult, ReportsService } from './reports.service';
import { PunctualityQueryDto, ReportQueryDto, TaskReportQueryDto } from './reports.dto';

@Controller('reports')
@RequirePermission('REPORT_VIEW')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, report: string, q: ReportQueryDto, csv: (lang: Lang) => CsvResult) {
    const out = csv(await requestLanguage());
    await this.audit.record(
      { accountId: access.accountId, userId: access.userId },
      { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: { from: q.from ?? null, to: q.to ?? null, businessId: q.businessId ?? null, branchId: q.branchId ?? null, membershipId: q.membershipId ?? null } },
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return out.csv;
  }

  @Get('attendance')
  async attendance(@CurrentAccess() access: Access, @Query() q: ReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.reports.attendance(access, q);
    return q.format === 'csv' ? this.send(access, res, 'attendance', q, (lang) => this.reports.attendanceCsv(r, lang)) : r;
  }

  @Get('punctuality')
  async punctuality(@CurrentAccess() access: Access, @Query() q: PunctualityQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.reports.punctuality(access, q);
    return q.format === 'csv' ? this.send(access, res, 'punctuality', q, (lang) => this.reports.punctualityCsv(r, lang)) : r;
  }

  @Get('leaves')
  async leaves(@CurrentAccess() access: Access, @Query() q: ReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.reports.leaves(access, q);
    return q.format === 'csv' ? this.send(access, res, 'leaves', q, (lang) => this.reports.leavesCsv(r, lang)) : r;
  }

  @Get('tasks')
  async tasks(@CurrentAccess() access: Access, @Query() q: TaskReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.reports.tasks(access, q);
    return q.format === 'csv' ? this.send(access, res, 'tasks', q, (lang) => this.reports.tasksCsv(r, q.groupBy ?? 'assignee', lang)) : r;
  }
}
