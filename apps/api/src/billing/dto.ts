import { Transform, Type } from 'class-transformer';
import { ValidateIf, ArrayMaxSize, IsArray, IsEmail, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToUndefined = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const v = value.trim();
  return v === '' ? undefined : v;
};

const PERIODS = ['MONTHLY', 'YEARLY'] as const;

/** Sorgu dizesinde virgülle ayrılmış modül listesi: `modules=SALES,BONUS`. */
const csv = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.split(',').map((v) => v.trim()).filter(Boolean) : value;

export class QuoteQuery {
  @Type(() => Number) @IsInt() @Min(1) @Max(10_000) branches: number;
  @IsIn(PERIODS) period: 'MONTHLY' | 'YEARLY';
  @IsOptional() @Transform(csv) @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) modules?: string[];
}

export class CheckoutDto {
  @IsInt() @Min(1) @Max(10_000) branches: number;
  @IsIn(PERIODS) period: 'MONTHLY' | 'YEARLY';
  /** Satın alınacak isteğe bağlı modüller. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) modules?: string[];

  @ValidateIf((_, value) => value !== undefined)
  @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  expectedTotalKurus?: number;

  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[A-Za-z0-9_-]{4,40}$/)
  couponCode?: string;
}

export class TariffRevision {
  /** Optional for older clients. New clients always cap the charge including tax. */
  @ValidateIf((_, value) => value !== undefined)
  @IsInt() @Min(0) @Max(2147483647)
  maximumChargeKurus?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  subscriptionRevision?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt() @Min(0) @Max(2147483647)
  marketRevision?: number;
}

export class ChangeModulesDto extends TariffRevision {
  /** Abonelikte olması istenen modüllerin TAMAMI (eklenenler hemen, çıkarılanlar yenilemede). */
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) modules: string[];
}

export class ChangeBranchesDto extends TariffRevision {
  @IsInt() @Min(1) @Max(10_000) branches: number;
}

export class ChangePeriodDto {
  @IsIn(PERIODS) period: 'MONTHLY' | 'YEARLY';
}

export class BillingProfileDto {
  @IsIn(['INDIVIDUAL', 'CORPORATE']) partyType: 'INDIVIDUAL' | 'CORPORATE';
  /** Kişi adı soyadı ya da şirket unvanı. */
  @Transform(trim) @IsString() @Length(2, 200) name: string;
  @Transform(trim) @Matches(/^\d{10,11}$/, { message: 'Vergi/T.C. kimlik numarası 10 ya da 11 haneli olmalı.' }) taxId: string;
  @IsOptional() @Transform(emptyToUndefined) @IsString() @Length(2, 120) taxOffice?: string;
  @Transform(trim) @IsString() @Length(5, 500) address: string;
  @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(120) district?: string;
  @Transform(trim) @IsString() @Length(2, 120) city: string;
  @IsOptional() @Transform(emptyToUndefined) @Matches(/^\d{5}$/, { message: 'Posta kodu 5 haneli olmalı.' }) postalCode?: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value)) @IsEmail() @MaxLength(254) email: string;
  @IsOptional() @Transform(emptyToUndefined) @Matches(/^\+?[0-9 ]{10,20}$/, { message: 'Telefon numarası geçerli değil.' }) phone?: string;
}
