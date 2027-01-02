import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateBy, ValidateIf, ValidateNested } from 'class-validator';

import { FOREIGN_CODES, type ForeignCode } from './foreign-cash';
import { GROUP_SELECT_MAX, ITEM_GROUP_MAX, MULTIPLIER_MAX } from './item-groups';

const nullable = (_: unknown, v: unknown) => v !== null;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/**
 * Fişe basılan ad: satır sonu ve denetim karakteri boşluk olur, görünmeyen yön ve biçim işaretleri kalkar.
 * İki harfin ya da emojinin arasındaki birleştirici (U+200C, U+200D) yazının parçasıdır, kalır.
 */
const plainName = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/(?![\u200c\u200d])\p{Cf}/gu, '').replace(/(^|\s)[\u200c\u200d]+|[\u200c\u200d]+(?=\s|$)/g, '$1').replace(/ {2,}/g, ' ').trim()
    : value;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const LOCAL_PRINTED = /^(?:[0-9a-fA-F-]{36}:(?:KITCHEN:\d{1,9}|KITCHEN_PART:[0-9a-fA-F-]{36}:\d{1,9}:[1-9]\d?|RECEIPT)|DRAWER)$/;
const COLOR_MSG = { message: 'Renk #RRGGBB biçiminde olmalı.' };
// POS-5: MOBILE, ACCOUNT (cari), LOYALTY (sadakat puanı), UNPAID (ödenmez), STAFF_POINTS (personel puanı).
const PAYMENT_KINDS = ['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'OTHER', 'MOBILE', 'ACCOUNT', 'LOYALTY', 'UNPAID', 'STAFF_POINTS'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
const ITEM_KINDS = ['ITEM', 'SET'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
// POS-1b
const SALE_UNITS = ['PIECE', 'KG', 'LODGING'] as const;
export type SaleUnit = (typeof SALE_UNITS)[number];
// POS-5: BANK_QR (banka QR ödemesi; sağlayıcı arayüzünde yer tutucu, sahte sürücüyle).
export const TERMINAL_TYPES = ['NONE', 'CASH', 'CARD', 'MOBILE', 'MEAL_CARD_APP', 'BANK_QR'] as const;
export type TerminalType = (typeof TERMINAL_TYPES)[number];
const BARCODE = /^[0-9A-Za-z\-.]{3,40}$/;
const BARCODE_MSG = { message: 'Barkod 3-40 karakter, rakam ve harf olmalı.', each: true };

// ---- Terminal ----

export class TerminalQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class CreateTerminalDto {
  @IsUUID() branchId!: string;
  @Transform(trim) @IsString() @Length(1, 60) name!: string;
}

export class AttachDeviceDto extends CreateTerminalDto {
  @IsString() @Matches(/^\d{6}$/, { message: 'Cihazın altı haneli kodunu girin.' }) code!: string;
}

export class DeviceProofDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) proof!: string;
}

export class UpdateTerminalDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
  // ---- POS-3 ----
  /** Terminal profili (null: profilsiz, rol kasa). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() profileId?: string | null;
  /** Yalnız bu terminalde değiştirilen ayarlar (tam liste; null: hepsini profile bırak). */
  @IsOptional() @ValidateIf(nullable) @IsObject() settings?: Record<string, unknown> | null;
  /** Yazıcı/ÖKC köprüsü terminali (aynı şube). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() bridgeTerminalId?: string | null;
  /** Cihazın gelir merkezi: masasız satışta geçer (docs/sozlesme/gelir-merkezi.md). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() revenueCenterId?: string | null;
  /** Cihazın kasası (docs/sozlesme/cok-kasa.md); null: Ana kasa. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() drawerId?: string | null;
}

export class PairTerminalDto {
  @IsString() @Length(4, 20) code!: string;
}

// ---- Personel ----

export class StaffQueryDto {
  @IsUUID() branchId!: string;
}

export class SetPinDto {
  @IsString() @Matches(/^\d{4,6}$/, { message: 'PIN 4 ile 6 arasında rakamdan oluşmalı.' }) pin!: string;
}

/** Yönetici PIN'i yazar ya da sisteme ürettirir; ikisinden tam biri. */
export class SetStaffPinDto {
  @IsOptional() @IsString() @Matches(/^\d{4,6}$/, { message: 'PIN 4 ile 6 arasında rakamdan oluşmalı.' }) pin?: string;
  @IsOptional() @IsBoolean() generate?: boolean;
}

/** Kişi kasaya yalnız telefondan QR onayıyla girsin mi? */
export class QrOnlyDto {
  @IsBoolean() enabled!: boolean;
}

export class PinLoginDto {
  @IsUUID() membershipId!: string;
  @IsString() @Length(1, 12) pin!: string;
}

// ---- Katalog ----

/** D1b: kategori tipi. EXCLUDED kategorinin satışı ciroya girmez. */
export const CATEGORY_KINDS = ['MAIN', 'EXTRA', 'EXCLUDED'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export class MenuQueryDto {
  @IsUUID() businessId!: string;
}

export class CatalogQueryDto extends MenuQueryDto {
  /** Yalnız bu etiketi taşıyan ürünler; kategoriler ve sayıları değişmez. */
  @IsOptional() @IsUUID() tagId?: string;
}

export class BarcodeQueryDto extends MenuQueryDto {
  @IsOptional() @IsIn(['EAN13', 'S10']) format?: 'EAN13' | 'S10';
}

/** M10: "SS:DD" (00:00–23:59). */
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateCategoryDto {
  @IsOptional() @IsBoolean() printLabel?: boolean | null;
  @ValidateIf((_, v) => v !== undefined) @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) printerIds?: string[];
  @IsUUID() businessId!: string;
  @Transform(trim) @IsString() @Length(1, 60) name!: string;
  @IsOptional() @ValidateIf(nullable) @Matches(COLOR, COLOR_MSG) color?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() productCategoryId?: string | null;
  /** POS-1b: üst kategori (kök olmalı). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() parentId?: string | null;
  @IsOptional() @IsBoolean() showOnPos?: boolean;
  /** POS-1b: { "en": "...", ... }; boş metin o dili siler. */
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
  /** D1b: MAIN (ana ürünler), EXTRA (ekstralar), EXCLUDED (ciro dışı). */
  @IsOptional() @IsIn(CATEGORY_KINDS) kind?: CategoryKind;
  // menu2 (M22/M23): QR menüde ve kioskta görünürlük, varsayılan servis sırası (marş).
  @IsOptional() @IsBoolean() showOnQr?: boolean;
  @IsOptional() @IsBoolean() showOnKiosk?: boolean;
  /** Üye uygulamasında görünürlük; null: QR menüdeki ayar geçer. */
  @IsOptional() @IsBoolean() showOnApp?: boolean | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(9) courseNo?: number | null;
  /** M10: QR ve kioskta görünme saatleri ("SS:DD"); ikisi birlikte verilir, null kaldırır. */
  @IsOptional() @ValidateIf(nullable) @Matches(HM_RE, { message: 'Saat SS:DD biçiminde olmalı.' }) visibleFrom?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(HM_RE, { message: 'Saat SS:DD biçiminde olmalı.' }) visibleTo?: string | null;
}

