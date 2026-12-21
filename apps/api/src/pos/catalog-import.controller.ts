import { Body, Controller, Get, HttpCode, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PosCatalogExportService } from './catalog-export.service';
import { CatalogExportQueryDto, ProductImportDto } from './catalog-import.dto';
import { PosCatalogImportService } from './catalog-import.service';

/** Excel ile yeni ürün içe aktarma ve tam katalog dışa aktarımı. */
@Controller('pos')
export class PosCatalogImportController {
  constructor(
    private readonly importer: PosCatalogImportService,
    private readonly exporter: PosCatalogExportService,
  ) {}

  @Post('menu/items-import')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  importProducts(@CurrentAccess() access: Access, @Body() dto: ProductImportDto) {
    return this.importer.importProducts(access, dto);
  }

  @Get('menu/export')
  @RequirePermission('POS_MANAGE')
  async exportCatalog(@CurrentAccess() access: Access, @Query() q: CatalogExportQueryDto, @Res() res: Response) {
    const file = await this.exporter.exportCatalog(access, q);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.body);
  }
}
