/** POS-2 geriye dönük (d1c): seçim grubu detayındaki malzeme (reçete) girdileri. */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsInt, IsNumber, IsObject, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { WastePercent, WasteQuantity } from '../stock/stock2.dto';

export class OptionRecipeLineDto {
  @IsUUID() productId!: string;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(100_000) quantity!: number;
  @IsUUID() unitId!: string;
  @WastePercent() wastePercent?: number;
  @WasteQuantity() wasteQuantity?: number;
}

export class OptionRecipeDto {
  /** Seçeneğin bütün malzemeleri (boş liste malzemeleri kaldırır). */
  @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => OptionRecipeLineDto) lines!: OptionRecipeLineDto[];
}

const given = (_: unknown, v: unknown) => v !== undefined;
const value = (_: unknown, v: unknown) => v !== undefined && v !== null;

/** Tek istekte en çok bu kadar grup. */
export const GROUP_BULK_MAX = 200;

/** Seçili grupların ortak alanları; yalnız gönderilen alan değişir. */
export class BulkGroupFieldsDto {
  @ValidateIf(given) @IsInt() @Min(0) @Max(50) minSelect?: number;
  @ValidateIf(value) @IsInt() @Min(1) @Max(50) maxSelect?: number | null;
  @ValidateIf(given) @IsBoolean() allowRepeat?: boolean;
  /** Geçici kapat ya da yeniden aç. */
  @ValidateIf(given) @IsBoolean() paused?: boolean;
  @ValidateIf(given) @IsBoolean() archived?: boolean;
  @ValidateIf(value) @Transform(({ value: v }) => (typeof v === 'string' ? v.trim() : v)) @IsString() @Length(0, 120) prompt?: string | null;
}

/** Seçeneğin bir şubedeki ek fiyatı; null merkez fiyatına döndürür. */
export class BranchOptionPriceDto {
  @IsUUID() optionId!: string;
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(-100_000_000) @Max(100_000_000) priceDelta!: number | null;
}

export class BranchOptionPricesDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => BranchOptionPriceDto) prices!: BranchOptionPriceDto[];
}

export class BulkGroupsDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(GROUP_BULK_MAX) @ArrayUnique() @IsUUID('all', { each: true }) ids!: string[];
  @ValidateIf(given) @IsObject() @ValidateNested() @Type(() => BulkGroupFieldsDto) set?: BulkGroupFieldsDto;
  /** Seçilenleri `ids` sırasına diz. */
  @ValidateIf(given) @IsBoolean() reorder?: boolean;
}
