import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';

import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { SetupStepDto, SetupTablesDto, SetupUndoDto, SetupVersionDto } from './dto';
import { PosSetupService } from './setup.service';
import { isSetupStep } from './steps';

const stepOf = (raw: string) => {
  if (!isSetupStep(raw)) throw new BadRequestException('Bilinmeyen kurulum adımı.');
  return raw;
};

/** Kurulum sihirbazının sunucusu. Sözleşme: docs/sozlesme/kurulum-sihirbazi-sunucu.md */
@Controller('pos/setup/:branchId')
@RequirePermission('POS_MANAGE')
export class PosSetupController {
  constructor(private readonly setup: PosSetupService) {}

  @Get()
  get(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string) {
    return this.setup.get(access, branchId);
  }

  @Put('steps/:step')
  save(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Param('step') step: string, @Body() dto: SetupStepDto) {
    return this.setup.saveStep(access, branchId, stepOf(step), dto);
  }

  @Post('steps/:step/skip')
  @HttpCode(200)
  skip(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Param('step') step: string, @Body() dto: SetupVersionDto) {
    return this.setup.skipStep(access, branchId, stepOf(step), dto.version);
  }

  @Post('finish')
  @HttpCode(200)
  finish(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: SetupVersionDto) {
    return this.setup.finish(access, branchId, dto.version, true);
  }

  @Post('reopen')
  @HttpCode(200)
  reopen(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: SetupVersionDto) {
    return this.setup.finish(access, branchId, dto.version, false);
  }

  @Post('tables')
  @HttpCode(200)
  tables(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: SetupTablesDto) {
    return this.setup.tables(access, branchId, dto);
  }

  @Post('batches/:id/undo')
  @HttpCode(200)
  undo(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetupUndoDto) {
    return this.setup.undo(access, branchId, id, dto);
  }
}
