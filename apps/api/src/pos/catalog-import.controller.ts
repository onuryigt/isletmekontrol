import { Body, Controller, Get, HttpCode, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PosCatalogExportService } from './catalog-export.service';
import { CatalogExportQueryDto, ProductImportDto } from './catalog-import.dto';
import { PosCatalogImportService } from './catalog-import.service';
import { MenuSampleImportDto, MenuSamplesQueryDto } from './menu-samples.dto';
import { PosMenuSamplesService } from './menu-samples.service';

/** Excel ile yeni ürün içe aktarma, örnek menü ve tam katalog dışa aktarımı. */
@Controller('pos')
export class PosCatalogImportController {
  constructor(
    private readonly importer: PosCatalogImportService,
    private readonly exporter: PosCatalogExportService,
    private readonly samples: PosMenuSamplesService,
  ) {}

  @Post('menu/items-import')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  importProducts(@CurrentAccess() access: Access, @Body() dto: ProductImportDto) {
    return this.importer.importProducts(access, dto);
  }

  @Get('menu/samples')
  @RequirePermission('POS_MANAGE')
  menuSamples(@CurrentAccess() access: Access, @Query() q: MenuSamplesQueryDto) {
    return this.samples.list(access, q.businessId);
  }

  @Post('menu/samples/import')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  importSample(@CurrentAccess() access: Access, @Body() dto: MenuSampleImportDto) {
    return this.samples.import(access, dto);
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
