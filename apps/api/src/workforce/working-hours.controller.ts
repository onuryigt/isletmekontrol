/** 41. aşama uçları: çalışma saatleri raporu ve vardiya listesi (indirilebilir). */
import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { ShiftListQueryDto, WorkingHoursQueryDto } from './phase41.dto';
import { shiftListPdf, shiftListPdfName } from './shift-list-pdf';
import { ListFile, WorkingHoursService } from './working-hours.service';

function send(res: Response, file: ListFile) {
  res.setHeader('Cache-Control', 'no-store');
  if (typeof file.body === 'string') {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return file.body;
  }
  return new StreamableFile(file.body, { type: file.contentType, disposition: `attachment; filename="${file.filename}"`, length: file.body.length });
}

@Controller('reports/working-hours')
export class WorkingHoursController {
  constructor(
    private readonly service: WorkingHoursService,
    private readonly auditLog: AuditService,
  ) {}

  /** Altı sütunlu çalışma saatleri raporu. `format`: json (varsayılan), csv, xlsx. */
  @RequirePermission('REPORT_VIEW')
  @Get()
  async get(@CurrentAccess() access: Access, @Query() q: WorkingHoursQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.service.report(access, q);
    if (!q.format || q.format === 'json') return r;
    await this.auditLog.record(
      { accountId: access.accountId, userId: access.userId },
      { action: 'report.exported', entityType: 'REPORT', entityId: `working-hours:${q.format}`, meta: { from: r.from, to: r.to, branchId: q.branchId ?? null, roleId: q.roleId ?? null, membershipId: q.membershipId ?? null } },
    );
    return send(res, this.service.reportFile(r, q.format));
  }
}

@Controller('shift-list')
export class ShiftListController {
  constructor(
    private readonly service: WorkingHoursService,
    private readonly auditLog: AuditService,
  ) {}

  /** Haftalık / aylık vardiya listesi. Personel yalnızca kendi vardiyalarını alır. */
  @RequirePermission('SHIFT_VIEW')
  @Get()
  async get(@CurrentAccess() access: Access, @Query() q: ShiftListQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.service.shiftList(access, q);
    if (!q.format || q.format === 'json') return r;
    await this.auditLog.record(
      { accountId: access.accountId, userId: access.userId },
      { action: 'report.exported', entityType: 'REPORT', entityId: `shift-list:${q.format}`, meta: { from: r.from, to: r.to, branchId: q.branchId ?? null, roleId: q.roleId ?? null } },
    );
    if (q.format === 'pdf') {
      const body = await shiftListPdf(r, { now: new Date(), weekly: q.weekly === undefined ? undefined : q.weekly === 'true', signatures: q.signatures === 'true' });
      return send(res, { filename: shiftListPdfName(r), contentType: 'application/pdf', body });
    }
    return send(res, this.service.shiftListFile(r, q.format));
  }
}

export const WORKING_HOURS_CONTROLLERS = [WorkingHoursController, ShiftListController];
