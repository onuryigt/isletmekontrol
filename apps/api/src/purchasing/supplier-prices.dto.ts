import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { MAX_IMPORT_ROWS } from '../stock/stock';

const nullable = (_: unknown, v: unknown) => v !== null;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const PRICE_MSG = { message: 'Fiyat kuruş olarak en çok dört ondalık basamaklı bir sayı olmalı.' };
const MAX_PRICE = 2_147_483_647;
const list = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value);

export const PRICE_FILTERS = ['ACTIVE', 'UPCOMING', 'EXPIRED', 'ALL'] as const;

export class SupplierPriceQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsIn(PRICE_FILTERS) status?: (typeof PRICE_FILTERS)[number];
  /** Ürün adı, ürün kodu ya da tedarikçi adı. */
  @IsOptional() @IsString() @Length(1, 80) q?: string;
}

export class SupplierPriceLineDto {
  @IsUUID() productId!: string;
  @IsUUID() unitId!: string;
  /** `unitId` birimi başına KDV hariç kuruş. */
  @IsNumber({ maxDecimalPlaces: 4 }, PRICE_MSG) @Min(0.0001) @Max(MAX_PRICE) unitPrice!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class CreateSupplierPricesDto {
  @IsUUID() businessId!: string;
  @IsUUID() supplierId!: string;
  /** Boşsa bugün. */
  @IsOptional() @Matches(DAY_RE, DAY_MSG) validFrom?: string;
  /** Son geçerli gün; boşsa süresiz. */
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) validTo?: string | null;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir ürün ekleyin.' }) @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => SupplierPriceLineDto) lines!: SupplierPriceLineDto[];
}

/** Fiyat listesi dosyası: web dosyayı okur, satırları sütun anahtarlarıyla gönderir. */
export class ImportSupplierPricesDto {
  @IsUUID() businessId!: string;
  @IsUUID() supplierId!: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) validFrom?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) validTo?: string | null;
  /** true: hiçbir şey yazılmaz, yalnızca önizleme döner. */
  @IsBoolean() dryRun!: boolean;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_IMPORT_ROWS) @IsObject({ each: true }) rows!: Record<string, string | number | null>[];
}

export class PriceTemplateQueryDto {
  @IsUUID() businessId!: string;
  @IsUUID() supplierId!: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
  /** Yalnız bu ürünler (teklif istenenler). */
  @IsOptional() @Transform(list) @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) productIds?: string[];
  /** `true`: fiyat sütunu boş gelir; teklif istenen tedarikçi şimdiki fiyatı görmez. */
  @IsOptional() @IsIn(['true', 'false']) blank?: 'true' | 'false';
}

export class UpdateSupplierPriceDto {
  @IsOptional() @IsUUID() unitId?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }, PRICE_MSG) @Min(0.0001) @Max(MAX_PRICE) unitPrice?: number;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) validFrom?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) validTo?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class ComparePricesQueryDto {
  @IsUUID() businessId!: string;
  /** Virgülle ayrılmış ürünler; boşsa geçerli fiyatı olan bütün ürünler. */
  @IsOptional() @Transform(list) @IsArray() @ArrayMaxSize(300) @IsUUID('all', { each: true }) productIds?: string[];
  /** Bu tedarikçinin fiyat verdiği ürünler (öteki tedarikçilerin fiyatıyla birlikte). */
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) day?: string;
}

export class YearlyPurchasesQueryDto {
  @IsOptional() @Transform(({ value }) => (value === undefined || value === '' ? undefined : Number(value))) @IsInt() @Min(2000) @Max(2100) year?: number;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
  /** Dökümün satırları: tedarikçi (varsayılan) ya da ürün grubu. */
  @IsOptional() @IsIn(['SUPPLIER', 'CATEGORY']) groupBy?: 'SUPPLIER' | 'CATEGORY';
}
