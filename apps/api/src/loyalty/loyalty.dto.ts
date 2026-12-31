import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, Equals, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { ACTIVITY_TYPES, type ActivityType, TX_SOURCES, type TxSource } from './tx-source';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const nullable = (_: unknown, v: unknown) => v !== null;
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const int = ({ value }: { value: unknown }) => (typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value);

export class LoyaltyBusinessQueryDto {
  @IsUUID() businessId!: string;
}

/** Seçilen ürün ve kategoriler (kategori alt kategorilerini kapsar). İkisi de boşsa bütün ürünler. */
export class LoyaltyScopeDto {
  @IsArray() @ArrayUnique() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) itemIds!: string[];
  @IsArray() @ArrayUnique() @ArrayMaxSize(500) @IsUUID('all', { each: true }) categoryIds!: string[];
}

export class ProgramRulesDto {
  @IsBoolean() active!: boolean;
  @IsString() @Length(1, 80) name!: string;
  @IsOptional() @IsInt() @Min(2) @Max(100) stampThreshold?: number;
  @IsOptional() @IsString() @Length(1, 80) stampReward?: string;
  /** Binde on: 500 = %5. */
  @IsOptional() @IsInt() @Min(1) @Max(5_000) earnRateBp?: number;
  /** Kuruş. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) minSpend?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) discountRateBp?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(100_000_000) discountCap?: number | null;
  @IsOptional() @IsIn(['DAILY', 'WEEKLY', 'MONTHLY', 'UNLIMITED']) discountFrequency?: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'UNLIMITED';
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(7) @Max(3_650) expiryDays?: number | null;
}

/** Şubenin kendi programı; tür ortak programınkidir. */
export class SaveBranchProgramDto extends ProgramRulesDto {}

export class PoolCountDto {
  @IsInt() @Min(0) cards!: number;
  @IsInt() balance!: number;
}

export class MoveBranchProgramDto {
  /** Ön izlemede gösterilen kart ve bakiye; arada değiştiyse işlem yapılmaz. */
  @ValidateNested() @Type(() => PoolCountDto) @IsDefined() confirm!: PoolCountDto;
}

export class SaveProgramDto extends ProgramRulesDto {
  @IsUUID() businessId!: string;
  @IsIn(['STAMP', 'POINTS', 'DISCOUNT']) type!: 'STAMP' | 'POINTS' | 'DISCOUNT';
  @IsOptional() @IsIn(['QR', 'BARCODE']) codeFormat?: 'QR' | 'BARCODE';
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) cardTitle?: string | null;
  /** Damga ve puan kazandıran ürünler; gönderilmezse seçim aynen kalır, null: bütün ürünler. */
  @IsOptional() @ValidateNested() @Type(() => LoyaltyScopeDto) earnScope?: LoyaltyScopeDto | null;
  /** Ödül olabilen ya da üye indirimi alan ürünler; aynı kuralla. */
  @IsOptional() @ValidateNested() @Type(() => LoyaltyScopeDto) rewardScope?: LoyaltyScopeDto | null;
}

export class TierDto {
  @IsString() @Length(1, 40) name!: string;
  /** Kademenin başladığı net harcama (kuruş); ilk kademede 0. */
  @IsInt() @Min(0) @Max(2_000_000_000) threshold!: number;
  /** On binde: 500 = %5. Para puanda kazanım, yüzde indirimde indirim oranı. */
  @IsInt() @Min(0) @Max(10_000) rateBp!: number;
  /** En az alışveriş (kuruş); boş: programınki. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) minSpend?: number | null;
  /** Alışveriş başına en çok puan ya da indirim (kuruş); boş: programınki. */
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) cap?: number | null;
}

export class TiersQueryDto extends LoyaltyBusinessQueryDto {
  /** Kendi programı olan şube; verilmezse ortak program. */
  @IsOptional() @IsUUID() branchId?: string;
}

export class SaveTiersDto extends TiersQueryDto {
  /** Kapatılınca kademeler silinmez, bekler. */
  @IsBoolean() enabled!: boolean;
  /** Son kaç ayın harcaması sayılır; boş: bütün harcama. Gönderilmezse aynen kalır. */
  @IsOptional() @IsInt() @Min(1) @Max(36) resetMonths?: number | null;
  /** Gönderilmezse kayıtlı kademeler aynen kalır. */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => TierDto) items?: TierDto[];
}

