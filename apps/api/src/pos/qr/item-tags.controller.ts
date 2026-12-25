import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { MenuQueryDto, ReorderDto } from '../pos.dto';
import { ItemTagsService } from './item-tags';
import { CreateItemTagDto, TagItemsDto, UpdateItemTagDto } from './item-tags.dto';

const Id = () => Param('id', new ParseUUIDPipe());

/** Ürün etiketleri (docs/sozlesme/urun-etiketleri.md). */
@Controller('pos/item-tags')
@RequirePermission('POS_MANAGE')
export class ItemTagsController {
  constructor(private readonly tags: ItemTagsService) {}
  @Get()
  list(@CurrentAccess() a: Access, @Query() q: MenuQueryDto) { return this.tags.list(a, q.businessId); }
  @Post()
  create(@CurrentAccess() a: Access, @Body() dto: CreateItemTagDto) { return this.tags.create(a, dto); }
  @Put('order')
  reorder(@CurrentAccess() a: Access, @Body() dto: ReorderDto) { return this.tags.reorder(a, dto); }
  @Patch(':id')
  update(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: UpdateItemTagDto) { return this.tags.update(a, id, dto); }
  @Post(':id/items')
  @HttpCode(200)
  items(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: TagItemsDto) { return this.tags.setItems(a, id, dto); }
}
