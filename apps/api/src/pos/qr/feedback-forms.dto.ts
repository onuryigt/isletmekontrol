import { Type } from 'class-transformer';
import { Allow, ArrayMaxSize, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';

export const QUESTION_KINDS = ['STARS', 'YES_NO', 'CHOICE', 'TEXT'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export class FormOptionDto {
  @IsOptional() @IsString() @MaxLength(40) id?: string;
  @IsString() @MaxLength(80) label!: string;
  @IsOptional() @IsObject() i18n?: Record<string, string>;
}

export class FormQuestionDto {
  @IsOptional() @IsUUID() id?: string;
  @IsIn(QUESTION_KINDS) kind!: QuestionKind;
  @IsString() @MaxLength(200) label!: string;
  @IsOptional() @IsObject() i18n?: Record<string, string>;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => FormOptionDto) options?: FormOptionDto[];
  @IsOptional() @IsBoolean() required?: boolean;
}

export class FeedbackFormDto {
  @IsString() @MaxLength(80) name!: string;
  @IsOptional() @IsString() @MaxLength(500) welcome?: string;
  /** { name: { en: '...' }, welcome: { en: '...' } } */
  @IsOptional() @IsObject() i18n?: { name?: Record<string, string>; welcome?: Record<string, string> };
  @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => FormQuestionDto) questions!: FormQuestionDto[];
}

export class FormActiveDto {
  @IsBoolean() active!: boolean;
}

/** Misafirin tek bir soruya yanıtı. Değerin türü sunucuda soruya göre denetlenir. */
export class FormAnswerDto {
  @IsUUID() questionId!: string;
  @Allow() value?: unknown;
}
