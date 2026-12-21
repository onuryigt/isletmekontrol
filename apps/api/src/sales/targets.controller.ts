import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { ImportSalesTargetsDto, SetSalesTargetDto } from './dto';
import { SalesTargetsService } from './targets.service';

/** Şube ciro hedefleri. Şube kapsamı serviste denetlenir. */
@Controller('sales-targets')
export class SalesTargetsController {
  constructor(private readonly targets: SalesTargetsService) {}

  @RequirePermission('SALES_VIEW')
  @Get()
  list(@CurrentAccess() access: Access) {
    return this.targets.list(access);
  }

  /** Hedefler Excel dosyası (ikinci sayfada son 4 haftanın gerçekleşen ortalaması). */
  @RequirePermission('SALES_VIEW')
  @Get('export')
  async export(@CurrentAccess() access: Access, @Res() res: Response) {
    const out = await this.targets.exportTargets(access);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(out.body);
  }

  /** Dosyadan okunan tabloyla hedefleri günceller; `dryRun` ile önizleme. */
  @RequirePermission('SALES_MANAGE')
  @Post('import')
  @HttpCode(200)
  import(@CurrentAccess() access: Access, @Body() dto: ImportSalesTargetsDto) {
    return this.targets.importTargets(access, dto);
  }

  @RequirePermission('SALES_MANAGE')
  @Put(':branchId')
  set(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: SetSalesTargetDto) {
    return this.targets.set(access, branchId, dto);
  }

  @RequirePermission('SALES_MANAGE')
  @Delete(':branchId')
  remove(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string) {
    return this.targets.remove(access, branchId);
  }
}
