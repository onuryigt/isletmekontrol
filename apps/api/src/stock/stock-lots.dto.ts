import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';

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
}

export class CloseRecallDto {
  @IsIn(['WASTED', 'RETURNED', 'RELEASED'], { message: 'Kalan miktara ne yapıldığını seçin.' }) disposition!: 'WASTED' | 'RETURNED' | 'RELEASED';
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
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
