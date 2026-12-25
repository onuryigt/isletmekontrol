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
  Min,
  ValidateIf,
} from 'class-validator';

import { BRANCH_STATUSES, DOCUMENT_KIND_KEYS } from './network.logic';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };

export class RegionDto {
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(20) code?: string | null;
  /** Doluysa bu kayıt o bölgenin alanıdır. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() parentId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() managerMembershipId?: string | null;
}

export class FormatDto {
  @Transform(trim) @IsString() @Length(1, 60) name!: string;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(300) description?: string | null;
}

export class ProfileDto {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() regionId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() formatId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, DAY_MSG) openedOn?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(1) @Max(100000) areaM2?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(0) @Max(10000) seats?: number | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() managerMembershipId?: string | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(1000) note?: string | null;
}

export class StatusDto {
  @IsIn(BRANCH_STATUSES) status!: (typeof BRANCH_STATUSES)[number];
  /** Geçerlilik günü; verilmezse bugün. Gelecek gün de olabilir (planlı kapanış). */
  @IsOptional() @Matches(DAY, DAY_MSG) effectiveOn?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) reason?: string;
}

export class OpeningProjectDto {
  @IsUUID() branchId!: string;
  @Transform(trim) @IsString() @Length(2, 120) name!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, DAY_MSG) targetOn?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() ownerMembershipId?: string | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(1000) note?: string | null;
  /** Boş projeyi hazır aşama listesiyle başlat (varsayılan: evet). */
  @IsOptional() @IsBoolean() useTemplate?: boolean;
}

export class UpdateOpeningProjectDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, DAY_MSG) targetOn?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() ownerMembershipId?: string | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(1000) note?: string | null;
  @IsOptional() @IsIn(['ACTIVE', 'DONE', 'CANCELLED']) status?: 'ACTIVE' | 'DONE' | 'CANCELLED';
}

export class OpeningStepDto {
  @Transform(trim) @IsString() @Length(1, 60) phase!: string;
  @Transform(trim) @IsString() @Length(1, 160) title!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() assigneeMembershipId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, DAY_MSG) dueOn?: string | null;
}

export class UpdateOpeningStepDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) phase?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 160) title?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() assigneeMembershipId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, DAY_MSG) dueOn?: string | null;
  @IsOptional() @IsBoolean() done?: boolean;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class BranchDocumentDto {
  @IsUUID() branchId!: string;
  @IsIn(DOCUMENT_KIND_KEYS) kind!: string;
  @Transform(trim) @IsString() @Length(1, 160) title!: string;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(80) number?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, DAY_MSG) issuedOn?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, DAY_MSG) expiresOn?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(365) warnDays?: number;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class UpdateBranchDocumentDto {
  @IsOptional() @IsIn(DOCUMENT_KIND_KEYS) kind?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 160) title?: string;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(80) number?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, DAY_MSG) issuedOn?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, DAY_MSG) expiresOn?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(365) warnDays?: number;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) note?: string | null;
}

export class DocumentQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['EXPIRED', 'EXPIRING', 'VALID', 'NO_EXPIRY']) status?: string;
}

/** Hedef şubeler: açık liste, bölge (alanları dahil) ya da format; birlikte verilirse kesişim değil birleşim. */
export class TargetDto {
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) branchIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID(undefined, { each: true }) regionIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID(undefined, { each: true }) formatIds?: string[];
  /** Hedefe kapalı, kapanmış ve planlanan şubeler de girsin mi (varsayılan: hayır). */
  @IsOptional() @IsBoolean() includeInactive?: boolean;
}

export class LaunchDto extends TargetDto {
  @Transform(trim) @IsString() @Length(2, 120) name!: string;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() itemId?: string | null;
  @Matches(DAY, DAY_MSG) launchOn!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(120, { each: true }) checklist?: string[];
  /** Lansman günü gelince ürünü hedef şubelerde kasada kendiliğinden satışa aç (varsayılan açık). */
  @IsOptional() @IsBoolean() autoLive?: boolean;
}

export class UpdateLaunchDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() itemId?: string | null;
  @IsOptional() @Matches(DAY, DAY_MSG) launchOn?: string;
  @IsOptional() @IsIn(['PLANNED', 'LIVE', 'CANCELLED']) status?: 'PLANNED' | 'LIVE' | 'CANCELLED';
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(120, { each: true }) checklist?: string[];
  @IsOptional() @IsBoolean() autoLive?: boolean;
}

export class LaunchCheckDto {
  @IsString() @Length(1, 120) item!: string;
  @IsBoolean() done!: boolean;
}

export class DispatchDto extends TargetDto {
  @Transform(trim) @IsString() @Length(2, 160) title!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(200, { each: true }) checklist?: string[];
  @IsOptional() @IsISO8601() dueAt?: string;
  @IsOptional() @IsBoolean() urgent?: boolean;
  @IsOptional() @IsBoolean() photoRequired?: boolean;
  /** Şube bitirince görev kapanmaz, merkez onayı bekler. */
  @IsOptional() @IsBoolean() approvalRequired?: boolean;
}

export class RangeQueryDto {
  @Matches(DAY, DAY_MSG) from!: string;
  @Matches(DAY, DAY_MSG) to!: string;
}

export class BranchIdsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) branchIds!: string[];
}
