import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { ASSET_CATEGORY_KEYS, EXPORT_LAYOUT_KEYS, MAP_SOURCE_TYPES, type MapSourceType } from './accounting';

const nullable = (_: unknown, v: unknown) => v !== null && v !== undefined;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_MONEY = 2_000_000_000;

export class PeriodQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @Matches(PERIOD, { message: 'Dönem YYYY-AA biçiminde olmalı.' }) period?: string;
}

export class ClosePeriodDto {
  @IsUUID() businessId!: string;
  @Matches(PERIOD, { message: 'Dönem YYYY-AA biçiminde olmalı.' }) period!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  /** Dönemde onay bekleyen belge varken bilerek kapat. */
  @IsOptional() @IsBoolean() acceptPending?: boolean;
}

export class ReopenPeriodDto {
  @IsString() @Length(10, 500, { message: 'Geri açma gerekçesi en az 10 karakter olmalı.' }) reason!: string;
}

export class MapItemDto {
  @IsIn(MAP_SOURCE_TYPES) sourceType!: MapSourceType;
  @IsString() @Length(1, 60) sourceKey!: string;
  /** Boş: eşlemeyi sil. */
  @IsString() @Length(0, 40) accountCode!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) accountName?: string | null;
}

export class SaveMapsDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => MapItemDto) items!: MapItemDto[];
}

export class JournalQueryDto {
  @IsUUID() businessId!: string;
  @Matches(DAY, { message: 'Başlangıç tarihi geçersiz.' }) from!: string;
  @Matches(DAY, { message: 'Bitiş tarihi geçersiz.' }) to!: string;
  @IsOptional() @IsIn(EXPORT_LAYOUT_KEYS) layout?: (typeof EXPORT_LAYOUT_KEYS)[number];
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
  /** SAP düzeninde şirket kodu (BUKRS, en çok 4 karakter; varsayılan 1000). */
  @IsOptional() @Matches(/^[A-Za-z0-9]{1,4}$/, { message: 'SAP şirket kodu en çok 4 harf ya da rakam olmalı.' }) companyCode?: string;
  /** u-muhasebe B2: TICKET ise her kapanmış adisyon ayrı satış fişi olarak eklenir. */
  @IsOptional() @IsIn(['INVOICE', 'TICKET']) salesBasis?: 'INVOICE' | 'TICKET';
  /**
   * NEW: yalnız muhasebeye hiç geçmemiş ya da geçtikten sonra değişmiş belgeler
   * (fatura, ödeme, tahsilat). Gider, adisyon ve kapanış fişleri eklenmez.
   */
  @IsOptional() @IsIn(['ALL', 'NEW']) documents?: 'ALL' | 'NEW';
  /** Daha önce alınan dosyanın belgeleri (aynı dosyayı yeniden almak için); işaretleri değiştirmez. */
  @IsOptional() @IsUUID() batchId?: string;
  /** `false`: dosyaya giren belgeler geçti diye işaretlenmez. */
  @IsOptional() @IsIn(['true', 'false']) mark?: 'true' | 'false';
}

export class ExportBatchQueryDto {
  @IsUUID() businessId!: string;
}

export class UnmarkExportsDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @IsUUID(undefined, { each: true }) invoiceIds!: string[];
  @IsString() @Length(3, 300, { message: 'Gerekçe en az 3 karakter olmalı.' }) reason!: string;
}

export class AssetQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['ACTIVE', 'DISPOSED', 'ALL']) status?: 'ACTIVE' | 'DISPOSED' | 'ALL';
  @IsOptional() @IsIn(ASSET_CATEGORY_KEYS) category?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class InvoiceLineQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
}

export class AssigneeDto {
  @IsString() @Length(0, 120) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() membershipId?: string | null;
}

class AssetFields {
  @IsOptional() @IsString() @Length(0, 60) serialNo?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_MONEY) salvageValue?: number;
  @IsOptional() @IsIn(['STRAIGHT_LINE', 'DECLINING_BALANCE']) method?: 'STRAIGHT_LINE' | 'DECLINING_BALANCE';
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 40) accountCode?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
}

export class CreateAssetDto extends AssetFields {
  @IsUUID() branchId!: string;
  @IsString() @Length(1, 120, { message: 'Demirbaş adı 1–120 karakter olmalı.' }) name!: string;
  @IsIn(ASSET_CATEGORY_KEYS, { message: 'Demirbaş türünü seçin.' }) category!: string;
  @Matches(DAY, { message: 'Alış tarihi geçersiz.' }) acquisitionDate!: string;
  @Type(() => Number) @IsInt() @Min(1, { message: 'Maliyet sıfırdan büyük olmalı.' }) @Max(MAX_MONEY) cost!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(50, { message: 'Faydalı ömür 1–50 yıl olmalı.' }) usefulLifeYears!: number;
  @IsOptional() @ValidateNested() @Type(() => AssigneeDto) assignee?: AssigneeDto;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class UpdateAssetDto extends AssetFields {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsIn(ASSET_CATEGORY_KEYS) category?: string;
  @IsOptional() @Matches(DAY) acquisitionDate?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(MAX_MONEY) cost?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) usefulLifeYears?: number;
}

export class AssetFromInvoiceDto extends AssetFields {
  @IsUUID() invoiceLineId!: string;
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsIn(ASSET_CATEGORY_KEYS) category?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) usefulLifeYears?: number;
  @IsOptional() @ValidateNested() @Type(() => AssigneeDto) assignee?: AssigneeDto;
}

/** Zimmet kişi seçicisi: demirbaşın şubesi. */
export class AssigneeQueryDto {
  @IsUUID() branchId!: string;
}

export class AssignAssetDto {
  @IsString() @Length(1, 120, { message: 'Zimmetlenecek kişinin adını yazın.' }) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() membershipId?: string | null;
  @IsOptional() @Matches(DAY) date?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class ReturnAssetDto {
  @IsOptional() @Matches(DAY) date?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class DisposeAssetDto {
  @IsOptional() @Matches(DAY) date?: string;
  @IsOptional() @ValidateIf(nullable) @Type(() => Number) @IsInt() @Min(0) @Max(MAX_MONEY) amount?: number | null;
  @IsString() @Length(3, 300, { message: 'Çıkış nedenini yazın (satış, hurda, kayıp…).' }) note!: string;
}
