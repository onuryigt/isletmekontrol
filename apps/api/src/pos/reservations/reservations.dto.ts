import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ReservationListDto {
  /** Şubenin takvim günü; boşsa bugün. */
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
}
export class PanelReservationListDto extends ReservationListDto {
  @IsUUID() branchId!: string;
}

export class SaveReservationDto {
  /** `WAITING`: kapıda bekleyen misafir; saati şimdidir. `REQUESTED`: onay bekleyen istek. */
  @IsOptional() @IsIn(['BOOKED', 'WAITING', 'REQUESTED']) status?: 'BOOKED' | 'WAITING' | 'REQUESTED';
  /** Saat dilimi taşıyan an (…Z ya da …+03:00). Bekleme kaydında boş geçilir. */
  @IsOptional() @IsISO8601({ strict: true }) @Matches(/(Z|[+-]\d\d:?\d\d)$/) startsAt?: string;
  @IsOptional() @IsInt() @Min(15) @Max(1440) durationMin?: number;
  @IsInt() @Min(1) @Max(999) partySize!: number;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(80) guestName!: string;
  @IsOptional() @Trim() @IsString() @MaxLength(24) phone?: string | null;
  @IsOptional() @Trim() @IsString() @MaxLength(300) note?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ArrayUnique() @IsUUID('all', { each: true }) tableIds?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(600) quotedMinutes?: number | null;
  /** Aynı masada çakışan rezervasyon varken de kaydet. */
  @IsOptional() @IsBoolean() allowOverlap?: boolean;
  /** Misafir kara listedeyken de kaydet. */
  @IsOptional() @IsBoolean() allowBlocked?: boolean;
}
export class PanelSaveReservationDto extends SaveReservationDto {
  @IsUUID() branchId!: string;
}
/** Düzenlemede form bütünüyle gönderilir; durum ayrı uçtadır. */
export class UpdateReservationDto extends SaveReservationDto {
  @IsInt() @Min(1) version!: number;
}

export class ReservationStatusDto {
  @IsInt() @Min(1) version!: number;
  @IsIn(['BOOKED', 'CANCELLED', 'NO_SHOW']) status!: 'BOOKED' | 'CANCELLED' | 'NO_SHOW';
  @IsOptional() @Trim() @IsString() @MaxLength(200) reason?: string;
}

export class SeatReservationDto {
  @IsInt() @Min(1) version!: number;
  /** Boşsa rezervasyonun ilk masası. */
  @IsOptional() @IsUUID() tableId?: string;
}

export class BlockedGuestsQueryDto {
  @IsUUID() businessId!: string;
}
export class BlockGuestDto extends BlockedGuestsQueryDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(24) phone!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(200) reason!: string;
}
