import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDefined, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';

import { CreateTaskDto } from '../workforce/dto';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class SurveyAnswerDto {
  @IsUUID() questionId!: string;
  @IsBoolean() yes!: boolean;
  /** Yanıtın gerekçesi (isteğe bağlı). Boş metin yazılmamış sayılır. */
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @MaxLength(500) reason?: string | null;
}

export class SubmitSurveyDto {
  @IsUUID() formId!: string;
  @IsUUID() branchId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => SurveyAnswerDto) answers!: SurveyAnswerDto[];
}

export class SurveySummaryQueryDto {
  @IsUUID() formId!: string;
  @Matches(DAY) from!: string;
  @Matches(DAY) to!: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class SurveyIssuesQueryDto {
  /** Verilmezse bütün günlük anketler. */
  @IsOptional() @IsUUID() formId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

/** Şube, görevin şubesidir. */
export class SurveyTaskDto {
  @IsUUID() formId!: string;
  @IsUUID() questionId!: string;
  @IsDefined() @ValidateNested() @Type(() => CreateTaskDto) task!: CreateTaskDto;
}
