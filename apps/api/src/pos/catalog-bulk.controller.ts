/**
 * Katalog toplu işlemleri ve panelden günlük satış sınırı.
 *  - POST /pos/menu/items/bulk-move       seçili ürünleri başka kategoriye taşı
 *  - POST /pos/menu/items/bulk-archive    seçili ürünleri arşivle
 *  - POST /pos/menu/items/bulk-unarchive  seçili ürünleri arşivden çıkar (çakışanlar atlanır)
 *  - POST /pos/menu/items/bulk-edit(/preview) seçili ürünlerin alanlarını, işletme genelinde ya da tek şubede değiştir
 *  - POST /pos/menu/items/branch-reset(/preview) seçili ürünlerin şube farklarını merkeze döndür
 *  - GET  /pos/menu/branch-resets/last, POST /pos/menu/branch-resets/:id/undo  geri alma
 *  - GET, POST /pos/menu/suggestion-fill  önerisi olmayan ürünlere satışa göre "yanında öner"
 *  - GET  /pos/menu/items/:id/daily-limits şube şube günlük sınır ve bugün kalan
 *  - PUT  /pos/menu/items/:id/daily-limits bir şubenin haftalık sınırını yaz
 */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { BranchResetDto, BulkEditDto } from './catalog-bulk-edit.dto';
import { PosCatalogBulkEditService } from './catalog-bulk-edit.service';
import { PosBranchResetService } from './branch-reset.service';
import { BulkItemsDto, BulkMoveDto, PanelDailyLimitDto, SuggestionFillDto } from './catalog-bulk.dto';
import { PosCatalogBulkService } from './catalog-bulk.service';
import { PriceBatchQueryDto } from './d1b.dto';
import { PosSuggestionFillService } from './suggestion-fill.service';
import { PosDailyLimitsService } from './daily-limits.service';

const Id = () => Param('id', new ParseUUIDPipe());

@Controller('pos')
@RequirePermission('POS_MANAGE')
export class PosCatalogBulkController {
  constructor(private readonly bulk: PosCatalogBulkService, private readonly limits: PosDailyLimitsService, private readonly edits: PosCatalogBulkEditService, private readonly resets: PosBranchResetService, private readonly suggestions: PosSuggestionFillService) {}

  @Get('menu/suggestion-fill')
  suggestionFill(@CurrentAccess() access: Access, @Query() q: PriceBatchQueryDto) {
    return this.suggestions.list(access, q.businessId);
  }

  @Post('menu/suggestion-fill')
  @HttpCode(200)
  fillSuggestions(@CurrentAccess() access: Access, @Body() dto: SuggestionFillDto) {
    return this.suggestions.apply(access, dto);
  }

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

  @Post('menu/items/branch-reset/preview')
  @HttpCode(200)
  resetPreview(@CurrentAccess() access: Access, @Body() dto: BranchResetDto) {
    return this.resets.reset(access, dto, true);
  }

  @Post('menu/items/branch-reset')
  @HttpCode(200)
  reset(@CurrentAccess() access: Access, @Body() dto: BranchResetDto) {
    return this.resets.reset(access, dto, false);
  }

  @Get('menu/branch-resets/last')
  lastReset(@CurrentAccess() access: Access, @Query() q: PriceBatchQueryDto) {
    return this.resets.last(access, q.businessId);
  }

  @Post('menu/branch-resets/:id/undo')
  @HttpCode(200)
  undoReset(@CurrentAccess() access: Access, @Id() id: string) {
    return this.resets.undo(access, id);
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
