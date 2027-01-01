import { Body, Controller, Get, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { LostSalesService } from './lost-sales.service';
import { PanelStockOutDto, StockOutBoardQueryDto, StockOutSummaryQueryDto } from './pos3.dto';
import { PosStockOutAdminService } from './stock-out-admin.service';

/** P1: panelden tükendi yönetimi (pano, kapatma/açma, işletme özeti). */
@Controller('pos')
export class PosStockOutPanelController {
  constructor(
    private readonly stockOuts: PosStockOutAdminService,
    private readonly lost: LostSalesService,
  ) {}

  @Get('branch-stock-outs/board')
  @RequirePermission('POS_MANAGE')
  board(@CurrentAccess() access: Access, @Query() q: StockOutBoardQueryDto) {
    return this.stockOuts.board(access, q.branchId);
  }

  @Put('branch-stock-outs')
  @RequirePermission('POS_MANAGE')
  set(@CurrentAccess() access: Access, @Body() dto: PanelStockOutDto) {
    return this.stockOuts.set(access, dto);
  }

  @Get('stock-outs/summary')
  @RequirePermission('POS_MANAGE')
  summary(@CurrentAccess() access: Access, @Query() q: StockOutSummaryQueryDto) {
    return this.stockOuts.summary(access, q.businessId);
  }

  /** Tükendiği için kaçan satış: son dört hafta. */
  @Get('stock-outs/lost-sales')
  @RequirePermission('SALES_VIEW')
  lostSales(@CurrentAccess() access: Access, @Query() q: StockOutBoardQueryDto) {
    return this.lost.list(access, q.branchId);
  }
}