export class UpdateCategoryDto {
  @IsOptional() @IsBoolean() printLabel?: boolean | null;
  @ValidateIf((_, v) => v !== undefined) @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) printerIds?: string[];
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(COLOR, COLOR_MSG) color?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() productCategoryId?: string | null;
  @IsOptional() @IsBoolean() archived?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsUUID() parentId?: string | null;
  @IsOptional() @IsBoolean() showOnPos?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
  @IsOptional() @IsIn(CATEGORY_KINDS) kind?: CategoryKind;
  // menu2 (M22/M23): QR menüde ve kioskta görünürlük, varsayılan servis sırası (marş).
  @IsOptional() @IsBoolean() showOnQr?: boolean;
  @IsOptional() @IsBoolean() showOnKiosk?: boolean;
  /** Üye uygulamasında görünürlük; null: QR menüdeki ayar geçer. */
  @IsOptional() @IsBoolean() showOnApp?: boolean | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(9) courseNo?: number | null;
  /** M10: QR ve kioskta görünme saatleri ("SS:DD"); ikisi birlikte verilir, null kaldırır. */
  @IsOptional() @ValidateIf(nullable) @Matches(HM_RE, { message: 'Saat SS:DD biçiminde olmalı.' }) visibleFrom?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(HM_RE, { message: 'Saat SS:DD biçiminde olmalı.' }) visibleTo?: string | null;
}

export class ReorderDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) ids!: string[];
}

/** Paket servisinde boş fiyat, şube fiyatına dönüş demektir. */
export class ItemDeliveryPriceDto {
  @IsUUID() branchId!: string;
  @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000_000) price!: number | null;
}

/** Ürünün kasada satıldığı saatler (şube saatiyle; gece yarısını aşabilir) ve günler (1 Pazartesi … 7 Pazar). */
export class SaleWindowDto {
  @ValidateIf((o: SaleWindowDto) => o.from != null || o.to != null || !o.days?.length) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Saat SS:DD biçiminde olmalı (ör. 08:00).' }) from?: string | null;
  @ValidateIf((o: SaleWindowDto) => o.from != null || o.to != null || !o.days?.length) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Saat SS:DD biçiminde olmalı (ör. 08:00).' }) to?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @ArrayUnique() @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) days?: number[];
}

export class CreateItemDto {
  @IsOptional() @IsBoolean() printLabel?: boolean | null;
  @ValidateIf((_, v) => v !== undefined) @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) printerIds?: string[];
  @IsOptional() @IsUUID() fiscalTaxGroupId?: string | null;
  @IsUUID() businessId!: string;
  @Transform(trim) @IsString() @Length(1, 120) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() menuCategoryId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() productCategoryId?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 30) code?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Matches(/^[0-9A-Za-z\-.]{3,40}$/, { message: 'Barkod 3-40 karakter, rakam ve harf olmalı.' }) barcode?: string | null;
  /** Kuruş, KDV dahil. */
  @IsInt() @Min(0) @Max(100_000_000) price!: number;
  /** On binde: 1000 = %10. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000) taxRateBp?: number;
  @IsOptional() @ValidateIf(nullable) @Matches(COLOR, COLOR_MSG) color?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  /** Var olan bir satış ürününe ya da reçeteye bağlamak için ürün anahtarı (raporlar ve stok bu anahtarla eşleşir). */
  @IsOptional() @IsString() @Length(1, 200) productKey?: string;
  /** POS-2: ITEM ya da SET (menü ürünü). */
  @IsOptional() @IsIn(ITEM_KINDS) kind?: ItemKind;
  /** POS-1b: satış birimi. */
  @IsOptional() @IsIn(SALE_UNITS) saleUnit?: SaleUnit;
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
  /** POS-1b: ek barkodlar (tam liste). */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @Matches(BARCODE, BARCODE_MSG) barcodes?: string[];
  /** POS-2b: seçenekler adet boyunca dağıtılır. */
  @IsOptional() @IsBoolean() splitOptionsPerUnit?: boolean;
  /** POS-2b: menü ürünü fişte tek satır. */
  @IsOptional() @IsBoolean() printAsSingleLine?: boolean;
  /** POS-4: açık fiyatlı ürün (fiyat satışta girilir). */
  @IsOptional() @IsBoolean() openPrice?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => ItemDeliveryPriceDto) deliveryPrices?: ItemDeliveryPriceDto[];
  // menu2 (M23/M31/M33): servis sırası, açıklama, alerjen, kalori, favori.
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(9) courseNo?: number | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 1000) description?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsObject() descriptionI18n?: Record<string, string> | null;
  /** AB 14 alerjen kodları (pos/allergens.ts); bilinmeyen kod 400. */
  @IsOptional() @IsArray() @ArrayMaxSize(14) allergens?: string[];
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(20_000) calories?: number | null;
  /** Hazırlama süresi (dakika): misafir menüsünde gösterilir, mutfak ekranında hedef olur; null kaldırır. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(600) prepMinutes?: number | null;
  /** Kasada satış saatleri; null ya da gönderilmezse kısıt yok (güncellemede gönderilmezse değişmez). */
  @IsOptional() @ValidateIf(nullable) @IsObject() @ValidateNested() @Type(() => SaleWindowDto) saleWindow?: SaleWindowDto | null;
  /** QR menü ve kioskta yanında önerilecek ürünler (sırayla, tam liste; boş liste kaldırır). */
  @ValidateIf((_, v) => v !== undefined) @IsArray() @ArrayMaxSize(5) @IsUUID('all', { each: true }) suggestedItemIds?: string[];
  /** Ürünün etiketleri (tam liste; boş liste kaldırır). */
  @ValidateIf((_, v) => v !== undefined) @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) tagIds?: string[];
  /** Ek alanların değerleri: alan kimliği → değer. Gönderilmeyen alan değişmez, boş metin ya da null siler. */
  @ValidateIf((_, v) => v !== undefined) @IsObject() fields?: Record<string, string | number | null>;
  @IsOptional() @IsBoolean() favorite?: boolean;
}

