import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { DISPUTE_REASONS, disputeReason, type DisputeReasonCode, type DisputeSettlement, MAX_AMOUNT, MAX_INSTALLMENTS } from './party-relations.calc';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const SIDES = ['PAYABLE', 'RECEIVABLE'] as const;
const nullable = (_: unknown, v: unknown) => v !== null;
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);

export class InstallmentDto {
  @Matches(DAY_RE, DAY_MSG) dueDate!: string;
  @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
}

/**
 * Plan: taksitler verilirse olduğu gibi (toplam tutmalı); verilmezse
 * `count`, `firstDueDate` ve `interval` ile eşit dağıtılır.
 */
export class CreatePlanDto {
  @IsOptional() @IsIn(SIDES) side?: 'PAYABLE' | 'RECEIVABLE';
  @IsOptional() @IsString() @Length(1, 120) title?: string;
  /** Verilmezse seçilen faturaların açık tutarı, o da yoksa carinin güncel bakiyesi. */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) totalAmount?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID(undefined, { each: true }) invoiceIds?: string[];
  @IsOptional() @IsInt() @Min(1) @Max(MAX_INSTALLMENTS) count?: number;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) firstDueDate?: string;
  @IsOptional() @IsIn(['WEEK', 'MONTH']) interval?: 'WEEK' | 'MONTH';
  @IsOptional() @IsInt() @Min(1) @Max(12) step?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_INSTALLMENTS) @ValidateNested({ each: true }) @Type(() => InstallmentDto) installments?: InstallmentDto[];
  /** Bu günden (dahil) sonraki ödemeler taksitlere sayılır; boşsa bugün. */
  @IsOptional() @Matches(DAY_RE, DAY_MSG) countFrom?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) note?: string | null;
}

export class UpdateInstallmentsDto {
  @IsArray() @ArrayMaxSize(MAX_INSTALLMENTS) @ValidateNested({ each: true }) @Type(() => InstallmentDto) installments!: InstallmentDto[];
}

export class CancelDto {
  @IsString() @Length(3, 500, { message: 'Gerekçe en az 3 karakter olmalı.' }) reason!: string;
}

export class CreatePromiseDto {
  @IsOptional() @IsIn(SIDES) side?: 'PAYABLE' | 'RECEIVABLE';
  @Matches(DAY_RE, DAY_MSG) promiseDate!: string;
  @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) promisedBy?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) note?: string | null;
  /** Sözün alındığı gün; boşsa bugün. */
  @IsOptional() @Matches(DAY_RE, DAY_MSG) givenOn?: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class PromiseListQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  /** OVERDUE: söz günü geçmiş ve tutulmamış (kısmen ya da hiç). */
  @IsOptional() @IsIn(['OVERDUE', 'OPEN', 'ALL']) state?: 'OVERDUE' | 'OPEN' | 'ALL';
}

export class CreateRoundDto {
  @IsUUID() businessId!: string;
  @Matches(DAY_RE, DAY_MSG) cutoffDate!: string;
  @IsOptional() @IsString() @Length(1, 120) title?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) note?: string | null;
  /** Seçilen cariler; boşsa kesimde bakiyesi olan bütün açık cariler. */
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID(undefined, { each: true }) partyIds?: string[];
}

export class RoundListQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
}

export class RoundPreviewQueryDto {
  @IsUUID() businessId!: string;
  @Matches(DAY_RE, DAY_MSG) cutoffDate!: string;
}

export class LetterResponseDto {
  @IsIn(['PENDING', 'AGREED', 'DISAGREED', 'NO_RESPONSE']) response!: 'PENDING' | 'AGREED' | 'DISAGREED' | 'NO_RESPONSE';
  /** Mutabık değilse karşı tarafın bildirdiği net bakiye (artı: cari bize borçlu). */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(-MAX_AMOUNT) @Max(MAX_AMOUNT) reportedBalance?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) note?: string | null;
}

export class LetterSentDto {
  @IsOptional() @Transform(bool) @IsBoolean() sent?: boolean;
}

export class ExportQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class DisputeLineDto {
  /** Faturanın kalemi. */
  @IsUUID() lineId!: string;
  /** İtiraz edilen miktar; yazılmaz ve tutar da yoksa kalemin kalanı. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Miktar en çok üç ondalık hane alır.' }) @Min(0.001) @Max(10_000_000) quantity?: number;
  /** KDV dahil tutar; yazılmazsa miktarın faturadaki karşılığı. */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
}

export class CreateDisputeDto {
  @IsIn(['US', 'PARTY']) raisedBy!: 'US' | 'PARTY';
  @IsOptional() @IsIn(DISPUTE_REASONS.map((r) => r.code)) reasonCode?: DisputeReasonCode;
  /** Hazır sebep seçilmediyse ya da sebep açıklama istiyorsa zorunlu. */
  @ValidateIf((o: CreateDisputeDto) => !o.reasonCode || !!disputeReason(o.reasonCode)?.needsNote || !!o.reason) @IsString() @Length(3, 1000, { message: 'Gerekçe en az 3 karakter olmalı.' }) reason?: string;
  /** Kalem seçilmediyse itiraz edilen tutar; o da boşsa faturanın tamamı. */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => DisputeLineDto) lines?: DisputeLineDto[];
}

export class AcceptedLineDto {
  @IsUUID() lineId!: string;
  @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
}

export class ResolveDisputeDto {
  @IsIn(['ACCEPTED', 'REJECTED']) outcome!: 'ACCEPTED' | 'REJECTED';
  @IsString() @Length(3, 1000, { message: 'Çözüm notu en az 3 karakter olmalı.' }) note!: string;
  /** Kabulde açılacak belge. Yazılmazsa şubeler arası faturada fark faturası kesilir, cari faturasında belge açılmaz. */
  @IsOptional() @IsIn(['RETURN', 'PRICE_DIFFERENCE', 'NONE']) settlement?: DisputeSettlement;
  /** Bir kısmı kabul edilirse: kalemler (kalem seçilmiş itirazda) ya da toplam tutar. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => AcceptedLineDto) lines?: AcceptedLineDto[];
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
  /** Cari faturasında açılan belgenin numarası ve tarihi (tarih yazılmazsa bugün). */
  @IsOptional() @IsString() @Length(1, 60) documentNo?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) documentDate?: string;
}

export class DisputeMessageDto {
  @IsString() @Length(1, 1000) body!: string;
}

export class DisputeListQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsIn(['OPEN', 'ACCEPTED', 'REJECTED', 'ALL']) status?: 'OPEN' | 'ACCEPTED' | 'REJECTED' | 'ALL';
}
