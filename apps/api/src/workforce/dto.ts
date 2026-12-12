import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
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
}

export class UpdateShiftDto {
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
}

// ---- Giriş-çıkış ----

export class PositionDto {
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000) accuracyM?: number;
}

export class ClockInDto extends PositionDto {
  @IsOptional() @IsUUID() branchId?: string;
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
}

export class UpdateAttendanceDto {
  @IsOptional() @IsISO8601() clockInAt?: string;
  @IsOptional() @IsISO8601() clockOutAt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
}

// ---- Görev ----

export class ChecklistItemDto {
  @Transform(trim) @IsString() @Length(1, 200) text: string;
  @IsBoolean() done: boolean;
}

export class TaskQueryDto {
  @IsOptional() @IsIn(['OPEN', 'DONE']) status?: 'OPEN' | 'DONE';
  @IsOptional() @IsUUID() branchId?: string;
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
}

export class UpdateTaskDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 160) title?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string | null;
  /** null: atamayı kaldırır (şubedeki herkese açık). */
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsISO8601() dueAt?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ChecklistItemDto)
  checklist?: ChecklistItemDto[];
}

export class TaskDoneDto {
  @IsBoolean() done: boolean;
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
