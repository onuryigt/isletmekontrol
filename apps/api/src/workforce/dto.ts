import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsLatitude,
  IsLongitude,
  IsNumber,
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

import { PERMISSIONS } from '../access/permissions';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ---- Vardiya ----

export class ShiftQueryDto {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
}

export class CreateShiftDto {
  @IsUUID() branchId: string;
  @IsUUID() membershipId: string;
  @IsISO8601() startsAt: string;
  @IsISO8601() endsAt: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
  /** 41. aşama: vardiyanın çalışılacağı istasyon. */
  @IsOptional() @IsUUID() stationId?: string | null;
  /** Kişi o saatlerde uygun olmadığını bildirmişse yine de yaz (25. aşama). */
  @IsOptional() @IsBoolean() allowUnavailable?: boolean;
  /** Bütün uyarıları (kısa dinlenme, haftalık sınır, müsaitlik) görüp onayladım (36. aşama). */
  @IsOptional() @IsBoolean() allowWarnings?: boolean;
}

/** Vardiyayı yazmadan önce çakışma ve uyarı önizlemesi (36. aşama). */
export class CheckShiftDto {
  @IsUUID() branchId: string;
  @IsUUID() membershipId: string;
  @IsISO8601() startsAt: string;
  @IsISO8601() endsAt: string;
  /** Düzenlenen vardiya: kendisiyle çakışma sayılmaz. */
  @IsOptional() @IsUUID() exceptShiftId?: string;
}

export class UpdateShiftDto {
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
  @IsOptional() @IsUUID() stationId?: string | null;
  @IsOptional() @IsBoolean() allowUnavailable?: boolean;
  @IsOptional() @IsBoolean() allowWarnings?: boolean;
}

// ---- Giriş-çıkış ----

export class PositionDto {
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000) accuracyM?: number;
  /** İkinci onay (41. aşama): çalışanın kabul ettiği durum. */
  @IsOptional() @IsIn(['EARLY_IN', 'LATE_OUT', 'EARLY_OUT']) confirm?: 'EARLY_IN' | 'LATE_OUT' | 'EARLY_OUT';
  /** Geç çıkış onaylanırken: vardiya sonrası süre fazla mesai olarak bildirilsin. */
  @IsOptional() @IsBoolean() overtime?: boolean;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) overtimeNote?: string;
}

export class ClockInDto extends PositionDto {
  @IsOptional() @IsUUID() branchId?: string;
}

// ---- QR ile giriş-çıkış ve kiosk (28. aşama) ----

export class QrScanDto extends PositionDto {
  /** QR'dan okunan metin: kodun kendisi ya da kodu taşıyan bağlantı. */
  @IsString() @Length(10, 500) token: string;
  /** Varsayılan `auto`: açık giriş varsa çıkış, yoksa giriş. */
  @IsOptional() @IsIn(['auto', 'in', 'out']) action?: 'auto' | 'in' | 'out';
  /** Mola kodu okutulduysa başlayan molanın türü (isteğe bağlı; sonradan da seçilebilir). */
  @IsOptional() @IsUUID() breakTypeId?: string;
}

export class KioskQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class CreateKioskDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(1, 60) name: string;
}

export class UpdateKioskDto {
  @Transform(trim) @IsString() @Length(1, 60) name: string;
}

export class PairKioskDto {
  @IsString() @Length(4, 40) code: string;
}

export class AttendanceQueryDto {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
}

export class CreateAttendanceDto {
  @IsUUID() membershipId: string;
  @IsUUID() branchId: string;
  @IsISO8601() clockInAt: string;
  @IsOptional() @IsISO8601() clockOutAt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
  /** Düzeltme geçmişine yazılır (41. aşama). */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) reason?: string;
}

export class UpdateAttendanceDto {
  @IsOptional() @IsISO8601() clockInAt?: string;
  @IsOptional() @IsISO8601() clockOutAt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
  /** Saatler değişiyorsa zorunlu; düzeltme geçmişine yazılır (41. aşama). */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) reason?: string;
}

// ---- Görev ----

export class ChecklistItemDto {
  @Transform(trim) @IsString() @Length(1, 200) text: string;
  @IsBoolean() done: boolean;
}

export class TaskQueryDto {
  @IsOptional() @IsIn(['OPEN', 'DONE']) status?: 'OPEN' | 'DONE';
  @IsOptional() @IsUUID() branchId?: string;
  /** Yalnızca bu kişiye atanmış görevler (personel kartı): son 90 günün tamamlananları da gelir. */
  @IsOptional() @IsUUID() assigneeId?: string;
}

