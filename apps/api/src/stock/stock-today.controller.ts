import { Controller, Get, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { StockTodayService } from './stock-today.service';
import { ScopeQueryDto } from './stock.dto';

/** Depoda bekleyen işler. İzin serviste denetlenir: kişi yalnız yapabileceği işi görür. */
@Controller('stock')
export class StockTodayController {
  constructor(private readonly service: StockTodayService) {}

  @Get('today')
  today(@CurrentAccess() access: Access, @Query() q: ScopeQueryDto) {
    return this.service.today(access, q);
  }
}
