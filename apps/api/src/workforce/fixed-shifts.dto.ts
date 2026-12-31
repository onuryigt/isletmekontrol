import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Sabit mesai satırının ortak alanları. Saatler şubenin yerel saatiyle "SS:DD"; bitiş 24:00 olabilir. */
class FixedShiftFieldsDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
  @IsOptional() @IsUUID() stationId?: string | null;
  /** false: yalnız görev açılır, vardiya yazılmaz (varsayılan true). */
  @IsOptional() @IsBoolean() createsShift?: boolean;
  /** Doluysa satır her hafta bu adla görev de açar. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(160) taskTitle?: string | null;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) taskDescription?: string | null;
  @IsOptional() @Matches(DAY) startsOn?: string;
  @IsOptional() @Matches(DAY) endsOn?: string | null;
}

export class CreateFixedShiftDto extends FixedShiftFieldsDto {
  @IsUUID() branchId: string;
  @IsUUID() membershipId: string;
  /** ISO günler (1 = Pazartesi). Her gün için ayrı satır açılır. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) weekdays: number[];
  @IsString() start: string;
  @IsString() end: string;
}

export class UpdateFixedShiftDto extends FixedShiftFieldsDto {
  /** Kişinin ekranda gördüğü saatler; bu arada değiştiyse 409. */
  @IsOptional() @IsInt() @Min(1) @Max(7) expectedWeekday?: number;
  @IsOptional() @IsString() @MaxLength(5) expectedStart?: string;
  @IsOptional() @IsString() @MaxLength(5) expectedEnd?: string;
  @IsOptional() @IsInt() @Min(1) @Max(7) weekday?: number;
  @IsOptional() @IsString() start?: string;
  @IsOptional() @IsString() end?: string;
  @IsOptional() @IsBoolean() paused?: boolean;
  /** true: oluşmuş, başlamamış ve elle değişmemiş kayıtlar yeni kurala göre yeniden kurulur. */
  @IsOptional() @IsBoolean() applyToUpcoming?: boolean;
}

export class FixedShiftQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
}

export class RemoveFixedShiftDto {
  /** true: oluşmuş, başlamamış ve elle değişmemiş vardiya ve görevler de kaldırılır. */
  @IsOptional() @IsIn(['true', 'false']) removeUpcoming?: 'true' | 'false';
}
