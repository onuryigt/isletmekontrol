/** POS-2 geriye dönük (d1c): seçim grubu detayında seçenek malzemeleri; grubu geçici kapatma. */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PosItemImageInterceptor } from './catalog-tools.controller';
import type { ImageUpload } from './catalog-tools.service';
import { PosOptionRecipesService } from './option-recipes.service';
import { PosOptionsService } from './options.service';
import { PosOptionPricesService } from './option-prices.service';
import { BranchOptionPricesDto, BulkGroupsDto, OptionRecipeDto, OptionRecipeLineDto } from './options-extra.dto';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('pos')
export class PosOptionExtrasController {
  constructor(
    private readonly recipes: PosOptionRecipesService,
    private readonly options: PosOptionsService,
    private readonly prices: PosOptionPricesService,
  ) {}

  /** Detay sayfası adresinden işletmeyi bulmak için (grup ya da menü bölümü). */
  @Get('option-owner/:id')
  @RequirePermission('POS_MANAGE')
  owner(@CurrentAccess() access: Access, @Id() id: string) {
    return this.recipes.owner(access, id);
  }

  @Get('option-groups/:id/recipes')
  @RequirePermission('POS_MANAGE')
  optionRecipes(@CurrentAccess() access: Access, @Id() id: string) {
    return this.recipes.recipes(access, id);
  }

  @Post('options/:id/image')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  @UseInterceptors(PosItemImageInterceptor)
  setImage(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: ImageUpload | undefined) {
    return this.options.setOptionImage(access, id, file);
  }

  @Delete('options/:id/image')
  @RequirePermission('POS_MANAGE')
  removeImage(@CurrentAccess() access: Access, @Id() id: string) {
    return this.options.removeOptionImage(access, id);
  }

  @Put('option-groups/:id/options/:optionId/recipe')
  @RequirePermission('POS_MANAGE')
  setOptionRecipe(@CurrentAccess() access: Access, @Id() id: string, @Id('optionId') optionId: string, @Body() dto: OptionRecipeDto) {
    return this.recipes.setOptionRecipe(access, id, optionId, dto);
  }

  /** Seçeneklerin şube fiyatları (yetkili olunan şubeler). */
  @Get('option-groups/:id/branch-prices')
  @RequirePermission('POS_MANAGE')
  branchPrices(@CurrentAccess() access: Access, @Id() id: string) {
    return this.prices.list(access, id);
  }

  @Put('option-groups/:id/branches/:branchId/prices')
  @RequirePermission('POS_MANAGE')
  setBranchPrices(@CurrentAccess() access: Access, @Id() id: string, @Id('branchId') branchId: string, @Body() dto: BranchOptionPricesDto) {
    return this.prices.set(access, id, branchId, dto);
  }

  /** "Tüm seçeneklere uygula": bir malzemeyi grubun bütün seçeneklerine yazar. */
  @Post('option-groups/:id/recipes/apply-all')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  applyAll(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: OptionRecipeLineDto) {
    return this.recipes.applyToAll(access, id, dto);
  }

  /** Seçili grupların sırası ve ortak alanları tek işlemde. */
  @Post('option-groups/bulk')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  bulk(@CurrentAccess() access: Access, @Body() dto: BulkGroupsDto) {
    return this.options.bulkGroups(access, dto);
  }

  /** Grubu arşivlemeden satıştan çeker (zorunluysa bağlı ürün satılamaz). */
  @Post('option-groups/:id/pause')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  pause(@CurrentAccess() access: Access, @Id() id: string) {
    return this.options.setGroupPaused(access, id, true);
  }

  @Post('option-groups/:id/resume')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  resume(@CurrentAccess() access: Access, @Id() id: string) {
    return this.options.setGroupPaused(access, id, false);
  }

  /** menu2 "Şimdi eşitle": kategoriden doldurulan grubun seçeneklerini kategoriyle eşitler. */
  @Post('option-groups/:id/sync-source')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  syncSource(@CurrentAccess() access: Access, @Id() id: string) {
    return this.options.syncGroupSource(access, id);
  }
}
