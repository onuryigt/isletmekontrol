/** POS-3 istek gövdeleri: bölüm, masa yerleşimi, ayarlar, terminal profili, kilit, tükendi. */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { OFFLINE_MINUTES_MAX, OFFLINE_MINUTES_MIN } from './settings';
import { STOCK_OUT_REASONS, type StockOutReason } from './stock-out-reasons';

const nullable = (_: unknown, v: unknown) => v !== null;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const GRID_MIN = 3;
export const GRID_MAX = 30;
export const FIXTURE_KINDS = [
  // Kardo'daki on aksesuar
  'UMBRELLA', 'CASHIER', 'DOOR_OPEN', 'POOL', 'EXTINGUISHER', 'DOOR_CLOSED', 'PALLET', 'DIVIDER_H', 'DIVIDER_V', 'WC',
  // Bizde ek olarak
  'BAR', 'KITCHEN', 'PLANT', 'STAIRS', 'WINDOW', 'LABEL',
] as const;
export type FixtureKind = (typeof FIXTURE_KINDS)[number];

export class FloorPlanQueryDto {
  @IsUUID() branchId!: string;
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() archived?: boolean;
  /** D3-1: bölümlerin arşivlenmiş masaları da (`archivedTables`) dönsün. */
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true || value === '1') @IsBoolean() archivedTables?: boolean;
}

export class CreateAreaDto {
  @IsUUID() branchId!: string;
  @Transform(trim) @IsString() @Length(1, 40) name!: string;
  @IsOptional() @IsInt() @Min(GRID_MIN) @Max(GRID_MAX) gridCols?: number;
  @IsOptional() @IsInt() @Min(GRID_MIN) @Max(GRID_MAX) gridRows?: number;
}

export class ColorRuleDto {
  @IsInt() @Min(0) @Max(1440) minutes!: number;
  @IsString() color!: string;
}

export class UpdateAreaDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsInt() @Min(GRID_MIN) @Max(GRID_MAX) gridCols?: number;
  @IsOptional() @IsInt() @Min(GRID_MIN) @Max(GRID_MAX) gridRows?: number;
  @IsOptional() @IsBoolean() showPlan?: boolean;
  /** null: işletmenin renk kuralları geçer. */
  @IsOptional() @ValidateIf(nullable) @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => ColorRuleDto) colorRules?: ColorRuleDto[] | null;
  @IsOptional() @IsBoolean() archived?: boolean;
  /** Yaklaşan rezervasyonu olan masayı yine de kaldır (409 POS_TABLE_HAS_RESERVATION sonrası). */
  @IsOptional() @IsBoolean() acceptReservations?: boolean;
  /** D3-13: renk zamanlayıcısı tabanı; null: işletme ayarı geçer. */
  @IsOptional() @ValidateIf(nullable) @IsIn(['OPENED', 'LAST_ORDER']) colorBase?: 'OPENED' | 'LAST_ORDER' | null;
  /** Bölümün gelir merkezi; null: cihazınki geçer. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() revenueCenterId?: string | null;
}

/** D3-1: bölümdeki masaların sırası (satış ekranında liste ve "Yerleşim sırası"). */
export class TableOrderDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) ids!: string[];
}

/** D3-1: arşivlenmiş masayı geri al (bölümünde ilk boş hücreye döner). */
export class UpdateTableDto {
  @IsBoolean() archived!: boolean;
  /** Yaklaşan rezervasyonu olan masayı yine de kaldır (409 POS_TABLE_HAS_RESERVATION sonrası). */
  @IsOptional() @IsBoolean() acceptReservations?: boolean;
}

/** D3-8: panelde şubenin tükendi listesi. */
export class StockOutsQueryDto {
  @IsUUID() branchId!: string;
}

export class AreaOrderDto {
  @IsUUID() branchId!: string;
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids!: string[];
}

/** Bir bölümdeki en çok masa: toplu ekleme bunu aşan masa açmaz, yerleşim hep kaydedilebilir. */
export const AREA_TABLES_MAX = 400;