export class UpdateItemDto {
  @IsOptional() @IsBoolean() printLabel?: boolean | null;
  @ValidateIf((_, v) => v !== undefined) @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) printerIds?: string[];
  @IsOptional() @IsUUID() fiscalTaxGroupId?: string | null;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 120) name?: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() menuCategoryId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() productCategoryId?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 30) code?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Matches(/^[0-9A-Za-z\-.]{3,40}$/, { message: 'Barkod 3-40 karakter, rakam ve harf olmalı.' }) barcode?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) price?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) taxRateBp?: number;
  @IsOptional() @ValidateIf(nullable) @Matches(COLOR, COLOR_MSG) color?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsBoolean() archived?: boolean;
  @IsOptional() @IsString() @Length(1, 200) productKey?: string;
  /** Fiyat değişikliğinin nedeni (fiyat değişikliği raporunda görünür). */
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 200) priceReason?: string | null;
  @IsOptional() @IsIn(ITEM_KINDS) kind?: ItemKind;
  @IsOptional() @IsIn(SALE_UNITS) saleUnit?: SaleUnit;
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @Matches(BARCODE, BARCODE_MSG) barcodes?: string[];
  @IsOptional() @IsBoolean() splitOptionsPerUnit?: boolean;
  @IsOptional() @IsBoolean() printAsSingleLine?: boolean;
  /** POS-4: açık fiyatlı ürün (fiyat satışta girilir). */
  @IsOptional() @IsBoolean() openPrice?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => ItemDeliveryPriceDto) deliveryPrices?: ItemDeliveryPriceDto[];
  // menu2 (M23/M31/M33): servis sırası, açıklama, alerjen, kalori, favori.
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(9) courseNo?: number | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 1000) description?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsObject() descriptionI18n?: Record<string, string> | null;
  /** AB 14 alerjen kodları (pos/allergens.ts); bilinmeyen kod 400. */
  @IsOptional() @IsArray() @ArrayMaxSize(14) allergens?: string[];
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(20_000) calories?: number | null;
  /** Hazırlama süresi (dakika): misafir menüsünde gösterilir, mutfak ekranında hedef olur; null kaldırır. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(600) prepMinutes?: number | null;
  /** Kasada satış saatleri; null ya da gönderilmezse kısıt yok (güncellemede gönderilmezse değişmez). */
  @IsOptional() @ValidateIf(nullable) @IsObject() @ValidateNested() @Type(() => SaleWindowDto) saleWindow?: SaleWindowDto | null;
  /** QR menü ve kioskta yanında önerilecek ürünler (sırayla, tam liste; boş liste kaldırır). */
  @ValidateIf((_, v) => v !== undefined) @IsArray() @ArrayMaxSize(5) @IsUUID('all', { each: true }) suggestedItemIds?: string[];
  /** Ürünün etiketleri (tam liste; boş liste kaldırır). */
  @ValidateIf((_, v) => v !== undefined) @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) tagIds?: string[];
  /** Ek alanların değerleri: alan kimliği → değer. Gönderilmeyen alan değişmez, boş metin ya da null siler. */
  @ValidateIf((_, v) => v !== undefined) @IsObject() fields?: Record<string, string | number | null>;
  @IsOptional() @IsBoolean() favorite?: boolean;
}

// ---- POS-1b: ileri tarihli fiyat, toplu fiyat, Excel ile fiyat ----

export class SchedulePriceDto {
  @IsInt() @Min(0) @Max(100_000_000) price!: number;
  @IsDateString() effectiveFrom!: string;
  /** Boş: işletmenin varsayılan fiyatı. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() branchId?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 200) reason?: string | null;
}

export class BulkPriceItemDto {
  @IsUUID() id!: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) price?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) taxRateBp?: number;
}

export class BulkPriceDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => BulkPriceItemDto) items!: BulkPriceItemDto[];
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 200) priceReason?: string | null;
  /** Verilirse fiyatlar o anda uygulanacak şekilde zamanlanır (KDV hemen değişir). */
  @IsOptional() @ValidateIf(nullable) @IsDateString() effectiveFrom?: string | null;
}

export class PriceListQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
  @IsOptional() @IsUUID() categoryId?: string;
}

const cell = (_: unknown, v: unknown) => v !== null && v !== undefined;

/** M6: dışa aktarılan dosyanın şube sütunları ("<Şube> fiyatı (TL)", "<Şube> satışta"). */
export class PriceImportBranchCellDto {
  @IsUUID() branchId!: string;
  /** Boş hücre (null): şubeye özel fiyat kalkar, varsayılan geçer. Sütun yoksa (undefined) değişmez. */
  @IsOptional() price?: string | number | null;
  /** "Evet"/"Hayır". Boş ya da yok: değişmez. */
  @IsOptional() available?: string | boolean | null;
}

export class PriceImportRowDto {
  @IsInt() @Min(1) @Max(1_000_000) row!: number;
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 64) id?: string | null;
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 60) code?: string | null;
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 60) barcode?: string | null;
  @IsOptional() @ValidateIf(cell) @IsString() @Length(0, 200) name?: string | null;
  /** "45,50", 45.5 … */
  @IsOptional() price?: string | number | null;
  /** "10", "%10", 10 … */
  @IsOptional() taxPercent?: string | number | null;
  /** M6: şube fiyatı ve satış durumu sütunları. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => PriceImportBranchCellDto) branches?: PriceImportBranchCellDto[];
}

export class PriceImportDto {
  @IsUUID() businessId!: string;
  @IsBoolean() dryRun!: boolean;
  @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => PriceImportRowDto) rows!: PriceImportRowDto[];
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 200) priceReason?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsDateString() effectiveFrom?: string | null;
}

export class BranchPriceDto {
  /** Boş: işletmenin varsayılan fiyatı geçer. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000_000) price?: number | null;
  @IsOptional() @IsBoolean() available?: boolean;
  /** Şubenin KDV oranı (on binde); boş: ürünün oranı. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(10_000) taxRateBp?: number | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 200) priceReason?: string | null;
}

export class ImportItemDto {
  @IsString() @Length(1, 200) productKey!: string;
  @Transform(trim) @IsString() @Length(1, 120) name!: string;
  @IsInt() @Min(0) @Max(100_000_000) price!: number;
  @IsOptional() @ValidateIf(nullable) @IsUUID() menuCategoryId?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) taxRateBp?: number;
}

export class ImportItemsDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ImportItemDto) items!: ImportItemDto[];
}

// ---- Ödeme yöntemleri ----

/** D1-10: ödeme yöntemi kısayol tuşları. F2 aramaya, F4/F6 POS-4 işlem menülerine, F7 ödeme ekranına ayrılmıştır. */
export const PAYMENT_SHORTCUTS = ['F1', 'F3', 'F5', 'F8', 'F9', 'F10', 'F11', 'F12'] as const;
export type PaymentShortcut = (typeof PAYMENT_SHORTCUTS)[number];

/** Boşlukları toplar, büyük küçük harf ayrımı olmadan yinelenen metni düşürür. */
const cleanList = ({ value }: { value: unknown }) => {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) return value;
  const texts = (value as string[]).map((v) => v.replace(/\s+/g, ' ').trim());
  const lower = texts.map((v) => v.toLocaleLowerCase('tr'));
  return texts.filter((_, i) => lower.indexOf(lower[i]) === i);
};

