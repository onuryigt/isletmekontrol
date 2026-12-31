import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { StockCostsService } from './stock-costs.service';
import { StockCountsService } from './stock-counts.service';
import { ExportFile } from './stock-products.service';
import { StockRecipesService } from './stock-recipes.service';
import { StockReportsService } from './stock-reports.service';
import { StockSalesService } from './stock-sales.service';
import { StockTransferPriceRulesService } from './stock-transfer-price-rules.service';
import { StockTransfersService } from './stock-transfers.service';
import { ReceiveTransferDto } from './stock-shipping.dto';
import {
  BackfillDto,
  ConsumptionQueryDto,
  CostDetailQueryDto, CostQueryDto, CostWhyQueryDto,
  CostRecordDto,
  CountApproveDto,
  CountRecountDto,
  CountApproveLinesDto,
  CountCheckQueryDto,
  CountEntriesDto,
  CountQueryDto,
  CountSuggestQueryDto,
  CreateCountsDto,
  CreateRecipeDto,
  CreateTransferDto,
  IgnoreProductDto,
  PreviewRecipeDto,
  PriceTargetDto,
  ReasonDto,
  PriceEffectDto, PriceRiseQueryDto,
  RecalculateDto,
  RecipeQueryDto,
  SaleProductQueryDto,
  SaleSettingsDto,
  SaleSyncQueryDto,
  TransferBodyDto,
  TransferPriceRuleDto,
  TransferPricesDto,
  TransferQueryDto,
  TransferLotOptionsDto,
  TransferTargetsQueryDto,
  UpdateRecipeDto,
  UsageExportQueryDto,
  UsageQueryDto,
} from './stock2.dto';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

class BusinessIdQueryDto {
  @IsUUID() businessId!: string;
}

class FormatQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

class ScanQueryDto {
  @IsString() @Length(1, 64) code!: string;
}

/**
 * Stok 2 (50. aşama, STOCK modülü): reçeteler, birim maliyet, satıştan
 * düşüm, onaylı envanter sayımı, depo transferi ve tüketim raporları.
 * Birkaç izinden birinin yettiği uçlarda denetim serviste yapılır.
 */
@Controller('stock')
export class Stock2Controller {
  constructor(
    private readonly recipes: StockRecipesService,
    private readonly costs: StockCostsService,
    private readonly sales: StockSalesService,
    private readonly counts: StockCountsService,
    private readonly transfers: StockTransfersService,
    private readonly priceRules: StockTransferPriceRulesService,
    private readonly reports: StockReportsService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: ExportFile) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  // --- Reçeteler ---

  @Get('recipes')
  recipeList(@CurrentAccess() access: Access, @Query() q: RecipeQueryDto) {
    return this.recipes.list(access, q);
  }

  @Get('recipes/export')
  async recipeExport(@CurrentAccess() access: Access, @Query() q: RecipeQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-recipes', await this.recipes.export(access, q, await requestLanguage()));
  }

  @Get('recipes/sale-products')
  saleProducts(@CurrentAccess() access: Access, @Query() q: SaleProductQueryDto) {
    return this.recipes.saleProductList(access, q);
  }

  @Post('recipes/ignore')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  ignoreProduct(@CurrentAccess() access: Access, @Body() dto: IgnoreProductDto) {
    return this.recipes.ignore(access, dto);
  }

  /** Kaydetmeden maliyet denemesi; maliyeti görebilene. */
  @Post('recipes/preview')
  @HttpCode(200)
  previewRecipe(@CurrentAccess() access: Access, @Body() dto: PreviewRecipeDto) {
    return this.recipes.preview(access, dto);
  }

  @Get('recipes/:id')
  recipe(@CurrentAccess() access: Access, @Id() id: string) {
    return this.recipes.detail(access, id);
  }

  @Post('recipes')
  @RequirePermission('STOCK_MANAGE')
  createRecipe(@CurrentAccess() access: Access, @Body() dto: CreateRecipeDto) {
    return this.recipes.create(access, dto);
  }

  @Put('recipes/:id')
  @RequirePermission('STOCK_MANAGE')
  updateRecipe(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateRecipeDto) {
    return this.recipes.update(access, id, dto);
  }

  @Post('recipes/:id/archive')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  archiveRecipe(@CurrentAccess() access: Access, @Id() id: string) {
    return this.recipes.setArchived(access, id, true);
  }

  @Post('recipes/:id/restore')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  restoreRecipe(@CurrentAccess() access: Access, @Id() id: string) {
    return this.recipes.setArchived(access, id, false);
  }

  // --- Birim maliyet ---

  @Get('costs')
  costList(@CurrentAccess() access: Access, @Query() q: CostQueryDto) {
    return this.costs.list(access, q);
  }

