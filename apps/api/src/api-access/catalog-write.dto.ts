/** Dış programdan ürün, seçenek ve fiyat yazma gövdeleri (docs/sozlesme/dis-programdan-urun-yazma.md). Tutarlar para birimi cinsindendir (45.5). */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsIn, IsNumber, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';

import { V1PageQueryDto } from './api-access.dto';

export const MAX_WRITE_ROWS = 5000;
export const MAX_WRITE_GROUPS = 200;
export const MAX_GROUP_OPTIONS = 60;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.toLowerCase() : value);
/** Tek satır metin: denetim karakteri ve bozuk Unicode kabul edilmez. */
const LINE = /^[^\p{Cc}\p{Cs}]*$/u;
const LINES = /^(?:[^\p{Cc}\p{Cs}]|[\n\r\t])*$/u;
const LINE_MSG = { message: 'Metinde geçersiz karakter var.' };
const EACH_LINE_MSG = { ...LINE_MSG, each: true };
const money = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const MAX_PRICE = 1_000_000;

class CodedDto {
  /** Dış programdaki kod; büyük küçük harf ayrılır. */
  @Transform(trim) @IsString() @Length(1, 100) @Matches(LINE, LINE_MSG) externalId!: string;
}

/** Yalnız gönderilen alan değişir. Yeni üründe ad, kategori ve fiyat gerekir. */
export class ExternalItemDto extends CodedDto {
  /** Roof'ta açılmış ürünü dış koda bağlamak için kimliği. */
  @IsOptional() @Transform(lower) @IsUUID() id?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 120) @Matches(LINE, LINE_MSG) name?: string;
  /** "Ana > Alt"; yoksa açılır. */
  @IsOptional() @Transform(trim) @IsString() @Length(1, 320) @Matches(LINE, LINE_MSG) category?: string;
  /** Bütün şubelerin varsayılan satış fiyatı, KDV dahil. */
  @IsOptional() @IsNumber(money) @Min(0) @Max(MAX_PRICE) price?: number;
  /** Yüzde: 10. */
  @IsOptional() @IsNumber(money) @Min(0) @Max(100) taxRate?: number;
  /** null: kaldırır. */
  @IsOptional() @Transform(trim) @IsString() @Length(0, 30) @Matches(LINE, LINE_MSG) code?: string | null;
  @IsOptional() @Transform(trim) @IsString() @Matches(/^([0-9A-Za-z\-.]{3,40})?$/, { message: 'Barkod 3-40 karakter, rakam ve harf olmalı.' }) barcode?: string | null;
  @IsOptional() @Transform(trim) @IsString() @Length(0, 1000) @Matches(LINES, LINE_MSG) description?: string | null;
  @IsOptional() @IsIn(['PIECE', 'KG', 'LODGING']) saleUnit?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsBoolean() archived?: boolean;
  /** Ürüne bağlı seçim gruplarının dış kodları (tam liste; ekrandan bağlanan grup kalır). */
  @IsOptional() @Transform(({ value }) => (Array.isArray(value) ? value.map((v: unknown) => trim({ value: v })) : value)) @IsArray() @ArrayMaxSize(30) @ArrayUnique() @IsString({ each: true }) @Length(1, 100, { each: true }) @Matches(LINE, EACH_LINE_MSG) optionGroups?: string[];
}

export class WriteItemsDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(MAX_WRITE_ROWS) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => ExternalItemDto) items!: ExternalItemDto[];
  /** Fiyat değişikliği raporunda görünen neden. */
  @IsOptional() @Transform(trim) @IsString() @Length(0, 200) @Matches(LINE, LINE_MSG) reason?: string;
}

export class ExternalOptionDto extends CodedDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80) @Matches(LINE, LINE_MSG) name?: string;
  /** Ek fiyat, KDV dahil. Yalnız porsiyonda eksi olabilir. */
  @IsOptional() @IsNumber(money) @Min(-MAX_PRICE) @Max(MAX_PRICE) price?: number;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class ExternalGroupDto extends CodedDto {
  @IsOptional() @Transform(lower) @IsUUID() id?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) @Matches(LINE, LINE_MSG) name?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(0, 120) @Matches(LINE, LINE_MSG) prompt?: string | null;
  @IsOptional() @IsIn(['OPTION', 'PORTION']) kind?: string;
  @IsOptional() @IsInt() @Min(0) @Max(50) minSelect?: number;
  /** null: sınırsız. */
  @IsOptional() @IsInt() @Min(1) @Max(50) maxSelect?: number | null;
  @IsOptional() @IsBoolean() allowRepeat?: boolean;
  @IsOptional() @IsBoolean() archived?: boolean;
  /** Tam liste: dış kodlu olup listede bulunmayan seçenek arşivlenir. */
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_GROUP_OPTIONS) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => ExternalOptionDto) options?: ExternalOptionDto[];
}

export class WriteGroupsDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(MAX_WRITE_GROUPS) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => ExternalGroupDto) groups!: ExternalGroupDto[];
}

export class ExternalPriceDto extends CodedDto {
  /** null: şube fiyatını kaldırır (yalnız `branchId` ile). */
  @IsOptional() @IsNumber(money) @Min(0) @Max(MAX_PRICE) price?: number | null;
  /** Şubede satışta mı (yalnız `branchId` ile). */
  @IsOptional() @IsBoolean() available?: boolean;
}

export class WritePricesDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(MAX_WRITE_ROWS) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => ExternalPriceDto) prices!: ExternalPriceDto[];
  @IsOptional() @Transform(trim) @IsString() @Length(0, 200) @Matches(LINE, LINE_MSG) reason?: string;
}

export class CatalogReadQueryDto extends V1PageQueryDto {
  @IsUUID() businessId!: string;
  /** Verilirse o şubenin fiyatı ve satış durumu da döner. */
  @IsOptional() @IsUUID() branchId?: string;
}
