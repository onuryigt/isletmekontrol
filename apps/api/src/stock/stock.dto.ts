import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsInt,
  IsNumber,
  IsObject,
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

import { NutritionDto } from './stock-nutrition';
import { ADJUST_REASON_KEYS, AdjustReason, MAX_BARCODES, MAX_IMPORT_ROWS, MAX_PRICE, MAX_QUANTITY, MOVEMENT_TYPE_KEYS, MovementType, PRODUCT_TYPE_KEYS, ProductType } from './stock';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const FAMILIES = ['WEIGHT', 'VOLUME', 'LENGTH', 'PIECE'] as const;
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const QTY = { maxDecimalPlaces: 4 } as const;
const QTY_MSG = { message: 'Miktar en çok 4 ondalık haneli bir sayı olmalı.' };

// --- Ortak sorgular ---

export class BusinessQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

export class ArchivedQueryDto {
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

export class ScopeQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class RangeQueryDto extends ScopeQueryDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
}

// --- Birimler ---

export class CreateUnitDto {
  @IsString() @Length(1, 40) name!: string;
  @IsString() @Length(1, 12) abbreviation!: string;
  @IsIn(FAMILIES) family!: (typeof FAMILIES)[number];
  /** Ailenin temel birimi cinsinden karşılığı (ör. koli = 24 adet). */
  @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.000001) @Max(1_000_000_000) ratio!: number;
}

export class UpdateUnitDto {
  @IsOptional() @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsString() @Length(1, 12) abbreviation?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.000001) @Max(1_000_000_000) ratio?: number;
}

// --- Depolar ---

export class WarehouseQueryDto extends ScopeQueryDto {
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

export class CreateWarehouseDto {
  @IsUUID() branchId!: string;
  @IsString() @Length(1, 60) name!: string;
  @IsOptional() @IsBoolean() isSales?: boolean;
}

export class UpdateWarehouseDto {
  @IsOptional() @IsString() @Length(1, 60) name?: string;
  /** Yalnızca `true` verilebilir: satış deposu bu depoya taşınır. */
  @IsOptional() @IsBoolean() isSales?: boolean;
}

// --- Kategoriler ve zayi nedenleri ---

export class CreateNamedDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(1, 60) name!: string;
}

export class UpdateNamedDto {
  @IsOptional() @IsString() @Length(1, 60) name?: string;
}

