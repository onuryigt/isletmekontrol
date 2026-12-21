import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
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
  ValidateIf,
} from 'class-validator';

import { BANK_CURRENCIES, MAX_BULK_CONFIRM, MAX_FX_RATE, MAX_IMPORT_ROWS, MAX_MONEY, TAX_KINDS } from './treasury';
import { tmsg } from '../i18n/msg';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const FORMATS = ['csv', 'xlsx'] as const;

// ---------------------------------------------------------------------------
// Banka hesabı
// ---------------------------------------------------------------------------

export class BankAccountQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

export class CreateBankAccountDto {
  @IsUUID() branchId!: string;
  @IsString() @Length(1, 80, { message: 'Hesap adı 1-80 karakter olmalı.' }) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) bankName?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 40) iban?: string | null;
  @IsOptional() @IsInt() @Min(-MAX_MONEY) @Max(MAX_MONEY) openingBalance?: number;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) openingDate?: string;
  /** s-finans: hesabın para birimi (yalnız satırı yokken değişir) ve elle kur (1 birim = kaç TL). */
  @IsOptional() @IsIn(BANK_CURRENCIES, { message: 'Para birimi TRY, USD, EUR, GBP ya da CHF olmalı.' }) currency?: string;
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 6 }, { message: 'Kur en çok 6 ondalıklı sayı olmalı.' }) @Min(0.000001, { message: 'Kur sıfırdan büyük olmalı.' }) @Max(MAX_FX_RATE, { message: 'Kur çok büyük.' }) fxRate?: number | null;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) fxRateDate?: string;
}

export class UpdateBankAccountDto {
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsString() @Length(1, 80, { message: 'Hesap adı 1-80 karakter olmalı.' }) name?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) bankName?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 40) iban?: string | null;
  @IsOptional() @IsInt() @Min(-MAX_MONEY) @Max(MAX_MONEY) openingBalance?: number;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) openingDate?: string;
  /** s-finans: hesabın para birimi (yalnız satırı yokken değişir) ve elle kur (1 birim = kaç TL). */
  @IsOptional() @IsIn(BANK_CURRENCIES, { message: 'Para birimi TRY, USD, EUR, GBP ya da CHF olmalı.' }) currency?: string;
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 6 }, { message: 'Kur en çok 6 ondalıklı sayı olmalı.' }) @Min(0.000001, { message: 'Kur sıfırdan büyük olmalı.' }) @Max(MAX_FX_RATE, { message: 'Kur çok büyük.' }) fxRate?: number | null;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) fxRateDate?: string;
}

export class ArchiveDto {
  @IsBoolean() archived!: boolean;
}

// ---------------------------------------------------------------------------
// Ekstre
// ---------------------------------------------------------------------------

/** Satırlar burada gevşek denetlenir: bozuk satır reddedilmez, `skipped` listesine düşer. */
export class ImportStatementDto {
  @IsString() @Length(1, 200) fileName!: string;
  @IsArray() @ArrayMinSize(1, { message: 'Dosyada satır yok.' }) @ArrayMaxSize(MAX_IMPORT_ROWS, { message: tmsg('Bir seferde en çok {max} satır içe aktarılır.', { max: MAX_IMPORT_ROWS }) })
  rows!: { date: string; description: string; amount: number; balance?: number | null; counterpartyIban?: string | null; counterpartyName?: string | null; reference?: string | null }[];
}

export class BankLineQueryDto {
  @IsOptional() @IsUUID() bankAccountId?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsIn(['OPEN', 'MATCHED', 'IGNORED', 'ALL']) status?: 'OPEN' | 'MATCHED' | 'IGNORED' | 'ALL';
  @IsOptional() @IsIn(['IN', 'OUT']) direction?: 'IN' | 'OUT';
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsString() @Length(0, 100) q?: string;
  @IsOptional() @IsIn(FORMATS) format?: 'csv' | 'xlsx';
}

export class MatchLineDto {
  /** k5-finans: STAFF — çıkış satırını havale ile yapılmış personel ödemesine eşler. */
  @IsIn(['PARTY', 'EXPENSE', 'CHEQUE', 'STAFF']) kind!: 'PARTY' | 'EXPENSE' | 'CHEQUE' | 'STAFF';
  @ValidateIf((o: MatchLineDto) => o.kind === 'PARTY') @IsUUID() partyId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) invoiceIds?: string[];
  @IsOptional() @IsBoolean() rememberIban?: boolean;
  @ValidateIf((o: MatchLineDto) => o.kind === 'EXPENSE') @IsUUID() expenseId?: string;
  @ValidateIf((o: MatchLineDto) => o.kind === 'CHEQUE') @IsUUID() chequeId?: string;
  @ValidateIf((o: MatchLineDto) => o.kind === 'STAFF') @IsUUID() staffEntryId?: string;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

