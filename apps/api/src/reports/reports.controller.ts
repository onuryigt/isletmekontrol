import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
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

  private async send(access: Access, res: Response, report: string, q: ReportQueryDto, csv: () => CsvResult) {
    const out = csv();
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
    return q.format === 'csv' ? this.send(access, res, 'attendance', q, () => this.reports.attendanceCsv(r)) : r;
  }

  @Get('punctuality')
  async punctuality(@CurrentAccess() access: Access, @Query() q: PunctualityQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.reports.punctuality(access, q);
    return q.format === 'csv' ? this.send(access, res, 'punctuality', q, () => this.reports.punctualityCsv(r)) : r;
  }

  @Get('leaves')
  async leaves(@CurrentAccess() access: Access, @Query() q: ReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.reports.leaves(access, q);
    return q.format === 'csv' ? this.send(access, res, 'leaves', q, () => this.reports.leavesCsv(r)) : r;
  }

  @Get('tasks')
  async tasks(@CurrentAccess() access: Access, @Query() q: TaskReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.reports.tasks(access, q);
    return q.format === 'csv' ? this.send(access, res, 'tasks', q, () => this.reports.tasksCsv(r, q.groupBy ?? 'assignee')) : r;
  }
}
