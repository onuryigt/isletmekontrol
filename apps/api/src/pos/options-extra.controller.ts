/** POS-2 geriye dönük (d1c): seçim grubu detayında seçenek malzemeleri; grubu geçici kapatma. */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PosOptionRecipesService } from './option-recipes.service';
import { PosOptionsService } from './options.service';
import { BulkGroupsDto, OptionRecipeDto, OptionRecipeLineDto } from './options-extra.dto';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('pos')
export class PosOptionExtrasController {
  constructor(
    private readonly recipes: PosOptionRecipesService,
    private readonly options: PosOptionsService,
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

  @Put('option-groups/:id/options/:optionId/recipe')
  @RequirePermission('POS_MANAGE')
  setOptionRecipe(@CurrentAccess() access: Access, @Id() id: string, @Id('optionId') optionId: string, @Body() dto: OptionRecipeDto) {
    return this.recipes.setOptionRecipe(access, id, optionId, dto);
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
