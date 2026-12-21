import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { MAX_AMOUNT, MAX_INSTALLMENTS } from './party-relations.calc';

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

export class CreateDisputeDto {
  @IsIn(['US', 'PARTY']) raisedBy!: 'US' | 'PARTY';
  @IsString() @Length(3, 1000, { message: 'Gerekçe en az 3 karakter olmalı.' }) reason!: string;
  /** Boşsa faturanın tamamı. */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
}

export class ResolveDisputeDto {
  @IsIn(['ACCEPTED', 'REJECTED']) outcome!: 'ACCEPTED' | 'REJECTED';
  @IsString() @Length(3, 1000, { message: 'Çözüm notu en az 3 karakter olmalı.' }) note!: string;
}

export class DisputeListQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsIn(['OPEN', 'ACCEPTED', 'REJECTED', 'ALL']) status?: 'OPEN' | 'ACCEPTED' | 'REJECTED' | 'ALL';
}
