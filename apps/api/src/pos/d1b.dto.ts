/** D1b: katalog kopyalama, ürün satış özeti ve toplu fiyatın geri alınması. */
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';

export class CopyCategoryDto {
  /** Kategorinin satıştaki (arşivde olmayan) ürünleri de kopyalansın (varsayılan: evet). */
  @IsOptional() @IsBoolean() withItems?: boolean;
}

export class ItemSalesQueryDto {
  /** Son kaç gün (varsayılan 30, en çok 365). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}

export class MenuSalesQueryDto extends ItemSalesQueryDto {
  @IsUUID() businessId!: string;
}

export class PriceBatchQueryDto {
  @IsUUID() businessId!: string;
}

export class KeepPriceDto extends PriceBatchQueryDto {
  @IsUUID() itemId!: string;
  /** Geri çevrilen öneri fiyatı; boş gönderilirse öneri geri gelir. */
  @ValidateIf((o: KeepPriceDto) => o.price !== null) @IsInt() @Min(1) @Max(100_000_000) price!: number | null;
}

export class HideBarcodeDto extends PriceBatchQueryDto {
  @IsString() @Length(1, 40) barcode!: string;
  /** false: gizlenen yeniden gösterilir. */
  @IsOptional() @IsBoolean() hidden?: boolean;
}
