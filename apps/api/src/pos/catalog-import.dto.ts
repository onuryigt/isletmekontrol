import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

const cell = (_: unknown, v: unknown) => v !== null && v !== undefined;
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);

/** Excel'den okunan bir ürün satırı (hücreler ham gelir; sunucu çözer). */
export class ProductImportRowDto {
  @IsInt() @Min(1) @Max(1_000_000) row!: number;
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 200) category?: string | null;
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 200) subCategory?: string | null;
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 200) name?: string | null;
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 60) code?: string | null;
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 60) barcode?: string | null;
  /** Ek barkodlar: virgül, noktalı virgül ya da boşlukla ayrılmış. */
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 500) extraBarcodes?: string | null;
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 20) unit?: string | null;
  /** Menü açıklaması (ürün formundaki gibi en çok 1000 karakter; uzunu satır hatası). */
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 2000) description?: string | null;
  /** Diğer dillerdeki ürün adı ve açıklaması: { "de": "Tee" }. Bilinmeyen dil ve uzun metin satır hatasıdır. */
  @IsOptional() @ValidateIf(cell) @IsObject() nameI18n?: Record<string, string> | null;
  @IsOptional() @ValidateIf(cell) @IsObject() descriptionI18n?: Record<string, string> | null;
  /** "45,50", 45.5 … */
  @IsOptional() price?: string | number | null;
  /** "10", "%10", 10 … */
  @IsOptional() taxPercent?: string | number | null;
}

export class ProductImportDto {
  @IsUUID() businessId!: string;
  @IsBoolean() dryRun!: boolean;
  @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => ProductImportRowDto) rows!: ProductImportRowDto[];
}

export class CatalogExportQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
  /** Arşivdeki ürün ve kategoriler de yazılsın mı (varsayılan: hayır). */
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}
