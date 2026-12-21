import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { StockLotsService } from './stock-lots.service';
import { CloseRecallDto, LotQueryDto, OpenRecallDto, RecallQueryDto } from './stock-lots.dto';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Partiler, son kullanma takibi ve parti geri çağırma (izin denetimi serviste). */
@Controller('stock')
export class StockLotsController {
  constructor(private readonly lots: StockLotsService) {}

  @Get('lots')
  list(@CurrentAccess() access: Access, @Query() q: LotQueryDto) {
    return this.lots.list(access, q);
  }

  @Get('lots/:id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.lots.detail(access, id);
  }

  @Get('recalls')
  recalls(@CurrentAccess() access: Access, @Query() q: RecallQueryDto) {
    return this.lots.recalls(access, q);
  }

  @Post('recalls')
  open(@CurrentAccess() access: Access, @Body() dto: OpenRecallDto) {
    return this.lots.open(access, dto);
  }

  @Get('recalls/:id')
  recall(@CurrentAccess() access: Access, @Id() id: string) {
    return this.lots.recallDetail(access, id);
  }

  @Post('recalls/:id/close')
  close(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CloseRecallDto) {
    return this.lots.close(access, id, dto);
  }
}
