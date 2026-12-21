import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { I18N_LANGS } from '../catalog-extras';

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

export class QrViewDto {
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
  @IsBoolean() active!: boolean;
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) categoryIds!: string[];
  @IsArray() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) itemIds!: string[];
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) areaIds!: string[];
  @IsArray() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) tableIds!: string[];
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(HM) startTime?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(HM) endTime?: string | null;
  @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) days!: number[];
  @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
}

export class QrSlugDto {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() viewId?: string | null;
  /** null: adresi kaldır (eski adres yönlendirmeye devam eder). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(40) slug?: string | null;
}

export class MenuPdfQueryDto {
  @IsOptional() @IsIn(['tr', ...I18N_LANGS]) lang?: string;
  @IsOptional() @IsIn(['0', '1']) description?: string;
  @IsOptional() @IsIn(['0', '1']) allergens?: string;
  @IsOptional() @IsIn(['0', '1']) calories?: string;
  @IsOptional() @IsIn(['0', '1']) qr?: string;
  @IsOptional() @IsUUID() view?: string;
}
