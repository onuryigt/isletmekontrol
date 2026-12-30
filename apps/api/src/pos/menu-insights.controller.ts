import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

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
  /** Bağlı fiyat listeleri ve bölüm fiyatları da gelsin. */
  @IsOptional() @IsIn(['1']) areas?: '1';
}

const given = (_: unknown, v: unknown) => v !== undefined;
const value = (_: unknown, v: unknown) => v !== undefined && v !== null;

/** Tablonun değişen hücresi; yalnız gönderilen alan değişir. */
export class MatrixCellDto {
  @IsUUID() itemId!: string;
  @IsUUID() branchId!: string;
  /** null: merkez fiyatına döner. */
  @ValidateIf(value) @IsInt() @Min(0) @Max(100_000_000) price?: number | null;
  @ValidateIf(given) @IsBoolean() available?: boolean;
  /** Ekranda görülen şube fiyatı (şubeye özel değilse null); tutmazsa hiçbir hücre yazılmaz. */
  @ValidateIf(value) @IsInt() was?: number | null;
}

export class MatrixSaveDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => MatrixCellDto) cells!: MatrixCellDto[];
  @ValidateIf(value) @Transform(({ value: v }: { value: unknown }) => (typeof v === 'string' ? v.trim() : v)) @IsString() @Length(0, 200) reason?: string | null;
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
    return this.insights.matrix(access, q.businessId, q.itemId, q.areas === '1');
  }

  @Put('menu/branch-matrix')
  saveMatrix(@CurrentAccess() access: Access, @Body() dto: MatrixSaveDto) {
    return this.insights.saveMatrix(access, dto);
  }

  @Get('menu/items/:id/bought-together')
  boughtTogether(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.insights.boughtTogether(access, id);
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
