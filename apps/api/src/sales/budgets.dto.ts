import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class BudgetYearQueryDto {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year!: number;
}

export class BudgetRowDto {
  @IsUUID() branchId!: string;
  /** 12 değer, TL; 0: o ay bütçe yok. */
  @IsArray()
  @ArrayMinSize(12)
  @ArrayMaxSize(12)
  @IsNumber({ maxDecimalPlaces: 2 }, { each: true })
  @Min(0, { each: true })
  @Max(20_000_000, { each: true })
  months!: number[];
}

export class SaveBudgetsDto {
  @IsInt() @Min(2000) @Max(2100) year!: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => BudgetRowDto) rows!: BudgetRowDto[];
  /** Gerçekleşen, bu güne kadar beklenenin bu yüzdesinin altındaysa sapma uyarısı. */
  @IsOptional() @IsInt() @Min(1) @Max(100) alertThresholdPct?: number;
}

export class ImportBudgetsDto {
  @IsInt() @Min(2000) @Max(2100) year!: number;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(501)
  @IsArray({ each: true })
  rows!: (string | number | null)[][];
  @IsOptional() @IsBoolean() dryRun?: boolean;
  @IsOptional() @IsString() @MaxLength(200) fileName?: string;
}
