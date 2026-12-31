/** 41. aşama uçları: planlama ayarları (istasyon, hazır vardiya, kadro kuralı, dinlenme ve ardışık gün). */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import {
  CreateQuickShiftDto,
  CreateStaffingRuleDto,
  CreateStaffingRulesDto,
  CreateStationDto,
  PlanningListQueryDto,
  PlanningRulesQueryDto,
  StaffingGapsQueryDto,
  StaffingRuleQueryDto,
  UpdatePlanningRulesDto,
  UpdateQuickShiftDto,
  UpdateStaffingRuleDto,
  UpdateStationDto,
} from './phase41.dto';
import { PlanningService } from './planning.service';

@Controller('planning')
export class PlanningController {
  constructor(private readonly service: PlanningService) {}

  @RequirePermission('SHIFT_MANAGE')
  @Get('stations')
  stations(@CurrentAccess() access: Access, @Query() q: PlanningListQueryDto) {
    return this.service.stations(access, q.businessId, q.archived === 'true');
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('stations')
  createStation(@CurrentAccess() access: Access, @Body() dto: CreateStationDto) {
    return this.service.createStation(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Patch('stations/:id')
  updateStation(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStationDto) {
    return this.service.updateStation(access, id, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('stations/:id/archive')
  @HttpCode(200)
  archiveStation(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.archiveStation(access, id, true);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('stations/:id/restore')
  @HttpCode(200)
  restoreStation(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.archiveStation(access, id, false);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Get('quick-shifts')
  quickShifts(@CurrentAccess() access: Access, @Query() q: PlanningListQueryDto) {
    return this.service.quickShifts(access, q.businessId, q.archived === 'true');
  }

  /** Geçmişte en sık yazılan, henüz hazır vardiyası olmayan saat aralıkları. */
  @RequirePermission('SHIFT_MANAGE')
  @Get('quick-shifts/suggestions')
  quickShiftSuggestions(@CurrentAccess() access: Access, @Query() q: PlanningRulesQueryDto) {
    return this.service.quickShiftSuggestions(access, q.businessId);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('quick-shifts')
  createQuickShift(@CurrentAccess() access: Access, @Body() dto: CreateQuickShiftDto) {
    return this.service.createQuickShift(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Patch('quick-shifts/:id')
  updateQuickShift(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateQuickShiftDto) {
    return this.service.updateQuickShift(access, id, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('quick-shifts/:id/archive')
  @HttpCode(200)
  archiveQuickShift(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.archiveQuickShift(access, id, true);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('quick-shifts/:id/restore')
  @HttpCode(200)
  restoreQuickShift(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.archiveQuickShift(access, id, false);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Get('staffing-rules')
  staffingRules(@CurrentAccess() access: Access, @Query() q: StaffingRuleQueryDto) {
    return this.service.staffingRules(access, q.branchId, q.archived === 'true');
  }

  /** Son haftaların satışına ve planına göre en az kişi önerisi; kaydetmez. */
  @RequirePermission('SHIFT_MANAGE')
  @Get('staffing-rules/suggestions')
  staffingSuggestions(@CurrentAccess() access: Access, @Query() q: StaffingRuleQueryDto) {
    return this.service.staffingSuggestions(access, q.branchId);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('staffing-rules/bulk')
  createStaffingRules(@CurrentAccess() access: Access, @Body() dto: CreateStaffingRulesDto) {
    return this.service.createStaffingRules(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('staffing-rules')
  createStaffingRule(@CurrentAccess() access: Access, @Body() dto: CreateStaffingRuleDto) {
    return this.service.createStaffingRule(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Patch('staffing-rules/:id')
  updateStaffingRule(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStaffingRuleDto) {
    return this.service.updateStaffingRule(access, id, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('staffing-rules/:id/archive')
  @HttpCode(200)
  archiveStaffingRule(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.archiveStaffingRule(access, id, true);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('staffing-rules/:id/restore')
  @HttpCode(200)
  restoreStaffingRule(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.archiveStaffingRule(access, id, false);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Get('staffing-gaps')
  staffingGaps(@CurrentAccess() access: Access, @Query() q: StaffingGapsQueryDto) {
    return this.service.staffingGaps(access, q.branchId, q.weekStart);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Get('rules')
  rules(@CurrentAccess() access: Access, @Query() q: PlanningRulesQueryDto) {
    return this.service.rules(access, q.businessId);
  }

  /** Kural değerleri işletme ayarıdır: hizmet `BUSINESS_UPDATE` kapsamını denetler. */
  @RequirePermission('SHIFT_MANAGE')
  @Put('rules')
  updateRules(@CurrentAccess() access: Access, @Body() dto: UpdatePlanningRulesDto) {
    return this.service.updateRules(access, dto);
  }
}

export const PLANNING_CONTROLLERS = [PlanningController];