/** s-finans: eşleşmeyen çıkış satırından gider kaydı açma. */
export class LineExpenseDto {
  @IsUUID() categoryId!: string;
  /** Giderin şubesi; boşsa banka hesabının şubesi. Aynı işletmede olmalı. */
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) description?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) supplierName?: string | null;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

export class NoteDto {
  @IsString() @Length(3, 300, { message: 'Not en az 3, en çok 300 karakter olmalı.' }) note!: string;
}

export class ReasonDto {
  @IsString() @Length(3, 300, { message: 'Gerekçe en az 3, en çok 300 karakter olmalı.' }) reason!: string;
}

export class ConfirmLinesDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_BULK_CONFIRM, { message: tmsg('Bir seferde en çok {max} satır onaylanır.', { max: MAX_BULK_CONFIRM }) }) @IsUUID('all', { each: true }) lineIds!: string[];
  @IsOptional() @IsBoolean() rememberIban?: boolean;
}

export class BusinessQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
}

export class KnownIbanDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(15, 40) iban!: string;
  @IsUUID() partyId!: string;
  @IsOptional() @IsString() @Length(0, 80) label?: string;
}

// ---------------------------------------------------------------------------
// Çek ve senet
// ---------------------------------------------------------------------------

export class ChequeQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsIn(['RECEIVED', 'ISSUED']) direction?: 'RECEIVED' | 'ISSUED';
  @IsOptional() @IsIn(['PORTFOLIO', 'ENDORSED', 'COLLECTED', 'BOUNCED', 'RETURNED', 'ISSUED', 'PAID', 'OPEN']) status?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) dueFrom?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) dueTo?: string;
  @IsOptional() @IsString() @Length(0, 100) q?: string;
  @IsOptional() @IsIn(FORMATS) format?: 'csv' | 'xlsx';
}

export class CreateChequeDto {
  @IsUUID() branchId!: string;
  @IsIn(['RECEIVED', 'ISSUED']) direction!: 'RECEIVED' | 'ISSUED';
  @IsIn(['CHEQUE', 'NOTE']) instrument!: 'CHEQUE' | 'NOTE';
  @IsUUID() partyId!: string;
  @IsString() @Length(1, 40, { message: 'Seri no 1-40 karakter olmalı.' }) serialNo!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) bankName?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) drawerName?: string | null;
  @IsInt() @Min(1, { message: 'Tutar sıfırdan büyük olmalı.' }) @Max(MAX_MONEY) amount!: number;
  @Matches(DAY_RE, DAY_MSG) issueDate!: string;
  @Matches(DAY_RE, DAY_MSG) dueDate!: string;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

export class ChequeTransitionDto {
  @IsIn(['PORTFOLIO', 'ENDORSED', 'COLLECTED', 'BOUNCED', 'RETURNED', 'ISSUED', 'PAID']) to!: 'PORTFOLIO' | 'ENDORSED' | 'COLLECTED' | 'BOUNCED' | 'RETURNED' | 'ISSUED' | 'PAID';
  @IsOptional() @IsUUID() partyId?: string;
  @IsOptional() @IsUUID() bankAccountId?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) date?: string;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

// ---------------------------------------------------------------------------
// Hazine ve vergi takvimi
// ---------------------------------------------------------------------------

export class TreasuryQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(4) @Max(26) weeks?: number;
  @IsOptional() @IsIn(FORMATS) format?: 'csv' | 'xlsx';
}

export class TaxQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(2020) @Max(2100) year?: number;
}

export class GenerateTaxDto {
  @IsUUID() businessId!: string;
  @IsInt() @Min(2020) @Max(2100) year!: number;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir tür seçin.' }) @IsIn(TAX_KINDS, { each: true }) kinds!: string[];
}

export class CreateTaxDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(2, 120, { message: 'Başlık 2-120 karakter olmalı.' }) title!: string;
  @Matches(DAY_RE, DAY_MSG) dueDate!: string;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_MONEY) amount?: number | null;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

export class UpdateTaxDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) dueDate?: string;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_MONEY) amount?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class TaxDoneDto {
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_MONEY) paidAmount?: number | null;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}
