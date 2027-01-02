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
  MinLength,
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
  @IsOptional() @IsBoolean() breaksEnabled?: boolean;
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

export class OvertimeYearQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() year?: number;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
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
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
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
  /** Çalışılan bölüm; verilmezse kayıt bölümsüz açılır. */
  @IsOptional() @IsUUID() departmentId?: string;
}

// ---- 41. aşama: gün içi (operasyonel) talepler ve birleşik onay kutusu ----

export const OPERATIONAL_KINDS = ['BREAK_EXTENSION', 'EXTRA_BREAK', 'EARLY_LEAVE', 'LATE_EXCUSE'] as const;
export type OperationalKind = (typeof OPERATIONAL_KINDS)[number];

export class CreateOperationalRequestDto {
  @IsIn(OPERATIONAL_KINDS) kind: OperationalKind;
  /** Mola uzatma / ek mola: istenen dakika. Erken çıkış / gecikme: kaç dakika. */
  @IsOptional() @IsInt() @Min(1) @Max(480) minutes?: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
  @IsOptional() @IsUUID() branchId?: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class OperationalRequestQueryDto {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED']) status?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class DecideOperationalRequestDto {
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  /** Onaylanan dakika; verilmezse istenen. */
  @IsOptional() @IsInt() @Min(1) @Max(480) grantedMinutes?: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

export const APPROVAL_TABS = ['leaves', 'shift-requests', 'open-shifts', 'overtime', 'corrections', 'operational'] as const;
export type ApprovalTab = (typeof APPROVAL_TABS)[number];

export class ApprovalQueryDto {
  @IsOptional() @IsIn(APPROVAL_TABS) tab?: ApprovalTab;
}

export class DecideApprovalDto {
  @IsIn(APPROVAL_TABS) tab: ApprovalTab;
  @IsUUID() id: string;
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
  /** Fazla mesai ve gün içi taleplerde onaylanan dakika (düzelterek onay). */
  @IsOptional() @IsInt() @Min(1) @Max(960) minutes?: number;
  /** Açık vardiya başvurusunda: başvurunun ait olduğu açık vardiya. */
  @IsOptional() @IsUUID() openShiftId?: string;
  /** Açık vardiya: kişi o saatlerde uygun olmadığını bildirmişse yine de seç. */
  @IsOptional() @IsBoolean() allowUnavailable?: boolean;
}

export class BulkApprovalDto {
  @IsIn(APPROVAL_TABS) tab: ApprovalTab;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('4', { each: true }) ids: string[];
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

// ---- 41. aşama: çalışma saatleri raporu ve vardiya listesi ----

export const LIST_FORMATS = ['json', 'csv', 'xlsx'] as const;

export class WorkingHoursQueryDto {
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsIn(LIST_FORMATS) format?: (typeof LIST_FORMATS)[number];
}

/** Vardiya listesi sunucuda PDF olarak da iner (kapanış turu, k-egitim). */
export const SHIFT_LIST_FORMATS = [...LIST_FORMATS, 'pdf'] as const;

export class ShiftListQueryDto {
  @Matches(DAY) from: string;
  @Matches(DAY) to: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsIn(SHIFT_LIST_FORMATS) format?: (typeof SHIFT_LIST_FORMATS)[number];
  /** PDF: aylık listeyi haftalara böl (her hafta ayrı tablo). */
  @IsOptional() @IsIn(['true', 'false']) weekly?: 'true' | 'false';
  /** PDF: altına imza kutuları (hazırlayan, şube müdürü). */
  @IsOptional() @IsIn(['true', 'false']) signatures?: 'true' | 'false';
}

/** u-personel: vardiya listesini personele gönderme (kişiye kendi satırı, PDF ekiyle). */
export class ShiftListSendDto {
  @Matches(DAY) from: string;
  @Matches(DAY) to: string;
  @IsUUID() branchId: string;
  @IsOptional() @IsUUID() roleId?: string;
  /** Yalnız bu kişilere (boşsa listedeki herkese). */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) membershipIds?: string[];
  @IsOptional() @IsBoolean() weekly?: boolean;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

// ---- Planlama ayarları (41. aşama, 6) ----

export const PLANNING_MODES = ['WARN', 'BLOCK'] as const;
const COLOR = /^#[0-9a-fA-F]{6}$/;

export class PlanningListQueryDto {
  @IsUUID() businessId: string;
  @IsOptional() @IsIn(['true', 'false']) archived?: 'true' | 'false';
}

export class CreateStationDto {
  @IsUUID() businessId: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(60) name: string;
  @IsOptional() @Matches(COLOR, { message: 'Renk #RRGGBB biçiminde olmalı.' }) color?: string | null;
}
export class UpdateStationDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(60) name?: string;
  @IsOptional() @Matches(COLOR, { message: 'Renk #RRGGBB biçiminde olmalı.' }) color?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
}

export class CreateQuickShiftDto {
  @IsUUID() businessId: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(60) name: string;
  @IsInt() @Min(0) @Max(1439) startMinute: number;
  @IsInt() @Min(0) @Max(1439) endMinute: number;
  @IsOptional() @IsUUID() stationId?: string | null;
}
export class UpdateQuickShiftDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(60) name?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1439) startMinute?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1439) endMinute?: number;
  @IsOptional() @IsUUID() stationId?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
}