export class CreateTaskDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(2, 160) title: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsISO8601() dueAt?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @Transform(({ value }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)) : value))
  @IsString({ each: true }) @Length(1, 200, { each: true })
  checklist?: string[];
  /** Tamamlarken fotoğraf zorunlu mu (31. aşama). */
  @IsOptional() @IsBoolean() photoRequired?: boolean;
}

export class UpdateTaskDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 160) title?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string | null;
  /** null: atamayı kaldırır (şubedeki herkese açık). */
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsISO8601() dueAt?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ChecklistItemDto)
  checklist?: ChecklistItemDto[];
  @IsOptional() @IsBoolean() photoRequired?: boolean;
}

export class TaskDoneDto {
  @IsBoolean() done: boolean;
}

const trimList = ({ value }: { value: unknown }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)) : value);

/** Tekrarlı görev kuralı (31. aşama). Gün ve saatler şubenin yerel saatiyle. */
export class CreateTaskRecurrenceDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(2, 160) title: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @Transform(trimList) @IsString({ each: true }) @Length(1, 200, { each: true })
  checklist?: string[];
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  @IsIn(['DAILY', 'WEEKDAYS', 'WEEKLY']) frequency: 'DAILY' | 'WEEKDAYS' | 'WEEKLY';
  /** 1 = Pazartesi … 7 = Pazar */
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true })
  weekdays?: number[];
  /** "SS:DD" */
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'dueTime must match' }) dueTime?: string;
  /** "YYYY-MM-DD"; verilmezse bugün. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) startsOn?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) endsOn?: string;
}

export class UpdateTaskRecurrenceDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 160) title?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string | null;
  /** null: şubedeki herkes. */
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @Transform(trimList) @IsString({ each: true }) @Length(1, 200, { each: true })
  checklist?: string[];
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  @IsOptional() @IsIn(['DAILY', 'WEEKDAYS', 'WEEKLY']) frequency?: 'DAILY' | 'WEEKDAYS' | 'WEEKLY';
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true })
  weekdays?: number[];
  /** null: saat yok. */
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'dueTime must match' }) dueTime?: string | null;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) startsOn?: string;
  /** null: bitiş yok. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) endsOn?: string | null;
  /** true: durdur, false: devam ettir. */
  @IsOptional() @IsBoolean() paused?: boolean;
}

export class TaskRecurrenceQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

// ---- İzin ----

export const LEAVE_TYPES = ['ANNUAL', 'SICK', 'EXCUSE', 'UNPAID', 'OTHER'] as const;

export class CreateLeaveDto {
  @IsIn(LEAVE_TYPES) type: (typeof LEAVE_TYPES)[number];
  @Matches(DAY) startDate: string;
  @Matches(DAY) endDate: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

export class LeaveQueryDto {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']) status?: string;
  /** Yalnızca bu kişinin talepleri (personel kartı): geçmişin tamamı gelir. */
  @IsOptional() @IsUUID() membershipId?: string;
}

export class MyBranchesQueryDto {
  @IsIn(PERMISSIONS.map((p) => p.key), { message: 'Geçerli bir izin adı verin.' }) permission: string;
}

export class DecideLeaveDto {
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

// ---- Vardiya talepleri (22. aşama) ----

export class CreateShiftRequestDto {
  @IsIn(['CHANGE', 'SWAP', 'HANDOVER']) type: 'CHANGE' | 'SWAP' | 'HANDOVER';
  @IsUUID() shiftId: string;
  /** Takas: iş arkadaşının vardiyası. */
  @IsOptional() @IsUUID() targetShiftId?: string;
  /** Devir: vardiyayı devralacak iş arkadaşı. */
  @IsOptional() @IsUUID() targetMembershipId?: string;
  /** Saat değişikliği: istenen saatler. */
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) note?: string;
}

export class RespondShiftRequestDto {
  @IsBoolean() accept: boolean;
}

export class DecideShiftRequestDto {
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

export class ShiftRequestQueryDto {
  @IsOptional() @IsIn(['OPEN', 'DONE']) state?: 'OPEN' | 'DONE';
  @IsOptional() @IsUUID() branchId?: string;
}

export class ShiftRequestOptionsQueryDto {
  @IsUUID() shiftId: string;
}

// ---- Müsaitlik (25. aşama) ----

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const CLOCK_END = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;

export class AvailabilityRangeDto {
  /** "09:00" */
  @Matches(CLOCK, { message: 'Başlangıç saati SS:DD biçiminde olmalı.' }) start: string;
  /** "17:00"; günün sonu için "24:00". */
  @Matches(CLOCK_END, { message: 'Bitiş saati SS:DD biçiminde olmalı.' }) end: string;
  @IsIn(['AVAILABLE', 'UNAVAILABLE']) kind: 'AVAILABLE' | 'UNAVAILABLE';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(120) note?: string;
}

export class WeeklySlotDto extends AvailabilityRangeDto {
  /** 1 = Pazartesi … 7 = Pazar */
  @IsInt() @Min(1) @Max(7) weekday: number;
}

export class ReplaceWeeklyAvailabilityDto {
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => WeeklySlotDto) slots: WeeklySlotDto[];
}

export class DateSlotDto extends AvailabilityRangeDto {
  @Matches(DAY, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) date: string;
}

export class BranchAvailabilityQueryDto {
  @IsUUID() branchId: string;
  @Matches(DAY) from: string;
  @Matches(DAY) to: string;
}

// ---- Açık vardiyalar (25. aşama) ----

export class CreateOpenShiftDto {
  @IsUUID() branchId: string;
  @IsISO8601() startsAt: string;
  @IsISO8601() endsAt: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
}

export class OpenShiftQueryDto {
  @IsOptional() @IsIn(['OPEN', 'DONE']) state?: 'OPEN' | 'DONE';
  @IsOptional() @IsUUID() branchId?: string;
}

export class ApplyOpenShiftDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
}

