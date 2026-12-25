import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min, ValidateNested } from 'class-validator';

import { SETUP_METHODS, SETUP_SERVICES, type SetupMethod, type SetupService } from './steps';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SetupVersionDto {
  /** Ekranın gördüğü sürüm; kayıt o arada değiştiyse 409 döner. */
  @IsInt() @Min(0) version!: number;
}

export class SetupStepDto extends SetupVersionDto {
  /** Yalnız BUSINESS: verilecek hizmetler. */
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(SETUP_SERVICES.length) @IsIn(SETUP_SERVICES, { each: true }) services?: SetupService[];
  /** Yalnız MENU: menünün nasıl girildiği. */
  @IsOptional() @IsIn(SETUP_METHODS) method?: SetupMethod;
}

export class SetupAreaDto {
  @Transform(trim) @IsString() @Length(1, 40, { message: 'Bölüm adı 1 ile 40 karakter arasında olmalı.' }) name!: string;
  /** Bölümde olması istenen toplam masa. */
  @IsInt() @Min(1) @Max(200, { message: 'Bir bölüme en çok 200 masa eklenir.' }) count!: number;
  @IsOptional() @IsInt() @Min(0) @Max(40) seats?: number;
  /** Masa adının öneki; verilmezse "Masa". */
  @IsOptional() @Transform(trim) @IsString() @Length(1, 12) prefix?: string;
}

export class SetupTablesDto {
  @IsBoolean() dryRun!: boolean;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => SetupAreaDto) areas!: SetupAreaDto[];
}

export class SetupUndoDto {
  @IsBoolean() dryRun!: boolean;
  /** Eklendikten sonra düzenlenen ürünler de kaldırılsın mı. */
  @IsOptional() @IsBoolean() includeEdited?: boolean;
}
