/** 40. aşama uçları: izin ayarları, ön izleme, atama ve iptal, bakiye, çalışma koşulları, hafta tatili. */
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import {
  AssignLeaveDto,
  LeaveAdjustmentDto,
  LeaveBacklogQueryDto,
  LeaveBalancesQueryDto,
  LeavePreviewQueryDto,
  LeaveWorkDaysDto,
  RevokeLeaveDto,
  UpdateLeaveSettingsDto,
  WeeklyOffDto,
  WeeklyOffQueryDto,
  WorkConditionDto,
} from './leave-terms.dto';
import { LeaveBacklogService } from './leave-backlog.service';
import { LeaveTermsService } from './leave-terms.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('leave-settings')
export class LeaveSettingsController {
  constructor(private readonly service: LeaveTermsService) {}

  /** Tür ayarları ve izin hakkı varsayılanları; hesaptaki herkes okur (talep formu). */
  @Get()
  get(@CurrentAccess() access: Access) {
    return this.service.settings(access);
  }

  @RequirePermission('LEAVE_MANAGE')
  @Put()
  update(@CurrentAccess() access: Access, @Body() dto: UpdateLeaveSettingsDto) {
    return this.service.updateSettings(access, dto);
  }
}

@Controller('leaves')
export class LeaveAssignController {
  constructor(private readonly service: LeaveTermsService) {}

  /** Kendi talebi için (LEAVE_REQUEST) ya da kapsadığı kişi için ön izleme. */
  @Get('preview')
  preview(@CurrentAccess() access: Access, @Query() q: LeavePreviewQueryDto) {
    return this.service.preview(access, q);
  }

  @RequirePermission('LEAVE_MANAGE')
  @Post('assign')
  assign(@CurrentAccess() access: Access, @Body() dto: AssignLeaveDto) {
    return this.service.assign(access, dto);
  }

  @RequirePermission('LEAVE_MANAGE')
  @Post(':id/revoke')
  revoke(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RevokeLeaveDto) {
    return this.service.revoke(access, id, dto);
  }

  @RequirePermission('LEAVE_MANAGE')
  @Patch(':id/work-days')
  workDays(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: LeaveWorkDaysDto) {
    return this.service.setWorkDays(access, id, dto);
  }
}

@Controller('leave-balances')
export class LeaveBalancesController {
  constructor(
    private readonly service: LeaveTermsService,
    private readonly backlog: LeaveBacklogService,
  ) {}

  /** Ekip bakiye listesi (LEAVE_APPROVE ya da LEAVE_MANAGE; serviste denetlenir). */
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: LeaveBalancesQueryDto) {
    return this.service.balances(access, q);
  }

  /** Birikmiş izin ve izne çıkmak için uygun tarih (docs/sozlesme/birikmis-izin.md). */
  @Get('backlog')
  backlogs(@CurrentAccess() access: Access, @Query() q: LeaveBacklogQueryDto) {
    return this.backlog.list(access, q.branchId);
  }

  @Get('me')
  mine(@CurrentAccess() access: Access) {
    return this.service.personBalance(access, null);
  }

  @Get(':membershipId')
  person(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string) {
    return this.service.personBalance(access, membershipId);
  }

  @RequirePermission('LEAVE_MANAGE')
  @Post(':membershipId/adjustments')
  addAdjustment(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string, @Body() dto: LeaveAdjustmentDto) {
    return this.service.addAdjustment(access, membershipId, dto);
  }
}

@Controller('leave-adjustments')
export class LeaveAdjustmentsController {
  constructor(private readonly service: LeaveTermsService) {}

  @RequirePermission('LEAVE_MANAGE')
  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.removeAdjustment(access, id);
  }
}

@Controller('work-conditions')
export class WorkConditionsController {
  constructor(private readonly service: LeaveTermsService) {}

  @Get(':membershipId')
  get(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string) {
    return this.service.conditions(access, membershipId);
  }

  @RequirePermission('PAYROLL_MANAGE')
  @Post(':membershipId')
  save(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string, @Body() dto: WorkConditionDto) {
    return this.service.saveCondition(access, membershipId, dto);
  }

  @RequirePermission('PAYROLL_MANAGE')
  @Delete('versions/:id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.removeCondition(access, id);
  }
}

@Controller('weekly-offs')
export class WeeklyOffsController {
  constructor(private readonly service: LeaveTermsService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: WeeklyOffQueryDto) {
    return this.service.weeklyOffs(access, q);
  }

  @Post()
  mark(@CurrentAccess() access: Access, @Body() dto: WeeklyOffDto) {
    return this.service.markWeeklyOff(access, dto);
  }

  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.unmarkWeeklyOff(access, id);
  }
}

export const LEAVE_TERMS_CONTROLLERS = [
  LeaveSettingsController,
  LeaveAssignController,
  LeaveBalancesController,
  LeaveAdjustmentsController,
  WorkConditionsController,
  WeeklyOffsController,
];
export const LEAVE_TERMS_PROVIDERS = [LeaveTermsService, LeaveBacklogService];
