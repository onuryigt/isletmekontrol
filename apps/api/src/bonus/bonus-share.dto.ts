import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';

import { HOURS_SOURCES, SHARE_METHODS } from './bonus-share';

/** Bir paylaşımın en büyük tutarı (kuruş): sütunun sınırı. */
export const MAX_POOL = 2_147_483_647;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export class BonusShareBaseDto {
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Matches(DAY_RE) periodStart?: string;
  @IsOptional() @Matches(DAY_RE) periodEnd?: string;
  /** Havuz (kuruş). */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_POOL) poolAmount?: number;
  @IsOptional() @IsIn(SHARE_METHODS) method?: (typeof SHARE_METHODS)[number];
  @IsOptional() @IsIn(HOURS_SOURCES) hoursSource?: (typeof HOURS_SOURCES)[number];
  /** En az çalışma (dakika). */
  @IsOptional() @IsInt() @Min(0) @Max(100_000) minMinutes?: number;
  /** { rolKimliği: katsayı } (0–10). */
  @IsOptional() @IsObject() roleWeights?: Record<string, number>;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) roleIds?: string[];
  @IsOptional() @IsUUID() sourcePlanId?: string | null;
  /** Havuz tahsil edilen net bahşişten gelir; tutarı sunucu hesaplar. */
  @IsOptional() @IsBoolean() tipPool?: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

export class CreateBonusShareDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsString() @Length(2, 120) name!: string;
  @Matches(DAY_RE) periodStart!: string;
  @Matches(DAY_RE) periodEnd!: string;
  /** Bahşiş havuzunda gönderilmeyebilir; gönderilirse sunucunun hesabıyla aynı olmalı. */
  @ValidateIf((o: CreateBonusShareDto) => o.tipPool !== true || (o.poolAmount !== undefined && o.poolAmount !== null))
  @IsInt() @Min(1) @Max(MAX_POOL) poolAmount?: number;
  @IsIn(SHARE_METHODS) method!: (typeof SHARE_METHODS)[number];
  @IsOptional() @IsIn(HOURS_SOURCES) hoursSource?: (typeof HOURS_SOURCES)[number];
  @IsOptional() @IsInt() @Min(0) @Max(100_000) minMinutes?: number;
  @IsOptional() @IsObject() roleWeights?: Record<string, number>;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) roleIds?: string[];
  @IsOptional() @IsUUID() sourcePlanId?: string | null;
  /** Havuz tahsil edilen net bahşişten gelir; tutarı sunucu hesaplar. */
  @IsOptional() @IsBoolean() tipPool?: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

export class UpdateBonusShareDto extends BonusShareBaseDto {}

export class BonusShareLineEditDto {
  @IsUUID() membershipId!: string;
  @IsOptional() @IsBoolean() excluded?: boolean;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(100) manualPercent?: number | null;
}

export class BonusShareLinesDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => BonusShareLineEditDto) lines!: BonusShareLineEditDto[];
}

export class BonusShareListQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
}

export class PlanPoolQueryDto {
  @IsUUID() planId!: string;
  @IsOptional() @Matches(DAY_RE) day?: string;
}

export class TipPoolQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @Matches(DAY_RE) periodStart!: string;
  @Matches(DAY_RE) periodEnd!: string;
  /** Düzenlenen paylaşım: kendi günleri dolu sayılmaz. */
  @IsOptional() @IsUUID() shareId?: string;
}
