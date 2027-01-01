import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { CreatePriceListDto, FillPriceListDto, ListPricesDto, PriceListCurrencyDto, PriceListLinksDto, PriceListNameDto, PriceListQueryDto } from './price-lists.dto';
import { PriceListsService } from './price-lists.service';

const Id = () => Param('id', new ParseUUIDPipe());

@Controller('pos-admin/price-lists')
export class PriceListsController {
  constructor(private readonly service: PriceListsService) {}

  @Get() @RequirePermission('POS_MANAGE')
  list(@CurrentAccess() a: Access, @Query() q: PriceListQueryDto) { return this.service.list(a, q.businessId); }

  @Get(':id') @RequirePermission('POS_MANAGE')
  get(@CurrentAccess() a: Access, @Id() id: string) { return this.service.get(a, id); }

  @Post() @RequirePermission('POS_MANAGE')
  create(@CurrentAccess() a: Access, @Body() dto: CreatePriceListDto) { return this.service.create(a, dto); }

  @Put(':id') @RequirePermission('POS_MANAGE')
  rename(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: PriceListNameDto) { return this.service.rename(a, id, dto.name); }

  @Put(':id/prices') @RequirePermission('POS_MANAGE')
  prices(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: ListPricesDto) { return this.service.setPrices(a, id, dto); }

  @Put(':id/currency') @RequirePermission('POS_MANAGE')
  currency(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: PriceListCurrencyDto) { return this.service.setCurrency(a, id, dto); }

  @Post(':id/fill') @HttpCode(200) @RequirePermission('POS_MANAGE')
  fill(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: FillPriceListDto) { return this.service.fill(a, id, dto); }

  @Put(':id/links') @RequirePermission('POS_MANAGE')
  links(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: PriceListLinksDto) { return this.service.setLinks(a, id, dto); }

  @Delete(':id') @RequirePermission('POS_MANAGE')
  remove(@CurrentAccess() a: Access, @Id() id: string) { return this.service.remove(a, id); }
}
