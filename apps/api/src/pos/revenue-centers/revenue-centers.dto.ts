import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class RevenueCenterQueryDto {
  @IsUUID() branchId!: string;
}

export class CreateRevenueCenterDto {
  @IsUUID() branchId!: string;
  @Transform(trim) @IsString() @Length(1, 40) name!: string;
}

export class StationSwapDto {
  @IsUUID() from!: string;
  @IsUUID() to!: string;
}

export class CenterTaxDto {
  @IsUUID() categoryId!: string;
  @IsInt() @Min(0) @Max(10_000) rateBp!: number;
}

const given = (_: unknown, value: unknown) => value !== undefined;

/** Yazılmayan kuralda kasanın ayarı geçer. */
export class CenterRulesDto {
  @ValidateIf(given) @IsBoolean() askGuestCount?: boolean;
  @ValidateIf(given) @IsBoolean() guestCountRequired?: boolean;
  @ValidateIf(given) @IsBoolean() askCustomerName?: boolean;
  @ValidateIf(given) @IsBoolean() orderTypeRequired?: boolean;
  @ValidateIf(given) @IsBoolean() closeTableOnPay?: boolean;
}

export class UpdateRevenueCenterDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
  /** Raporda birlikte toplanan merkezlerin grubu; boş metin ya da null gruptan çıkarır. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40) groupName?: string | null;
  /** Merkezde satılmayan menü kategorileri, bütün liste; boş dizi menünün tamamını açar. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ArrayUnique() @IsUUID('all', { each: true }) hiddenCategoryIds?: string[];
  /** Merkezde alınmayan dövizler, bütün liste; boş dizi kuru olan her dövizi açar. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ArrayUnique() @Matches(/^[A-Z]{3}$/, { each: true }) closedCurrencies?: string[];
  /** Merkezin kendi hazırlık yerleri, bütün liste; boş dizi her yerde aynı yönlendirmeyi kullanır. */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => StationSwapDto) stationSwaps?: StationSwapDto[];
  /** Merkezin kendi KDV oranları, bütün liste; boş dizi ürünlerin şubedeki oranını kullanır. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => CenterTaxDto) taxRates?: CenterTaxDto[];
  /** Merkezin kendi adisyon kuralları, bütün liste; boş nesne her kuralda kasanın ayarını kullanır. */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => CenterRulesDto) ticketRules?: CenterRulesDto;
  /** Merkezde çalışan kişiler, bütün liste. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ArrayUnique() @IsUUID('all', { each: true }) memberIds?: string[];
}
