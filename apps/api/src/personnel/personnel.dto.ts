import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DepartureReason, MemberRecordKind } from '@prisma/client';

import { ProfileInputDto } from './profile-fields';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = 'Tarih YYYY-AA-GG biçiminde olmalı.';
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  return t === '' ? null : t;
};

export const PEOPLE_STATES = ['ACTIVE', 'PASSIVE', 'DEPARTED', 'ALL'] as const;
export type PeopleState = (typeof PEOPLE_STATES)[number];

export class PeopleQueryDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(PEOPLE_STATES) state?: PeopleState;
}

export class StartersQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

/** İstemcinin gördüğü kişinin `version` değeri; kişi o günden beri değiştiyse 409 MEMBER_CHANGED. */
class ExpectedVersionDto {
  @IsOptional() @IsString() @Length(1, 100) expectedVersion?: string;
}

export class EmploymentDto extends ExpectedVersionDto {
  @IsOptional() @Transform(trimOrNull) @Matches(DAY, { message: DAY_MESSAGE }) hiredOn?: string | null;
  @IsOptional() @IsBoolean() shiftEnabled?: boolean;
}

export const DEPARTURE_REASONS = Object.values(DepartureReason);

export class DepartureDto extends ExpectedVersionDto {
  @Matches(DAY, { message: DAY_MESSAGE }) leftOn: string;
  @IsIn(DEPARTURE_REASONS, { message: 'Ayrılış nedeni geçersiz.' }) reason: DepartureReason;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(500) note?: string | null;
  /** Kişinin bundan sonraki vardiyaları silinsin mi (varsayılan evet). */
  @IsOptional() @IsBoolean() removeFutureShifts?: boolean;
}

export class RehireDto extends ExpectedVersionDto {
  /** Yeni işe giriş tarihi; verilmezse eski tarih kalır. */
  @IsOptional() @Transform(trimOrNull) @Matches(DAY, { message: DAY_MESSAGE }) hiredOn?: string | null;
}

export class ProfileQueryDto {
  @IsOptional() @IsIn(['true', 'false']) reveal?: string;
}

export class UpdateProfileDto extends ProfileInputDto {}

export const RECORD_KINDS = Object.values(MemberRecordKind);

export class CreateRecordDto {
  @IsIn(RECORD_KINDS, { message: 'Kayıt türü geçersiz.' }) kind: MemberRecordKind;
  @Matches(DAY, { message: DAY_MESSAGE }) occurredOn: string;
  @Transform(trim) @IsString() @Length(2, 160) title: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(4000) body?: string | null;
  @IsOptional() @IsBoolean() visibleToMember?: boolean;
}

export class UpdateRecordDto {
  @IsOptional() @IsIn(RECORD_KINDS, { message: 'Kayıt türü geçersiz.' }) kind?: MemberRecordKind;
  @IsOptional() @Matches(DAY, { message: DAY_MESSAGE }) occurredOn?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 160) title?: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(4000) body?: string | null;
  @IsOptional() @IsBoolean() visibleToMember?: boolean;
}

export class RecordQueryDto {
  @IsOptional() @IsIn(RECORD_KINDS) kind?: MemberRecordKind;
}

export class CreateDocumentTypeDto {
  @Transform(trim) @IsString() @Length(2, 80) name: string;
  @IsOptional() @IsBoolean() hasExpiry?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(365) warnDays?: number;
  @IsOptional() @IsBoolean() required?: boolean;
}

export class UpdateDocumentTypeDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 80) name?: string;
  @IsOptional() @IsBoolean() hasExpiry?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(365) warnDays?: number;
  @IsOptional() @IsBoolean() required?: boolean;
}

export class DocumentTypeQueryDto {
  @IsOptional() @IsIn(['true', 'false']) includeArchived?: string;
}

export class CreateDocumentDto {
  @IsUUID() typeId: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(60) number?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(DAY, { message: DAY_MESSAGE }) issuedOn?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(DAY, { message: DAY_MESSAGE }) expiresOn?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(500) note?: string | null;
}

export class UpdateDocumentDto {
  @IsOptional() @IsUUID() typeId?: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(60) number?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(DAY, { message: DAY_MESSAGE }) issuedOn?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(DAY, { message: DAY_MESSAGE }) expiresOn?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(500) note?: string | null;
}

export const TRACKING_STATUSES = ['ATTENTION', 'EXPIRED', 'EXPIRING', 'MISSING', 'VALID', 'ALL'] as const;
export type TrackingStatus = (typeof TRACKING_STATUSES)[number];

export class DocumentTrackingQueryDto {
  @IsOptional() @IsIn(TRACKING_STATUSES) status?: TrackingStatus;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() typeId?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) q?: string;
}

export class DocumentShiftGapsQueryDto {
  @IsUUID() branchId: string;
  @Matches(DAY, { message: DAY_MESSAGE }) weekStart: string;
}

export class SubmitChangeDto extends ProfileInputDto {
  /** Yöneticiye not (ör. "Yeni adresim"). */
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(300) note?: string | null;
}

export class ChangeQueryDto {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL']) status?: string;
  @IsOptional() @IsUUID() membershipId?: string;
}

export class ApproveChangeDto {
  /** Yalnızca bu alanlar karta işlenir; verilmezse gönderilenlerin tümü. */
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) fields?: string[];
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(300) note?: string | null;
}

export class RejectChangeDto {
  @Transform(trim) @IsString() @Length(2, 300, { message: 'Reddetme nedenini yazın (en az 2 karakter).' }) note: string;
}

export class TransferOwnershipDto {
  /** Sahipliği alacak kişi (bu hesapta etkin bir üye). */
  @IsUUID() membershipId: string;
  /** Devreden sahibin parolası (yeniden doğrulama). */
  @IsString() @MinLength(1) @MaxLength(200) password: string;
  /** Devreden kişinin bundan sonraki rolü. */
  @IsUUID() newRoleId: string;
}
