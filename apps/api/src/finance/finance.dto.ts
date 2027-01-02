import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { MAX_AMOUNT } from './finance';
import { COST_BEHAVIORS, type CostBehavior } from './break-even';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const METHODS = ['CASH_REGISTER', 'CASH', 'CARD', 'BANK_TRANSFER', 'OTHER'] as const;
const LINE_KINDS = ['CARD', 'MEAL_CARD', 'ONLINE', 'TRANSFER', 'OTHER'] as const;
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const nullable = (_: unknown, v: unknown) => v !== null;

export type MethodKey = (typeof METHODS)[number];

// --- Kategoriler ve ödeme kalemleri ---

export class BusinessQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

export class CreateCategoryDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(1, 60) name!: string;
}

export class UpdateCategoryDto {
  @IsOptional() @IsString() @Length(1, 60) name?: string;
  /** Başabaş hesabında ciroyla artar, her ay aynıdır ya da hesaba girmez. */
  @IsOptional() @IsIn(COST_BEHAVIORS) costBehavior?: CostBehavior;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
}

export class CreatePaymentLineDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(1, 60) name!: string;
  /** Nakit kalemi tektir ve hazır gelir; yenisi eklenemez. */
  @IsIn(LINE_KINDS) kind!: (typeof LINE_KINDS)[number];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @Length(1, 60, { each: true }) labelMatch?: string[];
}

export class UpdatePaymentLineDto {
  @IsOptional() @IsString() @Length(1, 60) name?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @Length(1, 60, { each: true }) labelMatch?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
}

export class BranchSettingsDto {
  @IsOptional() @IsBoolean() closingRequired?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(23) reminderHour?: number;
  @IsOptional() @IsInt() @Min(1) @Max(168) staleAfterHours?: number;
  /** Kabul edilen kasa farkı (kuruş). */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) closingTolerance?: number;
  @IsOptional() @IsBoolean() dailyEmailEnabled?: boolean;
}

// --- Giderler ---

export class CreateExpenseDto {
  @IsUUID() branchId!: string;
  @IsUUID() categoryId!: string;
  @Matches(DAY_RE, DAY_MSG) businessDate!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) description?: string | null;
  /** Kuruş. */
  @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
  @IsIn(METHODS) paymentMethod!: MethodKey;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) supplierName?: string | null;
  /** Tedarikçi kartı (48. aşama). Verilirse ad karttan alınır. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() supplierId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID(undefined, { each: true }) tagIds?: string[];
  /** Kasa kapanışı formundan eklendi. */
  @IsOptional() @IsBoolean() fromClosing?: boolean;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class UpdateExpenseDto {
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) businessDate?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) description?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
  @IsOptional() @IsIn(METHODS) paymentMethod?: MethodKey;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) supplierName?: string | null;
  /** Tedarikçi kartı (48. aşama). Verilirse ad karttan alınır. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() supplierId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID(undefined, { each: true }) tagIds?: string[];
}

export class RangeQueryDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class ExpenseListQueryDto extends RangeQueryDto {
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsIn(METHODS) paymentMethod?: MethodKey;
  @IsOptional() @IsIn(['MANUAL', 'RECURRING', 'CLOSING', 'INVOICE', 'POS']) source?: 'MANUAL' | 'RECURRING' | 'CLOSING' | 'INVOICE' | 'POS';
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsUUID() tagId?: string;
  /** Açıklamada ya da tedarikçi adında arama. */
  @IsOptional() @IsString() @Length(1, 80) q?: string;
}

export class ExpenseBudgetQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class ExpenseBudgetItemDto {
  @IsUUID() categoryId!: string;
  /** Kuruş; null bütçeyi kaldırır. */
  @ValidateIf(nullable) @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number | null;
}

export class SaveExpenseBudgetsDto {
  @IsUUID() branchId!: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ExpenseBudgetItemDto) items!: ExpenseBudgetItemDto[];
}

/** Çift giderde fazlası silinirken: duracak olan kayıt. */
export class RemoveExpenseQueryDto {
  @IsOptional() @IsUUID() keeps?: string;
}

export class NotDoubleDto {
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(2) @IsUUID(undefined, { each: true }) ids!: string[];
}

/** "Baktım, doğru": ekranda görülen tutarla. */
export class CheckBillDto {
  @IsUUID() id!: string;
  @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
}

// --- Sabit maliyetler ---

export class YearDateDto {
  @IsInt() @Min(1) @Max(12) month!: number;
  @IsInt() @Min(1) @Max(31) day!: number;
}