export class CreateCategoryDto extends CreateNamedDto {
  /** Üst grup. Boş: en üstte. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() parentId?: string | null;
}

export class UpdateCategoryDto extends UpdateNamedDto {
  /** Üst grup. Gönderilmezse değişmez; `null` en üste çıkarır. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() parentId?: string | null;
}

export class ReorderDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) ids!: string[];
}

// --- Ürün kartı ---

export class ProductListQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsIn(PRODUCT_TYPE_KEYS) type?: ProductType;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  /** true: yalnızca arşivlenenler. */
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
  @IsOptional() @Transform(bool) @IsBoolean() critical?: boolean;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class CreateProductDto {
  @IsUUID() businessId!: string;
  @IsUUID() categoryId!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsString() @Length(0, 40) code?: string;
  @IsOptional() @IsIn(PRODUCT_TYPE_KEYS) type?: ProductType;
  @IsUUID() unitId!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() displayUnitId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) criticalLevel?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) maxLevel?: number | null;
  /** Stok birimi başına kuruş. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_PRICE) listPrice?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_BARCODES) @IsString({ each: true }) @Length(1, 80, { each: true }) barcodes?: string[];
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) brand?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) notes?: string | null;
  /** Parti ve son kullanma takibi. */
  @IsOptional() @IsBoolean() trackLots?: boolean;
  /** Raf ömrü (gün): tarihi yazılmayan girişin son kullanma günü bununla hesaplanır. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(3650) shelfLifeDays?: number | null;
  /** Sevkte partinin en az kalan günü. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(3650) minShipDays?: number | null;
  /** Son kullanmasına bu kadar gün kalan parti yaklaşan sayılır. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(365) expiryWarnDays?: number | null;
  /** Fiyat sapma sınırı (yüzde). Boş: genel ayar; 0: bu üründe sorulmaz. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(500) priceDeviationPct?: number | null;
  /** Teslimde siparişten fazla gelen miktarın sınırı (yüzde). Boş: sorulmaz; 0: her fazlası sorulur. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(500) quantityDeviationPct?: number | null;
  /** 100 g, 100 ml ya da 1 adet için besin değerleri; bütün alanlar birlikte yazılır. */
  @IsOptional() @ValidateIf(nullable) @IsObject() @ValidateNested() @Type(() => NutritionDto) nutrition?: NutritionDto | null;
  /** Şubeler merkezden ya da depodan talep edebilir. */
  @IsOptional() @IsBoolean() requestable?: boolean;
  /** Talep kolisi (stok birimiyle): sipariş kuralı olan depodan bu miktarın katları istenir. */
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) requestPackQuantity?: number | null;
  /** Şube fiyatı: başka şubeye transferde önerilir. Stok birimi başına kuruş, KDV hariç, en çok 6 ondalık. */
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 6 }) @Min(0) @Max(MAX_PRICE) branchPrice?: number | null;
  /** Şube fiyatının indirimi, on binde. Şube fiyatı boşsa uygulanmaz. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(10_000) branchDiscountBp?: number | null;
}

export class UpdateProductDto {
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsString() @Length(1, 40) code?: string;
  @IsOptional() @IsIn(PRODUCT_TYPE_KEYS) type?: ProductType;
  @IsOptional() @IsUUID() unitId?: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() displayUnitId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) criticalLevel?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) maxLevel?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_PRICE) listPrice?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_BARCODES) @IsString({ each: true }) @Length(1, 80, { each: true }) barcodes?: string[];
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) brand?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) notes?: string | null;
  /** Parti ve son kullanma takibi. */
  @IsOptional() @IsBoolean() trackLots?: boolean;
  /** Raf ömrü (gün): tarihi yazılmayan girişin son kullanma günü bununla hesaplanır. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(3650) shelfLifeDays?: number | null;
  /** Sevkte partinin en az kalan günü. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(3650) minShipDays?: number | null;
  /** Son kullanmasına bu kadar gün kalan parti yaklaşan sayılır. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(365) expiryWarnDays?: number | null;
  /** Fiyat sapma sınırı (yüzde). Boş: genel ayar; 0: bu üründe sorulmaz. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(500) priceDeviationPct?: number | null;
  /** Teslimde siparişten fazla gelen miktarın sınırı (yüzde). Boş: sorulmaz; 0: her fazlası sorulur. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(500) quantityDeviationPct?: number | null;
  /** 100 g, 100 ml ya da 1 adet için besin değerleri; bütün alanlar birlikte yazılır. */
  @IsOptional() @ValidateIf(nullable) @IsObject() @ValidateNested() @Type(() => NutritionDto) nutrition?: NutritionDto | null;
  /** Şubeler merkezden ya da depodan talep edebilir. */
  @IsOptional() @IsBoolean() requestable?: boolean;
  /** Talep kolisi (stok birimiyle): sipariş kuralı olan depodan bu miktarın katları istenir. */
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) requestPackQuantity?: number | null;
  /** Şube fiyatı: başka şubeye transferde önerilir. Stok birimi başına kuruş, KDV hariç, en çok 6 ondalık. */
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 6 }) @Min(0) @Max(MAX_PRICE) branchPrice?: number | null;
  /** Şube fiyatının indirimi, on binde. Şube fiyatı boşsa uygulanmaz. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(10_000) branchDiscountBp?: number | null;
}

/** Tek istekte talebe açılıp kapatılabilen kart sayısı. */
export const PRODUCT_BULK_MAX = 1000;

/** Seçili kartları şube talebine açar ya da kapatır. */
export class BulkRequestableDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(PRODUCT_BULK_MAX) @ArrayUnique() @IsUUID('all', { each: true }) ids!: string[];
  @IsBoolean() requestable!: boolean;
}

/** İçe aktarma: web dosyayı okur, satırları başlık anahtarlarıyla gönderir. */
export class ImportProductsDto {
  @IsUUID() businessId!: string;
  /** true: hiçbir şey yazılmaz, yalnızca önizleme döner. */
  @IsBoolean() dryRun!: boolean;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_IMPORT_ROWS) @IsObject({ each: true }) rows!: Record<string, string | number | null>[];
}

export class ImportOpeningDto {
  @IsUUID() warehouseId!: string;
  @IsBoolean() dryRun!: boolean;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_IMPORT_ROWS) @IsObject({ each: true }) rows!: Record<string, string | number | null>[];
}

// --- Hareketler ve stok durumu ---

export class MovementQueryDto extends RangeQueryDto {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() productId?: string;
  /** Virgülle ayrılmış hareket türleri. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @IsArray()
  @IsIn(MOVEMENT_TYPE_KEYS, { each: true })
  types?: MovementType[];
  /** Deftere yazılma anı: `writtenFrom`'dan sonra, `writtenTo` dahil. Sayım farkı kendi aralığını böyle açar. */
  @IsOptional() @IsISO8601({ strict: true }) writtenFrom?: string;
  @IsOptional() @IsISO8601({ strict: true }) writtenTo?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
}

