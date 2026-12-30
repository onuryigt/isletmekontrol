/** POS-6 mutfak uçlarının girdileri. */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { BOARD_DELIVERY_MODES } from './board';
import { BOARD_SOUND_REPEAT, BOARD_SOUND_VOLUME, BOARD_SOUNDS } from './board-look';

const nullable = (_: unknown, v: unknown) => v !== null;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const COLOR = /^#[0-9a-fA-F]{6}$/;

export const STATION_KINDS = ['KITCHEN', 'HOT', 'COLD', 'BAR', 'DESSERT', 'EXPO', 'OTHER'] as const;

// ---- İstasyon ----

export class StationQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
}

export class BusinessQueryDto {
  @IsUUID() businessId!: string;
}

export class CreateStationDto {
  @IsUUID() businessId!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() branchId?: string | null;
  @Transform(trim) @IsString() @Length(1, 40) name!: string;
  @IsOptional() @IsIn(STATION_KINDS) kind?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(COLOR, { message: 'Renk #RRGGBB biçiminde olmalı.' }) color?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(240) targetMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(240) warnMinutes?: number;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
}

export class UpdateStationDto {
  @IsOptional() @ValidateIf(nullable) @IsUUID() branchId?: string | null;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsIn(STATION_KINDS) kind?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(COLOR, { message: 'Renk #RRGGBB biçiminde olmalı.' }) color?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(240) targetMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(240) warnMinutes?: number;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
  @IsOptional() @IsBoolean() archived?: boolean;
}

export class SeedStationsDto {
  @IsUUID() businessId!: string;
  @IsIn(['CAFE', 'RESTAURANT', 'BAR']) preset!: 'CAFE' | 'RESTAURANT' | 'BAR';
}

export class ItemRouteDto {
  @IsUUID() menuItemId!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) stationIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) printerIds?: string[];
}

export class CategoryRouteDto {
  @IsUUID() menuCategoryId!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) stationIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) printerIds?: string[];
}

export class PutRoutesDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => ItemRouteDto) items?: ItemRouteDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => CategoryRouteDto) categories?: CategoryRouteDto[];
}

// ---- KDS ----

