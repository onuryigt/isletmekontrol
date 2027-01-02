import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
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

import { LEAVE_TYPE_KEYS } from './leave-terms';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^\d{1,2}:\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const CLOCK_MSG = { message: 'Saat SS:DD biçiminde olmalı.' };

export class LeaveTypeSettingDto {
  @IsIn(LEAVE_TYPE_KEYS) type: (typeof LEAVE_TYPE_KEYS)[number];
  @IsBoolean() paid: boolean;
  @IsBoolean() deductsBalance: boolean;
  @IsBoolean() requestable: boolean;
}

export class LeavePolicyDto {
  @IsInt() @Min(0) @Max(365) daysTier1: number;
  @IsInt() @Min(0) @Max(365) daysTier2: number;
  @IsInt() @Min(0) @Max(365) daysTier3: number;
  @IsInt() @Min(0) @Max(365) minDaysYoungOld: number;
  @IsBoolean() waitFirstYear: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(365) maxCarryDays?: number | null;
  @IsBoolean() excludeHolidays: boolean;
  @IsInt() @Min(1) @Max(7) defaultWeeklyDays: number;
  @IsInt() @Min(30) @Max(1440) defaultDailyMinutes: number;
  @IsBoolean() defaultPaidWeeklyOff: boolean;
}

export class UpdateLeaveSettingsDto {
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => LeaveTypeSettingDto) types?: LeaveTypeSettingDto[];
  @IsOptional() @ValidateNested() @Type(() => LeavePolicyDto) policy?: LeavePolicyDto;
  /** İzin talebi reddedilirken neden zorunlu olsun mu? Verilmezse kayıtlı değer kalır; `reset` bu ayarı değiştirmez. */
  @IsOptional() @IsBoolean() rejectReasonRequired?: boolean;
  /** true: hesabın bütün ayarları kanuni varsayılanlara döner. */
  @IsOptional() @IsBoolean() reset?: boolean;
}

export class LeavePreviewQueryDto {
  /** Boşsa kendi adına (personel talebi). */
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsIn(LEAVE_TYPE_KEYS) type?: (typeof LEAVE_TYPE_KEYS)[number];
  @Matches(DAY, DAY_MSG) startDate: string;
  @Matches(DAY, DAY_MSG) endDate: string;
  @IsOptional() @Matches(CLOCK, CLOCK_MSG) startTime?: string;
  @IsOptional() @Matches(CLOCK, CLOCK_MSG) endTime?: string;
  /** Düzenlenen iznin kendisi çakışma sayılmaz. */
  @IsOptional() @IsUUID() exceptId?: string;
}

export class AssignLeaveDto {
  @IsUUID() membershipId: string;
  @IsIn(LEAVE_TYPE_KEYS) type: (typeof LEAVE_TYPE_KEYS)[number];
  @Matches(DAY, DAY_MSG) startDate: string;
  @Matches(DAY, DAY_MSG) endDate: string;
  @IsOptional() @Matches(CLOCK, CLOCK_MSG) startTime?: string;
  @IsOptional() @Matches(CLOCK, CLOCK_MSG) endTime?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
  /** Hesaplanan iş günü yerine elle girilen süre. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(366) workDays?: number;
  /**
   * Bu günlerde kişinin vardiyası varsa ne yapılsın: `remove` vardiyaları
   * kaldırır, `keep` bırakır. Vardiya varken boş gönderilirse 409.
   */
  @IsOptional() @IsIn(['remove', 'keep']) shifts?: 'remove' | 'keep';
}

export class RevokeLeaveDto {
  @Transform(trim) @IsString() @MinLength(3, { message: 'İptal nedenini yazın (en az 3 harf).' }) @MaxLength(500) note: string;
}

export class LeaveWorkDaysDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(366) workDays: number;
  @Transform(trim) @IsString() @MinLength(3, { message: 'Düzeltme nedenini yazın.' }) @MaxLength(300) note: string;
}

export class LeaveBalancesQueryDto {
  @IsOptional() @Matches(DAY, DAY_MSG) asOf?: string;
}

export class LeaveBacklogQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class LeaveAdjustmentDto {
  @Matches(DAY, DAY_MSG) effectiveOn: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(-365) @Max(365) days: number;
  @IsIn(['OPENING', 'CORRECTION', 'PAID_OUT']) kind: 'OPENING' | 'CORRECTION' | 'PAID_OUT';
  @Transform(trim) @IsString() @MinLength(3, { message: 'Açıklama yazın (en az 3 harf).' }) @MaxLength(300) note: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class WorkConditionDto {
  @Matches(DAY, DAY_MSG) effectiveFrom: string;
  @IsInt() @Min(1) @Max(7) weeklyDays: number;
  @IsInt() @Min(30) @Max(1440) dailyMinutes: number;
  @IsBoolean() paidWeeklyOff: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(365) annualLeaveDays?: number | null;
  @IsOptional() @IsInt() @Min(100) @Max(500) overtimeRatePct?: number | null;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

export class WeeklyOffDto {
  @IsUUID() membershipId: string;
  @Matches(DAY, DAY_MSG) day: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

export class WeeklyOffQueryDto {
  @IsOptional() @IsUUID() membershipId?: string;
  @Matches(DAY, DAY_MSG) from: string;
  @Matches(DAY, DAY_MSG) to: string;
}
