import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { MAX_CASH_OUTS, MAX_PRODUCT_MATCH, MAX_TEMPLATE_ITEMS } from './counts';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Tutarlar TL (iki ondalık), miktarlar üç ondalık. */
const MAX_AMOUNT_TL = 100_000_000;
const MAX_QTY = 10_000_000;

export class CountTemplateItemDto {
  /** Var olan kalem güncellenir; yoksa yeni kalem eklenir. */
  @IsOptional() @IsUUID() id?: string;
  @IsIn(['CASH', 'ITEM']) kind!: 'CASH' | 'ITEM';
  @IsString() @Length(1, 80) name!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @Length(0, 20) unit?: string | null;
  /** Varsayılan: nakitte SALES, üründe NONE. */
  @IsOptional() @IsIn(['NONE', 'PREVIOUS', 'SALES']) expectation?: 'NONE' | 'PREVIOUS' | 'SALES';
  /** Satıştan beklenen ürün: satıştaki ürün adları ya da kodları. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PRODUCT_MATCH)
  @IsString({ each: true })
  @Length(1, 120, { each: true })
  productMatch?: string[];
  /** Nakit: kasa avansı / açılış tutarı (TL). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX_AMOUNT_TL) openingAmount?: number | null;
  /** İşaretlenmeyecek fark: nakitte TL, üründe birim. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MAX_QTY) tolerance?: number | null;
}

export class CreateCountTemplateDto {
  @IsUUID() businessId!: string;
  /** Boş: işletmenin bütün şubeleri. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() branchId?: string | null;
  @IsString() @Length(1, 80) name!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_TEMPLATE_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => CountTemplateItemDto)
  items!: CountTemplateItemDto[];
}

export class UpdateCountTemplateDto {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() branchId?: string | null;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  /** Verilirse kalemlerin tamamı: listede olmayan kalem kaldırılır (geçmiş sayımları durur). */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_TEMPLATE_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => CountTemplateItemDto)
  items?: CountTemplateItemDto[];
}

export class CountTemplateQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
}

export class CashOutDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(MAX_AMOUNT_TL) amount!: number;
  @IsString() @Length(1, 120) note!: string;
}

export class CountEntryDto {
  @IsUUID() itemId!: string;
  /** Nakit: sayılan tutar (TL). Ürün: sayılan miktar. */
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MAX_AMOUNT_TL) counted!: number;
  /** Ürün: önceki sayımdan bu yana gelen miktar (mal kabul). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MAX_QTY) received?: number | null;
  /** Nakit: kasadan çıkan ödemeler (gider, bankaya yatan). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CASH_OUTS)
  @ValidateNested({ each: true })
  @Type(() => CashOutDto)
  cashOuts?: CashOutDto[];
}

export class SubmitCountDto {
  @IsUUID() templateId!: string;
  @IsUUID() branchId!: string;
  /** Şubenin iş günü (bugün ya da dün). Verilmezse bugün. */
  @IsOptional() @Matches(DAY_RE, { message: 'businessDate YYYY-AA-GG olmalı.' }) businessDate?: string;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_TEMPLATE_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => CountEntryDto)
  entries!: CountEntryDto[];
}

export class CountReportQueryDto {
  @IsOptional() @Matches(DAY_RE, { message: 'from YYYY-AA-GG olmalı.' }) from?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'to YYYY-AA-GG olmalı.' }) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() templateId?: string;
  /** Yalnızca farkı işaretlenen sayımlar. */
  @IsOptional() @Type(() => String) @IsIn(['true', 'false']) flagged?: 'true' | 'false';
  /** Geçersiz sayılanlar da gelsin. */
  @IsOptional() @Type(() => String) @IsIn(['true', 'false']) includeVoided?: 'true' | 'false';
}

export class VoidCountDto {
  @IsString() @Length(3, 300) reason!: string;
}
