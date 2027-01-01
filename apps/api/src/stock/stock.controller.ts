import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { TaskPhotoUploadInterceptor } from '../workforce/task-photo-upload.interceptor';
import { StockEntriesService } from './stock-entries.service';
import { StockLevelsService } from './stock-levels.service';
import { ExportFile, StockProductsService } from './stock-products.service';
import { StockSetupService } from './stock-setup.service';
import { StockWastesService, UploadedPhoto } from './stock-wastes.service';
import { WasteLimitsService } from './waste-limits.service';
import {
  AdjustDto,
  ArchivedQueryDto,
  BulkRequestableDto,
  BusinessQueryDto,
  CancelDto,
  CreateCategoryDto,
  CreateEntryDto,
  CreateNamedDto,
  CreateProductDto,
  CreateUnitDto,
  CreateWarehouseDto,
  CreateWastesDto,
  EntryQueryDto,
  ImportOpeningDto,
  ImportProductsDto,
  LevelQueryDto,
  NegativeQueryDto,
  ValueWhyQueryDto,
  MovementQueryDto,
  OpeningTemplateQueryDto,
  ProductListQueryDto,
  ReorderDto,
  ResetDto,
  ScopeQueryDto,
  UpdateCategoryDto,
  UpdateNamedDto,
  UpdateProductDto,
  UpdateUnitDto,
  UpdateWarehouseDto,
  WarehouseQueryDto,
  SaveWasteLimitsDto,
  WasteLimitQueryDto,
  WasteQueryDto,
} from './stock.dto';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/**
 * Stok (49. aşama, STOCK modülü). Miktarlar ürünün stok birimiyle, tutarlar
 * kuruşla taşınır.
 *
 * Tek izin isteyen uçlarda izin burada yazılıdır. Birkaç izinden birinin
 * yettiği uçlarda denetim serviste yapılır; modül kapalıysa orada da
 * 403 MODULE_DISABLED döner. Listelerin `/export` ucu aynı süzgeçlerle
 * CSV ya da Excel dosyası döner.
 */
@Controller('stock')
export class StockController {
  constructor(
    private readonly setup: StockSetupService,
    private readonly products: StockProductsService,
    private readonly levels: StockLevelsService,
    private readonly entries: StockEntriesService,
    private readonly wastes: StockWastesService,
    private readonly wasteLimits: WasteLimitsService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: ExportFile) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  @Get('meta')
  meta(@CurrentAccess() access: Access) {
    return this.setup.meta(access);
  }

  @Get('overview')
  overview(@CurrentAccess() access: Access, @Query() q: ScopeQueryDto) {
    return this.levels.overview(access, q, { outlook: true });
  }

  // --- Birimler ---

  @Get('units')
  units(@CurrentAccess() access: Access, @Query() q: ArchivedQueryDto) {
    return this.setup.units(access, q);
  }

  @Post('units')
  @RequirePermission('STOCK_MANAGE')
  createUnit(@CurrentAccess() access: Access, @Body() dto: CreateUnitDto) {
    return this.setup.createUnit(access, dto);
  }

  @Patch('units/:id')
  @RequirePermission('STOCK_MANAGE')
  updateUnit(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateUnitDto) {
    return this.setup.updateUnit(access, id, dto);
  }

  @Post('units/:id/archive')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  archiveUnit(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setUnitArchived(access, id, true);
  }

  @Post('units/:id/restore')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  restoreUnit(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setUnitArchived(access, id, false);
  }

  // --- Depolar ---

  @Get('warehouses')
  warehouses(@CurrentAccess() access: Access, @Query() q: WarehouseQueryDto) {
    return this.setup.warehouses(access, q);
  }

  @Post('warehouses')
  @RequirePermission('STOCK_MANAGE')
  createWarehouse(@CurrentAccess() access: Access, @Body() dto: CreateWarehouseDto) {
    return this.setup.createWarehouse(access, dto);
  }

  @Patch('warehouses/:id')
  @RequirePermission('STOCK_MANAGE')
  updateWarehouse(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateWarehouseDto) {
    return this.setup.updateWarehouse(access, id, dto);
  }

  @Post('warehouses/:id/archive')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  archiveWarehouse(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setWarehouseArchived(access, id, true);
  }

  @Post('warehouses/:id/restore')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  restoreWarehouse(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setWarehouseArchived(access, id, false);
  }

  // --- Kategoriler ---

  @Get('categories')
  categories(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.setup.categories(access, q);
  }

  @Post('categories')
  @RequirePermission('STOCK_MANAGE')
  createCategory(@CurrentAccess() access: Access, @Body() dto: CreateCategoryDto) {
    return this.setup.createCategory(access, dto);
  }

  @Post('categories/reorder')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  reorderCategories(@CurrentAccess() access: Access, @Body() dto: ReorderDto) {
    return this.setup.reorderCategories(access, dto);
  }

  @Patch('categories/:id')
  @RequirePermission('STOCK_MANAGE')
  updateCategory(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateCategoryDto) {
    return this.setup.updateCategory(access, id, dto);
  }

  @Post('categories/:id/archive')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  archiveCategory(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setCategoryArchived(access, id, true);
  }