export class SelectOpenShiftDto {
  @IsUUID() applicationId: string;
  /** Seçilen kişi o saatlerde uygun olmadığını bildirmişse yine de seç. */
  @IsOptional() @IsBoolean() allowUnavailable?: boolean;
}

// ---- Mola (29. aşama) ----

export class StartBreakDto {
  @IsOptional() @IsUUID() breakTypeId?: string;
}

export class BreakQueryDto {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
}

export class CreateBreakDto {
  @IsISO8601() startedAt: string;
  @IsISO8601() endedAt: string;
  @IsOptional() @IsUUID() breakTypeId?: string;
}

export class UpdateBreakDto {
  @IsOptional() @IsISO8601() startedAt?: string;
  /** `null`: mola sürüyor (yalnızca açık girişte). */
  @IsOptional() @IsISO8601() endedAt?: string | null;
}

export class BreakTypeQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
}

export class CreateBreakTypeDto {
  @IsUUID() businessId: string;
  @Transform(trim) @IsString() @Length(1, 40) name: string;
  @IsBoolean() paid: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(600) maxMinutes?: number | null;
}

export class UpdateBreakTypeDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsBoolean() paid?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(600) maxMinutes?: number | null;
}

// ---- Vardiya şablonları (32. aşama) ----

export class ShiftTemplateSlotDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(7) weekday: number;
  @IsString() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Başlangıç SS:DD biçiminde olmalı.' }) start: string;
  @IsString() @Matches(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, { message: 'Bitiş SS:DD biçiminde olmalı.' }) end: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) headcount?: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40) label?: string | null;
  @IsOptional() @IsUUID() membershipId?: string | null;
}

export class ShiftTemplateQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class CreateShiftTemplateDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(1, 60) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ShiftTemplateSlotDto) slots: ShiftTemplateSlotDto[];
}

export class UpdateShiftTemplateDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ShiftTemplateSlotDto) slots?: ShiftTemplateSlotDto[];
}

export class ShiftTemplateFromWeekDto {
  @IsUUID() branchId: string;
  @Transform(trim) @IsString() @Length(1, 60) name: string;
  @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) weekStart: string;
}

export class ApplyShiftTemplateDto {
  /** Haftanın Pazartesisi, şubenin yerel günü. */
  @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) weekStart: string;
  /** ADD: mevcut planın üzerine ekle. REPLACE: korunmayan vardiyaları silip yeniden kur. */
  @IsIn(['ADD', 'REPLACE']) mode: 'ADD' | 'REPLACE';
  /** REPLACE'te silinmeyecek ek vardiyalar. */
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) keepShiftIds?: string[];
  /** Kişi uygun olmadığını bildirmişse yine de yaz. */
  @IsOptional() @IsBoolean() allowUnavailable?: boolean;
}

/** Bir haftanın vardiyalarını başka bir haftaya kopyalama (şablon kaydetmeden). */
export class CopyShiftWeekDto extends ApplyShiftTemplateDto {
  @IsUUID() branchId: string;
  /** Kopyalanacak haftanın Pazartesisi. */
  @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) fromWeek: string;
}

/** Vardiya planının haftalık özeti (izinler, haftalık saat, maliyet, beklenen ciro). */
export class ShiftWeekSummaryQueryDto {
  @IsUUID() branchId: string;
  @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) weekStart: string;
}
