import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };

const nullable = (_: unknown, v: unknown) => v !== null;

export const LOT_STATES = ['ACTIVE', 'SOON', 'EXPIRED', 'RECALLED', 'QUARANTINE', 'EMPTY', 'ALL'] as const;
export type LotState = (typeof LOT_STATES)[number];

export class LotQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @IsIn(LOT_STATES) state?: LotState;
  /** "Yaklaşan" sayılacak gün (varsayılan 7). */
  @IsOptional() @Transform(({ value }) => (value === undefined || value === '' ? undefined : Number(value))) @IsInt() @Min(1) @Max(365) soonDays?: number;
}

export class LotLeftoverQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class RecallQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsIn(['OPEN', 'CLOSED', 'ALL']) status?: 'OPEN' | 'CLOSED' | 'ALL';
}

export class OpenRecallDto {
  @IsUUID() businessId!: string;
  @IsUUID() productId!: string;
  @IsString() @Length(1, 60, { message: 'Parti numarası 1–60 karakter olmalı.' }) lotNo!: string;
  @IsIn(['SUPPLIER', 'INTERNAL', 'OFFICIAL'], { message: 'Geri çağırma kaynağını seçin.' }) source!: 'SUPPLIER' | 'INTERNAL' | 'OFFICIAL';
  @IsString() @Length(3, 500, { message: 'Gerekçe en az 3 karakter olmalı.' }) reason!: string;
  /** Sorumlu kişi (boşsa açan kişi). */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) responsibleName?: string | null;
  /** Bu malzemeden üretilen partiler de kullanımdan çekilsin. Verilmezse yalnız listelenir. */
  @IsOptional() @IsBoolean() includeProduced?: boolean;
  /** İmha ya da iade için fotoğraf istenir. */
  @IsOptional() @IsBoolean() photoRequired?: boolean;
}

/** Bölünen sonuçta bir partinin imha ve iade miktarı (partinin stok birimi). */
export class RecallSplitDto {
  @IsUUID() lotId!: string;
  @IsNumber({ maxDecimalPlaces: 4 }, { message: 'İmha edilen miktarı yazın.' }) @Min(0) @Max(1_000_000_000) wasted!: number;
  @IsNumber({ maxDecimalPlaces: 4 }, { message: 'İade edilen miktarı yazın.' }) @Min(0) @Max(1_000_000_000) returned!: number;
  /** Yalnız üretilen parti: sorun yok, kullanıma açılır. */
  @IsOptional() @IsBoolean() released?: boolean;
}

export class CloseRecallDto {
  @IsIn(['WASTED', 'RETURNED', 'RELEASED', 'SPLIT'], { message: 'Kalan miktara ne yapıldığını seçin.' }) disposition!: 'WASTED' | 'RETURNED' | 'RELEASED' | 'SPLIT';
  /** `SPLIT` seçilince kalanı olan her parti için bir satır. */
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => RecallSplitDto) split?: RecallSplitDto[];
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

/** Üretim zincirindeki partileri geri çağırmaya ekleme. Boşsa zincirin tamamı. */
export class AddRecallLotsDto {
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @IsUUID(undefined, { each: true }) lotIds?: string[];
}

export class UpdateRecallDto {
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) reportNo?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) @IsISO8601({ strict: true }, DAY_MSG) authorityNotifiedOn?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) @IsISO8601({ strict: true }, DAY_MSG) customersNotifiedOn?: string | null;
  @IsOptional() @IsBoolean() photoRequired?: boolean;
}

export class CreateRecallTaskDto {
  @IsString() @Length(2, 200, { message: 'Yapılacak işi yazın (en az 2 karakter).' }) title!: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) @IsISO8601({ strict: true }, DAY_MSG) dueOn?: string | null;
}

export class UpdateRecallTaskDto {
  @IsOptional() @IsString() @Length(2, 200, { message: 'Yapılacak işi yazın (en az 2 karakter).' }) title?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) @IsISO8601({ strict: true }, DAY_MSG) dueOn?: string | null;
  @IsOptional() @IsBoolean() done?: boolean;
}

/** Parti karantinası: gerekçe zorunlu. */
export class QuarantineLotDto {
  @IsString() @Length(3, 500, { message: 'Karantina gerekçesi en az 3 karakter olmalı.' }) reason!: string;
}

/** Karantinadan çıkarma: isteğe bağlı not. */
export class ReleaseLotDto {
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

/** Gelen geri çağırmada depo sayımı: partide sayılan kalan miktar (stok birimi). */
export class RecallCountDto {
  @IsUUID() lotId!: string;
  @IsNumber({ maxDecimalPlaces: 4 }, { message: 'Sayılan miktarı yazın.' }) @Min(0, { message: 'Sayılan miktar eksi olamaz.' }) @Max(1_000_000_000) countedQuantity!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

/** Parti engeli işaretleri (satış ekranı). */
export class LotBlockQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}
