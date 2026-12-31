/** Taslak vardiya uçları: haftayı taslak kur, gözden geçir, tümünü onayla. */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { ApproveShiftDraftsDto, CopyWeekToDraftDto, CreateShiftDraftDto, ListShiftDraftsDto, ShiftDraftRangeDto, UpdateShiftDraftDto } from './shift-drafts.dto';
import { ShiftDraftsService } from './shift-drafts.service';

@Controller('shift-drafts')
export class ShiftDraftsController {
  constructor(private readonly service: ShiftDraftsService) {}

  @RequirePermission('SHIFT_MANAGE')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: ListShiftDraftsDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateShiftDraftDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('approve')
  @HttpCode(200)
  approve(@CurrentAccess() access: Access, @Body() dto: ApproveShiftDraftsDto) {
    return this.service.approve(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('approve-preview')
  @HttpCode(200)
  previewApprove(@CurrentAccess() access: Access, @Body() dto: ApproveShiftDraftsDto) {
    return this.service.previewApprove(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('discard')
  @HttpCode(200)
  discard(@CurrentAccess() access: Access, @Body() dto: ShiftDraftRangeDto) {
    return this.service.discard(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('copy-week')
  copyWeek(@CurrentAccess() access: Access, @Body() dto: CopyWeekToDraftDto) {
    return this.service.copyWeek(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateShiftDraftDto) {
    return this.service.update(access, id, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(access, id);
  }
}

export const SHIFT_DRAFT_CONTROLLERS = [ShiftDraftsController];
