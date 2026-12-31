import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { FixedShiftDriftService } from './fixed-shift-drift.service';
import { CreateFixedShiftDto, FixedShiftQueryDto, RemoveFixedShiftDto, UpdateFixedShiftDto } from './fixed-shifts.dto';
import { FixedShiftsService } from './fixed-shifts.service';

/** Kişinin sabit haftalık mesaisi ve programa bağlı görevleri. */
@Controller('fixed-shifts')
export class FixedShiftsController {
  constructor(
    private readonly service: FixedShiftsService,
    private readonly driftService: FixedShiftDriftService,
  ) {}

  @RequirePermission('SHIFT_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: FixedShiftQueryDto) {
    return this.service.list(access, q);
  }

  /** Son haftalarda gerçekle uyuşmayan program satırları. */
  @RequirePermission('SHIFT_MANAGE')
  @Get('drift')
  drift(@CurrentAccess() access: Access, @Query() q: FixedShiftQueryDto) {
    return this.driftService.list(access, q);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateFixedShiftDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFixedShiftDto) {
    return this.service.update(access, id, dto);
  }

  /** Değişikliğin sonucu, yazmadan. */
  @RequirePermission('SHIFT_MANAGE')
  @Post(':id/preview')
  @HttpCode(200)
  preview(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFixedShiftDto) {
    return this.service.preview(access, id, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Query() q: RemoveFixedShiftDto) {
    return this.service.remove(access, id, q.removeUpcoming === 'true');
  }
}
