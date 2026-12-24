import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { MAX_QUANTITY } from './stock';

const nullable = (_: unknown, v: unknown) => v !== null;
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);

/** Listedeki en çok ürün: sayım isteği, transfer ve satın alma talebinin satır sınırı. */
export const PRODUCT_LIST_MAX = 200;

export class ProductListLineDto {
  @IsUUID() productId!: string;
  /** Sipariş ve transferde önerilen miktar. Boş: kişi yazar. */
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 4 }, { message: 'Miktar en çok 4 ondalık haneli bir sayı olmalı.' }) @Min(0.0001) @Max(MAX_QUANTITY) quantity?: number | null;
  /** Verilmezse ürünün stok birimi. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() unitId?: string | null;
}

/** Düzenlemede de listenin tamamı gönderilir; satır sırası liste sırasıdır. */
export class SaveProductListDto {
  @IsString() @Length(1, 60) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir ürün ekleyin.' }) @ArrayMaxSize(PRODUCT_LIST_MAX) @ValidateNested({ each: true }) @Type(() => ProductListLineDto) lines!: ProductListLineDto[];
}

export class CreateProductListDto extends SaveProductListDto {
  @IsUUID() businessId!: string;
}

export class ProductListsQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

export class ProductListDetailQueryDto {
  /** Verilirse satırlara bu deponun eldeki miktarı eklenir (stok görme yetkisiyle). */
  @IsOptional() @IsUUID() warehouseId?: string;
}
