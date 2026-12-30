/** POS-6: ürün etiketi uçları (panel, POS_MANAGE). Bkz. labels.service.ts. */
import { Body, Controller, Get, HttpCode, Post, Query, Res } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { Response } from 'express';

import { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PDF_MIME } from '../../pdf/pdf';
import { LABEL_ORIENTATIONS, LABEL_TEXT, type LabelOrientation, type LabelSize } from './print-settings';
import { PosLabelsService } from './labels.service';

export class LabelItemDto {
  @IsUUID() menuItemId!: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) copies?: number;
}

export class LabelFieldsDto {
  @IsOptional() @IsBoolean() name?: boolean;
  @IsOptional() @IsBoolean() price?: boolean;
  @IsOptional() @IsBoolean() unitPrice?: boolean;
  @IsOptional() @IsBoolean() barcode?: boolean;
}

/** Yazıların boyutu, yüzde. */
export class LabelTextSizeDto {
  @IsOptional() @IsInt() @Min(LABEL_TEXT.min) @Max(LABEL_TEXT.max) name?: number;
  @IsOptional() @IsInt() @Min(LABEL_TEXT.min) @Max(LABEL_TEXT.max) price?: number;
  @IsOptional() @IsInt() @Min(LABEL_TEXT.min) @Max(LABEL_TEXT.max) unitPrice?: number;
  @IsOptional() @IsInt() @Min(LABEL_TEXT.min) @Max(LABEL_TEXT.max) barcode?: number;
}

export class LabelsPdfDto {
  @IsOptional() @IsUUID() businessId?: string;
  /** Şube fiyatı için; verilmezse işletmenin varsayılan fiyatı. */
  @IsOptional() @IsUUID() branchId?: string;
  /** 'A4' ya da en x boy, mm ('58x30'; sınırlar serviste). Verilmezse işletmede son kullanılan ölçü. */
  @IsOptional() @IsString() @MaxLength(10) size?: LabelSize;
  /** Verilmezse ölçü değişmediyse son kullanılan yön, değiştiyse HORIZONTAL. */
  @IsOptional() @IsIn([...LABEL_ORIENTATIONS]) orientation?: LabelOrientation;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => LabelItemDto) items!: LabelItemDto[];
  @IsOptional() @ValidateNested() @Type(() => LabelFieldsDto) fields?: LabelFieldsDto;
  /** Verilmeyen boy son kullanılandır. */
  @IsOptional() @ValidateNested() @Type(() => LabelTextSizeDto) textSize?: LabelTextSizeDto;
}

export class LabelsPrintDto extends LabelsPdfDto {
  @IsUUID() printerId!: string;
  @IsUUID() clientRequestId!: string;
}

export class LabelsChangedQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

@Controller('pos/labels')
export class PosLabelsController {
  constructor(private readonly labels: PosLabelsService) {}

  @Post('print')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  print(@CurrentAccess() access: Access, @Body() dto: LabelsPrintDto) {
    return this.labels.print(access, dto);
  }

  @Post('pdf')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  async pdf(@CurrentAccess() access: Access, @Body() dto: LabelsPdfDto, @Res() res: Response) {
    const file = await this.labels.pdf(access, dto);
    res.setHeader('Content-Type', PDF_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Label-Count', String(file.count));
    res.setHeader('X-Page-Count', String(file.pages));
    res.setHeader('X-Label-Size', file.size);
    res.setHeader('X-Label-Orientation', file.orientation);
    res.send(file.body);
  }

  /** Son basımdan beri fiyatı değişen ürünler ve son kullanılan ölçü. */
  @Get('changed')
  @RequirePermission('POS_MANAGE')
  changed(@CurrentAccess() access: Access, @Query() q: LabelsChangedQueryDto) {
    return this.labels.changed(access, q.businessId, q.branchId);
  }
}
