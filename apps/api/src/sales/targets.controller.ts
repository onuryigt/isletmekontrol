import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { SetSalesTargetDto } from './dto';
import { SalesTargetsService } from './targets.service';

/** Şube ciro hedefleri. Şube kapsamı serviste denetlenir. */
@Controller('sales-targets')
export class SalesTargetsController {
  constructor(private readonly targets: SalesTargetsService) {}

  @RequirePermission('SALES_VIEW')
  @Get()
  list(@CurrentAccess() access: Access) {
    return this.targets.list(access);
  }

  @RequirePermission('SALES_MANAGE')
  @Put(':branchId')
  set(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: SetSalesTargetDto) {
    return this.targets.set(access, branchId, dto);
  }

  @RequirePermission('SALES_MANAGE')
  @Delete(':branchId')
  remove(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string) {
    return this.targets.remove(access, branchId);
  }
}
