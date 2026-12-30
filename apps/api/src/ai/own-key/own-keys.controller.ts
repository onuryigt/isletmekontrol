/**
 * Kendi yapay zekâ anahtarı uçları. Yalnız yapay zekâ yöneticisi (AI_MANAGE);
 * modül kapalıyken izin denetimi MODULE_DISABLED döner. Anahtar hiçbir uçtan
 * geri dönmez.
 */
import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNumber, IsObject, IsOptional, IsString, Length, Max, MaxLength, Min, ValidateIf } from 'class-validator';

import { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { RateLimit } from '../../common/rate-limit';
import { OwnKeysService } from './own-keys.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SaveOwnKeyDto {
  /** Boş ya da yoksa kayıtlı anahtar korunur (yalnız model değişir). */
  @IsOptional() @IsString() @MaxLength(260) @Transform(trim) apiKey?: string;
  @IsString() @Length(1, 128) @Transform(trim) model!: string;
  @IsOptional() @IsBoolean() activate?: boolean;
  /** Görev başına model: { ASSISTANT?, INVOICE_READ?, SHIFT_EXPLAIN? }; boş değer ana modeli kullanır. Değerler serviste denetlenir. */
  @IsOptional() @IsObject() taskModels?: Record<string, string | null>;
  /** Görev başına düşünme derinliği; boş değer varsayılanı kullanır. */
  @IsOptional() @IsObject() taskEfforts?: Record<string, string | null>;
}

/** u-ai: aylık harcama tavanı; `monthlyCapUsd: null` tavanı kaldırır. */
export class OwnKeyCapDto {
  @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1_000_000) monthlyCapUsd!: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000) inputPricePerMillionUsd?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000) outputPricePerMillionUsd?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(99) warnPercent?: number;
}

export class ChatModelsDto {
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(128, { each: true }) add?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(128, { each: true }) remove?: string[];
}

@Controller('ai/own-keys')
export class OwnKeysController {
  constructor(private readonly keys: OwnKeysService) {}

  @Get()
  @RequirePermission('AI_MANAGE')
  @Header('Cache-Control', 'no-store')
  list(@CurrentAccess() access: Access) {
    return this.keys.list(access);
  }

  /** Modellerin bu işletmede ölçülen süresi ve sağlayıcının liste fiyatı. */
  @Get('comparison')
  @RequirePermission('AI_MANAGE')
  @Header('Cache-Control', 'no-store')
  comparison(@CurrentAccess() access: Access) {
    return this.keys.comparison(access);
  }

  @Put(':provider')
  @RequirePermission('AI_MANAGE')
  @Header('Cache-Control', 'no-store')
  @RateLimit({ name: 'ai-own-key-save', by: ['user'], limit: 10, windowSec: 60 })
  save(@CurrentAccess() access: Access, @Param('provider') provider: string, @Body() dto: SaveOwnKeyDto) {
    return this.keys.save(access, provider, dto);
  }

  @Put(':provider/cap')
  @RequirePermission('AI_MANAGE')
  @Header('Cache-Control', 'no-store')
  setCap(@CurrentAccess() access: Access, @Param('provider') provider: string, @Body() dto: OwnKeyCapDto) {
    return this.keys.setCap(access, provider, dto);
  }

  /** Sohbette seçilebilen modeller; listeye yeni giren model kaydedilmeden sınanır. */
  @Put(':provider/chat-models')
  @RequirePermission('AI_MANAGE')
  @Header('Cache-Control', 'no-store')
  @RateLimit({ name: 'ai-own-key-chat-models', by: ['user'], limit: 20, windowSec: 60 })
  setChatModels(@CurrentAccess() access: Access, @Param('provider') provider: string, @Body() dto: ChatModelsDto) {
    return this.keys.setChatModels(access, provider, dto);
  }

  @Post(':provider/test')
  @HttpCode(200)
  @RequirePermission('AI_MANAGE')
  @RateLimit({ name: 'ai-own-key-test', by: ['user'], limit: 6, windowSec: 60 })
  test(@CurrentAccess() access: Access, @Param('provider') provider: string) {
    return this.keys.test(access, provider);
  }

  @Get(':provider/models')
  @RequirePermission('AI_MANAGE')
  @RateLimit({ name: 'ai-own-key-models', by: ['user'], limit: 6, windowSec: 60 })
  models(@CurrentAccess() access: Access, @Param('provider') provider: string) {
    return this.keys.models(access, provider);
  }

  @Post(':provider/activate')
  @HttpCode(200)
  @RequirePermission('AI_MANAGE')
  activate(@CurrentAccess() access: Access, @Param('provider') provider: string) {
    return this.keys.activate(access, provider);
  }

  @Post('deactivate')
  @HttpCode(200)
  @RequirePermission('AI_MANAGE')
  deactivate(@CurrentAccess() access: Access) {
    return this.keys.deactivate(access);
  }

  @Delete(':provider')
  @RequirePermission('AI_MANAGE')
  remove(@CurrentAccess() access: Access, @Param('provider') provider: string) {
    return this.keys.remove(access, provider);
  }
}