  @Get('costs/export')
  async costExport(@CurrentAccess() access: Access, @Query() q: CostQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-costs', await this.costs.export(access, q, await requestLanguage()));
  }

  @Get('costs/price-rises')
  costPriceRises(@CurrentAccess() access: Access, @Query() q: PriceRiseQueryDto) {
    return this.costs.priceRises(access, q);
  }

  /** Alış kaydedilmeden önce, yazılan fiyatların menü ürünlerinin kârına etkisi. Yalnız okur. */
  @Post('costs/price-effect')
  @HttpCode(200)
  costPriceEffect(@CurrentAccess() access: Access, @Body() dto: PriceEffectDto) {
    return this.costs.priceEffect(access, dto);
  }

  @Post('costs/recalculate')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  recalculate(@CurrentAccess() access: Access, @Body() dto: RecalculateDto) {
    return this.costs.recalculate(access, dto);
  }

  @Get('costs/:id')
  cost(@CurrentAccess() access: Access, @Id() id: string, @Query() target: CostDetailQueryDto) {
    return this.costs.detail(access, id, target);
  }

  /** Ürün maliyetinin dönem başından bugüne neden değiştiği. */
  @Get('costs/:id/why')
  costWhy(@CurrentAccess() access: Access, @Id() id: string, @Query() q: CostWhyQueryDto) {
    return this.costs.why(access, id, q.days ?? 90);
  }

  @Get('products/:id/costs')
  productCosts(@CurrentAccess() access: Access, @Id() id: string) {
    return this.costs.productCosts(access, id);
  }

  @Post('products/:id/costs')
  @RequirePermission('STOCK_MANAGE')
  addCost(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CostRecordDto) {
    return this.costs.addCost(access, id, dto);
  }

  @Post('cost-records/:id/cancel')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  cancelCost(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.costs.cancelCost(access, id, dto);
  }

  @Get('products/:id/insights')
  insights(@CurrentAccess() access: Access, @Id() id: string) {
    return this.costs.insights(access, id);
  }

  // --- Satıştan düşüm ---

  @Get('sale-deduction/settings')
  saleSettings(@CurrentAccess() access: Access, @Query() q: BusinessIdQueryDto) {
    return this.sales.settings(access, q.businessId);
  }

  @Put('sale-deduction/settings')
  @RequirePermission('STOCK_MANAGE')
  saveSaleSettings(@CurrentAccess() access: Access, @Body() dto: SaleSettingsDto) {
    return this.sales.saveSettings(access, dto);
  }

  @Get('sale-deduction')
  saleSyncs(@CurrentAccess() access: Access, @Query() q: SaleSyncQueryDto) {
    return this.sales.list(access, q);
  }

  @Post('sale-deduction/backfill')
  @HttpCode(200)
  backfill(@CurrentAccess() access: Access, @Body() dto: BackfillDto) {
    return this.sales.backfill(access, dto);
  }

  // --- Envanter sayımı ---

  @Get('counts')
  countList(@CurrentAccess() access: Access, @Query() q: CountQueryDto) {
    return this.counts.list(access, q);
  }

  @Get('counts/export')
  async countExport(@CurrentAccess() access: Access, @Query() q: CountQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-counts', await this.counts.export(access, q, await requestLanguage()));
  }

  @Get('counts/check')
  countCheck(@CurrentAccess() access: Access, @Query() q: CountCheckQueryDto) {
    return this.counts.check(access, q);
  }

  @Get('counts/check/export')
  async countCheckExport(@CurrentAccess() access: Access, @Query() q: CountCheckQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-count-check', await this.counts.exportCheck(access, q, await requestLanguage()));
  }

  @Get('counts/suggestions')
  countSuggestions(@CurrentAccess() access: Access, @Query() q: CountSuggestQueryDto) {
    return this.counts.suggestions(access, q);
  }

  @Post('counts')
  createCounts(@CurrentAccess() access: Access, @Body() dto: CreateCountsDto) {
    return this.counts.create(access, dto);
  }

  @Get('counts/:id')
  count(@CurrentAccess() access: Access, @Id() id: string) {
    return this.counts.detail(access, id);
  }

  @Get('counts/:id/export')
  async countOneExport(@CurrentAccess() access: Access, @Id() id: string, @Query() q: FormatQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-count', await this.counts.exportOne(access, id, q.format, await requestLanguage()));
  }

  @Get('counts/:id/lines/:productId/why')
  countWhy(@CurrentAccess() access: Access, @Id() id: string, @Id('productId') productId: string) {
    return this.counts.why(access, id, productId);
  }

  @Get('counts/:id/scan')
  scan(@CurrentAccess() access: Access, @Id() id: string, @Query() q: ScanQueryDto) {
    return this.counts.scan(access, id, q.code);
  }

