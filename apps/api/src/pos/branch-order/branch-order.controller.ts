import { Body, Controller, Get, Put, Query } from '@nestjs/common';

import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { BranchFavoriteDto, BranchOrderDto, BranchOrderQueryDto } from './branch-order.dto';
import { BranchOrderService } from './branch-order.service';

@Controller('pos-admin/branch-item-order')
@RequirePermission('POS_MANAGE')
export class BranchOrderController {
  constructor(private readonly orders: BranchOrderService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: BranchOrderQueryDto) {
    return this.orders.list(access, q.branchId);
  }

  @Put()
  set(@CurrentAccess() access: Access, @Body() dto: BranchOrderDto) {
    return this.orders.set(access, dto);
  }
}

@Controller('pos-admin/branch-favorites')
@RequirePermission('POS_MANAGE')
export class BranchFavoriteController {
  constructor(private readonly orders: BranchOrderService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: BranchOrderQueryDto) {
    return this.orders.favorites(access, q.branchId);
  }

  @Put()
  set(@CurrentAccess() access: Access, @Body() dto: BranchFavoriteDto) {
    return this.orders.setFavorite(access, dto);
  }
}
