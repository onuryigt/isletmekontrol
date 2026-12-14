/** POS-6: yazdırma ayarları uçları (panel, POS_MANAGE). Bkz. print-settings.service.ts. */
import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsIn, IsObject, IsOptional, IsUUID, ValidateIf } from 'class-validator';

import { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PRINT_PRESETS, type PrintPreset } from './print-settings';
import { PRINT_CHANNELS, PRINT_EVENTS, type PrintChannel, type PrintEvent } from './print-types';
import { PosPrintSettingsService } from './print-settings.service';

export class PrintSettingsQueryDto {
  @IsUUID() businessId!: string;
}

export class PutPrintSettingsDto {
  @IsUUID() businessId!: string;
  /** Değiştirilen anahtarlar (null: varsayılana döner). */
  @IsOptional() @IsObject() values?: Record<string, unknown>;
  /** Tam kural tablosu; null: ayarlardan türetilen tabloya dön. */
  @IsOptional() @ValidateIf((_: unknown, v: unknown) => v !== null) @IsArray() @ArrayMaxSize(50) rules?: unknown[] | null;
}

export class PrintPresetDto {
  @IsUUID() businessId!: string;
  @IsIn([...PRINT_PRESETS]) preset!: PrintPreset;
}

export class PreviewRuleDto {
  @IsUUID() businessId!: string;
  @IsUUID() branchId!: string;
  @IsIn([...PRINT_EVENTS]) event!: PrintEvent;
  @IsIn([...PRINT_CHANNELS]) channel!: PrintChannel;
  /** Kaydedilmemiş tabloyla ön izleme (verilmezse saklı tablo). */
  @IsOptional() @IsArray() @ArrayMaxSize(50) rules?: unknown[];
}

@Controller('pos/print-settings')
export class PosPrintSettingsController {
  constructor(private readonly settings: PosPrintSettingsService) {}

  @Get()
  @RequirePermission('POS_MANAGE')
  get(@CurrentAccess() access: Access, @Query() q: PrintSettingsQueryDto) {
    return this.settings.get(access, q.businessId);
  }

  @Put()
  @RequirePermission('POS_MANAGE')
  put(@CurrentAccess() access: Access, @Body() dto: PutPrintSettingsDto) {
    return this.settings.put(access, dto);
  }

  /** Senaryo başına hazır set (CAFE, RESTAURANT, DELIVERY_KITCHEN). */
  @Post('preset')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  preset(@CurrentAccess() access: Access, @Body() dto: PrintPresetDto) {
    return this.settings.preset(access, dto.businessId, dto.preset);
  }

  /** "Bu kural şu fişleri basar": olay × kanal için yazıcılar ve kopyalar. */
  @Post('preview-rule')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  previewRule(@CurrentAccess() access: Access, @Body() dto: PreviewRuleDto) {
    return this.settings.previewRule(access, dto);
  }
}
