import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

const PAYMENT = ['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'OTHER'] as const;
const KINDS = ['PRODUCT', 'CATEGORY', 'TAX', 'PAYMENT', 'STAFF'] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class CreateConnectionDto {
  @IsUUID() businessId!: string;
  @IsUUID() branchId!: string;
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsString() @MaxLength(30) adapter!: string;
  /** Gizli olmayan ayarlar (ör. Kardo şube kimliği). */
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  /** Bağlantı bilgisi (ör. API anahtarı). Şifrelenerek saklanır, geri dönmez. */
  @IsObject() secret!: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(5) @Max(1440) syncEveryMinutes?: number;
}

export class TestConnectionDto {
  @IsUUID() businessId!: string;
  @IsUUID() branchId!: string;
  @IsString() @MaxLength(30) adapter!: string;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsObject() secret!: Record<string, unknown>;
}

export class UpdatePosSourceDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsOptional() @IsObject() secret?: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(5) @Max(1440) syncEveryMinutes?: number;
  /** Çekmeyi duraklat / sürdür. */
  @IsOptional() @IsBoolean() paused?: boolean;
  /** Bu kadar dakika veri gelmezse uyarı; null: uyarı yok. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(15) @Max(20160) staleAfterMinutes?: number | null;
  /** İkinci eşik (52. aşama): bu kadar dakika veri gelmezse "koptu"; null: yok. Gecikme eşiğinden büyük olmalı. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(30) @Max(43200) downAfterMinutes?: number | null;
  /** Mutabakatta kabul edilen fark (TL). */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1000) reconcileToleranceTl?: number;
}

export class MappingListQueryDto {
  @IsOptional() @IsIn(KINDS) kind?: (typeof KINDS)[number];
  /** Yalnızca eşlenmemişler. */
  @IsOptional() @IsIn(['1', 'true']) unmapped?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

export class UpdateMappingDto {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() categoryId?: string | null;
  /** KDV oranı yüzde (ör. 10). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) taxRate?: number | null;
  @IsOptional() @IsIn(PAYMENT) paymentMethod?: (typeof PAYMENT)[number];
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() membershipId?: string | null;
  @IsOptional() @IsBoolean() ignored?: boolean;
}

export class CategoryQueryDto {
  @IsUUID() businessId!: string;
}

export class CreateCategoryDto {
  @IsUUID() businessId!: string;
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
}

export class UpdateCategoryDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
}

export class DayCloseQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  @Matches(DAY) from!: string;
  @Matches(DAY) to!: string;
}

export class SaveDayCloseDto {
  @IsUUID() branchId!: string;
  /** Yalnızca bu kaynağın satışlarıyla karşılaştırılsın (şubede birden çok kasa varsa). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() sourceId?: string | null;
  @Matches(DAY) businessDate!: string;
  @IsOptional() @IsString() @MaxLength(40) zNo?: string;
  /** TL, KDV dahil net satış. */
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100_000_000) @Max(100_000_000) total!: number;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) receiptCount?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100_000_000) @Max(100_000_000) cashTotal?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100_000_000) @Max(100_000_000) cardTotal?: number;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class FlaggedQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  @Matches(DAY) from!: string;
  @Matches(DAY) to!: string;
}
