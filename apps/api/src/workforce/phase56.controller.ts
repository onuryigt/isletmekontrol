/** 56. aşama uçları: kişi/rol planlama sınırları ve kural tabanlı vardiya önerisi. */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PlanningLimitDto, SuggestApplyDto, SuggestPreviewDto } from './phase56.dto';
import { PlanningLimitsService } from './planning-limits.service';
import { ShiftSuggestService } from './shift-suggest.service';
import { IsOptional, IsUUID, Matches } from 'class-validator';

class RunsQueryDto {
  @IsUUID() branchId!: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) weekStart?: string;
}

@Controller('planning/limits')
export class PlanningLimitsController {
  constructor(private readonly service: PlanningLimitsService) {}

  /** Kişinin planlama sınırları: yönetici düzenler, kişi kendininkini görür. */
  @Get('people/:membershipId')
  person(@CurrentAccess() access: Access, @Param('membershipId', ParseUUIDPipe) membershipId: string) {
    return this.service.person(access, membershipId);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Put('people/:membershipId')
  updatePerson(@CurrentAccess() access: Access, @Param('membershipId', ParseUUIDPipe) membershipId: string, @Body() dto: PlanningLimitDto) {
    return this.service.updatePerson(access, membershipId, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Get('roles')
  roles(@CurrentAccess() access: Access) {
    return this.service.roles(access);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Put('roles/:roleId')
  updateRole(@CurrentAccess() access: Access, @Param('roleId', ParseUUIDPipe) roleId: string, @Body() dto: PlanningLimitDto) {
    return this.service.updateRole(access, roleId, dto);
  }
}

@Controller('shift-suggestions')
export class ShiftSuggestController {
  constructor(private readonly service: ShiftSuggestService) {}

  @RequirePermission('SHIFT_MANAGE')
  @Post('preview')
  @HttpCode(200)
  preview(@CurrentAccess() access: Access, @Body() dto: SuggestPreviewDto) {
    return this.service.preview(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('apply')
  apply(@CurrentAccess() access: Access, @Body() dto: SuggestApplyDto) {
    return this.service.apply(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Get()
  runs(@CurrentAccess() access: Access, @Query() q: RunsQueryDto) {
    return this.service.runs(access, q.branchId, q.weekStart);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post(':id/undo')
  @HttpCode(200)
  undo(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.undo(access, id);
  }

  /** Son 8 haftanın bir önerisini yeniden taslağa açar; artık yazılamayan hücreler nedeniyle dışarıda kalır. */
  @RequirePermission('SHIFT_MANAGE')
  @Post(':id/reopen')
  @HttpCode(200)
  reopen(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.reopen(access, id);
  }
}

