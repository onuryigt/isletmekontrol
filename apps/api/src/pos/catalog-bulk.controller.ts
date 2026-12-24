/**
 * Katalog toplu işlemleri ve panelden günlük satış sınırı.
 *  - POST /pos/menu/items/bulk-move       seçili ürünleri başka kategoriye taşı
 *  - POST /pos/menu/items/bulk-archive    seçili ürünleri arşivle
 *  - POST /pos/menu/items/bulk-unarchive  seçili ürünleri arşivden çıkar (çakışanlar atlanır)
 *  - POST /pos/menu/items/bulk-edit(/preview) seçili ürünlerin alanlarını, işletme genelinde ya da tek şubede değiştir
 *  - GET  /pos/menu/items/:id/daily-limits şube şube günlük sınır ve bugün kalan
 *  - PUT  /pos/menu/items/:id/daily-limits bir şubenin haftalık sınırını yaz
 */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { BulkEditDto } from './catalog-bulk-edit.dto';
import { PosCatalogBulkEditService } from './catalog-bulk-edit.service';
import { BulkItemsDto, BulkMoveDto, PanelDailyLimitDto } from './catalog-bulk.dto';
import { PosCatalogBulkService } from './catalog-bulk.service';
import { PosDailyLimitsService } from './daily-limits.service';

const Id = () => Param('id', new ParseUUIDPipe());

@Controller('pos')
@RequirePermission('POS_MANAGE')
export class PosCatalogBulkController {
  constructor(private readonly bulk: PosCatalogBulkService, private readonly limits: PosDailyLimitsService, private readonly edits: PosCatalogBulkEditService) {}

  @Post('menu/items/bulk-move')
  @HttpCode(200)
  move(@CurrentAccess() access: Access, @Body() dto: BulkMoveDto) {
    return this.bulk.move(access, dto);
  }

  @Post('menu/items/bulk-archive')
  @HttpCode(200)
  archive(@CurrentAccess() access: Access, @Body() dto: BulkItemsDto) {
    return this.bulk.archive(access, dto);
  }

  @Post('menu/items/bulk-unarchive')
  @HttpCode(200)
  unarchive(@CurrentAccess() access: Access, @Body() dto: BulkItemsDto) {
    return this.bulk.unarchive(access, dto);
  }

  @Post('menu/items/bulk-edit/preview')
  @HttpCode(200)
  editPreview(@CurrentAccess() access: Access, @Body() dto: BulkEditDto) {
    return this.edits.run(access, dto, true);
  }

  @Post('menu/items/bulk-edit')
  @HttpCode(200)
  edit(@CurrentAccess() access: Access, @Body() dto: BulkEditDto) {
    return this.edits.run(access, dto, false);
  }

  @Get('menu/items/:id/daily-limits')
  dailyLimits(@CurrentAccess() access: Access, @Id() id: string) {
    return this.limits.panelList(access, id);
  }

  @Put('menu/items/:id/daily-limits')
  saveDailyLimit(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PanelDailyLimitDto) {
    return this.limits.panelSave(access, id, dto.branchId, dto.limits);
  }
}
