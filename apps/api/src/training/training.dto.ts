import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

import { COURSE_STATUSES, LESSON_KINDS, MAX_QUESTIONS } from './training';

const AUDIENCE_MAX = 300;

export class TrainingAudienceDto {
  /** Hesaptaki herkes (hesap sahipleri hariç). */
  @IsOptional() @IsBoolean() all?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(AUDIENCE_MAX) @IsUUID('all', { each: true }) businessIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(AUDIENCE_MAX) @IsUUID('all', { each: true }) branchIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(AUDIENCE_MAX) @IsUUID('all', { each: true }) roleIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(AUDIENCE_MAX) @IsUUID('all', { each: true }) membershipIds?: string[];
}

export class CourseBaseDto {
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsString() @MaxLength(60) category?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(100) passScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(20) maxAttempts?: number;
  @IsOptional() @IsInt() @Min(1) @Max(365) dueDays?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(3650) certificateValidDays?: number | null;
  @IsOptional() @ValidateNested() @Type(() => TrainingAudienceDto) audience?: TrainingAudienceDto;
}

export class CreateCourseDto extends CourseBaseDto {
  @IsString() @Length(3, 160) title!: string;
}

export class UpdateCourseDto extends CourseBaseDto {
  @IsOptional() @IsString() @Length(3, 160) title?: string;
}

export class CourseListQueryDto {
  @IsOptional() @IsIn(COURSE_STATUSES) status?: (typeof COURSE_STATUSES)[number];
}

export class LessonDto {
  @IsString() @Length(1, 160) title!: string;
  @IsIn(LESSON_KINDS) kind!: (typeof LESSON_KINDS)[number];
  @IsOptional() @IsString() @MaxLength(50_000) body?: string;
  @IsOptional() @IsString() @MaxLength(1000) url?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(600) minutes?: number;
}

export class LessonOrderDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids!: string[];
}

export class QuestionDto {
  @IsString() @Length(3, 500) text!: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(6) @IsString({ each: true }) @Length(1, 200, { each: true }) options!: string[];
  @IsInt() @Min(0) @Max(5) correctIndex!: number;
  @IsOptional() @IsString() @MaxLength(500) explanation?: string | null;
}

export class QuestionsDto {
  @IsArray() @ArrayMaxSize(MAX_QUESTIONS) @ValidateNested({ each: true }) @Type(() => QuestionDto) questions!: QuestionDto[];
}

export class QuizAnswerDto {
  /** Soruların sırasıyla seçilen şık (0'dan); boş bırakılan soru için null. */
  @IsArray() @ArrayMaxSize(MAX_QUESTIONS) answers!: (number | null)[];
}

export class TrainingReportQueryDto {
  @IsOptional() @IsUUID() courseId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['json', 'csv', 'pdf']) format?: 'json' | 'csv' | 'pdf';
}

export class CertificateVerifyQueryDto {
  @IsString() @Matches(/^EGT-\d{4}-[A-Z0-9]{8}$/i, { message: 'Sertifika numarası EGT-YYYY-XXXXXXXX biçiminde olmalı.' }) number!: string;
}