  @Post('counts/:id/entries')
  @HttpCode(200)
  countEntries(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CountEntriesDto) {
    return this.counts.enter(access, id, dto);
  }

  @Post('counts/:id/submit')
  @HttpCode(200)
  submitCount(@CurrentAccess() access: Access, @Id() id: string) {
    return this.counts.submit(access, id);
  }

  @Post('counts/:id/lines/approve')
  @HttpCode(200)
  approveCountLines(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CountApproveLinesDto) {
    return this.counts.approveLines(access, id, dto);
  }

  @Post('counts/:id/recount')
  @HttpCode(200)
  recountLine(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CountRecountDto) {
    return this.counts.recount(access, id, dto);
  }

  @Post('counts/:id/approve')
  @HttpCode(200)
  approveCount(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CountApproveDto) {
    return this.counts.approve(access, id, dto);
  }

  @Post('counts/:id/reopen')
  @HttpCode(200)
  reopenCount(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.counts.reopen(access, id, dto);
  }

  @Post('counts/:id/archive')
  @HttpCode(200)
  archiveCount(@CurrentAccess() access: Access, @Id() id: string) {
    return this.counts.setArchived(access, id, true);
  }

  @Post('counts/:id/restore')
  @HttpCode(200)
  restoreCount(@CurrentAccess() access: Access, @Id() id: string) {
    return this.counts.setArchived(access, id, false);
  }

  // --- Depo transferi ---

  @Get('transfers')
  transferList(@CurrentAccess() access: Access, @Query() q: TransferQueryDto) {
    return this.transfers.list(access, q);
  }

  @Get('transfers/export')
  async transferExport(@CurrentAccess() access: Access, @Query() q: TransferQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-transfers', await this.transfers.export(access, q, await requestLanguage()));
  }

  @Get('transfers/targets')
  transferTargets(@CurrentAccess() access: Access, @Query() q: TransferTargetsQueryDto) {
    return this.transfers.targets(access, q);
  }

  @Get('transfers/lot-options')
  transferLotOptions(@CurrentAccess() access: Access, @Query() q: TransferLotOptionsDto) {
    return this.transfers.lotOptions(access, q);
  }

  // --- Transfer fiyat kuralı ---

  @Get('transfer-price-rules')
  transferPriceRules(@CurrentAccess() access: Access) {
    return this.priceRules.list(access);
  }

  @Put('transfer-price-rules')
  saveTransferPriceRule(@CurrentAccess() access: Access, @Body() dto: TransferPriceRuleDto) {
    return this.priceRules.save(access, dto);
  }

  @Delete('transfer-price-rules/:id')
  @HttpCode(204)
  async removeTransferPriceRule(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.priceRules.remove(access, id);
  }

  /** Satırlara önerilen fiyat ve indirim. */
  @Post('transfers/prices')
  @HttpCode(200)
  transferPrices(@CurrentAccess() access: Access, @Body() dto: TransferPricesDto) {
    return this.transfers.prices(access, dto);
  }

  @Post('transfers')
  createTransfer(@CurrentAccess() access: Access, @Body() dto: CreateTransferDto) {
    return this.transfers.create(access, dto);
  }

  @Get('transfers/:id')
  transfer(@CurrentAccess() access: Access, @Id() id: string) {
    return this.transfers.detail(access, id);
  }

  @Put('transfers/:id')
  updateTransfer(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: TransferBodyDto) {
    return this.transfers.update(access, id, dto);
  }

  @Post('transfers/:id/receive')
  @HttpCode(200)
  receiveTransfer(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReceiveTransferDto) {
    return this.transfers.receive(access, id, dto);
  }

  @Post('transfers/:id/cancel')
  @HttpCode(200)
  cancelTransfer(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.transfers.cancel(access, id, dto);
  }

  @Post('transfers/:id/invoice')
  @HttpCode(200)
  invoiceTransfer(@CurrentAccess() access: Access, @Id() id: string) {
    return this.transfers.invoice(access, id);
  }

  // --- Raporlar ---

  @Get('consumption')
  consumption(@CurrentAccess() access: Access, @Query() q: ConsumptionQueryDto) {
    return this.reports.consumption(access, q);
  }

  @Get('consumption/export')
  async consumptionExport(@CurrentAccess() access: Access, @Query() q: ConsumptionQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-consumption', await this.reports.exportConsumption(access, q, await requestLanguage()));
  }

  @Get('usage')
  usage(@CurrentAccess() access: Access, @Query() q: UsageQueryDto) {
    return this.reports.usage(access, q);
  }

  /** Dönem sütunlu kullanım dosyası: toplam sütunları `usage` tablosuyla aynıdır. */
  @Get('usage/export')
  async usageExport(@CurrentAccess() access: Access, @Query() q: UsageExportQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-usage', await this.reports.exportUsage(access, q, await requestLanguage()));
  }
}
