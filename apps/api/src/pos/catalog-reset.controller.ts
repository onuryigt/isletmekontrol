import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { CatalogResetDto, CatalogResetQueryDto } from './catalog-reset.dto';
import { PosCatalogResetService } from './catalog-reset.service';

/** Kataloğu temizleme (deneme verisi): önizleme ve uygulama. */
@Controller('pos')
export class PosCatalogResetController {
  constructor(private readonly reset: PosCatalogResetService) {}

  @Get('menu/reset-preview')
  @RequirePermission('POS_MANAGE')
  preview(@CurrentAccess() access: Access, @Query() q: CatalogResetQueryDto) {
    return this.reset.preview(access, q.businessId);
  }

  @Post('menu/reset')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  apply(@CurrentAccess() access: Access, @Body() dto: CatalogResetDto) {
    return this.reset.reset(access, dto.businessId, dto.confirm);
  }
}
