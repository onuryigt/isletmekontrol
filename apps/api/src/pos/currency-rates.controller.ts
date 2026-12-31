/** Kasada alınan dövizlerin kurları (docs/sozlesme/dovizle-odeme.md). */
import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { CurrencyRatesService } from './currency-rates.service';
import { FOREIGN_CODES, type ForeignCode } from './foreign-cash';

export class CurrencyRatesQuery {
  @IsUUID() businessId!: string;
}

export class CurrencyRateDto {
  @IsIn(FOREIGN_CODES) code!: ForeignCode;
  @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.0001) @Max(1_000_000) rate!: number;
  /** Merkez Bankası kuruna on binde pay; doluysa kur kendiliğinden güncellenir. `null`: elle. Gönderilmezse kur değişmediyse eskisi kalır. */
  @IsOptional() @IsInt() @Min(-2000) @Max(2000) marginBp?: number | null;
}

export class PutCurrencyRatesDto {
  @IsUUID() businessId!: string;
  /** Tam liste: gönderilmeyen döviz kapanır. */
  @IsArray() @ArrayMaxSize(FOREIGN_CODES.length) @ArrayUnique((r: CurrencyRateDto | null) => r?.code) @ValidateNested({ each: true }) @Type(() => CurrencyRateDto) rates!: CurrencyRateDto[];
  /** Ekranda görülen listenin sürümü (`revision`); liste değiştiyse kayıt geri çevrilir. */
  @IsOptional() @IsString() @MaxLength(40) expectedRevision?: string;
}

@Controller('pos-admin/currency-rates')
export class CurrencyRatesController {
  constructor(private readonly service: CurrencyRatesService) {}

  @Get() @RequirePermission('POS_MANAGE')
  get(@CurrentAccess() a: Access, @Query() q: CurrencyRatesQuery) { return this.service.get(a, q.businessId); }

  /** Günün Merkez Bankası kurları; hiçbir şey kaydetmez. */
  @Get('central-bank') @RequirePermission('POS_MANAGE')
  centralBank(@CurrentAccess() a: Access, @Query() q: CurrencyRatesQuery) { return this.service.centralBank(a, q.businessId); }

  @Put() @RequirePermission('POS_MANAGE')
  put(@CurrentAccess() a: Access, @Body() b: PutCurrencyRatesDto) { return this.service.put(a, b); }
}