export class CreateRecurringCostDto {
  @IsUUID() branchId!: string;
  @IsUUID() categoryId!: string;
  @IsString() @Length(1, 80) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) supplierName?: string | null;
  /** Tedarikçi kartı (48. aşama). Verilirse ad karttan alınır. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() supplierId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID(undefined, { each: true }) tagIds?: string[];
  @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
  @IsOptional() @IsIn(['FIXED', 'VARIABLE']) amountType?: 'FIXED' | 'VARIABLE';
  @IsIn(['NONE', 'DAILY', 'MONTHLY', 'YEARLY']) schedule!: 'NONE' | 'DAILY' | 'MONTHLY' | 'YEARLY';
  @IsOptional() @IsArray() @ArrayMaxSize(31) @IsInt({ each: true }) @Min(1, { each: true }) @Max(31, { each: true }) monthDays?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(24) @ValidateNested({ each: true }) @Type(() => YearDateDto) yearDates?: YearDateDto[];
  @IsOptional() @IsIn(METHODS) paymentMethod?: MethodKey;
  /** Varsayılan: bugün. */
  @IsOptional() @Matches(DAY_RE, DAY_MSG) startDate?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) endDate?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
  /** Günü gelince taslak alış faturası açılsın mı? Tedarikçi kartı ister. */
  @IsOptional() @IsBoolean() autoInvoice?: boolean;
  /** Tutarın içindeki KDV oranı (taslak faturada); boşsa KDV yazılmaz. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100) invoiceVatRate?: number | null;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class UpdateRecurringCostDto {
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) supplierName?: string | null;
  /** Tedarikçi kartı (48. aşama). Verilirse ad karttan alınır. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() supplierId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID(undefined, { each: true }) tagIds?: string[];
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
  /** Kişinin ekranda gördüğü tutar; bu arada değiştiyse kayıt yapılmaz (409 `COST_AMOUNT_CHANGED`). */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) expectedAmount?: number;
  @IsOptional() @IsIn(['FIXED', 'VARIABLE']) amountType?: 'FIXED' | 'VARIABLE';
  @IsOptional() @IsIn(['NONE', 'DAILY', 'MONTHLY', 'YEARLY']) schedule?: 'NONE' | 'DAILY' | 'MONTHLY' | 'YEARLY';
  @IsOptional() @IsArray() @ArrayMaxSize(31) @IsInt({ each: true }) @Min(1, { each: true }) @Max(31, { each: true }) monthDays?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(24) @ValidateNested({ each: true }) @Type(() => YearDateDto) yearDates?: YearDateDto[];
  @IsOptional() @IsIn(METHODS) paymentMethod?: MethodKey;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) startDate?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) endDate?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
  /** Günü gelince taslak alış faturası açılsın mı? Tedarikçi kartı ister. */
  @IsOptional() @IsBoolean() autoInvoice?: boolean;
  /** Tutarın içindeki KDV oranı (taslak faturada); boşsa KDV yazılmaz. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100) invoiceVatRate?: number | null;
}

export class RecurringListQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsUUID() tagId?: string;
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

export class RecurringAttentionQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class OccurrenceQueryDto extends RangeQueryDto {
  @IsOptional() @IsIn(['PENDING', 'PAID', 'SKIPPED']) status?: 'PENDING' | 'PAID' | 'SKIPPED';
}

export class PayOccurrenceDto {
  /** Ödenen tutar (kuruş). Verilmezse beklenen tutar. */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
  /** Ödemenin yazılacağı gün. Verilmezse ödeme günü. */
  @IsOptional() @Matches(DAY_RE, DAY_MSG) paidDate?: string;
  @IsOptional() @IsIn(METHODS) paymentMethod?: MethodKey;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class SkipOccurrenceDto {
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

// --- Diğer ödemeler / tahsilatlar ---

export class CreateOtherPaymentDto {
  @IsUUID() branchId!: string;
  @IsIn(['PAYMENT', 'COLLECTION']) direction!: 'PAYMENT' | 'COLLECTION';
  @Matches(DAY_RE, DAY_MSG) businessDate!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) counterparty?: string | null;
  @IsString() @Length(1, 300) description!: string;
  @IsIn(METHODS) paymentMethod!: MethodKey;
  @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class UpdateOtherPaymentDto {
  @IsOptional() @IsIn(['PAYMENT', 'COLLECTION']) direction?: 'PAYMENT' | 'COLLECTION';
  @IsOptional() @Matches(DAY_RE, DAY_MSG) businessDate?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) counterparty?: string | null;
  @IsOptional() @IsString() @Length(1, 300) description?: string;
  @IsOptional() @IsIn(METHODS) paymentMethod?: MethodKey;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
}

export class OtherPaymentQueryDto extends RangeQueryDto {
  @IsOptional() @IsIn(['PAYMENT', 'COLLECTION']) direction?: 'PAYMENT' | 'COLLECTION';
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED']) status?: 'PENDING' | 'APPROVED' | 'REJECTED';
}

export class RejectDto {
  @IsString() @Length(3, 300) reason!: string;
}

