import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  NotEquals,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { MAX_POINT_RULES, MAX_PRODUCT_MATCH, MAX_REWARDS, MAX_TIERS, PAYMENT_METHODS, TARGET_SCOPES, TargetScope } from './bonus';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Sınırlar: ciro TL, adet ve fiş birim. */
const MAX_VALUE = 1_000_000_000;
const MAX_TL = 10_000_000;

export class TierDto {
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MAX_VALUE) min!: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MAX_VALUE) max?: number | null;
  /** Ciroda yüzde (0–100), adet ve fişte birim başına TL. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MAX_TL) rate?: number;
  /** Kademeye ulaşınca sabit prim (TL). */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MAX_TL) fixed?: number;
}

export class PointRuleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PRODUCT_MATCH)
  @IsString({ each: true })
  @Length(1, 120, { each: true })
  match!: string[];
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(10_000) points!: number;
}

export class RewardDto {
  @IsInt() @Min(1) @Max(1_000_000) points!: number;
  @IsString() @Length(1, 120) label!: string;
}

export class BonusPlanBaseDto {
  /** CUSTOM: serbest tarih aralığı (startsOn ve endsOn zorunlu); yalnızca hedef planında. */
  @IsOptional() @IsIn(['WEEKLY', 'MONTHLY', 'CUSTOM']) period?: 'WEEKLY' | 'MONTHLY' | 'CUSTOM';
  @IsOptional() @Matches(DAY_RE, { message: 'startsOn YYYY-AA-GG olmalı.' }) startsOn?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'endsOn YYYY-AA-GG olmalı.' }) endsOn?: string;
  /** Hedef türü: genel, ürün, kategori ya da ödeme tipi (38. aşama). */
  @IsOptional() @IsIn(TARGET_SCOPES) targetScope?: TargetScope;
  /** Kategori hedefinde sayılan kategori adları. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PRODUCT_MATCH)
  @IsString({ each: true })
  @Length(1, 120, { each: true })
  categoryMatch?: string[];
  /** Ödeme tipi hedefinde sayılan ödeme tipleri. */
  @IsOptional() @IsArray() @ArrayMaxSize(PAYMENT_METHODS.length) @IsIn(PAYMENT_METHODS, { each: true }) paymentMethods?: string[];
  /** Hedef planında ölçülen değer. */
  @IsOptional() @IsIn(['REVENUE', 'QUANTITY', 'RECEIPTS', 'LOYALTY_MEMBERS', 'SUBSCRIPTIONS']) metric?: 'REVENUE' | 'QUANTITY' | 'RECEIPTS' | 'LOYALTY_MEMBERS' | 'SUBSCRIPTIONS';
  /** Satışın kişilere yazılma biçimi. */
  @IsOptional() @IsIn(['SHIFT', 'BRANCH']) attribution?: 'SHIFT' | 'BRANCH';
  /** Adet metriğinde eşleşen ürün adları ya da kodları. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PRODUCT_MATCH)
  @IsString({ each: true })
  @Length(1, 120, { each: true })
  productMatch?: string[];
  /** Boş değilse yalnızca bu rollerdeki kişiler (pozisyon bazlı). */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) roleIds?: string[];
  /** Boş değilse yalnızca bu kişiler. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) memberIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_TIERS)
  @ValidateNested({ each: true })
  @Type(() => TierDto)
  tiers?: TierDto[];
  @IsOptional() @IsInt() @Min(0) @Max(100_000) pointsPerTask?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_POINT_RULES)
  @ValidateNested({ each: true })
  @Type(() => PointRuleDto)
  productPoints?: PointRuleDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_REWARDS)
  @ValidateNested({ each: true })
  @Type(() => RewardDto)
  rewards?: RewardDto[];
}

export class CreateBonusPlanDto extends BonusPlanBaseDto {
  @IsUUID() businessId!: string;
  /** Boş: işletmenin bütün şubeleri. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() branchId?: string | null;
  @IsString() @Length(1, 80) name!: string;
  @IsIn(['TARGET', 'POINTS']) kind!: 'TARGET' | 'POINTS';
}

export class UpdateBonusPlanDto extends BonusPlanBaseDto {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() branchId?: string | null;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
}

export class BonusPlanQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  /** active: yürüyen; past: tarih aralığı bitmiş; deleted: kaldırılmış. Verilmezse kaldırılmamış bütün planlar. */
  @IsOptional() @IsIn(['active', 'past', 'deleted']) state?: 'active' | 'past' | 'deleted';
}

export class BonusResultsQueryDto {
  /** Dönemin herhangi bir günü. Verilmezse bugünün dönemi. */
  @IsOptional() @Matches(DAY_RE, { message: 'day YYYY-AA-GG olmalı.' }) day?: string;
}

export class MarkPaidDto {
  @IsUUID() planId!: string;
  @IsUUID() membershipId!: string;
  /** Dönemin ilk günü. */
  @Matches(DAY_RE, { message: 'periodStart YYYY-AA-GG olmalı.' }) periodStart!: string;
  /** Puan planında verilen ödülün eşiği. Prim planında gönderilmez. */
  @IsOptional() @IsInt() @Min(1) rewardPoints?: number;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

export class AdjustPointsDto {
  @IsUUID() membershipId!: string;
  @IsInt() @NotEquals(0) @Min(-100_000) @Max(100_000) points!: number;
  @IsString() @Length(3, 200) reason!: string;
  /** Puanın yazılacağı gün (dönemini belirler). Verilmezse bugün. */
  @IsOptional() @Matches(DAY_RE, { message: 'businessDate YYYY-AA-GG olmalı.' }) businessDate?: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}
