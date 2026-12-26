import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { REPORT_FORMATS, type ReportFormat } from '../sales/dto';
import { FREQUENCIES, type Frequency, SECTION_KEYS } from './digest';

export const REPORT_FILE_STATUSES = ['PENDING', 'RUNNING', 'READY', 'FAILED'] as const;

/** Arka planda hazırlanacak dışa aktarma: rapor, biçim ve rapor sayfasındaki süzgeçler. */
export class CreateReportFileDto {
  @IsString() @MinLength(1) @MaxLength(60) slug!: string;
  @IsIn(REPORT_FORMATS) format!: ReportFormat;
  /** Rapor sayfasının süzgeçleri (adres çubuğundaki değerler). Sunucu raporun kendi kurallarıyla doğrular. */
  @IsOptional() @IsObject() params?: Record<string, string>;
}

export class ReportFileListQueryDto {
  @IsOptional() @IsString() @MaxLength(60) slug?: string;
  @IsOptional() @IsIn(REPORT_FILE_STATUSES) status?: (typeof REPORT_FILE_STATUSES)[number];
  @IsOptional() @IsIn(REPORT_FORMATS) format?: ReportFormat;
}

/** Aboneliğe eklenen süzgeçli rapor. Tarih alanları yok sayılır, dönemi abonelik belirler. */
export class SubscriptionReportDto {
  @IsString() @Matches(/^[a-z0-9-]{1,60}$/, { message: 'Rapor bulunamadı.' }) slug!: string;
  @IsOptional() @IsIn(REPORT_FORMATS) format?: ReportFormat;
  @IsOptional() @IsObject() params?: Record<string, string>;
}

export class SaveReportSubscriptionDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  /** Rapor seçildiyse boş olabilir. */
  @IsArray() @ArrayMaxSize(SECTION_KEYS.length) @IsIn(SECTION_KEYS, { each: true }) sections!: string[];
  @IsIn(FREQUENCIES) frequency!: Frequency;
  /** Haftalıkta gönderim günü: 1 = Pazartesi … 7 = Pazar. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(7) weekday?: number | null;
  /** Aylıkta gönderim günü; ay kısaysa son gün. Düzenlemede verilmezse kayıtlı gün kalır. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(31) monthDay?: number | null;
  @Type(() => Number) @IsInt() @Min(0) @Max(23) sendHour!: number;
  @IsOptional() @IsString() @MaxLength(60) timeZone?: string;
  @IsOptional() @IsUUID() businessId?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) memberIds!: string[];
  @IsArray() @ArrayMaxSize(30) @IsEmail({}, { each: true, message: 'Geçersiz e-posta adresi.' }) @MaxLength(254, { each: true }) emails!: string[];
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsBoolean() attachXlsx?: boolean;
  /** Süzgeçli rapor eki. Düzenlemede verilmezse kayıtlı rapor kalır, `null` kaldırır. */
  @IsOptional() @ValidateNested() @Type(() => SubscriptionReportDto) report?: SubscriptionReportDto | null;
}

export class ToggleReportSubscriptionDto {
  @IsBoolean() active!: boolean;
}
