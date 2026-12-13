/** 41. aşama DTO'ları: mola kuralları, fazla mesai, onay kutusu, planlama ayarları. */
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
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { PositionDto } from './dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ---- 41. aşama: mola hakkı kuralları, günlük mola hakkı, giriş-çıkış kuralları ----

export class BusinessQueryDto {
  @IsUUID() businessId: string;
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() archived?: boolean;
}

export class SetBreakTypeDto {
  @IsOptional() @IsUUID() breakTypeId?: string | null;
}

export class CreateBreakRuleDto {
  @IsUUID() businessId: string;
  @IsInt() @Min(0) @Max(24 * 60) minShiftMinutes: number;
  @IsOptional() @IsInt() @Min(1) @Max(24 * 60) maxShiftMinutes?: number | null;
  @IsInt() @Min(0) @Max(600) breakMinutes: number;
  @IsOptional() @IsInt() @Min(1) @Max(20) maxBreaks?: number | null;
}

export class UpdateBreakRuleDto {
  @IsOptional() @IsInt() @Min(0) @Max(24 * 60) minShiftMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(24 * 60) maxShiftMinutes?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(600) breakMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(20) maxBreaks?: number | null;
}

export class SetBreakAllowanceDto {
  @IsUUID() businessId: string;
  @IsIn(['BUSINESS', 'ROLE', 'MEMBER']) target: 'BUSINESS' | 'ROLE' | 'MEMBER';
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
  /** 0 geçerlidir: mola hakkı yok. */
  @IsInt() @Min(0) @Max(600) dailyMinutes: number;
  @IsOptional() @IsInt() @Min(1) @Max(20) maxBreaks?: number | null;
}

export class EffectiveAllowanceQueryDto {
  @IsUUID() membershipId: string;
  @IsOptional() @IsUUID() businessId?: string;
}

export class UpdateAttendancePolicyDto {
  @IsUUID() businessId: string;
  @IsOptional() @IsBoolean() breakNotifyEnabled?: boolean;
  @IsOptional() @IsInt() @Min(30) @Max(720) forgottenBreakMinutes?: number;
  @IsOptional() @IsBoolean() breakBlockOnExhausted?: boolean;
  @IsOptional() @IsBoolean() secondConfirmEnabled?: boolean;
  @IsOptional() @IsInt() @Min(5) @Max(240) earlyCheckInMinutes?: number;
  @IsOptional() @IsInt() @Min(5) @Max(240) lateCheckOutMinutes?: number;
  @IsOptional() @IsInt() @Min(5) @Max(240) earlyCheckOutMinutes?: number;
  @IsOptional() @IsBoolean() codeEntryEnabled?: boolean;
  @IsOptional() @IsInt() @Min(3) @Max(10) codeMaxAttempts?: number;
  @IsOptional() @IsInt() @Min(30) @Max(900) codeLockSeconds?: number;
}

// ---- 41. aşama: fazla mesai ----

export const OVERTIME_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;

export class OvertimeQueryDto {
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsIn(OVERTIME_STATUSES) status?: (typeof OVERTIME_STATUSES)[number];
}

/** Çalışanın sonradan bildirdiği fazla mesai. */
export class DeclareOvertimeDto {
  @IsUUID() attendanceRecordId: string;
  @IsInt() @Min(1) @Max(960) minutes: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

/** Yöneticinin elle eklediği fazla mesai. */
export class CreateOvertimeDto {
  @IsUUID() membershipId: string;
  @IsUUID() branchId: string;
  @Matches(DAY) workDate: string;
  @IsInt() @Min(1) @Max(960) minutes: number;
  @Transform(trim) @IsString() @Length(3, 300) note: string;
  /** Eklerken onaylanmış sayılır (varsayılan: evet). */
  @IsOptional() @IsBoolean() approve?: boolean;
}

export class DecideOvertimeDto {
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  /** Onaylanan süre; verilmezse bildirilen süre. Farklıysa not zorunlu. */
  @IsOptional() @IsInt() @Min(1) @Max(960) approvedMinutes?: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

export class BulkOvertimeDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('4', { each: true }) ids: string[];
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

// ---- 41. aşama: giriş-çıkış düzeltme geçmişi ve talepleri ----

export class CorrectionQueryDto {
  @IsOptional() @IsIn(['APPLIED', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']) status?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsUUID() attendanceRecordId?: string;
}

/** Çalışan kendi kaydının düzeltilmesini ya da eksik kaydın eklenmesini ister. */
export class RequestCorrectionDto {
  @IsOptional() @IsUUID() attendanceRecordId?: string;
  /** Eksik kayıt isteniyorsa şube (tek şubede çalışan için gerekmez). */
  @IsOptional() @IsUUID() branchId?: string;
  @IsISO8601() clockInAt: string;
  @IsOptional() @IsISO8601() clockOutAt?: string;
  @Transform(trim) @IsString() @Length(3, 300) reason: string;
}

export class DecideCorrectionDto {
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

export class ReasonDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) reason?: string;
}

// ---- 41. aşama: sayısal kodla giriş-çıkış ----

export class CodeEntryDto extends PositionDto {
  /** Kioskta görünen dört haneli kod. */
  @IsOptional() @Matches(/^\d{4}$/, { message: 'Kod dört haneli olmalı.' }) code?: string;
  /** İkinci onay yanıtı: sunucunun verdiği bilet kodun yerine geçer. */
  @IsOptional() @IsString() @Length(10, 200) ticket?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['auto', 'in', 'out']) action?: 'auto' | 'in' | 'out';
  @IsOptional() @IsUUID() breakTypeId?: string;
}
