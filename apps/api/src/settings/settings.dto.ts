import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsBoolean, IsInt, Max, Min, ValidateNested } from 'class-validator';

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
