/** Katalogda toplu ürün işlemleri ve panelden günlük satış sınırı. */
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsInt, IsUUID, Max, Min, ValidateNested } from 'class-validator';

import { SUGGESTION_LIMIT } from './qr/suggestions';

/** Bir istekte en çok bu kadar ürün işlenir. */
export const BULK_MAX = 5000;

export class BulkItemsDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(BULK_MAX) @ArrayUnique() @IsUUID('all', { each: true })
  ids!: string[];
}

export class SuggestionFillRowDto {
  @IsUUID() itemId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(SUGGESTION_LIMIT) @IsUUID('all', { each: true }) suggestedItemIds!: string[];
}

export class SuggestionFillDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ArrayUnique((r: SuggestionFillRowDto) => r.itemId) @ValidateNested({ each: true }) @Type(() => SuggestionFillRowDto)
  items!: SuggestionFillRowDto[];
}

export class BulkMoveDto extends BulkItemsDto {
  @IsUUID() menuCategoryId!: string;
}

export class PanelDailyLimitDto {
  @IsUUID() branchId!: string;
  /** Pazartesiden pazara yedi gün; 0 sınırsız. */
  @IsArray() @ArrayMinSize(7) @ArrayMaxSize(7)
  @Type(() => Number) @IsInt({ each: true }) @Min(0, { each: true }) @Max(99_999, { each: true })
  limits!: number[];
}
