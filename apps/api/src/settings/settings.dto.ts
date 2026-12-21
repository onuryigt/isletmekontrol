import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class WorkingDayDto {
  /** 0 = Pazartesi, 6 = Pazar. */
  @IsInt() @Min(0) @Max(6) weekday: number;
  @IsBoolean() closed: boolean;
  /** Gece yarısından dakika (0-1439). Kapanış açılıştan küçük ya da eşitse ertesi güne geçer. */
  @IsInt() @Min(0) @Max(1439) openMinute: number;
  @IsInt() @Min(0) @Max(1439) closeMinute: number;
}

export class WorkingHoursDto {
  @ValidateNested({ each: true })
  @Type(() => WorkingDayDto)
  @ArrayMinSize(7)
  @ArrayMaxSize(7)
  days: WorkingDayDto[];
}

/** u-merkez F4: şube resmi tatillerde kendiliğinden kapalı mı? */
export class HolidayPolicyDto {
  @IsBoolean() closedOnHolidays: boolean;
}

/** u-merkez F4: tek gün istisnası. Saat boşsa haftalık saat geçerlidir. */
export class SpecialDayDto {
  @IsBoolean() open: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(1439) openMinute?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1439) closeMinute?: number | null;
  @IsOptional() @IsString() @MaxLength(200) note?: string | null;
}