export class LevelQueryDto extends ScopeQueryDto {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @Transform(bool) @IsBoolean() critical?: boolean;
  /** Hiç hareketi olmayan (bakiyesi 0) ürünler de listelensin mi? Varsayılan evet. */
  @IsOptional() @Transform(bool) @IsBoolean() hideZero?: boolean;
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class NegativeQueryDto extends ScopeQueryDto {
  @IsOptional() @IsUUID() warehouseId?: string;
}

/** Stok değeri neden değişti: stok durumunun süzgeçleri ve kaç gün öncesiyle kıyaslanacağı. */
export class ValueWhyQueryDto extends LevelQueryDto {
  @IsOptional() @Type(() => Number) @IsIn([7, 30, 90]) days?: number;
}

export class OpeningTemplateQueryDto {
  @IsUUID() warehouseId!: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class AdjustDto {
  @IsUUID() warehouseId!: string;
  @IsUUID() productId!: string;
  /** Yeni toplam (seçilen birimle). Fark kadar "elle düzeltme" hareketi yazılır. */
  @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) newQuantity!: number;
  @IsOptional() @IsUUID() unitId?: string;
  @IsIn(ADJUST_REASON_KEYS, { message: 'Düzeltme nedeni seçin.' }) reasonCode!: AdjustReason;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class ResetDto {
  @IsUUID() warehouseId!: string;
  /** Onay sözcüğü (SIFIRLA) elle yazılır. */
  @IsString() @Length(1, 20) confirm!: string;
  @IsString() @Length(5, 300, { message: 'Sıfırlama gerekçesi en az 5 karakter olmalı.' }) reason!: string;
}

// --- Stok girişi ---

export class EntryLineDto {
  @IsUUID() productId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
  @IsUUID() unitId!: string;
  /** Girilen birim başına kuruş. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_PRICE) unitPrice?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) brand?: string | null;
  /** Parti takipli üründe parti numarası (boşsa giriş gününden üretilir). */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(1, 60, { message: 'Parti numarası 1–60 karakter olmalı.' }) lotNo?: string | null;
  /** Parti takipli üründe son kullanma tarihi (YYYY-AA-GG). */
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) expiryDate?: string | null;
}

export class CreateEntryDto {
  /** Yanıtı kaybolan isteğin tekrarı aynı kimlikle gelir; ilk kayıt döner, stok ikinci kez oynamaz. */
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsUUID() warehouseId!: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) entryDate?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) supplierName?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) invoiceNo?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir ürün satırı ekleyin.' }) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => EntryLineDto) lines!: EntryLineDto[];
  /** Son alış fiyatından eşiği aşan sapma görüldü ve onaylandı (yoksa 409 `PRICE_DEVIATION`). */
  @IsOptional() @IsBoolean() confirmPriceDeviation?: boolean;
  /** Açık sipariş varsa: false sorar (409 `OPEN_ORDER_EXISTS`), true bilerek devam eder. Yazılmazsa kaydedilir, yanıt uyarır. */
  @IsOptional() @IsBoolean() confirmOpenOrder?: boolean;
}

export class CancelDto {
  @IsString() @Length(3, 300, { message: 'İptal gerekçesi en az 3 karakter olmalı.' }) reason!: string;
}

export class EntryQueryDto extends RangeQueryDto {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsString() @Length(1, 80) supplier?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @IsIn(['ACTIVE', 'CANCELLED']) status?: 'ACTIVE' | 'CANCELLED';
}

// --- Atık / zayi ---

export class WasteLineDto {
  @IsUUID() productId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
  @IsUUID() unitId!: string;
  @IsUUID() reasonId!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
  /** Parti takipli üründe zayinin düşeceği parti (boşsa en yakın son kullanma tarihli partiden). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() lotId?: string | null;
}

export class CreateWastesDto {
  /** Yanıtı kaybolan isteğin tekrarı aynı kimlikle gelir; ilk kayıt döner, stok ikinci kez oynamaz. */
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsUUID() warehouseId!: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) wasteDate?: string;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir ürün satırı ekleyin.' }) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => WasteLineDto) lines!: WasteLineDto[];
  /** Depodaki miktardan fazlası da kaydedilsin (bakiye eksiye düşer). */
  @IsOptional() @IsBoolean() force?: boolean;
}

export class WasteLimitQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

const LIMIT_MSG = { message: 'Zayi sınırı 0,1 ile 50 arasında, en çok bir ondalıklı olmalı.' };
export class WasteLimitItemDto {
  @IsUUID() branchId!: string;
  /** Yüzde; null sınırı kaldırır. */
  @ValidateIf((o) => o.limitPct !== null) @IsNumber({ maxDecimalPlaces: 1 }, LIMIT_MSG) @Min(0.1, LIMIT_MSG) @Max(50, LIMIT_MSG) limitPct!: number | null;
}

export class SaveWasteLimitsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => WasteLimitItemDto) items!: WasteLimitItemDto[];
}

export class WasteQueryDto extends RangeQueryDto {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsUUID() reasonId?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @IsIn(['ACTIVE', 'CANCELLED']) status?: 'ACTIVE' | 'CANCELLED';
  @IsOptional() @IsIn(['reason', 'product', 'day']) groupBy?: 'reason' | 'product' | 'day';
}