export class MemberQueryDto {
  @IsUUID() businessId!: string;
  /** İşlem yapılacak şube: şubenin kendi programı varsa bakiye o programdan gelir. */
  @IsOptional() @IsUUID() branchId?: string;
  /** Ad, telefon ya da kart kodu. */
  @IsOptional() @IsString() @Length(0, 60) q?: string;
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
  /** Telefonu SMS koduyla doğrulananlar (`yes`) ya da telefonu olup doğrulanmayanlar (`no`). */
  @IsOptional() @IsIn(['yes', 'no']) phoneVerified?: 'yes' | 'no';
  @IsOptional() @IsIn(['recent', 'name', 'balance', 'visits']) sort?: 'recent' | 'name' | 'balance' | 'visits';
  @IsOptional() @Transform(int) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Transform(int) @IsInt() @Min(0) @Max(1_000_000) offset?: number;
}

export class CreateMemberDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 30) phone?: string | null;
  /** Üye, kişisel verilerinin sadakat programı için işlenmesine açık rıza verdi. */
  @Equals(true, { message: 'Üyenin açık rızası alınmadan kayıt yapılamaz.' }) consent!: boolean;
  @IsOptional() @ValidateIf(nullable) @IsUUID() partyId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  /** Üyeliğin açıldığı şube; verilmezse kaydedenin bu işletmedeki tek şubesi (birden çoksa boş). */
  @IsOptional() @IsUUID() branchId?: string;
}

export class UpdateMemberDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 30) phone?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() partyId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
}

export class EarnDto {
  @IsUUID() branchId!: string;
  /** Alışveriş tutarı (kuruş, KDV dahil). */
  @IsInt() @Min(1) @Max(100_000_000) amount!: number;
  @IsOptional() @IsString() @Length(0, 200) note?: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class VerificationDto {
  @IsIn(['SMS', 'CARD']) method!: 'SMS' | 'CARD';
  /** SMS kodu (6 hane) ya da üye kart kodu. */
  @IsString() @Length(4, 30) code!: string;
}

export class RedeemDto {
  @IsUUID() branchId!: string;
  @ValidateNested() @Type(() => VerificationDto) verification!: VerificationDto;
  /** Para puanda kullanılacak puan (kuruş). */
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) points?: number;
  /** Yüzde indirimde alışveriş tutarı (kuruş). */
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) amount?: number;
  @IsOptional() @IsString() @Length(0, 200) note?: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class SendCodeDto {
  @IsUUID() branchId!: string;
}

export class AdjustDto {
  /** Bakiyeye eklenecek (eksi: düşülecek) damga ya da puan. */
  @IsInt() @Min(-100_000_000) @Max(100_000_000) points!: number;
  @IsString() @Length(3, 200) note!: string;
  /** Kendi programı olan şubenin bakiyesi düzeltilecekse o şube; verilmezse ortak bakiye. */
  @IsOptional() @IsUUID() branchId?: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class TransactionQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() memberId?: string;
  /** Üyenin adı, telefonu ya da kart kodu. */
  @IsOptional() @IsString() @Length(0, 60) q?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['EARN', 'REDEEM', 'ADJUST', 'EXPIRE']) kind?: 'EARN' | 'REDEEM' | 'ADJUST' | 'EXPIRE';
  /** Hareketin kaynağı: hediye, satış, elle düzeltme… (bkz. tx-source.ts). */
  @IsOptional() @IsIn(TX_SOURCES) source?: TxSource;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @Transform(int) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @Transform(int) @IsInt() @Min(0) @Max(1_000_000) offset?: number;
}

export class ActivityQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() memberId?: string;
  /** Üyenin adı, telefonu ya da kart kodu. */
  @IsOptional() @IsString() @Length(0, 60) q?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(ACTIVITY_TYPES) type?: ActivityType;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @Transform(int) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @Transform(int) @IsInt() @Min(0) @Max(1_000_000) offset?: number;
}

export class ReportQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
}

export const MEMBER_REPORT_SORTS = ['spend', 'visits', 'average', 'earned', 'redeemed', 'lastVisit', 'away', 'monthly', 'name'] as const;
export type MemberReportSort = (typeof MEMBER_REPORT_SORTS)[number];

export class MemberReportQueryDto extends ReportQueryDto {
  /** all: dönemde alışverişi ya da hareketi olan bütün üyeler; once: dönemde bir kez gelenler; lost: düzenli gelirken kesilenler. */
  @IsOptional() @IsIn(['all', 'once', 'lost']) list?: 'all' | 'once' | 'lost';
  @IsOptional() @IsIn(MEMBER_REPORT_SORTS) sort?: MemberReportSort;
  @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
  /** Ad, telefon ya da kart kodu. */
  @IsOptional() @IsString() @Length(0, 60) q?: string;
  @IsOptional() @Transform(int) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Transform(int) @IsInt() @Min(0) @Max(1_000_000) offset?: number;
}

export class MemberReportExportDto extends MemberReportQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class MemberSeriesQueryDto {
  @IsOptional() @IsIn(['day', 'week', 'month']) size?: 'day' | 'week' | 'month';
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
}
