import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PosCatalogD1bService } from './catalog-d1b.service';
import { PosItemImageInterceptor } from './catalog-tools.controller';
import type { ImageUpload } from './catalog-tools.service';
import { CopyCategoryDto, HideBarcodeDto, KeepPriceDto, ItemSalesQueryDto, MenuSalesQueryDto, PriceBatchQueryDto } from './d1b.dto';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** D1b: katalog kopyalama, satış özeti, kategori görseli, toplu fiyatın geri alınması. */
@Controller('pos')
export class PosCatalogD1bController {
  constructor(private readonly d1b: PosCatalogD1bService) {}

  @Post('menu/items/:id/copy')
  @RequirePermission('POS_MANAGE')
  copyItem(@CurrentAccess() access: Access, @Id() id: string) {
    return this.d1b.copyItem(access, id);
  }

  @Post('menu/categories/:id/copy')
  @RequirePermission('POS_MANAGE')
  copyCategory(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CopyCategoryDto) {
    return this.d1b.copyCategory(access, id, dto);
  }

  @Get('menu/items/:id/sales')
  @RequirePermission('POS_MANAGE')
  itemSales(@CurrentAccess() access: Access, @Id() id: string, @Query() q: ItemSalesQueryDto) {
    return this.d1b.itemSales(access, id, q.days ?? 30);
  }

  @Get('menu/sales')
  @RequirePermission('POS_MANAGE')
  menuSales(@CurrentAccess() access: Access, @Query() q: MenuSalesQueryDto) {
    return this.d1b.menuSales(access, q.businessId, q.days ?? 30);
  }

  /** Kasada elle yazılıp sık satılan ürünler. */
  @Get('menu/custom-sales')
  @RequirePermission('POS_MANAGE')
  customSales(@CurrentAccess() access: Access, @Query() q: PriceBatchQueryDto) {
    return this.d1b.customSales(access, q.businessId);
  }

  /** Fiyatı satışta sorulan ama hep aynı yazılan ürünler. */
  @Get('menu/steady-prices')
  @RequirePermission('POS_MANAGE')
  steadyPrices(@CurrentAccess() access: Access, @Query() q: PriceBatchQueryDto) {
    return this.d1b.steadyPrices(access, q.businessId);
  }

  @Post('menu/steady-prices/keep')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  keepPrice(@CurrentAccess() access: Access, @Body() dto: KeepPriceDto) {
    return this.d1b.keepPrice(access, dto.businessId, dto.itemId, dto.price);
  }

  /** Kasada okutulup hiçbir üründe bulunamayan barkodlar. */
  @Get('menu/unknown-barcodes')
  @RequirePermission('POS_MANAGE')
  unknownBarcodes(@CurrentAccess() access: Access, @Query() q: PriceBatchQueryDto) {
    return this.d1b.unknownBarcodes(access, q.businessId);
  }

  @Post('menu/unknown-barcodes/hide')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  hideBarcode(@CurrentAccess() access: Access, @Body() dto: HideBarcodeDto) {
    return this.d1b.hideBarcode(access, dto.businessId, dto.barcode, dto.hidden ?? true);
  }

  @Post('menu/categories/:id/image')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  @UseInterceptors(PosItemImageInterceptor)
  setCategoryImage(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: ImageUpload | undefined) {
    return this.d1b.setCategoryImage(access, id, file);
  }

  @Delete('menu/categories/:id/image')
  @RequirePermission('POS_MANAGE')
  removeCategoryImage(@CurrentAccess() access: Access, @Id() id: string) {
    return this.d1b.removeCategoryImage(access, id);
  }

  // menu2 (M40): ürünün kiosk görseli
  @Post('menu/items/:id/kiosk-image')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  @UseInterceptors(PosItemImageInterceptor)
  setItemKioskImage(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: ImageUpload | undefined) {
    return this.d1b.setItemKioskImage(access, id, file);
  }

  @Delete('menu/items/:id/kiosk-image')
  @RequirePermission('POS_MANAGE')
  removeItemKioskImage(@CurrentAccess() access: Access, @Id() id: string) {
    return this.d1b.removeItemKioskImage(access, id);
  }

  @Get('staff/:membershipId/pin-status')
  @RequirePermission('POS_MANAGE')
  pinStatus(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string) {
    return this.d1b.pinStatus(access, membershipId);
  }

  @Get('menu/price-batches/last')
  @RequirePermission('POS_MANAGE')
  lastBatch(@CurrentAccess() access: Access, @Query() q: PriceBatchQueryDto) {
    return this.d1b.lastBatch(access, q.businessId);
  }

  @Post('menu/price-batches/:id/undo')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  undoBatch(@CurrentAccess() access: Access, @Id() id: string) {
    return this.d1b.undoBatch(access, id);
  }
}
