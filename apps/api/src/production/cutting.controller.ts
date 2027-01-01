import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { CreateCuttingDto, CuttingQueryDto, CuttingYieldQueryDto } from './cutting.dto';
import { CuttingService } from './cutting.service';
import { ReasonDto } from './production.dto';

/** Parçalama: bir üründen birçok ürün (izin denetimi serviste; docs/sozlesme/parcalama.md). */
@Controller('production/cuttings')
export class CuttingController {
  constructor(private readonly service: CuttingService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: CuttingQueryDto) {
    return this.service.list(access, q);
  }

  /** Ürün başına verim: ortalama fire ve parçaların payı. */
  @Get('yields')
  yields(@CurrentAccess() access: Access, @Query() q: CuttingYieldQueryDto) {
    return this.service.yields(access, q);
  }

  /** Olağandan çok fire veren kayıtlar ve şubeler. */
  @Get('shortfalls')
  shortfalls(@CurrentAccess() access: Access, @Query() q: CuttingYieldQueryDto) {
    return this.service.shortfalls(access, q);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateCuttingDto) {
    return this.service.create(access, dto);
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.detail(access, id);
  }

  @HttpCode(200)
  @Post(':id/reverse')
  reverse(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ReasonDto) {
    return this.service.reverse(access, id, dto);
  }
}
