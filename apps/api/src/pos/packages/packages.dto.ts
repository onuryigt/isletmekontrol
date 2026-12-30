import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

import { tmsg } from '../../i18n/msg';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const nullable = (_: unknown, value: unknown) => value !== null;

export class PackageBusinessQueryDto {
  @IsUUID() businessId!: string;
}

/** Paket tanımı; güncellemede de bütün olarak yazılır. Satılmış paketler değişmez. */
export class SavePackageDto {
  @IsUUID() businessId!: string;
  /** Paketin satıldığı ürün. */
  @IsUUID() menuItemId!: string;
  @IsArray() @ArrayMaxSize(200) @ArrayUnique() @IsUUID('all', { each: true }) itemIds!: string[];
  @IsArray() @ArrayMaxSize(50) @ArrayUnique() @IsUUID('all', { each: true }) categoryIds!: string[];
  @IsInt() @Min(1) @Max(1000) quantity!: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(1000) dailyLimit?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(3650) validDays?: number | null;
}

export class ArchivePackageDto {
  @IsBoolean() archived!: boolean;
}

export const GRANT_STATES = ['ACTIVE', 'SOON', 'USED', 'EXPIRED', 'SUSPENDED', 'UNASSIGNED'] as const;
export class GrantListQueryDto extends PackageBusinessQueryDto {
  @IsOptional() @IsIn(GRANT_STATES) state?: (typeof GRANT_STATES)[number];
  @IsOptional() @IsUUID() packageId?: string;
  @IsOptional() @IsUUID() memberId?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(0, 60) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) page?: number;
}

export class PackageReportQueryDto extends PackageBusinessQueryDto {
  @IsDateString({ strict: true }) @Length(10, 10) from!: string;
  @IsDateString({ strict: true }) @Length(10, 10) to!: string;
}
export class PackageReportExportQueryDto extends PackageReportQueryDto {
  @IsOptional() @IsIn(['xlsx']) format?: string;
}

export class UpdateGrantDto {
  /** Son geçerli gün; `null` süresiz. Geçmiş gün paketi sonlandırır. */
  @IsOptional() @ValidateIf(nullable) @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: tmsg('Son günü yıl-ay-gün olarak yazın.') }) expiresOn?: string | null;
  /** Yalnız hakkı hiç kullanılmamış pakette değişir. */
  @IsOptional() @IsUUID() memberId?: string;
  @Transform(trim) @IsString() @Length(2, 200) note!: string;
}

export class TerminalPackagesQueryDto {
  @IsUUID() ticketId!: string;
}