export class CreatePaymentMethodDto {
  @IsUUID() businessId!: string;
  @IsIn(PAYMENT_KINDS) kind!: PaymentKind;
  @Transform(trim) @IsString() @Length(1, 40) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() closingLineId?: string | null;
  // POS-1b: davranış bayrakları
  @IsOptional() @IsIn(TERMINAL_TYPES) terminalType?: TerminalType;
  @IsOptional() @IsBoolean() printReceipt?: boolean;
  @IsOptional() @IsBoolean() openDrawer?: boolean;
  @IsOptional() @IsBoolean() showChangeCalculator?: boolean;
  @IsOptional() @IsBoolean() allowCloseWithoutIntegration?: boolean;
  // POS-5: sağlayıcı, hızlı ödeme ve kısayol, sadakat izni, bahşiş
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(1, 40) provider?: string | null;
  @IsOptional() @IsBoolean() fastPayment?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsIn(PAYMENT_SHORTCUTS) shortcutKey?: string | null;
  @IsOptional() @IsBoolean() loyaltyAllowed?: boolean;
  @IsOptional() @IsBoolean() allowTip?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsIn(PAYMENT_SHORTCUTS) shortcut?: PaymentShortcut | null;
  /** Bahşiş tavanı (tutarın yüzdesi); null: tavan yok. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(100) tipMaxPercent?: number | null;
  /** Seçilince onay istenir (ekran uygular). */
  @IsOptional() @IsBoolean() askConfirm?: boolean;
  /** Ödeme notu istenmez, istenir ya da zorunludur. */
  @IsOptional() @IsIn(['NONE', 'OPTIONAL', 'REQUIRED']) noteMode?: 'NONE' | 'OPTIONAL' | 'REQUIRED';
  /** Hazır ödeme notları; yinelenen düşer. */
  @IsOptional() @IsArray() @ArrayMaxSize(12) @Transform(cleanList) @IsString({ each: true }) @Length(1, 60, { each: true }) notePresets?: string[];
  /** Yöntemi kullanabilen roller; boş liste: herkes. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) roleIds?: string[];
}

export class UpdatePaymentMethodDto {
  @IsOptional() @IsIn(PAYMENT_KINDS) kind?: PaymentKind;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 40) name?: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() closingLineId?: string | null;
  @IsOptional() @IsBoolean() archived?: boolean;
  @IsOptional() @IsIn(TERMINAL_TYPES) terminalType?: TerminalType;
  @IsOptional() @IsBoolean() printReceipt?: boolean;
  @IsOptional() @IsBoolean() openDrawer?: boolean;
  @IsOptional() @IsBoolean() showChangeCalculator?: boolean;
  @IsOptional() @IsBoolean() allowCloseWithoutIntegration?: boolean;
  // POS-5: sağlayıcı, hızlı ödeme ve kısayol, sadakat izni, bahşiş
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(1, 40) provider?: string | null;
  @IsOptional() @IsBoolean() fastPayment?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsIn(PAYMENT_SHORTCUTS) shortcutKey?: string | null;
  @IsOptional() @IsBoolean() loyaltyAllowed?: boolean;
  @IsOptional() @IsBoolean() allowTip?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsIn(PAYMENT_SHORTCUTS) shortcut?: PaymentShortcut | null;
  /** Bahşiş tavanı (tutarın yüzdesi); null: tavan yok. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(100) tipMaxPercent?: number | null;
  /** Seçilince onay istenir (ekran uygular). */
  @IsOptional() @IsBoolean() askConfirm?: boolean;
  /** Ödeme notu istenmez, istenir ya da zorunludur. */
  @IsOptional() @IsIn(['NONE', 'OPTIONAL', 'REQUIRED']) noteMode?: 'NONE' | 'OPTIONAL' | 'REQUIRED';
  /** Hazır ödeme notları; yinelenen düşer. */
  @IsOptional() @IsArray() @ArrayMaxSize(12) @Transform(cleanList) @IsString({ each: true }) @Length(1, 60, { each: true }) notePresets?: string[];
  /** Yöntemi kullanabilen roller; boş liste: herkes. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) roleIds?: string[];
}


// ---- POS-2: seçim grupları, set menü slotları, hazır notlar ----

export class OptionPickDto {
  @IsUUID() optionId!: string;
  @IsOptional() @IsInt() @Min(1) @Max(20) quantity?: number;
}

export class ComponentPickDto {
  @IsUUID() slotId!: string;
  @IsUUID() menuItemId!: string;
  @IsOptional() @IsInt() @Min(1) @Max(20) quantity?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptionPickDto) options?: OptionPickDto[];
}

const GROUP_KINDS = ['OPTION', 'PORTION'] as const;
export type GroupKind = (typeof GROUP_KINDS)[number];

export class OptionInputDto {
  /** Var olan seçenek (yoksa yeni). Listede olmayan eski seçenekler arşivlenir. */
  @IsOptional() @IsUUID() id?: string;
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
  /** Kuruş, KDV dahil. Porsiyonda eksi olabilir. */
  @IsOptional() @IsInt() @Min(-100_000_000) @Max(100_000_000) priceDelta?: number;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  /** Stok reçetesindeki opsiyona bağla (boş: bağı kaldırır). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockOptionId?: string | null;
  /** Seçeneğin kendi KDV oranı (yalnız seçenek grubunda; null: ürünün oranı, verilmezse değişmez). */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(10_000) taxRateBp?: number | null;
  /** false: ücretsizse hesap fişine yazılmaz. Verilmezse değişmez. */
  @IsOptional() @IsBoolean() printBill?: boolean;
  /** false: mutfak fişine yazılmaz, mutfak ekranında görünür. Verilmezse değişmez. */
  @IsOptional() @IsBoolean() printKitchen?: boolean;
  /** Boyun çarpanı (yalnız porsiyon grubunda; 1.5 = 1,5 porsiyon): fiyat ve reçete bu kadar katlanır. null: çarpan yok, verilmezse değişmez. */
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(MULTIPLIER_MAX) multiplier?: number | null;
  /** Porsiyon barkodu (yalnız porsiyon grubunda): okutulunca ürün bu boyla eklenir. */
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Matches(/^[0-9A-Za-z\-.]{3,40}$/, { message: 'Barkod 3-40 karakter, rakam ve harf olmalı.' }) barcode?: string | null;
  /** POS-2b: diğer dillerde ad. */
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
}

export class CreateOptionGroupDto {
  @IsUUID() businessId!: string;
  @Transform(trim) @IsString() @Length(1, 60) name!: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 120) prompt?: string | null;
  @IsOptional() @IsIn(GROUP_KINDS) kind?: GroupKind;
  @IsOptional() @IsInt() @Min(0) @Max(50) minSelect?: number;
  /** Boş: sınırsız. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(50) maxSelect?: number | null;
  @IsOptional() @IsBoolean() allowRepeat?: boolean;
  @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptionInputDto) options!: OptionInputDto[];
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
  /** Soru metninin diğer dillerdeki karşılığı. */
  @IsOptional() @ValidateIf(nullable) @IsObject() promptI18n?: Record<string, string> | null;
  /** menu2: seçenekleri bu satış kategorisinin ürünlerinden doldur (boş: elle). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() sourceCategoryId?: string | null;
}

export class UpdateOptionGroupDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 120) prompt?: string | null;
  @IsOptional() @IsIn(GROUP_KINDS) kind?: GroupKind;
  @IsOptional() @IsInt() @Min(0) @Max(50) minSelect?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(50) maxSelect?: number | null;
  @IsOptional() @IsBoolean() allowRepeat?: boolean;
  @IsOptional() @IsBoolean() archived?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptionInputDto) options?: OptionInputDto[];
  /** Bu gruba bağlı ürünler (verilirse tam liste; ürünün grup sırasının sonuna eklenir). */
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) itemIds?: string[];
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
  /** Soru metninin diğer dillerdeki karşılığı. */
  @IsOptional() @ValidateIf(nullable) @IsObject() promptI18n?: Record<string, string> | null;
  /** menu2: seçenekleri bu satış kategorisinin ürünlerinden doldur (null: elle; kaynaklı seçenekler elle seçeneğe döner). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() sourceCategoryId?: string | null;
}

/** POS-2b koşullu seçim: grup yalnız bu seçeneklerden biri seçilince sorulur. */
export class GroupConditionDto {
  @IsUUID() groupId!: string;
  @IsArray() @ArrayMaxSize(60) @IsUUID('all', { each: true }) showWhenOptionIds!: string[];
}