export class KdsStateQueryDto {
  @IsOptional() @IsUUID() stationId?: string;
  @IsOptional() @IsIn(['active', 'done']) view?: 'active' | 'done';
  /** Önceki yanıtın `cursor`'ı: yalnız değişenler. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) since?: number;
}

export class KdsStatusDto {
  @IsIn(['SENT', 'PREPARING', 'READY', 'SERVED']) status!: 'SENT' | 'PREPARING' | 'READY' | 'SERVED';
  @IsInt() @Min(1) version!: number;
}

export class KdsBulkDto {
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) itemIds?: string[];
  @IsOptional() @IsUUID() orderId?: string;
  @IsIn(['READY', 'PREPARING', 'SERVED']) status!: 'READY' | 'PREPARING' | 'SERVED';
}

export class KitchenReportQueryDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

// ---- Numaratör ----

export const BOARD_THEMES = ['DARK', 'LIGHT', 'CONTRAST', 'BRAND', 'BLUE_ORANGE', 'WARM'] as const;
export const BOARD_CHANNELS = ['DINE_IN', 'QUICK', 'TAKEAWAY', 'DELIVERY', 'KIOSK'] as const;

export class BoardQueryDto {
  @IsUUID() branchId!: string;
}

export class CreateBoardDto {
  @IsUUID() branchId!: string;
  @Transform(trim) @IsString() @Length(1, 60) name!: string;
  @IsOptional() @IsIn(BOARD_THEMES) theme?: string;
  @IsOptional() @IsInt() @Min(1) @Max(120) readyMinutes?: number;
  @IsOptional() @IsBoolean() sound?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) stationIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsIn(BOARD_CHANNELS, { each: true }) channels?: string[];
  // Görünüm (kardo/u-cihaz): ayrıntılı doğrulama board-look.ts'de.
  @IsOptional() @IsObject() colors?: Record<string, unknown> | null;
  @IsOptional() @IsBoolean() showLogo?: boolean;
  @IsOptional() @IsIn(BOARD_SOUNDS) soundKind?: string;
  @IsOptional() @IsBoolean() showTables?: boolean;
  @IsOptional() @IsObject() badges?: Record<string, unknown> | null;
  @IsOptional() @IsIn(BOARD_DELIVERY_MODES) deliveryMode?: string;
  @IsOptional() @IsInt() @Min(BOARD_SOUND_VOLUME.min) @Max(BOARD_SOUND_VOLUME.max) soundVolume?: number;
  @IsOptional() @IsInt() @Min(BOARD_SOUND_REPEAT.min) @Max(BOARD_SOUND_REPEAT.max) soundRepeat?: number;
}

export class UpdateBoardDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
  @IsOptional() @IsIn(BOARD_THEMES) theme?: string;
  @IsOptional() @IsInt() @Min(1) @Max(120) readyMinutes?: number;
  @IsOptional() @IsBoolean() sound?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) stationIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsIn(BOARD_CHANNELS, { each: true }) channels?: string[];
  /** Sil (arşivle): adres hemen düşer. */
  @IsOptional() @IsBoolean() archived?: boolean;
  /** Tema renklerine dönmek için `null`. */
  @IsOptional() @IsObject() colors?: Record<string, unknown> | null;
  @IsOptional() @IsBoolean() showLogo?: boolean;
  @IsOptional() @IsIn(BOARD_SOUNDS) soundKind?: string;
  @IsOptional() @IsBoolean() showTables?: boolean;
  @IsOptional() @IsObject() badges?: Record<string, unknown> | null;
  @IsOptional() @IsIn(BOARD_DELIVERY_MODES) deliveryMode?: string;
  @IsOptional() @IsInt() @Min(BOARD_SOUND_VOLUME.min) @Max(BOARD_SOUND_VOLUME.max) soundVolume?: number;
  @IsOptional() @IsInt() @Min(BOARD_SOUND_REPEAT.min) @Max(BOARD_SOUND_REPEAT.max) soundRepeat?: number;
}

// ---- Garson çağrısı ve zil ----

export class CreateWaiterCallDto {
  @IsOptional() @IsUUID() tableId?: string;
  @IsOptional() @IsIn(['WAITER', 'BILL', 'WATER', 'OTHER']) kind?: 'WAITER' | 'BILL' | 'WATER' | 'OTHER';
}

export class WaiterCallQueryDto {
  @IsOptional() @IsIn(['open', 'all']) status?: 'open' | 'all';
}

export class WaiterCallReportQueryDto {
  @IsUUID() branchId!: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

/** Dosyada dönem gün gün verilir ve tek şubeyi anlatır. */
export class KitchenReportExportQueryDto {
  @IsUUID() branchId!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString() from!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString() to!: string;
  @IsOptional() @IsIn(['xlsx']) format?: 'xlsx';
}

export class CallButtonQueryDto {
  @IsUUID() branchId!: string;
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
}

export class CreateCallButtonDto {
  @IsUUID() branchId!: string;
  @Transform(trim) @IsString() @Matches(/^[0-9A-Za-z_-]{1,32}$/, { message: 'Düğme kodu en çok 32 karakter; harf, rakam, tire.' }) code!: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 40) label?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() tableId?: string | null;
  @IsOptional() @IsIn(['WAITER', 'BILL', 'WATER', 'OTHER']) kind?: string;
}

export class UpdateCallButtonDto {
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 40) label?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() tableId?: string | null;
  @IsOptional() @IsIn(['WAITER', 'BILL', 'WATER', 'OTHER']) kind?: string;
  @IsOptional() @IsBoolean() archived?: boolean;
}