  @Post('categories/:id/restore')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  restoreCategory(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setCategoryArchived(access, id, false);
  }

  // --- Zayi nedenleri ---

  @Get('waste-reasons')
  wasteReasons(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.setup.wasteReasons(access, q);
  }

  @Post('waste-reasons')
  @RequirePermission('STOCK_MANAGE')
  createWasteReason(@CurrentAccess() access: Access, @Body() dto: CreateNamedDto) {
    return this.setup.createWasteReason(access, dto);
  }

  @Patch('waste-reasons/:id')
  @RequirePermission('STOCK_MANAGE')
  updateWasteReason(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateNamedDto) {
    return this.setup.updateWasteReason(access, id, dto);
  }

  @Post('waste-reasons/:id/archive')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  archiveWasteReason(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setWasteReasonArchived(access, id, true);
  }

  @Post('waste-reasons/:id/restore')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  restoreWasteReason(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setWasteReasonArchived(access, id, false);
  }

  // --- Ürün kartları ---

  @Get('products')
  listProducts(@CurrentAccess() access: Access, @Query() q: ProductListQueryDto) {
    return this.products.list(access, q);
  }

  /** Aynı süzgeçlerle dosya (`format=csv|xlsx`). */
  @Get('products/export')
  async listProductsExport(@CurrentAccess() access: Access, @Query() q: ProductListQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-products', await this.products.export(access, q, await requestLanguage()));
  }

  /** Ürün seçiciler (giriş, zayi, düzeltme) için hafif liste: ad, kod, barkod, birim. */
  @Get('products/lookup')
  lookupProducts(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.products.lookup(access, q.businessId);
  }

  /** Seçili kartları şube talebine açar ya da kapatır (hepsi ya da hiçbiri). */
  @Post('products/bulk-requestable')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  bulkRequestable(@CurrentAccess() access: Access, @Body() dto: BulkRequestableDto) {
    return this.products.bulkRequestable(access, dto);
  }

  @Post('products/import')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  importProducts(@CurrentAccess() access: Access, @Body() dto: ImportProductsDto) {
    return this.products.import(access, dto);
  }

  @Get('products/:id')
  product(@CurrentAccess() access: Access, @Id() id: string) {
    return this.products.detail(access, id);
  }

  @Post('products')
  @RequirePermission('STOCK_MANAGE')
  createProduct(@CurrentAccess() access: Access, @Body() dto: CreateProductDto) {
    return this.products.create(access, dto);
  }

  @Patch('products/:id')
  @RequirePermission('STOCK_MANAGE')
  updateProduct(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateProductDto) {
    return this.products.update(access, id, dto);
  }

  @Post('products/:id/archive')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  archiveProduct(@CurrentAccess() access: Access, @Id() id: string) {
    return this.products.setArchived(access, id, true);
  }

  @Post('products/:id/restore')
  @HttpCode(200)
  @RequirePermission('STOCK_MANAGE')
  restoreProduct(@CurrentAccess() access: Access, @Id() id: string) {
    return this.products.setArchived(access, id, false);
  }

  // --- Stok durumu, düzeltme, sıfırlama ---

  @Get('levels')
  status(@CurrentAccess() access: Access, @Query() q: LevelQueryDto) {
    return this.levels.status(access, q);
  }

  /** Eksiye düşen malzemeler ve olası nedenleri (docs/sozlesme/eksi-stok-nedeni.md). */
  /** Rafta bekleyen para: hiç çıkmayan ya da çok uzun yetecek mal. */
  @Get('levels/idle')
  idle(@CurrentAccess() access: Access, @Query() q: ScopeQueryDto) {
    return this.levels.idle(access, q);
  }

  @Get('levels/negative')
  negative(@CurrentAccess() access: Access, @Query() q: NegativeQueryDto) {
    return this.levels.negative(access, q);
  }

  @Get('levels/value-why')
  valueWhy(@CurrentAccess() access: Access, @Query() q: ValueWhyQueryDto) {
    return this.levels.valueWhy(access, q);
  }

  /** Aynı süzgeçlerle dosya (`format=csv|xlsx`). */
  @Get('levels/export')
  async statusExport(@CurrentAccess() access: Access, @Query() q: LevelQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-levels', await this.levels.statusExport(access, q, await requestLanguage()));
  }

  /** Elle düzeltme: yeni toplam verilir, fark gerekçesiyle ayrı bir hareket olarak yazılır. */
  @Post('adjustments')
  @HttpCode(200)
  @RequirePermission('STOCK_ADJUST')
  adjust(@CurrentAccess() access: Access, @Body() dto: AdjustDto) {
    return this.levels.adjust(access, dto);
  }

  /** Depoyu sıfırlar (tehlikeli toplu işlem): onay sözcüğü ve gerekçe ister. */
  @Post('reset')
  @HttpCode(200)
  @RequirePermission('STOCK_ADJUST')
  reset(@CurrentAccess() access: Access, @Body() dto: ResetDto) {
    return this.levels.reset(access, dto);
  }

