/** 56. aşama DTO'ları: kişi/rol planlama sınırları ve vardiya önerisi. */
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class PlanningLimitDto {
  @IsOptional() @IsIn(['FULL_TIME', 'PART_TIME', 'ON_CALL']) workMode?: 'FULL_TIME' | 'PART_TIME' | 'ON_CALL' | null;
  @IsOptional() @IsInt() @Min(0) @Max(6000) weeklyTargetMinutes?: number | null;
  @IsOptional() @IsInt() @Min(60) @Max(6000) weeklyMaxMinutes?: number | null;
  @IsOptional() @IsInt() @Min(60) @Max(1440) dailyMaxMinutes?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(24) minRestHours?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(13) maxConsecutiveDays?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) workDays?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) stationIds?: string[];
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

export class SuggestQueryDto {
  @IsUUID() branchId!: string;
  @Matches(DAY, { message: 'Hafta başlangıcı YYYY-AA-GG olmalı.' }) weekStart!: string;
}

export class SuggestPreviewDto extends SuggestQueryDto {
  /** Haftalık hedefleri de doldur (varsayılan açık). */
  @IsOptional() @IsBoolean() fillTargets?: boolean;
}

export class SuggestApplyItemDto {
  @IsUUID() membershipId!: string;
  @IsISO8601() startsAt!: string;
  @IsISO8601() endsAt!: string;
  @IsOptional() @IsUUID() stationId?: string | null;
  @IsOptional() @IsString() @MaxLength(120) label?: string | null;
}

export class SuggestApplyDto extends SuggestQueryDto {
  @IsArray() @ArrayMaxSize(400) @ValidateNested({ each: true }) @Type(() => SuggestApplyItemDto) items!: SuggestApplyItemDto[];
  /** Kişilere "yeni vardiya" bildirimi gitsin mi (varsayılan hayır: taslak gibi sessiz yazılır). */
  @IsOptional() @IsBoolean() notify?: boolean;
  /** draft: seçilenler taslağa yazılır (yayınlanmaz, bildirim gitmez); publish (varsayılan): vardiya olarak yazılır. */
  @IsOptional() @IsIn(['draft', 'publish']) target?: 'draft' | 'publish';
}
