import { Controller, Get, Query } from '@nestjs/common';
import { IsUUID } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { TableFitService } from './table-fit.service';

class TableFitQueryDto {
  @IsUUID() branchId!: string;
}

@Controller('pos')
export class TableFitController {
  constructor(private readonly fits: TableFitService) {}

  /** Masalar doluyken sandalyelerin ne kadarı boş, kaç masayı bölmek yer açar. */
  @Get('tables/fit')
  @RequirePermission('SALES_VIEW')
  fit(@CurrentAccess() access: Access, @Query() q: TableFitQueryDto) {
    return this.fits.find(access, q.branchId);
  }
}