export class LayoutTableDto {
  /** Var olan masa (boş: yeni). Başka bölümdeki masa verilirse bu bölüme taşınır. */
  @IsOptional() @IsUUID() id?: string;
  @Transform(trim) @IsString() @Length(1, 20) name!: string;
  @IsIn(['RECT', 'ROUND']) shape!: 'RECT' | 'ROUND';
  @IsInt() @Min(0) @Max(GRID_MAX - 1) x!: number;
  @IsInt() @Min(0) @Max(GRID_MAX - 1) y!: number;
  @IsInt() @Min(1) @Max(10) w!: number;
  @IsInt() @Min(1) @Max(10) h!: number;
  @IsIn([0, 90, 180, 270]) rotation!: number;
  @IsInt() @Min(0) @Max(40) seats!: number;
}

export class LayoutFixtureDto {
  @IsString() @Length(1, 40) id!: string;
  @IsIn(FIXTURE_KINDS) kind!: FixtureKind;
  @IsInt() @Min(0) @Max(GRID_MAX - 1) x!: number;
  @IsInt() @Min(0) @Max(GRID_MAX - 1) y!: number;
  @IsInt() @Min(1) @Max(GRID_MAX) w!: number;
  @IsInt() @Min(1) @Max(GRID_MAX) h!: number;
  @IsIn([0, 90, 180, 270]) rotation!: number;
  @IsOptional() @Transform(trim) @IsString() @Length(0, 30) label?: string;
  /** D3-2: görünüm dikdörtgen (varsayılan) ya da daire (Kardo "Görünüm", KK 02:40). */
  @IsOptional() @IsIn(['RECT', 'ROUND']) shape?: 'RECT' | 'ROUND';
}

export class SaveLayoutDto {
  /** Bilinen yerleşim sürümü; tutmazsa 409 POS_LAYOUT_VERSION. */
  @IsInt() @Min(1) layoutVersion!: number;
  @IsArray() @ArrayMaxSize(AREA_TABLES_MAX) @ValidateNested({ each: true }) @Type(() => LayoutTableDto) tables!: LayoutTableDto[];
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => LayoutFixtureDto) fixtures!: LayoutFixtureDto[];
  /** Yaklaşan rezervasyonu olan masayı yine de kaldır (409 POS_TABLE_HAS_RESERVATION sonrası). */
  @IsOptional() @IsBoolean() acceptReservations?: boolean;
}

export class BulkTablesDto {
  @IsInt() @Min(1) @Max(200) count!: number;
  /** Ad öneki ("Masa", "B"); sıra numarası şubede kaldığı yerden devam eder. */
  @IsOptional() @Transform(trim) @IsString() @Length(1, 12) prefix?: string;
  @IsOptional() @IsInt() @Min(0) @Max(40) seats?: number;
}

export class BusinessSettingsQueryDto {
  @IsUUID() businessId!: string;
}

/** POS-10a: işletmenin çevrimdışı satış ayarı; verilmeyen alan değişmez. */
export class OfflineSettingsDto {
  @IsOptional() @IsBoolean({ message: 'Çevrimdışı satış açık/kapalı olmalı.' }) enabled?: boolean;
  @IsOptional()
  @IsInt({ message: 'Çevrimdışı satış süresi 30–720 dakika arasında tam sayı olmalı.' })
  @Min(OFFLINE_MINUTES_MIN, { message: 'Çevrimdışı satış süresi 30–720 dakika arasında tam sayı olmalı.' })
  @Max(OFFLINE_MINUTES_MAX, { message: 'Çevrimdışı satış süresi 30–720 dakika arasında tam sayı olmalı.' })
  maxMinutes?: number;
  @IsOptional() @IsBoolean({ message: 'Çevrimdışı nakit ödeme açık/kapalı olmalı.' }) allowCash?: boolean;
  /** POS-10b: kesikken kart "sonra eşle". */
  @IsOptional() @IsBoolean({ message: 'Çevrimdışı kart (sonra eşle) açık/kapalı olmalı.' }) cardLater?: boolean;
  /** POS-10b: bağlantı gelince mutfağa gönderme: AUTO ya da ASK. */
  @IsOptional() @IsIn(['AUTO', 'ASK'], { message: 'Mutfağa gönderme AUTO ya da ASK olmalı.' }) kitchenOnSync?: 'AUTO' | 'ASK';
  @IsOptional() @IsBoolean({ message: 'Kesintide masa taşıma açık/kapalı olmalı.' }) moveTable?: boolean;
  @IsOptional() @IsBoolean({ message: 'Kesintide indirim, ikram ve iptal açık/kapalı olmalı.' }) allowOps?: boolean;
}

