import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import {
  CreatePriceVersionDto,
  PriceVersionBusinessDto,
  PriceVersionImpactDto,
  PriceVersionItemDto,
  PriceVersioningSettingDto,
  PriceVersionListDto,
  PublishPriceVersionDto,
  UpdatePriceVersionDto,
} from './price-versions.dto';
import { PosPriceVersionsService } from './price-versions.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Fiyat versiyonları: taslak, yayın (hemen ya da ileri tarih), etki analizi. */
@Controller('pos/price-versions')
@RequirePermission('POS_MANAGE')
export class PosPriceVersionsController {
  constructor(private readonly versions: PosPriceVersionsService) {}

  @Get('setting')
  setting(@CurrentAccess() access: Access, @Query() q: PriceVersionBusinessDto) {
    return this.versions.setting(access, q.businessId);
  }

  @Put('setting')
  setSetting(@CurrentAccess() access: Access, @Body() dto: PriceVersioningSettingDto) {
    return this.versions.setSetting(access, dto.businessId, dto.enabled);
  }

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: PriceVersionListDto) {
    return this.versions.list(access, q.businessId, q.status);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreatePriceVersionDto) {
    return this.versions.create(access, dto);
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.versions.detail(access, id);
  }

  @Patch(':id')
  rename(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdatePriceVersionDto) {
    return this.versions.rename(access, id, dto);
  }

  @Delete(':id')
  discard(@CurrentAccess() access: Access, @Id() id: string) {
    return this.versions.discard(access, id);
  }

  @Put(':id/items')
  setItem(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PriceVersionItemDto) {
    return this.versions.setItem(access, id, dto);
  }

  @Delete(':id/items/:lineId')
  removeItem(@CurrentAccess() access: Access, @Id() id: string, @Id('lineId') lineId: string) {
    return this.versions.removeItem(access, id, lineId);
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PublishPriceVersionDto) {
    return this.versions.publish(access, id, dto);
  }

  @Post(':id/unschedule')
  @HttpCode(200)
  unschedule(@CurrentAccess() access: Access, @Id() id: string) {
    return this.versions.unschedule(access, id);
  }

  @Get(':id/impact')
  impact(@CurrentAccess() access: Access, @Id() id: string, @Query() q: PriceVersionImpactDto) {
    return this.versions.impact(access, id, q.days ?? 30);
  }
}