/** POS-2b: stok kartından ürünlere seçenek olarak ekle. */
export class StockOptionToItemsDto {
  @IsUUID() businessId!: string;
  @IsUUID() stockProductId!: string;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(100_000) quantity!: number;
  @IsUUID() unitId!: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80) optionName?: string;
  /** Verilmezse var olan seçeneğin ek fiyatı korunur; yeni seçenek ücretsiz açılır. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) priceDelta?: number;
  /** Var olan seçenek grubu; yoksa `groupName` ile bulunur ya da açılır (varsayılan "Ekstralar"). */
  @IsOptional() @IsUUID() groupId?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) groupName?: string;
  @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) itemIds!: string[];
  /** Seçeneğin aynı istekte kaldırılacağı ürünler. */
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) removeItemIds?: string[];
}

export class ItemOptionGroupsDto {
  /** Ürünün seçim grupları, satış ekranındaki sırasıyla. */
  @IsArray() @ArrayMaxSize(ITEM_GROUP_MAX) @IsUUID('all', { each: true }) groupIds!: string[];
  /** POS-2b: koşullu gruplar (verilmezse koşul yok). */
  @IsOptional() @IsArray() @ArrayMaxSize(ITEM_GROUP_MAX) @ValidateNested({ each: true }) @Type(() => GroupConditionDto) conditions?: GroupConditionDto[];
  /** Ürün bağında gizlenen seçenekler (verilmezse var olan gizlemeler korunur; boş liste hepsini açar). */
  @IsOptional() @IsArray() @ArrayMaxSize(ITEM_GROUP_MAX) @ValidateNested({ each: true }) @Type(() => GroupHiddenDto) hidden?: GroupHiddenDto[];
  /** Bu ürüne özgü en az / en çok seçim (verilmezse var olanlar korunur; listede olmayan grup kendi sınırına döner). */
  @IsOptional() @IsArray() @ArrayMaxSize(ITEM_GROUP_MAX) @ValidateNested({ each: true }) @Type(() => GroupLimitDto) limits?: GroupLimitDto[];
}

/** Ürün bağında seçim sınırı; null ya da verilmeyen alan grubun kendi sınırıdır. */
export class GroupLimitDto {
  @IsUUID() groupId!: string;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(GROUP_SELECT_MAX) minSelect?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(GROUP_SELECT_MAX) maxSelect?: number | null;
}

/** Ürün bağında seçenek gizleme: bu grubun bu seçenekleri bu üründe sorulmaz. */
export class GroupHiddenDto {
  @IsUUID() groupId!: string;
  @IsArray() @ArrayMaxSize(60) @IsUUID('all', { each: true }) optionIds!: string[];
}

/** Kopyalarken yeni ad (boşsa "… (kopya)"). */
export class CopyNameDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
}

export class SlotItemInputDto {
  @IsUUID() menuItemId!: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) priceDelta?: number;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class CreateSlotDto {
  @IsUUID() businessId!: string;
  @Transform(trim) @IsString() @Length(1, 60) name!: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 120) prompt?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(20) minSelect?: number;
  @IsOptional() @IsInt() @Min(1) @Max(20) maxSelect?: number;
  @IsOptional() @IsBoolean() allowRepeat?: boolean;
  /** Bileşenler bu satış kategorisinin ürünlerinden gelir. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() sourceCategoryId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => SlotItemInputDto) items?: SlotItemInputDto[];
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
  /** Soru metninin (açıklama) diğer dillerdeki karşılığı. */
  @IsOptional() @ValidateIf(nullable) @IsObject() promptI18n?: Record<string, string> | null;
}

export class UpdateSlotDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 120) prompt?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(20) minSelect?: number;
  @IsOptional() @IsInt() @Min(1) @Max(20) maxSelect?: number;
  @IsOptional() @IsBoolean() allowRepeat?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsUUID() sourceCategoryId?: string | null;
  @IsOptional() @IsBoolean() archived?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => SlotItemInputDto) items?: SlotItemInputDto[];
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
  /** Soru metninin (açıklama) diğer dillerdeki karşılığı. */
  @IsOptional() @ValidateIf(nullable) @IsObject() promptI18n?: Record<string, string> | null;
  /** Geçici kapalı: arşivlemeden satıştan çekilir. */
  @IsOptional() @IsBoolean() paused?: boolean;
}

export class SetSlotLinkDto {
  @IsUUID() slotId!: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 40) alternativeGroup?: string | null;
}

export class ItemSetSlotsDto {
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => SetSlotLinkDto) slots!: SetSlotLinkDto[];
}

export class CreateNotePresetDto {
  @IsUUID() businessId!: string;
  @Transform(trim) @IsString() @Length(1, 60) text!: string;
  /** u-sadakat-qr 9: kapsam (boş: her üründe). */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) itemIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) categoryIds?: string[];
}

export class UpdateNotePresetDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) text?: string;
  @IsOptional() @IsBoolean() archived?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) itemIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) categoryIds?: string[];
}

// ---- Adisyon ----

/** Kadın, erkek ve çocuk sayısı; toplamı kişi sayısıdır. */
export class GuestMixDto {
  @IsInt() @Min(0) @Max(333) women!: number;
  @IsInt() @Min(0) @Max(333) men!: number;
  @IsOptional() @IsInt() @Min(0) @Max(333) children?: number;
}

/** Biniş kartından okunan ya da elle yazılan uçuş. Yolcunun adı ve rezervasyon kodu alınmaz. */
export class BoardingPassDto {
  @Matches(/^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/) flight!: string;
  @IsOptional() @Matches(/^[A-Z]{3}$/) from?: string;
  @IsOptional() @Matches(/^[A-Z]{3}$/) to?: string;
  @IsOptional() @Matches(/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/) date?: string;
  @IsOptional() @Matches(/^\d{1,3}[A-Z]$/) seat?: string;
}

export class OpenTicketDto {
  // ---- POS-3: masa ----
  @IsOptional() @IsUUID() tableId?: string;
  /** Masa planda boş görünüyordu: o arada görülebilen bir adisyon açıldıysa çoklu adisyon açıkken de 409 `TABLE_OCCUPIED`. */
  @IsOptional() @IsBoolean() expectEmpty?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(999) guestCount?: number;
  /** Verilirse kişi sayısı bu toplamdır. */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => GuestMixDto) guests?: GuestMixDto;
  @IsOptional() @Transform(trim) @IsString() @Length(0, 60) customerName?: string;
  /** İşletmenin kendi sipariş türlerinden biri. */
  @IsOptional() @Transform(trim) @IsString() @Length(0, 30) typeName?: string;
  @IsUUID() clientOpId!: string;
  // ---- POS-10a: çevrimdışı açılış (docs/pos-cevrimdisi.md §7) ----
  /** İstemcinin ürettiği adisyon kimliği (UUID v4). Kuyruktaki komutlar bu kimliği hedefler. */
  @IsOptional() @IsUUID('4', { message: 'Adisyon kimliği UUID v4 olmalı.' }) id?: string;
  /** Terminal çevrimdışıyken açıldı. */
  @IsOptional() @IsBoolean() offline?: boolean;
  /** Cihaz saatiyle işlem anı (ISO 8601). 5 dk'dan çok ilerideyse sunucu saati yazılır. */
  @IsOptional() @IsDateString({ strict: true }, { message: 'clientAt ISO 8601 tarih-saat olmalı.' }) clientAt?: string;
  /** Cihazda gösterilen geçici numara (Ç-3 → 3). Sunucu numarası ayrıca verilir. */
  @IsOptional() @IsInt() @Min(1) @Max(9999) tempNumber?: number;
}

