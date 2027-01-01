import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

import { EMPLOYEE_ROLES, type EmployeeRole, OVER_LIMIT, SUBSIDY_TYPES, type OverLimit, type SubsidyType } from './corporate';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const nullable = (_: unknown, v: unknown) => v !== null && v !== undefined;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Şirket kartı alanları (oluşturma ve düzenleme ortak; düzenlemede hepsi isteğe bağlı). */
export class CompanyFieldsDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 160) title?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(/^\d{10,11}$/, { message: 'Vergi no 10 (VKN) ya da 11 (TCKN) haneli olmalı.' }) taxId?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(80) taxOffice?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(120) contactName?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(30) @Matches(/^\+?[0-9 ()-]*$/, { message: 'Telefon geçersiz.' }) contactPhone?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsEmail({}, { message: 'E-posta geçersiz.' }) @MaxLength(254) contactEmail?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY) contractStart?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY) contractEnd?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(1_000_000_000) monthlyLimit?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(1_000_000_000) employeeMonthlyLimit?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(20) dailyMealLimit?: number | null;
  @IsOptional() @IsIn(SUBSIDY_TYPES) subsidyType?: SubsidyType;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) subsidyValue?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(1_000_000_000) maxPerMeal?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(5000) maxEmployees?: number | null;
  @IsOptional() @IsBoolean() earnPoints?: boolean;
  @IsOptional() @IsIn(OVER_LIMIT) overLimit?: OverLimit;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(500) note?: string | null;
}

export class CreateCompanyDto extends CompanyFieldsDto {
  @IsUUID() businessId!: string;
  @Transform(trim) @IsString() @Length(1, 160) override title: string = '';
  /** Var olan cari karta bağla; verilmezse şirket adıyla yeni cari açılır. */
  @IsOptional() @IsUUID() partyId?: string;
}

export class UpdateCompanyDto extends CompanyFieldsDto {}

export class EmployeeDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 120) fullName?: string;
  @IsOptional() @IsString() @Length(2, 40) code?: string;
  @IsOptional() @ValidateIf(nullable) @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() || null : value)) @IsEmail({}, { message: 'E-posta geçersiz.' }) @MaxLength(254) email?: string | null;
  @IsOptional() @IsIn(EMPLOYEE_ROLES) role?: EmployeeRole;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(1_000_000_000) monthlyLimit?: number | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class CreateEmployeeDto extends EmployeeDto {
  @Transform(trim) @IsString() @Length(1, 120) override fullName: string = '';
  @IsString() @Length(2, 40) override code: string = '';
}

export class CompanyListQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @Matches(MONTH) month?: string;
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsIn(['active', 'passive', 'all']) status?: 'active' | 'passive' | 'all';
}

export class MonthQueryDto {
  @IsOptional() @Matches(MONTH) month?: string;
}

export class StatementQueryDto extends MonthQueryDto {
  @IsOptional() @IsIn(['xlsx', 'csv', 'pdf']) format?: 'xlsx' | 'csv' | 'pdf';
}

export class TrendQueryDto {
  @IsUUID() businessId!: string;
}

export class UsageQueryDto {
  @IsUUID() businessId!: string;
  @Matches(MONTH) from!: string;
  @Matches(MONTH) to!: string;
}

export class LookupDto {
  @IsString() @Length(2, 40) code!: string;
  @IsOptional() @IsUUID() ticketId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000_000) amount?: number;
}
