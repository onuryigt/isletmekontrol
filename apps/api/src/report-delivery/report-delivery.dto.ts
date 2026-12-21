import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import { SECTION_KEYS } from './digest';

export const REPORT_FILE_STATUSES = ['PENDING', 'RUNNING', 'READY', 'FAILED'] as const;

/** Arka planda hazırlanacak dışa aktarma: rapor, biçim ve rapor sayfasındaki süzgeçler. */
export class CreateReportFileDto {
  @IsString() @MinLength(1) @MaxLength(60) slug!: string;
  @IsIn(['csv', 'xlsx']) format!: 'csv' | 'xlsx';
  /** Rapor sayfasının süzgeçleri (adres çubuğundaki değerler). Sunucu raporun kendi kurallarıyla doğrular. */
  @IsOptional() @IsObject() params?: Record<string, string>;
}

export class ReportFileListQueryDto {
  @IsOptional() @IsString() @MaxLength(60) slug?: string;
  @IsOptional() @IsIn(REPORT_FILE_STATUSES) status?: (typeof REPORT_FILE_STATUSES)[number];
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class SaveReportSubscriptionDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir bölüm seçin.' }) @ArrayMaxSize(SECTION_KEYS.length) @IsIn(SECTION_KEYS, { each: true }) sections!: string[];
  @IsIn(['DAILY', 'WEEKLY']) frequency!: 'DAILY' | 'WEEKLY';
  /** Haftalıkta gönderim günü: 1 = Pazartesi … 7 = Pazar. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(7) weekday?: number | null;
  @Type(() => Number) @IsInt() @Min(0) @Max(23) sendHour!: number;
  @IsOptional() @IsString() @MaxLength(60) timeZone?: string;
  @IsOptional() @IsUUID() businessId?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) memberIds!: string[];
  @IsArray() @ArrayMaxSize(30) @IsEmail({}, { each: true, message: 'Geçersiz e-posta adresi.' }) @MaxLength(254, { each: true }) emails!: string[];
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsBoolean() attachXlsx?: boolean;
}

export class ToggleReportSubscriptionDto {
  @IsBoolean() active!: boolean;
}