export class TicketListQueryDto {
  @IsOptional() @IsIn(['OPEN', 'RECENT']) view?: 'OPEN' | 'RECENT';
  /** Adisyon numarası, masa, müşteri, garson, açan kişi ya da not. */
  @IsOptional() @Transform(trim) @IsString() @Length(0, 60) q?: string;
  @IsOptional() @IsIn(['NEWEST', 'OLDEST', 'TOTAL_DESC', 'TOTAL_ASC']) sort?: 'NEWEST' | 'OLDEST' | 'TOTAL_DESC' | 'TOTAL_ASC';
  /** Yalnız isme açılan masasız satışlar. */
  @IsOptional() @IsIn(['true', 'false']) named?: 'true' | 'false';
  /** Baştan atlanacak adisyon sayısı (sonraki sayfa). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) skip?: number;
}

/** POS-2b: bir adedin seçimi. */
export class UnitSelectionDto {
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptionPickDto) options?: OptionPickDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ComponentPickDto) components?: ComponentPickDto[];
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 140) note?: string | null;
}

export const COMMAND_TYPES = [
  'ADD_ITEM', 'SET_QUANTITY', 'REMOVE_LINE', 'SET_CUSTOMER', 'PAY', 'DISCARD', 'UPDATE_LINE', 'SET_NOTE', 'SET_INFO', 'SET_WAITER', 'SET_WAITER_HANDOVER', 'SET_STAGE',
  // POS-4
  'TREAT', 'UNTREAT', 'VOID_LINE', 'WASTE_LINE', 'DISCOUNT', 'REMOVE_DISCOUNT', 'SERVICE_CHARGE', 'PRICE_OVERRIDE', 'CANCEL_TICKET', 'MOVE_TABLE', 'MERGE', 'UNDO_MERGE', 'MOVE_LINES', 'SET_TICKET_NOTE',
  // POS-5
  'SET_SPLIT', 'CLOSE', 'PAYMENT_VOID', 'PAYMENT_EDIT', 'PAYMENT_RETURN', 'PAYMENT_RESTORE', 'REOPEN', 'REFUND',
  // POS-4b
  'APPLY_PROMOTION', 'REMOVE_PROMOTION',
  // Önceden ödenen ürün paketi (packages/packages.ts)
  'USE_PACKAGE',
  'UNDO_REMOVE', 'UNDO_MOVE',
  // POS-6 (kitchen/kitchen-hook.ts)
  'SEND', 'ASSIGN_COURSE', 'FIRE_COURSE', 'SKIP_COURSE', 'UNSKIP_COURSE', 'RESEND', 'PRINT_BILL', 'SET_CALL_NUMBER', 'MARK_SERVED',
] as const;

/** POS-5: ödeme biçimi. FULL: kalanın tamamı (kalem gönderilmez); AMOUNT: serbest tutar; ITEMS: kalem bazlı; SPLIT: süren bölmenin sıradaki payı. */
export const PAY_MODES = ['FULL', 'AMOUNT', 'ITEMS', 'SPLIT'] as const;
export type PayMode = (typeof PAY_MODES)[number];
/** POS-5: 1/n bölmede kişi sayısı sınırı (Kardo `MAX_SPLIT_COUNT = 999`, kod/B-odeme.md §1.3). */
export const MIN_SPLIT = 2;
export const MAX_SPLIT = 999;

export class SplitPartDto {
  @Transform(trim) @IsString() @Length(1, 40) label!: string;
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => MoveLineDto) lines!: MoveLineDto[];
}

/** POS-5 SET_SPLIT: EQUAL (1/n) ya da ITEMS (kişiye/kaleme göre parçalar); null: bölmeyi bitir. */
export class SplitDto {
  @IsIn(['EQUAL', 'ITEMS']) mode!: 'EQUAL' | 'ITEMS';
  @IsOptional() @IsInt() @Min(MIN_SPLIT) @Max(MAX_SPLIT) parts?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => SplitPartDto) groups?: SplitPartDto[];
}

/** POS-4: yerinde onay — onaylayan kişi ve PIN'i. */
export class ApprovalPinDto {
  @IsUUID() membershipId!: string;
  @IsString() @Matches(/^\d{4,6}$/) pin!: string;
  /** POS-4b: 403 POS_APPROVAL_REQUIRED gövdesindeki `requestedAt` (karar süresi; sunucu kırpar). */
  @IsOptional() @IsDateString() requestedAt?: string;
}

/** Adisyonsuz zayi: ürün, seçimi ve adedi. */
export class WasteItemDto extends UnitSelectionDto {
  @IsUUID() menuItemId!: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(100) quantity!: number;
  /** Açık fiyatlı üründe birim fiyat (kuruş): zayi tutarı ve onay sınırı için. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) unitPrice?: number;
}

export class WasteEntryDto {
  @IsUUID() clientOpId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => WasteItemDto) items!: WasteItemDto[];
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80) reason?: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 200) reasonNote?: string | null;
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
  /** Kasiyerin tutarı gördüğü birim; işletmeninki değiştiyse hiçbir şey yazılmaz. */
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value)) @Matches(/^[A-Z]{3}$/, { message: 'Para birimi üç harfli kod olmalı (TRY, EUR, USD).' }) expectedCurrency?: string;
}

/** Fişsiz iade: ürünler, para çıkan yöntem ve sebep. */
export class LooseRefundDto extends WasteEntryDto {
  @IsUUID() methodId!: string;
  /** Geri verilen tutar (kuruş); boşsa ürünlerin toplamı. Toplamı aşamaz. */
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) amount?: number;
  /** Ürün stoğa döner. */
  @IsOptional() @IsBoolean() restock?: boolean;
}

export class WasteUndoDto {
  @IsUUID() clientOpId!: string;
}

/** POS-4 MOVE_LINES: taşınacak kalem ve (kısmi taşımada) adet. */
export class MoveLineDto {
  @IsUUID() lineId!: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) quantity?: number;
}
export type CommandType = (typeof COMMAND_TYPES)[number];

/** ADD_ITEM: menüde olmayan ürün. KDV bilerek zorunludur: yanlış oranla fiş kesilmesin. */
export class CustomItemDto {
  @Transform(plainName) @IsString() @Length(1, 60) name!: string;
  /** Kuruş, KDV dahil. */
  @IsInt() @Min(1) @Max(100_000_000) price!: number;
  @IsInt() @Min(0) @Max(10_000) taxRateBp!: number;
}

