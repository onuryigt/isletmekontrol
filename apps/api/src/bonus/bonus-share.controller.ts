import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { BonusShareLinesDto, BonusShareListQueryDto, CreateBonusShareDto, PlanPoolQueryDto, TipPoolQueryDto, UpdateBonusShareDto } from './bonus-share.dto';
import { BonusShareService } from './bonus-share.service';

const Id = () => Param('id', ParseUUIDPipe);

/** Prim paylaşımı: havuzu ekibe kurala göre dağıtma ve personel ödemelerine aktarma (kapanış turu, k-egitim). */
@Controller('bonus/shares')
export class BonusSharesController {
  constructor(private readonly service: BonusShareService) {}

  @Get()
  @RequirePermission('BONUS_MANAGE')
  list(@CurrentAccess() access: Access, @Query() q: BonusShareListQueryDto) {
    return this.service.list(access, q.businessId);
  }

  /** Bir prim planının dönem toplamı (havuz önerisi). */
  @Get('plan-pool')
  @RequirePermission('BONUS_MANAGE')
  planPool(@CurrentAccess() access: Access, @Query() q: PlanPoolQueryDto) {
    return this.service.planPool(access, q);
  }

  /** Şube ve dönemin tahsil edilen net bahşişi (havuz önerisi) ve başka havuza girmiş günleri. */
  @Get('tip-pool')
  @RequirePermission('BONUS_MANAGE')
  tipPool(@CurrentAccess() access: Access, @Query() q: TipPoolQueryDto) {
    return this.service.tipPool(access, q);
  }

  @Post()
  @RequirePermission('BONUS_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: CreateBonusShareDto) {
    return this.service.create(access, dto);
  }

  @Get(':id')
  @RequirePermission('BONUS_MANAGE')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.detail(access, id);
  }

  @Put(':id')
  @RequirePermission('BONUS_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateBonusShareDto) {
    return this.service.update(access, id, dto);
  }

  @Delete(':id')
  @RequirePermission('BONUS_MANAGE')
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archive(access, id);
  }

  @Post(':id/calculate')
  @HttpCode(200)
  @RequirePermission('BONUS_MANAGE')
  calculate(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.calculate(access, id);
  }

  @Put(':id/lines')
  @RequirePermission('BONUS_MANAGE')
  lines(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: BonusShareLinesDto) {
    return this.service.editLines(access, id, dto);
  }

  @Post(':id/finalize')
  @HttpCode(200)
  @RequirePermission('BONUS_MANAGE')
  finalize(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.finalize(access, id);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermission('BONUS_MANAGE')
  reopen(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.reopen(access, id);
  }
}