  @Get('opening/template')
  @RequirePermission('STOCK_ADJUST')
  async openingTemplate(@CurrentAccess() access: Access, @Query() q: OpeningTemplateQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-opening-template', await this.levels.openingTemplate(access, q.warehouseId, q.format, await requestLanguage()));
  }

  @Post('opening/import')
  @HttpCode(200)
  @RequirePermission('STOCK_ADJUST')
  importOpening(@CurrentAccess() access: Access, @Body() dto: ImportOpeningDto) {
    return this.levels.importOpening(access, dto);
  }

  // --- Hareket defteri ---

  @Get('movements')
  movements(@CurrentAccess() access: Access, @Query() q: MovementQueryDto) {
    return this.levels.movements(access, q);
  }

  /** Aynı süzgeçlerle dosya (`format=csv|xlsx`). */
  @Get('movements/export')
  async movementsExport(@CurrentAccess() access: Access, @Query() q: MovementQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-movements', await this.levels.movementsExport(access, q, await requestLanguage()));
  }

  // --- Stok girişi ---

  @Get('entries')
  listEntries(@CurrentAccess() access: Access, @Query() q: EntryQueryDto) {
    return this.entries.list(access, q);
  }

  /** Aynı süzgeçlerle dosya (`format=csv|xlsx`). */
  @Get('entries/export')
  async listEntriesExport(@CurrentAccess() access: Access, @Query() q: EntryQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-entries', await this.entries.export(access, q, await requestLanguage()));
  }

  /** Yeni girişte alışılmış mal: tedarikçiden genelde alınanlar ve olağan miktarlar. */
  @Get('entries/usual')
  @RequirePermission('STOCK_ENTRY')
  usualEntries(@CurrentAccess() access: Access, @Query('warehouseId', new ParseUUIDPipe()) warehouseId: string) {
    return this.entries.usual(access, warehouseId);
  }

  @Get('entries/:id')
  entry(@CurrentAccess() access: Access, @Id() id: string) {
    return this.entries.detail(access, id);
  }

  @Post('entries')
  @RequirePermission('STOCK_ENTRY')
  createEntry(@CurrentAccess() access: Access, @Body() dto: CreateEntryDto) {
    return this.entries.create(access, dto);
  }

  @Post('entries/:id/cancel')
  @HttpCode(200)
  @RequirePermission('STOCK_ENTRY')
  cancelEntry(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CancelDto) {
    return this.entries.cancel(access, id, dto);
  }

  // --- Atık / zayi ---

  @Get('wastes')
  listWastes(@CurrentAccess() access: Access, @Query() q: WasteQueryDto) {
    return this.wastes.list(access, q);
  }

  /** Aynı süzgeçlerle dönemin zayi tutarı önceki dönemden neden farklı. */
  @Get('wastes/why')
  wasteWhy(@CurrentAccess() access: Access, @Query() q: WasteQueryDto) {
    return this.wastes.why(access, q);
  }

  /** Son 30 tam günde zayinin ciroya oranı ve şubenin sınırı (docs/sozlesme/zayi-siniri.md). */
  @Get('wastes/limits')
  listWasteLimits(@CurrentAccess() access: Access, @Query() q: WasteLimitQueryDto) {
    return this.wasteLimits.list(access, q);
  }

  @Put('wastes/limits')
  saveWasteLimits(@CurrentAccess() access: Access, @Body() dto: SaveWasteLimitsDto) {
    return this.wasteLimits.save(access, dto);
  }

  /** Son dört haftada hep aynı gün atılan ürünler. */
  @Get('wastes/weekdays')
  wasteWeekdays(@CurrentAccess() access: Access, @Query() q: WasteQueryDto) {
    return this.wastes.weekdays(access, q);
  }

  /** Aynı süzgeçlerle dosya (`format=csv|xlsx`). */
  @Get('wastes/export')
  async listWastesExport(@CurrentAccess() access: Access, @Query() q: WasteQueryDto, @Res() res: Response) {
    await this.send(access, res, 'stock-wastes', await this.wastes.export(access, q, await requestLanguage()));
  }

  @Post('wastes')
  @RequirePermission('STOCK_WASTE')
  createWastes(@CurrentAccess() access: Access, @Body() dto: CreateWastesDto) {
    return this.wastes.create(access, dto);
  }

  @Post('wastes/:id/cancel')
  @HttpCode(200)
  @RequirePermission('STOCK_WASTE')
  cancelWaste(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CancelDto) {
    return this.wastes.cancel(access, id, dto);
  }

  /** Zayi fotoğrafı (`multipart/form-data`, alan adı `photo`). Kayıt başına bir fotoğraf. */
  @Post('wastes/:id/photo')
  @HttpCode(200)
  @UseInterceptors(TaskPhotoUploadInterceptor)
  setWastePhoto(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: UploadedPhoto | undefined) {
    return this.wastes.setPhoto(access, id, file);
  }

  @Get('wastes/:id/photo')
  async wastePhoto(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    const file = await this.wastes.photo(access, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.end(file.data);
  }

  @Delete('wastes/:id/photo')
  @HttpCode(204)
  async removeWastePhoto(@CurrentAccess() access: Access, @Id() id: string) {
    await this.wastes.removePhoto(access, id);
  }
}
