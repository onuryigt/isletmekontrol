import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { MAX_QUESTIONS_PER_FORM } from './inspection';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const ANSWER_TYPES = ['YES_NO', 'SCALE', 'NUMBER', 'TEXT'] as const;
const PHOTO_RULES = ['NONE', 'ALWAYS', 'ON_FAIL'] as const;
const STATUSES = ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'OVERDUE', 'OPEN'] as const;

export class ArchivedQueryDto {
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

// --- Bölümler ---

export class SaveSectionDto {
  @IsString() @Length(1, 60) name!: string;
}

export class ReorderDto {
  @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) ids!: string[];
}

// --- Sorular ---

export class QuestionQueryDto extends ArchivedQueryDto {
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @IsString() @MaxLength(80) q?: string;
}

export class SaveQuestionDto {
  @IsString() @Length(3, 300) text!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(500) guidance?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() sectionId?: string | null;
  @IsOptional() @IsIn(ANSWER_TYPES) answerType?: (typeof ANSWER_TYPES)[number];
  @IsOptional() @IsInt() @Min(1) @Max(100) weight?: number;
  @IsOptional() @IsBoolean() critical?: boolean;
  @IsOptional() @IsIn(PHOTO_RULES) photoRule?: (typeof PHOTO_RULES)[number];
  @IsOptional() @IsBoolean() noteOnFail?: boolean;
  @IsOptional() @IsBoolean() allowNa?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100000) @Max(100000) numberMin?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100000) @Max(100000) numberMax?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(12) numberUnit?: string | null;
}

export class BulkQuestionsDto {
  /** Her satır bir soru. */
  @IsString() @Length(1, 30000) text!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() sectionId?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(100) weight?: number;
}

// --- Formlar ---

export class SaveFormDto {
  @IsString() @Length(2, 80) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(500) description?: string | null;
  @IsArray() @ArrayMinSize(1, { message: 'Forma en az bir soru ekleyin.' }) @ArrayMaxSize(MAX_QUESTIONS_PER_FORM) @IsUUID('all', { each: true }) questionIds!: string[];
  @IsOptional() @IsInt() @Min(1) @Max(100) passPct?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) businessIds?: string[];
  @IsOptional() @IsBoolean() autoTasks?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(60) taskDueDays?: number;
  /** u-personel: personelin vardiya başında doldurduğu günlük evet/hayır anketi (yalnız evet/hayır soruları). */
  @IsOptional() @IsBoolean() dailySurvey?: boolean;
}

// --- Zamanlama ---

export class ScheduleQueryDto extends ArchivedQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class SaveScheduleDto {
  @IsUUID() formId!: string;
  @IsUUID() branchId!: string;
  @IsIn(['WEEKLY', 'MONTHLY']) frequency!: 'WEEKLY' | 'MONTHLY';
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) weekdays?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(31) @IsInt({ each: true }) monthDays?: number[];
  @IsOptional() @Matches(TIME_RE, { message: 'Saat SS:DD biçiminde olmalı.' }) dueTime?: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() auditorId?: string | null;
}

// --- Denetimler ---

export class InspectionListQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() formId?: string;
  @IsOptional() @IsUUID() auditorId?: string;
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
  @IsOptional() @IsIn(['passed', 'failed', 'critical']) result?: 'passed' | 'failed' | 'critical';
  /** İtirazı olan denetimler: karar bekleyenler ya da itiraz edilmiş bütün denetimler. */
  @IsOptional() @IsIn(['PENDING', 'ANY']) appeal?: 'PENDING' | 'ANY';
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class CreateInspectionDto {
  @IsUUID() branchId!: string;
  @IsUUID() formId!: string;
  /** Verilmezse bugün (şubenin günü). */
  @IsOptional() @Matches(DAY_RE, DAY_MSG) plannedDay?: string;
  @IsOptional() @Matches(TIME_RE, { message: 'Saat SS:DD biçiminde olmalı.' }) dueTime?: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() auditorId?: string | null;
  /** true: denetim hemen başlar (açan kişi denetçi olur). */
  @IsOptional() @IsBoolean() start?: boolean;
}

export class UpdateInspectionDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) plannedDay?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(TIME_RE, { message: 'Saat SS:DD biçiminde olmalı.' }) dueTime?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() auditorId?: string | null;
}

export class AnswerDto {
  /** "Uygulanmaz". */
  @IsOptional() @IsBoolean() na?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsBoolean() yes?: boolean | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(5) scale?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100000) @Max(100000) number?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(1000) textValue?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(1000) note?: string | null;
  /** Yanıtı temizler (yanıtlanmamış yapar). */
  @IsOptional() @IsBoolean() clear?: boolean;
}

export class CompleteInspectionDto {
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(2000) summary?: string | null;
}

const trimText = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class AppealItemDto {
  @IsUUID() answerId!: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trimText) @IsString() @MaxLength(1000) note?: string | null;
}

export class CreateAppealDto {
  @Transform(trimText) @IsString() @Length(3, 2000) reason!: string;
  /** İtiraz edilen maddeler; verilmezse itiraz denetimin bütününedir. */
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_QUESTIONS_PER_FORM) @ValidateNested({ each: true }) @Type(() => AppealItemDto) items?: AppealItemDto[];
}

/** Şubenin maddeye notu; boş ya da null notu kaldırır. */
export class ResponseNoteDto {
  @ValidateIf(nullable) @Transform(trimText) @IsString() @MaxLength(1000) note!: string | null;
  /** Ekranın gördüğü notun `updatedAt` değeri (not yoksa null); değiştiyse 409. */
  @IsOptional() @ValidateIf(nullable) @IsISO8601() expected?: string | null;
}

/** İmza çizgileri `[[x, y, x, y, …], …]` (x 0-600, y 0-200); verilmezse kişi adıyla onaylar. */
export class SignInspectionDto {
  @IsOptional() @IsArray() @ArrayMaxSize(80) strokes?: unknown[];
}

/** Kararla düzeltilen yanıt: sorunun türündeki değer ya da `na: true`. */
export class AppealAnswerDto {
  @IsUUID() answerId!: string;
  @IsOptional() @IsBoolean() na?: boolean;
  @IsOptional() @IsBoolean() yes?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(5) scale?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100000) @Max(100000) number?: number;
  @IsOptional() @IsString() @MaxLength(1000) textValue?: string;
}

export class DecideAppealDto {
  @IsBoolean() accept!: boolean;
  @Transform(trimText) @IsString() @Length(3, 2000) note!: string;
  /** Kabulde en az bir düzeltme; rette gönderilmez. */
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_QUESTIONS_PER_FORM) @ValidateNested({ each: true }) @Type(() => AppealAnswerDto) answers?: AppealAnswerDto[];
}

export class ReasonDto {
  @IsString() @Length(3, 300) reason!: string;
}

export class CorrectiveTaskDto {
  @IsOptional() @IsString() @Length(3, 160) title?: string;
  /** Verilirse kişiye, verilmezse şubede herkese (ekip görevi). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() assigneeId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsISO8601() dueAt?: string | null;
  @IsOptional() @IsBoolean() urgent?: boolean;
  @IsOptional() @IsBoolean() photoRequired?: boolean;
}

// --- Rapor ---

export class RepeatQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() formId?: string;
}

export class ReportQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() formId?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsIn(['branches', 'questions', 'trend', 'sections']) table?: 'branches' | 'questions' | 'trend' | 'sections';
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}
