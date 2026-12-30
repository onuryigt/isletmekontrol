import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

const nullable = (_: unknown, v: unknown) => v !== null;
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const int = ({ value }: { value: unknown }) => (typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value);

export class LineMatchQueryDto {
  @IsUUID() businessId!: string;
  /** Satır adı, barkod ya da kod içinde arar. */
  @IsOptional() @IsString() @Length(0, 80) q?: string;
  @IsOptional() @IsString() @Length(0, 20) supplierTaxId?: string;
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
  /** u-muhasebe B4: yalnız hiç kullanılmamış (UNUSED_MATCH_DAYS günden eski) eşleşmeler. */
  @IsOptional() @Transform(bool) @IsBoolean() unused?: boolean;
  @IsOptional() @Transform(int) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @Transform(int) @IsInt() @Min(0) @Max(100_000) offset?: number;
}

export class UnmatchedQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsString() @Length(0, 80) q?: string;
  @IsOptional() @Transform(int) @IsInt() @Min(1) @Max(500) limit?: number;
}

export class SaveLineMatchDto {
  @IsUUID() businessId!: string;
  /** Boş: bütün tedarikçiler. */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 20) supplierTaxId?: string | null;
  /** Vergi numarası olmayan tedarikçinin cari kartı: kural yalnız ona uygulanır. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() supplierPartyId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 160) lineText?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) barcode?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) supplierCode?: string | null;
  @IsUUID() productId!: string;
  @IsUUID() unitId!: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.000001) @Max(100_000) multiplier?: number;
}

/** Dış asistanın eşleşme düzeltme önerisi: yalnız değişen alanlar. */
export class LineMatchPatchDto {
  @IsOptional() @IsString() @Length(1, 160) lineText?: string;
  @IsOptional() @IsString() @Length(1, 60) barcode?: string;
  @IsOptional() @IsString() @Length(1, 60) supplierCode?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsUUID() unitId?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.000001) @Max(100_000) multiplier?: number;
}

export class ResolveLineDto {
  @IsString() @Length(1, 160) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) barcode?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) code?: string | null;
}

export class ResolveDto {
  @IsUUID() businessId!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 20) supplierTaxId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() partyId?: string | null;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ResolveLineDto) lines!: ResolveLineDto[];
}


/** u-muhasebe B4: eşlenmemiş satırlarda önerilen stok kartlarının toplu kabulü. */
export class AcceptSuggestionsDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => AcceptSuggestionDto) items!: AcceptSuggestionDto[];
}

export class AcceptSuggestionDto {
  @IsString() @Length(1, 160) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 20) supplierTaxId?: string | null;
  /** Vergi numarası olmayan tedarikçinin cari kartı: kural yalnız ona uygulanır. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() supplierPartyId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) barcode?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) code?: string | null;
}

/** u-muhasebe B4: hiç kullanılmamış eşleşmeleri toplu arşivleme. */
export class ArchiveUnusedDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[];
}