// --- Elle ciro ---

export class RevenueLineDto {
  @IsUUID() lineId!: string;
  @IsInt() @Min(0) @Max(MAX_AMOUNT) amount!: number;
}

export class SaveManualRevenueDto {
  @IsUUID() branchId!: string;
  @Matches(DAY_RE, DAY_MSG) businessDate!: string;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => RevenueLineDto) lines!: RevenueLineDto[];
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
  /** Formun açıldığı sürüm (`manual-revenue/day`); o günde kayıt yoktuysa `null`. Gönderilmezse denetlenmez. */
  @IsOptional() @IsISO8601() version?: string | null;
}

export class BranchDayQueryDto {
  @IsUUID() branchId!: string;
  @Matches(DAY_RE, DAY_MSG) businessDate!: string;
}

// --- Kasa kapanışı ---

export class DenominationDto {
  /** Banknot ya da madeni para (kuruş). */
  @IsInt() @Min(1) value!: number;
  @IsInt() @Min(0) @Max(1_000_000) count!: number;
}

export class ClosingLineDto {
  @IsUUID() lineId!: string;
  /** Eksi tutar yalnız kayıttaki beyanla ya da sistem tutarıyla aynıysa kabul edilir (önceki günün iadesi). */
  @IsInt() @Min(-MAX_AMOUNT) @Max(MAX_AMOUNT) declared!: number;
}

export class SaveClosingDto {
  @IsUUID() branchId!: string;
  @Matches(DAY_RE, DAY_MSG) businessDate!: string;
  @IsInt() @Min(0) @Max(MAX_AMOUNT) openingFloat!: number;
  /** Banknot sayımı. Verilirse sayılan nakit bundan hesaplanır. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => DenominationDto) denominations?: DenominationDto[];
  /** Sayılan nakit (kuruş). Banknot sayımı yoksa zorunlu. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_AMOUNT) countedCash?: number;
  /** Ertesi güne kasada bırakılan nakit. */
  @IsInt() @Min(0) @Max(MAX_AMOUNT) carryOver!: number;
  /** Nakit dışındaki kalemlerin beyanı. */
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ClosingLineDto) lines!: ClosingLineDto[];
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  /** Sayılan nakit kör sayımdan alındıysa o sayım. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() countSessionId?: string | null;
  /** true: say ve gönder. false ya da boş: taslak olarak kaydet. */
  @IsOptional() @IsBoolean() submit?: boolean;
  /** Uyarılar (gün açık, veri bayat) görüldü ve yine de gönderiliyor. */
  @IsOptional() @IsBoolean() acknowledgeWarnings?: boolean;
  /** Kasa verisi ve elle ciro yoksa beyanı günün cirosu olarak kaydet. */
  @IsOptional() @IsBoolean() saveAsRevenue?: boolean;
}

export class ApproveClosingDto {
  /** Veri bayat uyarısına rağmen onayla. Gerekçe zorunlu. */
  @IsOptional() @IsBoolean() overrideStale?: boolean;
  @IsOptional() @IsString() @Length(3, 300) reason?: string;
}

export class ReopenClosingDto {
  @IsString() @Length(3, 300) reason!: string;
}

export class ClosingListQueryDto extends RangeQueryDto {
  @IsOptional() @IsIn(['NOT_ENTERED', 'DRAFT', 'SUBMITTED', 'APPROVED', 'REOPENED']) status?: string;
}

// --- Raporlar ---

export class ReportQueryDto extends RangeQueryDto {
  @IsOptional() @IsIn(['day', 'week', 'month', 'year']) groupBy?: 'day' | 'week' | 'month' | 'year';
  /** Aylık ve yıllık sabit maliyetleri ayın günlerine yay. */
  @IsOptional() @Transform(bool) @IsBoolean() spread?: boolean;
}

export class ProfitQueryDto extends RangeQueryDto {
  /** `branch`: satırlar gün yerine şubedir. */
  @IsOptional() @IsIn(['day', 'week', 'month', 'year', 'branch']) groupBy?: 'day' | 'week' | 'month' | 'year' | 'branch';
  /** Aylık ve yıllık sabit maliyetleri ayın günlerine yay. */
  @IsOptional() @Transform(bool) @IsBoolean() spread?: boolean;
}

export class BreakEvenQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class ProfitWhyQueryDto extends RangeQueryDto {
  /** Aylık ve yıllık sabit maliyetleri ayın günlerine yay. */
  @IsOptional() @Transform(bool) @IsBoolean() spread?: boolean;
  /** `previous` (varsayılan): ay başından başlayan dönem önceki ayın aynı günleriyle, ötekiler haftanın aynı günleriyle. */
  @IsOptional() @IsIn(['previous', 'lastYear']) compare?: 'previous' | 'lastYear';
}
