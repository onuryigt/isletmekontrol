import { StaffLedgerKind, StaffPaymentCategory, StaffPaymentMethod } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

import { OVERTIME_MODES, OvertimeMode } from './pay-estimate';
import { MAX_STAFF_AMOUNT, STAFF_LEDGER_KINDS, STAFF_PAYMENT_CATEGORIES, STAFF_PAYMENT_METHODS } from './staff-payments';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const nullable = (_: unknown, v: unknown) => v !== null;
const bool = ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1';
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export const STAFF_LIST_FORMATS = ['json', 'csv', 'xlsx'] as const;
export const STAFF_SORTS = ['date', 'amount', 'person', 'category'] as const;

export class StaffPaymentListQueryDto {
  @IsOptional() @Matches(DAY_RE, { message: 'from YYYY-AA-GG olmalı.' }) from?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'to YYYY-AA-GG olmalı.' }) to?: string;
  @IsOptional() @IsUUID() membershipId?: string;
  /** Yalnızca bu işletmede / şubede çalışan kişilerin kayıtları. */
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(STAFF_LEDGER_KINDS) kind?: StaffLedgerKind;
  @IsOptional() @IsIn(STAFF_PAYMENT_CATEGORIES) category?: StaffPaymentCategory;
  @IsOptional() @IsIn(STAFF_PAYMENT_METHODS) method?: StaffPaymentMethod;
  /** k5-finans: yalnız bu banka hesabından yapılan ödemeler. */
  @IsOptional() @IsUUID() bankAccountId?: string;
  /** k5-finans: yalnız banka ekstresine henüz eşlenmemiş havale ödemeleri (ekstre eşleme ekranı için). */
  @IsOptional() @Transform(bool) @IsBoolean() bankUnmatched?: boolean;
  /** Açıklamada, kişi adında ya da bankada arama. */
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80) q?: string;
  /** Silinenler sekmesi. */
  @IsOptional() @Transform(bool) @IsBoolean() deleted?: boolean;
  @IsOptional() @IsIn(STAFF_SORTS) sort?: (typeof STAFF_SORTS)[number];
  @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
  @IsOptional() @IsIn(STAFF_LIST_FORMATS) format?: (typeof STAFF_LIST_FORMATS)[number];
}

export class StaffBalanceQueryDto {
  /** Bu güne kadarki (dahil) kayıtlar; boşsa bütün kayıtlar. */
  @IsOptional() @Matches(DAY_RE, { message: 'to YYYY-AA-GG olmalı.' }) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  /** Ayrılan kişileri de getir. */
  @IsOptional() @Transform(bool) @IsBoolean() includeLeft?: boolean;
}

export class CreateStaffPaymentDto {
  @IsUUID() membershipId!: string;
  @IsIn(STAFF_LEDGER_KINDS) kind!: StaffLedgerKind;
  @IsIn(STAFF_PAYMENT_CATEGORIES) category!: StaffPaymentCategory;
  /** Kuruş. */
  @Type(() => Number) @IsInt({ message: 'Tutar kuruş cinsinden tam sayı olmalı.' }) @Min(1, { message: 'Tutar sıfırdan büyük olmalı.' }) @Max(MAX_STAFF_AMOUNT, { message: 'Tutar çok büyük.' }) amount!: number;
  @Matches(DAY_RE, { message: 'Tarih YYYY-AA-GG olmalı.' }) entryDate!: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, { message: 'Dönem başı YYYY-AA-GG olmalı.' }) periodStart?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, { message: 'Dönem sonu YYYY-AA-GG olmalı.' }) periodEnd?: string | null;
  /** Yalnızca ödemede. */
  @IsOptional() @ValidateIf(nullable) @IsIn(STAFF_PAYMENT_METHODS) method?: StaffPaymentMethod | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf(nullable) @IsString() @Length(1, 80) bankName?: string | null;
  /** k5-finans: havale ödemesinde paranın çıktığı banka hesabı (isteğe bağlı). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() bankAccountId?: string | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf(nullable) @IsString() @Length(1, 300) description?: string | null;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class UpdateStaffPaymentDto {
  @IsOptional() @IsIn(STAFF_LEDGER_KINDS) kind?: StaffLedgerKind;
  @IsOptional() @IsIn(STAFF_PAYMENT_CATEGORIES) category?: StaffPaymentCategory;
  @IsOptional() @Type(() => Number) @IsInt({ message: 'Tutar kuruş cinsinden tam sayı olmalı.' }) @Min(1, { message: 'Tutar sıfırdan büyük olmalı.' }) @Max(MAX_STAFF_AMOUNT, { message: 'Tutar çok büyük.' }) amount?: number;
  @IsOptional() @Matches(DAY_RE, { message: 'Tarih YYYY-AA-GG olmalı.' }) entryDate?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, { message: 'Dönem başı YYYY-AA-GG olmalı.' }) periodStart?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, { message: 'Dönem sonu YYYY-AA-GG olmalı.' }) periodEnd?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsIn(STAFF_PAYMENT_METHODS) method?: StaffPaymentMethod | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf(nullable) @IsString() @Length(1, 80) bankName?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() bankAccountId?: string | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf(nullable) @IsString() @Length(1, 300) description?: string | null;
}

export const ESTIMATE_FORMATS = ['json', 'csv', 'xlsx', 'pdf'] as const;

export class PayEstimateQueryDto {
  /** Ay ("YYYY-MM"); verilirse from/to yerine kullanılır. */
  @IsOptional() @Matches(MONTH_RE, { message: 'month YYYY-AA olmalı.' }) month?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'from YYYY-AA-GG olmalı.' }) from?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'to YYYY-AA-GG olmalı.' }) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  /** Fazla mesai nereden: onaylı kayıtlar (varsayılan), puantajın sınır aşımı ya da hiç. */
  @IsOptional() @IsIn(OVERTIME_MODES) overtimeMode?: OvertimeMode;
  @IsOptional() @IsIn(ESTIMATE_FORMATS) format?: (typeof ESTIMATE_FORMATS)[number];
}

export class PayEstimatePersonQueryDto extends PayEstimateQueryDto {}

export class AdvanceBasisQueryDto {
  /** Avansın günü; ileri tarihse bugüne kadar hesaplanır. */
  @IsOptional() @Matches(DAY_RE, { message: 'Tarih YYYY-AA-GG olmalı.' }) day?: string;
  /** Düzeltilen kayıt: kendi tutarı alınan avanstan sayılmaz. */
  @IsOptional() @IsUUID() exceptId?: string;
}

export class AccruePayEstimateDto {
  @IsOptional() @Matches(MONTH_RE, { message: 'month YYYY-AA olmalı.' }) month?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'from YYYY-AA-GG olmalı.' }) from?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'to YYYY-AA-GG olmalı.' }) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(OVERTIME_MODES) overtimeMode?: OvertimeMode;
  /** Yalnızca bu kişiler; boşsa listedeki herkes. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) membershipIds?: string[];
  /** Hak edişin günü; boşsa dönemin son günü. */
  @IsOptional() @Matches(DAY_RE, { message: 'Tarih YYYY-AA-GG olmalı.' }) entryDate?: string;
}

export class HrReportQueryDto {
  @IsOptional() @Matches(MONTH_RE, { message: 'month YYYY-AA olmalı.' }) month?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'from YYYY-AA-GG olmalı.' }) from?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'to YYYY-AA-GG olmalı.' }) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsIn(['json', 'pdf']) format?: 'json' | 'pdf';
}
