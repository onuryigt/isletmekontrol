import { Type } from 'class-transformer';
import { Allow, ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsISO8601, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';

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

export class FeedbackSeenDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2000) @IsUUID(undefined, { each: true }) ids!: string[];
  /** Verilmezse görüldü; `false` işareti kaldırır. */
  @IsOptional() @IsBoolean() seen?: boolean;
  /** Listenin okunduğu an (yanıttaki `asOf`). Bundan sonra misafirin değiştirdiği görüş işaretlenmez. */
  // ISO 8601 haftalı ve tiresiz yazımı da kabul eder, `Date` okuyamaz; yalnız yanıttaki biçim alınır.
  @IsOptional() @IsISO8601({ strict: true }) @Matches(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/) asOf?: string;
}

/** Misafirin tek bir soruya yanıtı. Değerin türü sunucuda soruya göre denetlenir. */
export class FormAnswerDto {
  @IsUUID() questionId!: string;
  @Allow() value?: unknown;
}
