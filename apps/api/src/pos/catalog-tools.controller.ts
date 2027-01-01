import { Body, CallHandler, Controller, Delete, ExecutionContext, Get, HttpCode, Injectable, NestInterceptor, Param, ParseUUIDPipe, PayloadTooLargeException, Post, Put, Query, Res, Type, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Observable } from 'rxjs';

import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { MAX_ITEM_IMAGE_BYTES } from './catalog-extras';
import { ImageUpload, PosCatalogToolsService } from './catalog-tools.service';
import { NewItemService } from './new-item.service';
import { PriceEffectService } from './price-effect.service';
import { BulkPriceDto, BarcodeQueryDto, PriceImportDto, PriceListQueryDto, SchedulePriceDto } from './pos.dto';
import { StockOutSummaryQueryDto } from './pos3.dto';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Ürün görseli yükleme (`multipart/form-data`, alan adı `file`); 2 MB üstü Türkçe 413. */
@Injectable()
export class PosItemImageInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FileInterceptor('file', { limits: { fileSize: MAX_ITEM_IMAGE_BYTES, files: 1, fields: 2, parts: 3 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'Ürün görseli en fazla 2 MB olabilir.' });
      throw e;
    }
  }
}

/**
 * POS-1b: satış kataloğunun toplu araçları (ileri tarihli fiyat, toplu
 * fiyat/KDV, Excel ile fiyat, fiyat geçmişi, iç barkod, ürün görseli).
 */
@Controller('pos')
export class PosCatalogToolsController {
  constructor(
    private readonly tools: PosCatalogToolsService,
    private readonly effects: PriceEffectService,
    private readonly fresh: NewItemService,
  ) {}

  /** Fiyatı artan ürünlerin zamdan önceki ve sonraki satışı. */
  @Get('menu/price-effects')
  @RequirePermission('SALES_VIEW')
  priceEffects(@CurrentAccess() access: Access, @Query() q: StockOutSummaryQueryDto) {
    return this.effects.list(access, q.businessId);
  }

  /** Son aylarda eklenen ürünler tuttu mu. */
  @Get('menu/new-items')
  @RequirePermission('SALES_VIEW')
  newItems(@CurrentAccess() access: Access, @Query() q: StockOutSummaryQueryDto) {
    return this.fresh.list(access, q.businessId);
  }

  @Put('menu/items/bulk')
  @RequirePermission('POS_MANAGE')
  bulk(@CurrentAccess() access: Access, @Body() dto: BulkPriceDto) {
    return this.tools.bulkUpdate(access, dto);
  }

  /** Kayıttan önce: aynı gövde, aynı sayılar; son 7 günde fiyatı artmış ürünler. */
  @Post('menu/items/bulk/preview')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  bulkPreview(@CurrentAccess() access: Access, @Body() dto: BulkPriceDto) {
    return this.tools.bulkUpdate(access, dto, new Date(), true);
  }

  @Post('menu/items/:id/scheduled-prices')
  @RequirePermission('POS_MANAGE')
  schedule(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SchedulePriceDto) {
    return this.tools.schedulePrice(access, id, dto);
  }

  @Delete('menu/scheduled-prices/:id')
  @RequirePermission('POS_MANAGE')
  cancelSchedule(@CurrentAccess() access: Access, @Id() id: string) {
    return this.tools.cancelSchedule(access, id);
  }

  @Get('menu/items/:id/price-history')
  @RequirePermission('POS_MANAGE')
  history(@CurrentAccess() access: Access, @Id() id: string) {
    return this.tools.priceHistory(access, id);
  }

  @Post('menu/barcodes/generate')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  barcode(@CurrentAccess() access: Access, @Query() q: BarcodeQueryDto) {
    return this.tools.generateBarcode(access, q.businessId, q.format);
  }

  @Get('menu/price-list')
  @RequirePermission('POS_MANAGE')
  async priceList(@CurrentAccess() access: Access, @Query() q: PriceListQueryDto, @Res() res: Response) {
    const file = await this.tools.exportPriceList(access, q);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.body);
  }

  @Post('menu/price-import')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  importPrices(@CurrentAccess() access: Access, @Body() dto: PriceImportDto) {
    return this.tools.importPrices(access, dto);
  }

  @Post('menu/items/:id/image')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  @UseInterceptors(PosItemImageInterceptor)
  setImage(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: ImageUpload | undefined) {
    return this.tools.setImage(access, id, file);
  }

  @Delete('menu/items/:id/image')
  @RequirePermission('POS_MANAGE')
  removeImage(@CurrentAccess() access: Access, @Id() id: string) {
    return this.tools.removeItemImage(access, id);
  }
}

/** Ürün görselleri: satış terminali ve menüler `<img>` ile oturumsuz okur. */
@Controller('pos/images')
@Public()
export class PosImagesController {
  constructor(private readonly tools: PosCatalogToolsService) {}

  @Get(':accountId/:file')
  async image(@Param('accountId') accountId: string, @Param('file') file: string, @Res() res: Response) {
    const img = await this.tools.imageFile(accountId, file);
    res.setHeader('Content-Type', img.mime);
    res.setHeader('Content-Length', String(img.data.length));
    // Dosya adı her yüklemede değişir: içerik hiç değişmez, uzun süre önbelleklenir.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.end(img.data);
  }
}
