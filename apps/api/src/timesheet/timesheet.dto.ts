import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const TIMESHEET_FORMATS = ['json', 'csv', 'csv-grid', 'xlsx', 'pdf'] as const;
export type TimesheetFormat = (typeof TIMESHEET_FORMATS)[number];

export class TimesheetQueryDto {
  /** Ay ("YYYY-MM"). Verilirse from/to yerine kullanılır. */
  @IsOptional() @Matches(MONTH_RE, { message: 'month YYYY-AA olmalı.' }) month?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'from YYYY-AA-GG olmalı.' }) from?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'to YYYY-AA-GG olmalı.' }) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsIn(TIMESHEET_FORMATS) format?: TimesheetFormat;
}

export class TimesheetSettingsQueryDto {
  @IsUUID() businessId!: string;
}

export class UpdateTimesheetSettingsDto {
  @IsUUID() businessId!: string;
  /** Günlük normal çalışma (dakika); null: günlük sınır yok. */
  @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(60) @Max(1440) dailyLimitMinutes!: number | null;
  /** Haftalık normal çalışma (dakika); null: haftalık sınır yok. */
  @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(60) @Max(10080) weeklyLimitMinutes!: number | null;
  /** 1 pazartesi … 7 pazar; null: hafta tatili günü yok. */
  @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(1) @Max(7) weeklyRestDay!: number | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(100) @Max(500) overtimeRatePct?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(100) @Max(500) restDayRatePct?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(100) @Max(500) holidayRatePct?: number;
}

export class AddHolidayDto {
  @IsUUID() businessId!: string;
  @Matches(DAY_RE, { message: 'from YYYY-AA-GG olmalı.' }) from!: string;
  /** Birden çok gün (bayram) için bitiş günü, dahil. */
  @IsOptional() @Matches(DAY_RE, { message: 'to YYYY-AA-GG olmalı.' }) to?: string;
  @IsString() @Length(1, 80) name!: string;
}

export class AddTurkeyHolidaysDto {
  @IsUUID() businessId!: string;
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year!: number;
}

export class SetRestDayDto {
  @IsUUID() businessId!: string;
  @IsUUID() membershipId!: string;
  /** 1 pazartesi … 7 pazar, 0: hafta tatili yok, null: işletmenin ayarını kullan. */
  @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(0) @Max(7) restDay!: number | null;
}
