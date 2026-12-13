import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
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

import { MAX_AUDIENCE_ROWS, MAX_BODY, MAX_CHANGE_NOTE, MAX_LATE_JOINER_DAYS, MAX_NOTE, MAX_TITLE } from './ack';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Hazır tür kodu ya da hesabın kendi türünün kimliği. */
const TYPE_RE = /^(CONTRACT|POLICY|INSTRUCTION|NOTICE|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export class AckAudienceDto {
  /** Hesaptaki herkes (hesap sahipleri hariç). */
  @IsOptional() @IsBoolean() all?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_AUDIENCE_ROWS) @IsUUID('all', { each: true }) businessIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_AUDIENCE_ROWS) @IsUUID('all', { each: true }) branchIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_AUDIENCE_ROWS) @IsUUID('all', { each: true }) roleIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_AUDIENCE_ROWS) @IsUUID('all', { each: true }) membershipIds?: string[];
}

export class CreateAckDocumentDto {
  @IsString() @Length(3, MAX_TITLE) title!: string;
  /** Düz metin; paragraflar boş satırla ayrılır. */
  @IsOptional() @IsString() @MaxLength(MAX_BODY) body?: string;
  /** Hazır tür kodu ya da hesabın kendi türü; boş: türsüz. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(TYPE_RE, { message: 'Belge türü geçersiz.' }) type?: string | null;
  @IsOptional() @IsBoolean() requiresConfirmation?: boolean;
  /** Son onay günü. Boş: süre yok. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY_RE, { message: 'dueDate YYYY-AA-GG olmalı.' }) dueDate?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_LATE_JOINER_DAYS) lateJoinerDays?: number;
  @IsOptional() @IsBoolean() reconfirmOnNewVersion?: boolean;
  @IsOptional() @ValidateNested() @Type(() => AckAudienceDto) audience?: AckAudienceDto;
}

export class UpdateAckDocumentDto {
  @IsOptional() @IsString() @Length(3, MAX_TITLE) title?: string;
  @IsOptional() @IsString() @MaxLength(MAX_BODY) body?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(TYPE_RE, { message: 'Belge türü geçersiz.' }) type?: string | null;
  @IsOptional() @IsBoolean() requiresConfirmation?: boolean;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY_RE, { message: 'dueDate YYYY-AA-GG olmalı.' }) dueDate?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_LATE_JOINER_DAYS) lateJoinerDays?: number;
  @IsOptional() @IsBoolean() reconfirmOnNewVersion?: boolean;
  @IsOptional() @ValidateNested() @Type(() => AckAudienceDto) audience?: AckAudienceDto;
  /** Yeni sürümde neyin değiştiği (personele de gösterilir). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(MAX_CHANGE_NOTE) changeNote?: string | null;
}

export class PublishAckDocumentDto {
  /** Yeni sürümde: daha önce onaylayanlardan yeniden onay istensin mi? Verilmezse belgenin ayarı. */
  @IsOptional() @IsBoolean() requireReconfirm?: boolean;
}

export class AckDocumentListQueryDto {
  @IsOptional() @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED']) status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  @IsOptional() @Matches(TYPE_RE, { message: 'Belge türü geçersiz.' }) type?: string;
  @IsOptional() @IsString() @MaxLength(80) q?: string;
}

export class AckRecordsQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsIn(['CONFIRMED', 'PENDING', 'OVERDUE', 'REJECTED']) status?: 'CONFIRMED' | 'PENDING' | 'OVERDUE' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(80) q?: string;
}

export class CreateAckTypeDto {
  @IsString() @Length(2, 40) name!: string;
}

export class AnswerAckResponseDto {
  @IsString() @Length(2, MAX_NOTE) answer!: string;
}

export class OpenAckDocumentDto {
  @IsUUID() versionId!: string;
}

export class ConfirmAckDocumentDto {
  /** Kişinin ekranda okuduğu sürüm. Bu arada yeni sürüm yayınlandıysa onay alınmaz. */
  @IsUUID() versionId!: string;
  /** Hesap parolası yeniden girilir: onayı oturumu açık bırakılmış bir cihazdan başkası veremesin. */
  @IsString() @Length(1, 200) password!: string;
  /** Kişi belgeyi sonuna kadar okuduğunu ve onay cümlesini kabul ettiğini işaretledi. */
  @Equals(true, { message: 'Onay vermek için belgeyi sonuna kadar okuyup onay cümlesini işaretleyin.' }) accepted!: boolean;
}

export class RespondAckDocumentDto {
  @IsUUID() versionId!: string;
  @IsIn(['QUESTION', 'REJECTION']) kind!: 'QUESTION' | 'REJECTION';
  @IsString() @Length(3, MAX_NOTE) note!: string;
}
