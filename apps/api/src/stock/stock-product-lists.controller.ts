import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { CreateProductListDto, ProductListDetailQueryDto, ProductListsQueryDto, SaveProductListDto } from './stock-product-lists.dto';
import { StockProductListsService } from './stock-product-lists.service';

const Id = () => Param('id', new ParseUUIDPipe());

/** Sayım, sipariş ve transferi sırasıyla dolduran adlı ürün listeleri. */
@Controller('stock/product-lists')
export class StockProductListsController {
  constructor(private readonly lists: StockProductListsService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: ProductListsQueryDto) {
    return this.lists.list(access, q);
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Id() id: string, @Query() q: ProductListDetailQueryDto) {
    return this.lists.detail(access, id, q.warehouseId);
  }

  @Post()
  @RequirePermission('STOCK_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: CreateProductListDto) {
    return this.lists.create(access, dto);
  }

  @Put(':id')
  @RequirePermission('STOCK_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SaveProductListDto) {
    return this.lists.update(access, id, dto);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.lists.setArchived(access, id, true);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.lists.setArchived(access, id, false);
  }
}