export class StaffingRuleQueryDto {
  @IsUUID() branchId: string;
  @IsOptional() @IsIn(['true', 'false']) archived?: 'true' | 'false';
}
export class CreateStaffingRuleDto {
  @IsUUID() branchId: string;
  /** 1 Pazartesi ... 7 Pazar; verilmezse her gün. */
  @IsOptional() @IsInt() @Min(1) @Max(7) weekday?: number | null;
  @IsInt() @Min(0) @Max(1439) startMinute: number;
  @IsInt() @Min(1) @Max(1440) endMinute: number;
  @IsOptional() @IsInt() @Min(0) @Max(500) minPeople?: number;
  @IsOptional() @IsInt() @Min(1) @Max(500) maxPeople?: number | null;
  @IsOptional() @IsIn(PLANNING_MODES) mode?: (typeof PLANNING_MODES)[number];
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
}
/** Kadro ihtiyacı önerisinden seçilenler: hepsi birlikte yazılır. */
export class StaffingRuleItemDto {
  @IsOptional() @IsInt() @Min(1) @Max(7) weekday?: number | null;
  @IsInt() @Min(0) @Max(1439) startMinute: number;
  @IsInt() @Min(1) @Max(1440) endMinute: number;
  @IsInt() @Min(1) @Max(500) minPeople: number;
}
export class CreateStaffingRulesDto {
  @IsUUID() branchId: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => StaffingRuleItemDto) items: StaffingRuleItemDto[];
}
export class UpdateStaffingRuleDto {
  @IsOptional() @IsInt() @Min(1) @Max(7) weekday?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1439) startMinute?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1440) endMinute?: number;
  @IsOptional() @IsInt() @Min(0) @Max(500) minPeople?: number;
  @IsOptional() @IsInt() @Min(1) @Max(500) maxPeople?: number | null;
  @IsOptional() @IsIn(PLANNING_MODES) mode?: (typeof PLANNING_MODES)[number];
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
}

export class PlanningRulesQueryDto {
  @IsUUID() businessId: string;
}
export class UpdatePlanningRulesDto {
  @IsUUID() businessId: string;
  @IsInt() @Min(0) @Max(24) minRestHours: number;
  @IsIn(PLANNING_MODES) restMode: (typeof PLANNING_MODES)[number];
  /** Verilmezse ya da null ise ardışık gün denetimi kapalıdır. */
  @IsOptional() @IsInt() @Min(1) @Max(13) maxConsecutiveDays?: number | null;
  @IsIn(PLANNING_MODES) consecutiveMode: (typeof PLANNING_MODES)[number];
  /** Haftalık sınır aşılınca uyar ya da engelle; verilmezse kayıtlı kip kalır. */
  @IsOptional() @IsIn(PLANNING_MODES) weeklyMode?: (typeof PLANNING_MODES)[number];
  /** Günlük sınır aşılınca uyar ya da engelle; verilmezse kayıtlı kip kalır. */
  @IsOptional() @IsIn(PLANNING_MODES) dailyMode?: (typeof PLANNING_MODES)[number];
}

export class StaffingGapsQueryDto {
  @IsUUID() branchId: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) weekStart: string;
}