export class ForeignCashDto {
  @IsIn(FOREIGN_CODES) code!: ForeignCode;
  /** Dövizin yüzde biri (sent). */
  @IsInt() @Min(1) @Max(1_000_000_000) amount!: number;
  /** Ekranda görünen kur; bu arada değiştiyse ödeme alınmaz. */
  @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.0001) @Max(1_000_000) rate!: number;
}

/** Komut: tür ve türün alanları. Alanların türe göre doğrulaması serviste yapılır. */
export class TicketCommandDto {
  @IsUUID() clientOpId!: string;
  /** İstemcinin bildiği sürüm. Tutmazsa 409 TICKET_VERSION ve güncel adisyon döner. */
  @IsInt() @Min(1) version!: number;
  @IsIn(COMMAND_TYPES) type!: CommandType;
  @IsOptional() @IsUUID() menuItemId?: string;
  @IsOptional() @IsString() @Length(1, 40) barcode?: string;
  /** ADD_ITEM: menüde olmayan ürün (`customItems` ayarı açıkken; `menuItemId` ve `barcode` yerine). */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => CustomItemDto) customItem?: CustomItemDto;
  @IsOptional() @IsUUID() lineId?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) quantity?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 5 }) @Min(0.0005) @Max(9999) measuredKg?: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 40) customer?: string | null;
  @IsOptional() @IsUUID() paymentMethodId?: string;
  /** Kuruş: ödenen tutar (POS-1'de adisyon toplamına eşit olmalı). */
  @IsOptional() @IsInt() @Min(0) amount?: number;
  /** Kuruş: nakitte müşterinin verdiği. */
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) tendered?: number;
  /** PAY: müşterinin verdiği döviz (`tendered` yerine); karşılığını sunucu hesaplar, para üstü işletme birimindedir. */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ForeignCashDto) foreign?: ForeignCashDto;
  // ---- POS-2 ----
  /** ADD_ITEM / UPDATE_LINE: seçenekler. Verilmezse varsayılanlar uygulanır. */
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptionPickDto) options?: OptionPickDto[];
  /** ADD_ITEM / UPDATE_LINE: set menü bileşenleri. Verilmezse varsayılanlar uygulanır. */
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ComponentPickDto) components?: ComponentPickDto[];
  /** ADD_ITEM / UPDATE_LINE / SET_NOTE: kalem notu (boş: notu kaldırır). */
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 140) note?: string | null;
  // ---- POS-3 ----
  /** SET_INFO: kişi sayısı (null: sil). */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(999) guestCount?: number | null;
  /** SET_INFO: kadın, erkek ve çocuk ayrımı. Yalnız `guestCount` gelirse eski ayrım silinir. */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => GuestMixDto) guests?: GuestMixDto;
  /** SET_INFO: işletmenin kendi sipariş türü; boş değer kaldırır. */
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 30) typeName?: string | null;
  /** SET_INFO: uçuş bilgisi; boş değer kaldırır. */
  @IsOptional() @ValidateIf(nullable) @IsObject() @ValidateNested() @Type(() => BoardingPassDto) boardingPass?: BoardingPassDto | null;
  /** SET_INFO: müşteri adı (masada, çoklu adisyonda ayırt edici). */
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 60) customerName?: string | null;
  /** SET_WAITER: masanın garsonu. */
  @IsOptional() @IsUUID() membershipId?: string;
  /** SET_STAGE: ORDERING (sipariş), BILL (hesap istendi), PAYING (ödeme alınıyor). */
  @IsOptional() @IsIn(['ORDERING', 'BILL', 'PAYING']) stage?: 'ORDERING' | 'BILL' | 'PAYING';
  /** POS-2b ADD_ITEM: "seçenekleri adet boyunca dağıt" — her adedin seçimi ayrı (adet = liste uzunluğu). */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => UnitSelectionDto) units?: UnitSelectionDto[];
  // ---- POS-4 ----
  /** TREAT / VOID_LINE / WASTE_LINE / DISCOUNT / PRICE_OVERRIDE / CANCEL_TICKET: sebep (listeden). */
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80) reason?: string;
  /** Sebebin açıklaması (ayar ya da "Diğer" sebebi zorunlu kılabilir). */
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 200) reasonNote?: string | null;
  /** DISCOUNT: tanımlı indirim türü ya da elle tür ve değer (PERCENT: on binde, AMOUNT: kuruş). */
  @IsOptional() @IsUUID() discountId?: string;
  @IsOptional() @IsIn(['PERCENT', 'AMOUNT']) discountType?: 'PERCENT' | 'AMOUNT';
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) discountValue?: number;
  /** DISCOUNT (tanımlı tür): indirimin yapıldığı çalışan (`GET /pos/terminal/discount-staff`) ve referans numarası. */
  @IsOptional() @IsUUID() discountStaffId?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) discountReference?: string;
  /** DISCOUNT (adisyon): var olan indirimin yerine geçmez, kalan tutara eklenir. */
  @IsOptional() @IsBoolean() addDiscount?: boolean;
  /** REMOVE_DISCOUNT (adisyon): yalnız bu indirim (`discounts[].id`). Verilmezse hepsi kalkar. */
  @IsOptional() @IsString() @Length(1, 36) discountKey?: string;
  /** SERVICE_CHARGE: işletmenin servis ücretini uygula ya da kaldır. */
  @IsOptional() @IsIn(['APPLY', 'REMOVE']) serviceCharge?: 'APPLY' | 'REMOVE';
  /** PRICE_OVERRIDE / ADD_ITEM (açık fiyatlı ürün): birim fiyat, kuruş. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) unitPrice?: number;
  /** MOVE_TABLE / MOVE_LINES: hedef masa. */
  @IsOptional() @IsUUID() tableId?: string;
  /** MOVE_TABLE: taşırken ekranda görünen masa (masasız adisyonda null). Adisyon başka kasada taşınmışsa uygulanmaz. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() fromTableId?: string | null;
  /** MERGE / MOVE_LINES: hedef adisyon; UNDO_MERGE: birleştirilmiş (kapanmış) adisyon. */
  @IsOptional() @IsUUID() targetTicketId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => MoveLineDto) lines?: MoveLineDto[];
  /** SET_TICKET_NOTE: adisyon notu (boş: kaldırır). */
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 300) ticketNote?: string | null;
  /** Yerinde onay: yetkisiz ya da limit/kural üstü işlemde yöneticinin PIN'i. */
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
  // ---- POS-10a ----
  /** İşlem terminal çevrimdışıyken yapıldı (kuyruktan geliyor). */
  @IsOptional() @IsBoolean() offline?: boolean;
  /** Yalnız kesintide yapılan DISCOUNT, TREAT, VOID_LINE, WASTE_LINE: ekranda görünen tutar (kuruş). Sunucununki farklıysa uygulanmaz. */
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) offlineAmount?: number;
  /**
   * Yalnız `offline: true` ile: bağlantı yokken kasanın kendisinin bastığı fişler.
   * Öğe `<yazıcı>:KITCHEN:<toplam adet × 1000>`, `<yazıcı>:RECEIPT` ya da `DRAWER` (çekmece kasada açıldı).
   * Ürün başına fişte bir bölümü basıldıysa `<yazıcı>:KITCHEN_PART:<ürün>:<adet × 1000>:<fiş sayısı>`.
   * Bu işler kuyruğa "kasada basıldı" olarak yazılır, yeniden basılmaz.
   */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @Matches(LOCAL_PRINTED, { each: true }) localPrinted?: string[];
  /** Cihaz saatiyle işlem anı (ISO 8601). 5 dk'dan çok ilerideyse sunucu saati yazılır. */
  @IsOptional() @IsDateString({ strict: true }, { message: 'clientAt ISO 8601 tarih-saat olmalı.' }) clientAt?: string;
  /** `offline: true` ile: gösterilen fiyatın geldiği satış paketinin `pricedAt` değeri (sunucu saati). Dövizli liste o anki kurla yazılır. */
  @IsOptional() @IsDateString({ strict: true }, { message: 'pricedAt ISO 8601 tarih-saat olmalı.' }) pricedAt?: string;
  // ---- POS-5: ödeme, bölme, iade ----
  /** PAY: ödeme biçimi (verilmezse `amount` varsa AMOUNT, yoksa FULL). ITEMS'ta kalemler `lines` ile gelir. */
  @IsOptional() @IsIn(PAY_MODES) mode?: PayMode;
  /** PAY/SPLIT: ürün payının adı. Seçili payın tüm kalem ve adetleri de gönderilir. */
  @ValidateIf((_, value) => value !== undefined) @IsString() @Length(1, 40) splitLabel?: string;
  /** PAY: bahşiş (kuruş; adisyon toplamına sayılmaz). */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) tip?: number;
  /** PAY (ACCOUNT): cari hesap. */
  @IsOptional() @IsUUID() partyId?: string;
  /** PAY (ACCOUNT): anlaşmalı şirket çalışanının kart/sicil kodu; cari şirketten bulunur, şirket ve çalışan limitleri denetlenir. */
  @IsOptional() @IsString() @Length(2, 40) employeeCode?: string;
  /** PAY (hediye kartı yöntemi): okutulan ya da yazılan kart numarası ve grup istiyorsa SMS kodu. */
  @IsOptional() @IsString() @Length(4, 60) giftCardNumber?: string;
  @IsOptional() @IsString() @Length(4, 8) giftCardCode?: string;
  /** PAY (STAFF_POINTS, PIN yolu): puanıyla alan personel ve PIN'i. QR yolu ayrı uçtan. */
  @IsOptional() @IsUUID() staffMembershipId?: string;
  @IsOptional() @IsString() @Length(4, 6) staffPin?: string;
  /** PAY (LOYALTY): müşteri telefonla tanındıysa SMS kodu; kart koduyla tanındıysa gerekmez. */
  @IsOptional() @IsString() @Length(4, 8) loyaltyCode?: string;
  /** SET_SPLIT: süren bölme (null: bitir). */
  @IsOptional() @ValidateIf(nullable) @ValidateNested() @Type(() => SplitDto) split?: SplitDto | null;
  /** PAYMENT_VOID / PAYMENT_EDIT: ödeme. PAYMENT_EDIT'te yeni yöntem `paymentMethodId`. */
  @IsOptional() @IsUUID() paymentId?: string;
  /** REFUND: stoğa geri al (ürün iadesi). Verilmezse true. */
  @IsOptional() @IsBoolean() restock?: boolean;
  /** İstemciden gelen cihaz doğrulamasını atlama alanı kabul edilmez (400 POS_SKIP_VALIDATION_REJECTED); yöntem ayarı geçerlidir. */
  @IsOptional() skipDeviceValidation?: unknown;
  // ---- POS-10b: çevrimdışı ödeme ----
  /** PAY: cihazın ödeme anında gördüğü kalan (kuruş). Sunucudaki kalan farklıysa 409 POS_OFFLINE_PAY_STALE: başka tutar sessizce alınmaz. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) expectedRemaining?: number;
  /** Kasa, ayrı cihazdan onaylı tutarı kaydeder. Bu bayrak asla entegre çekimi atlayamaz. */
  @IsOptional() @IsBoolean() externalCardConfirmed?: boolean;
  /** PAY (nakit ya da `externalCardConfirmed`): parayı alan personel. Gönderenden başkasıysa onay yetkisi ya da `approval` gerekir. */
  @IsOptional() @IsUUID() startedByMembershipId?: string;
  /** PAY (yalnız kuyruktan, `offline: true`): kart bağımsız cihazdan çekildi; ödeme "sonra eşle" (UNMATCHED) yazılır, terminale gitmez. */
  @IsOptional() @IsBoolean() matchLater?: boolean;
  // ---- POS-4b ----
  /** APPLY_PROMOTION / REMOVE_PROMOTION: elle seçilen promosyon. */
  @IsOptional() @IsUUID() promotionId?: string;
  /** USE_PACKAGE: kullanılacak paket hakkı (`GET /pos/terminal/packages`). */
  @IsOptional() @IsUUID() packageGrantId?: string;
  /** APPLY_PROMOTION: kupon kodu (büyük/küçük harf duyarsız). */
  @IsOptional() @Transform(trim) @IsString() @Length(1, 32) couponCode?: string;
  /** UNDO_REMOVE / UNDO_MOVE: geri alınacak işlemin olay kimliği (komut yanıtındaki `eventId` / `undo.eventId`). */
  @IsOptional() @IsUUID() eventId?: string;
  /** PRICE_OVERRIDE için tek lineId de geçerli. Mutfak komutlarında boş seçim tüm kalemleri kapsar. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true })
  @ValidateBy({
    name: 'ticketLineLimit',
    validator: {
      validate(ids, args) {
        const command = args?.object as TicketCommandDto | undefined;
        return ['SEND', 'ASSIGN_COURSE', 'RESEND', 'MARK_SERVED'].includes(command?.type ?? '') || (Array.isArray(ids) && ids.length <= 100);
      },
      defaultMessage: () => 'Bu işlemde en çok 100 kalem seçilebilir.',
    },
  })
  lineIds?: string[];
  // ---- POS-6 ----
  /** ASSIGN_COURSE / FIRE_COURSE / SKIP_COURSE / UNSKIP_COURSE: marş numarası (1–9). */
  @IsOptional() @IsInt() @Min(1) @Max(9) course?: number;
  /** SEND: bu marşlar (ve sonrakiler) bekletilir; ilk marş hemen gider. */
  @IsOptional() @IsBoolean() holdCourses?: boolean;
  /** SET_CALL_NUMBER: sipariş zil numarası (boş: kaldır). */
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 12) callNumber?: string | null;
  /** PRINT_BILL: yazıcı (boş: terminalin/şubenin varsayılanı). */
  @IsOptional() @IsUUID() printerId?: string;
}

export class RenewPairingDto {
  @IsOptional() @IsDateString({strict:true}) expectedPairedAt?:string|null;
  @IsOptional() @IsDateString({strict:true}) expectedExpiresAt?:string|null;
}

/** İade önizlemesi: seçilen kalemler; boşsa kalanın tamamı. */
export class RefundPreviewDto {
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => MoveLineDto) lines?: MoveLineDto[];
}
