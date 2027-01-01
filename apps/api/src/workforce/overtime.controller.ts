/** 41. aşama uçları: fazla mesai ve giriş-çıkış düzeltme talepleri. */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { AttendanceCorrectionsService } from './attendance-corrections.service';
import { OvertimeService } from './overtime.service';
import { OvertimeYearService } from './overtime-year.service';
import {
  BulkOvertimeDto,
  CorrectionQueryDto,
  CreateOvertimeDto,
  DecideCorrectionDto,
  DecideOvertimeDto,
  DeclareOvertimeDto,
  OvertimeQueryDto,
  OvertimeYearQueryDto,
  RequestCorrectionDto,
} from './phase41.dto';

const Id = () => Param('id', ParseUUIDPipe);

@Controller('overtime')
export class OvertimeController {
  constructor(
    private readonly service: OvertimeService,
    private readonly yearly: OvertimeYearService,
  ) {}

  @RequirePermission('ATTENDANCE_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: OvertimeQueryDto) {
    return this.service.list(access, q);
  }

  /** Yıllık 270 saat sınırını aşan ya da yaklaşan kişiler. */
  @RequirePermission('ATTENDANCE_VIEW')
  @Get('year')
  year(@CurrentAccess() access: Access, @Query() q: OvertimeYearQueryDto) {
    return this.yearly.year(access, q);
  }

  @RequirePermission('ATTENDANCE_SELF')
  @Get('mine')
  mine(@CurrentAccess() access: Access) {
    return this.service.mine(access);
  }

  /** Çalışan kapanmış kendi kaydı için fazla mesai bildirir. */
  @RequirePermission('ATTENDANCE_SELF')
  @Post('declare')
  declare(@CurrentAccess() access: Access, @Body() dto: DeclareOvertimeDto) {
    return this.service.declare(access, dto);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateOvertimeDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Post('bulk')
  @HttpCode(200)
  bulk(@CurrentAccess() access: Access, @Body() dto: BulkOvertimeDto) {
    return this.service.bulk(access, dto);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Post(':id/decide')
  @HttpCode(200)
  decide(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecideOvertimeDto) {
    return this.service.decide(access, id, dto);
  }

  @RequirePermission('ATTENDANCE_SELF')
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.cancel(access, id);
  }
}

@Controller('attendance-corrections')
export class AttendanceCorrectionsController {
  constructor(private readonly service: AttendanceCorrectionsService) {}

  /** Yönetici kapsadığı şubeleri, çalışan yalnızca kendi satırlarını görür. */
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: CorrectionQueryDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('ATTENDANCE_SELF')
  @Post()
  request(@CurrentAccess() access: Access, @Body() dto: RequestCorrectionDto) {
    return this.service.request(access, dto);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Post(':id/decide')
  @HttpCode(200)
  decide(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecideCorrectionDto) {
    return this.service.decide(access, id, dto);
  }

  @RequirePermission('ATTENDANCE_SELF')
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.cancel(access, id);
  }
}

export const OVERTIME_CONTROLLERS = [OvertimeController, AttendanceCorrectionsController];