export class PutSettingsDto {
  @IsUUID() businessId!: string;
  /** İşletme katmanı, tam liste (null değer: varsayılan). Verilmezse değişmez (POS-10a: yalnız `offline` gönderilebilir). */
  @IsOptional() @IsObject() settings?: Record<string, unknown>;
  /**
   * Yalnız verilen anahtarlar değişir, ötekiler kayıtlı hâliyle kalır (null değer: varsayılan).
   * Ayarların bir bölümünü gösteren ekran bunu yollar: göstermediği ayarı eski hâline çevirmez.
   * `settings` ile birlikte gönderilmez.
   */
  @IsOptional() @IsObject() changes?: Record<string, unknown>;
  /** POS-10a: çevrimdışı satış ayarı (işletme düzeyi; kısmi). */
  @IsOptional() @ValidateNested() @Type(() => OfflineSettingsDto) offline?: OfflineSettingsDto;
}

export const ROLE_VALUES = ['CASHIER', 'ORDER', 'CUSTOMER_DISPLAY', 'KDS', 'KIOSK', 'PRINT_BRIDGE'] as const;

export class CreateProfileDto {
  @IsUUID() businessId!: string;
  @Transform(trim) @IsString() @Length(1, 40) name!: string;
  @IsIn(ROLE_VALUES) role!: (typeof ROLE_VALUES)[number];
  @IsOptional() @IsObject() settings?: Record<string, unknown>;
}

export class UpdateProfileDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsIn(ROLE_VALUES) role?: (typeof ROLE_VALUES)[number];
  @IsOptional() @ValidateIf(nullable) @IsObject() settings?: Record<string, unknown> | null;
  @IsOptional() @IsBoolean() archived?: boolean;
}

export class LockDto {
  /** Başka personelin kilidini devral (POS_TABLE_TAKEOVER). */
  @IsOptional() @IsBoolean() takeover?: boolean;
}

export class StockOutDto {
  @IsOptional() @IsUUID() menuItemId?: string;
  @IsOptional() @IsUUID() optionId?: string;
  /** true: tükendi işaretle (ya da sayaç koy); false: kaldır. */
  @IsBoolean() out!: boolean;
  /** Yalnız ürün: kalan adet sayacı (satıldıkça azalır, 0'da tükendi). Boş: hemen tükendi. */
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(99_999) remaining?: number | null;
  /** Kapatma sebebi. Verilmezse yeniden işaretlemede eskisi korunur; null siler. */
  @IsOptional() @ValidateIf(nullable) @IsIn(STOCK_OUT_REASONS) reason?: StockOutReason | null;
}

/** P1: panelden tükendi işaretle / kaldır (şube seçilerek). */
export class PanelStockOutDto extends StockOutDto {
  @IsUUID() branchId!: string;
  /** M20: işaret bu saatte kendiliğinden kalkar ("SS:DD", şube saatiyle). Boş ya da null: elle açılana dek. */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(5, 5) reopenTime?: string | null;
  /** M20: true ise saat yarının saatidir; değilse bugünün. */
  @IsOptional() @IsBoolean() reopenTomorrow?: boolean;
}

/** P1: tükendi panosu (bütün katalog ve işaretler) ya da işletme özeti. */
export class StockOutBoardQueryDto {
  @IsUUID() branchId!: string;
}

export class StockOutSummaryQueryDto {
  @IsUUID() businessId!: string;
}
