/** Taslak vardiya uçlarının girdileri. */
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ShiftDraftRangeDto {
  @IsUUID() branchId: string;
  @IsISO8601() from: string;
  @IsISO8601() to: string;
}

/** Onay ve onay önizlemesi. `draftIds`: yalnız kişinin gözden geçirdiği taslaklar; sonradan eklenen taslak onaya karışmaz. */
export class ApproveShiftDraftsDto extends ShiftDraftRangeDto {
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID(undefined, { each: true }) draftIds?: string[];
  /** Önizlemenin `stamp`i: taslaklar o günden beri değiştiyse onay yapılmaz (409 `DRAFTS_CHANGED`). */
  @IsOptional() @IsString() @MaxLength(64) stamp?: string;
}

/** Liste: `withIssues=true` ise her taslağın güncel uyarı ve engelleri de döner. */
export class ListShiftDraftsDto extends ShiftDraftRangeDto {
  @IsOptional() @IsIn(['true', 'false']) withIssues?: string;
}

export class CreateShiftDraftDto {
  @IsUUID() branchId: string;
  /** null: kişisi atanmamış taslak (onayda açık vardiya olarak yayınlanır). */
  @ValidateIf((_, v) => v !== null) @IsUUID() membershipId: string | null;
  @IsISO8601() startsAt: string;
  @IsISO8601() endsAt: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
  @IsOptional() @IsUUID() stationId?: string | null;
}

export class UpdateShiftDraftDto {
  /** null: kişiyi kaldırır (atanmamış taslak). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() membershipId?: string | null;
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
  @IsOptional() @IsUUID() stationId?: string | null;
}

/** Bir haftanın onaylı vardiyalarını başka bir haftaya taslak olarak kopyalar. */
export class CopyWeekToDraftDto {
  @IsUUID() branchId: string;
  /** Kaynak haftanın Pazartesisi (şubenin yerel günü). */
  @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) fromWeek: string;
  /** Hedef haftanın Pazartesisi. */
  @Matches(DAY, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) weekStart: string;
}
