import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { CreateRevenueCenterDto, RevenueCenterQueryDto, UpdateRevenueCenterDto } from './revenue-centers.dto';
import { RevenueCentersService } from './revenue-centers.service';

@Controller('pos-admin/revenue-centers')
@RequirePermission('POS_MANAGE')
export class RevenueCentersController {
  constructor(private readonly centers: RevenueCentersService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: RevenueCenterQueryDto) {
    return this.centers.list(access, q.branchId);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateRevenueCenterDto) {
    return this.centers.create(access, dto);
  }

  @Patch(':id')
  update(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateRevenueCenterDto) {
    return this.centers.update(access, id, dto);
  }

  @Delete(':id')
  archive(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.centers.archive(access, id);
  }
}
