import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import {
  AddHolidayDto,
  AddTurkeyHolidaysDto,
  SetRestDayDto,
  TimesheetQueryDto,
  TimesheetSettingsQueryDto,
  UpdateTimesheetSettingsDto,
} from './timesheet.dto';
import { TimesheetService } from './timesheet.service';

@Controller('timesheet')
export class TimesheetController {
  constructor(
    private readonly timesheets: TimesheetService,
    private readonly auditLog: AuditService,
  ) {}

  /** Puantaj. `format`: json (varsayılan), csv (bordro özeti), csv-grid (gün gün tablo), xlsx (ikisi ve bilgi sayfası), pdf (puantaj cetveli). */
  @Get()
  @RequirePermission('REPORT_VIEW')
  async get(@CurrentAccess() access: Access, @Query() q: TimesheetQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.timesheets.timesheet(access, q);
    if (!q.format || q.format === 'json') return r;
    const file = await this.timesheets.exportFile(r, q.format);
    await this.auditLog.record(
      { accountId: access.accountId, userId: access.userId },
      {
        action: 'report.exported',
        entityType: 'REPORT',
        entityId: `timesheet:${q.format}`,
        meta: { from: r.from, to: r.to, businessId: r.business.id, branchId: q.branchId ?? null, membershipId: q.membershipId ?? null },
      },
    );
    res.setHeader('Cache-Control', 'no-store');
    if (typeof file.body === 'string') {
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      return file.body;
    }
    return new StreamableFile(file.body, { type: file.contentType, disposition: `attachment; filename="${file.filename}"`, length: file.body.length });
  }

  @Get('settings')
  @RequirePermission('REPORT_VIEW')
  settings(@CurrentAccess() access: Access, @Query() q: TimesheetSettingsQueryDto) {
    return this.timesheets.getSettings(access, q);
  }

  @Put('settings')
  @RequirePermission('BUSINESS_UPDATE')
  updateSettings(@CurrentAccess() access: Access, @Body() dto: UpdateTimesheetSettingsDto) {
    return this.timesheets.updateSettings(access, dto);
  }

  @Post('holidays')
  @RequirePermission('BUSINESS_UPDATE')
  addHolidays(@CurrentAccess() access: Access, @Body() dto: AddHolidayDto) {
    return this.timesheets.addHolidays(access, dto);
  }

  /** Türkiye'nin tarihi sabit resmi tatillerini verilen yıl için ekler. */
  @Post('holidays/turkey')
  @RequirePermission('BUSINESS_UPDATE')
  addTurkey(@CurrentAccess() access: Access, @Body() dto: AddTurkeyHolidaysDto) {
    return this.timesheets.addTurkeyHolidays(access, dto);
  }

  @Delete('holidays/:id')
  @HttpCode(204)
  @RequirePermission('BUSINESS_UPDATE')
  async removeHoliday(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.timesheets.removeHoliday(access, id);
  }

  @Put('rest-days')
  @RequirePermission('ATTENDANCE_MANAGE')
  setRestDay(@CurrentAccess() access: Access, @Body() dto: SetRestDayDto) {
    return this.timesheets.setRestDay(access, dto);
  }
}
