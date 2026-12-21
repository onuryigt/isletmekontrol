import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { AdjustPointsDto, BonusPlanQueryDto, BonusResultsQueryDto, CreateBonusPlanDto, MarkPaidDto, UpdateBonusPlanDto } from './bonus.dto';
import { BonusService } from './bonus.service';

/** Prim ve hedef (35. aşama). */
@Controller('bonus')
export class BonusController {
  constructor(private readonly bonus: BonusService) {}

  /** Personel: dahil olduğu planlar, hedef ilerlemesi, primi ve puanı. */
  @Get('my')
  @RequirePermission('BONUS_SELF')
  mine(@CurrentAccess() access: Access) {
    return this.bonus.mine(access);
  }

  /** Yönetici: bir kişinin etkin planları ve ilerlemesi (personel kartı); yalnız yöneticinin kapsamındaki planlar. */
  @Get('people/:membershipId')
  @RequirePermission('BONUS_MANAGE')
  person(@CurrentAccess() access: Access, @Param('membershipId', ParseUUIDPipe) membershipId: string) {
    return this.bonus.person(access, membershipId);
  }

  @Get('plans')
  @RequirePermission('BONUS_MANAGE')
  plans(@CurrentAccess() access: Access, @Query() q: BonusPlanQueryDto) {
    return this.bonus.plans(access, q);
  }

  @Post('plans')
  @RequirePermission('BONUS_MANAGE')
  createPlan(@CurrentAccess() access: Access, @Body() dto: CreateBonusPlanDto) {
    return this.bonus.createPlan(access, dto);
  }

  @Put('plans/:id')
  @RequirePermission('BONUS_MANAGE')
  updatePlan(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBonusPlanDto) {
    return this.bonus.updatePlan(access, id, dto);
  }

  @Delete('plans/:id')
  @HttpCode(204)
  @RequirePermission('BONUS_MANAGE')
  async archivePlan(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.bonus.archivePlan(access, id);
  }

  /** Kaldırılan planı geri alır. */
  @Post('plans/:id/restore')
  @RequirePermission('BONUS_MANAGE')
  restorePlan(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.bonus.restorePlan(access, id);
  }

  /** Yönetici: bir dönemde herkesin değeri, primi/puanı ve ödeme durumu. */
  @Get('plans/:id/results')
  @RequirePermission('BONUS_MANAGE')
  results(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Query() q: BonusResultsQueryDto) {
    return this.bonus.results(access, id, q);
  }

  @Get('plans/:id/points')
  @RequirePermission('BONUS_MANAGE')
  adjustments(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Query() q: BonusResultsQueryDto) {
    return this.bonus.adjustments(access, id, q);
  }

  /** Yönetici: elle puan ver ya da düş. */
  @Post('plans/:id/points')
  @RequirePermission('BONUS_MANAGE')
  adjustPoints(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdjustPointsDto) {
    return this.bonus.adjustPoints(access, id, dto);
  }

  /** Hakedişi ödendi işaretle (prim) ya da ödülü verildi işaretle (puan). */
  @Post('payouts')
  @RequirePermission('BONUS_MANAGE')
  markPaid(@CurrentAccess() access: Access, @Body() dto: MarkPaidDto) {
    return this.bonus.markPaid(access, dto);
  }

  @Delete('payouts/:id')
  @HttpCode(204)
  @RequirePermission('BONUS_MANAGE')
  async unmarkPaid(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.bonus.unmarkPaid(access, id);
  }
}
