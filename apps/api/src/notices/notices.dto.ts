import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';

export const MAX_ANNOUNCEMENT_TITLE = 120;
export const MAX_ANNOUNCEMENT_BODY = 2000;
export const MAX_ANNOUNCEMENT_MEMBERS = 500;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const AUDIENCES = ['ALL', 'MEMBERS', 'ON_SHIFT', 'CLOCKED_IN'] as const;

/** Otomatik hatırlatma ayarları: verilmeyen alan değişmez. */
export class UpdateReminderPolicyDto {
  @IsOptional() @IsBoolean() shiftEveningEnabled?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(1439) shiftEveningMinute?: number;
  @IsOptional() @IsBoolean() shiftBeforeEnabled?: boolean;
  @IsOptional() @IsInt() @Min(5) @Max(720) shiftBeforeMinutes?: number;
  @IsOptional() @IsBoolean() remindUnconfirmed?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(120) lateToleranceMinutes?: number;
  @IsOptional() @IsBoolean() notStartedEnabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(240) notStartedMinutes?: number;
  /** Gönderilmezse `notStartedEnabled` izlenir. */
  @IsOptional() @IsBoolean() noShowEnabled?: boolean;
  @IsOptional() @IsBoolean() lateArrivalEnabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(240) lateArrivalMinutes?: number;
  @IsOptional() @IsBoolean() clockOutEnabled?: boolean;
  @IsOptional() @IsInt() @Min(5) @Max(720) clockOutMinutes?: number;
  @IsOptional() @IsInt() @Min(5) @Max(1440) clockOutEscalateMinutes?: number;
  @IsOptional() @IsBoolean() taskDueEnabled?: boolean;
  @IsOptional() @IsInt() @Min(5) @Max(1440) taskDueMinutes?: number;
  @IsOptional() @IsBoolean() taskOverdueEnabled?: boolean;
  @IsOptional() @IsBoolean() taskDigestEnabled?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(1439) taskDigestMinute?: number;
}

export class LateListQueryDto {
  @IsOptional() @Matches(DAY_RE, { message: 'Gün YYYY-AA-GG biçiminde olmalı.' }) day?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class NoticeLogQueryDto {
  @IsOptional() @Matches(DAY_RE, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) from?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) to?: string;
  @IsOptional() @IsString() @MaxLength(40) kind?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) limit?: number;
}

export class AnnouncementAudienceDto {
  @IsIn(AUDIENCES, { message: 'Hedef kitle geçersiz.' }) audience!: (typeof AUDIENCES)[number];
  /** Hedef şubeler; boş: kapsadığınız bütün şubeler. */
  @IsOptional() @IsArray() @ArrayMaxSize(300) @IsUUID('all', { each: true }) branchIds?: string[];
  /** Yalnızca "seçili kişiler" hedefinde. */
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_ANNOUNCEMENT_MEMBERS) @IsUUID('all', { each: true }) memberIds?: string[];
}

export class CreateAnnouncementDto extends AnnouncementAudienceDto {
  @IsString() @Length(1, MAX_ANNOUNCEMENT_TITLE) title!: string;
  @IsString() @Length(1, MAX_ANNOUNCEMENT_BODY) body!: string;
  /** Şablondan başlandıysa: şablonun kullanım sayısı artar, görseli kopyalanır (`templateImage` false değilse). */
  @IsOptional() @IsUUID() templateId?: string;
  @IsOptional() @IsBoolean() templateImage?: boolean;
}

export class UpdateAnnouncementDto {
  @IsOptional() @IsString() @Length(1, MAX_ANNOUNCEMENT_TITLE) title?: string;
  @IsOptional() @IsString() @Length(1, MAX_ANNOUNCEMENT_BODY) body?: string;
  @IsOptional() @IsIn(AUDIENCES, { message: 'Hedef kitle geçersiz.' }) audience?: (typeof AUDIENCES)[number];
  @IsOptional() @IsArray() @ArrayMaxSize(300) @IsUUID('all', { each: true }) branchIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_ANNOUNCEMENT_MEMBERS) @IsUUID('all', { each: true }) memberIds?: string[];
}

export class SendAnnouncementDto {
  /** Verilirse ve gelecekteyse duyuru o an gönderilir (en çok 60 gün ileri). */
  @IsOptional() @IsISO8601({}, { message: 'Gönderim zamanı geçersiz.' }) sendAt?: string;
}

export class AnnouncementListQueryDto {
  @IsOptional() @IsIn(['SENT', 'SCHEDULED', 'DRAFT', 'ARCHIVED']) status?: 'SENT' | 'SCHEDULED' | 'DRAFT' | 'ARCHIVED';
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) from?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) to?: string;
}

export class SaveTemplateFromAnnouncementDto {
  @IsString() @Length(1, 80) name!: string;
}

export class AnnouncementTemplateDto {
  @IsString() @Length(1, 80) name!: string;
  @IsString() @Length(1, MAX_ANNOUNCEMENT_TITLE) title!: string;
  @IsString() @Length(1, MAX_ANNOUNCEMENT_BODY) body!: string;
  @IsOptional() @IsIn(AUDIENCES, { message: 'Hedef kitle geçersiz.' }) audience?: (typeof AUDIENCES)[number];
}

export class TemplateListQueryDto {
  @IsOptional() @IsIn(['true', 'false']) archived?: 'true' | 'false';
}
