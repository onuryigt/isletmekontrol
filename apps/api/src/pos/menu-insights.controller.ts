import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { CHANNELS } from './delivery/delivery.dto';
import { PosMenuInsightsService } from './menu-insights.service';

export class MenuPreviewQueryDto {
  @IsUUID() branchId!: string;
  @IsOptional() @IsString() @IsIn(CHANNELS) channel?: string;
}

export class BranchMatrixQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() itemId?: string;
}

export class OptionSalesQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}

/** Üstünlük turu (menü): satış ekranı ön izlemesi, şube fiyat matrisi, versiyon ulaşma durumu, seçenek satışları. */
@Controller('pos')
@RequirePermission('POS_MANAGE')
export class PosMenuInsightsController {
  constructor(private readonly insights: PosMenuInsightsService) {}

  @Get('menu/preview')
  preview(@CurrentAccess() access: Access, @Query() q: MenuPreviewQueryDto) {
    return this.insights.preview(access, q.branchId, q.channel);
  }

  @Get('menu/branch-matrix')
  matrix(@CurrentAccess() access: Access, @Query() q: BranchMatrixQueryDto) {
    return this.insights.matrix(access, q.businessId, q.itemId);
  }

  @Get('price-versions/:id/reach')
  reach(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.insights.reach(access, id);
  }

  @Get('options/sales')
  optionSales(@CurrentAccess() access: Access, @Query() q: OptionSalesQueryDto) {
    return this.insights.optionSales(access, q.businessId, q.days ?? 30);
  }
}
