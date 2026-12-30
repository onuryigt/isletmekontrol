import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsEmail, IsIn, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Para birimi kodu: boşluk atılır, büyük harfe çevrilir; ISO 4217 gibi üç harf olmalıdır. */
export const CURRENCY_RE = /^[A-Z]{3}$/;
export const currencyCode = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
/** Boş metin alanı temizler (null). */
const trimOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

/** Şirket türü (54. aşama): şahıs, limited, anonim, adi ortaklık, kooperatif. */
export const COMPANY_TYPES = ['SOLE', 'LIMITED', 'JOINT_STOCK', 'ORDINARY_PARTNERSHIP', 'COOPERATIVE'] as const;

/** Şirket türü, telefon ve e-posta; kurulum sihirbazı da aynı kuralla alır. Boş gönderilen alan temizlenir. */
export class BusinessIdentityFields {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(COMPANY_TYPES, { message: 'Şirket türü geçersiz.' }) companyType?: string | null;
  @IsOptional()
  @Transform(trimOrNull)
  @ValidateIf((_, v) => v !== null)
  @Matches(/^\+?[0-9 ()-]{7,20}$/, { message: 'Telefon numarası geçersiz.' })
  phone?: string | null;
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() || null : value))
  @ValidateIf((_, v) => v !== null)
  @IsEmail({}, { message: 'E-posta adresi geçersiz.' })
  @MaxLength(200)
  contactEmail?: string | null;
}

/** İşletme iletişim ve adres bilgileri (54. aşama). Boş gönderilen alan temizlenir. */
class BusinessContactFields extends BusinessIdentityFields {
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(300) address?: string | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) city?: string | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) district?: string | null;
}

export class CreateBusinessDto extends BusinessContactFields {
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(20) taxNumber?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) taxOffice?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsOptional() @Transform(currencyCode) @Matches(CURRENCY_RE, { message: 'Para birimi üç harfli kod olmalı (TRY, EUR, USD).' }) currency?: string;
}

export class UpdateBusinessDto extends BusinessContactFields {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(20) taxNumber?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) taxOffice?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsOptional() @Transform(currencyCode) @Matches(CURRENCY_RE, { message: 'Para birimi üç harfli kod olmalı (TRY, EUR, USD).' }) currency?: string;
}

export class CreateBranchDto {
  @IsUUID() businessId: string;
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) address?: string;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) city?: string | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) district?: string | null;
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsInt() @Min(10) @Max(5000) geofenceRadiusM?: number;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
}

export class UpdateBranchDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) address?: string;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) city?: string | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) district?: string | null;
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsInt() @Min(10) @Max(5000) geofenceRadiusM?: number;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
}

/** Şube kopyalamada taşınan bölümler. */
export const COPY_PARTS = ['FLOOR', 'STATIONS', 'PRICES', 'HOURS', 'RECEIPTS', 'DELIVERY', 'DEVICES'] as const;
/** `parts` göndermeyen istek yalnız bunları taşır; sonradan eklenen bölümler açıkça istenir. */
export const DEFAULT_COPY_PARTS = ['FLOOR', 'STATIONS', 'PRICES'] as const;
export type CopyPart = (typeof COPY_PARTS)[number];
export const COPY_MEMBERS_MAX = 200;

/** Var olan şubeden yeni şube. `parts` verilmezse `DEFAULT_COPY_PARTS`, `memberIds` verilmezse hiç kimse taşınmaz. */
export class CopyBranchDto {
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) address?: string;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) city?: string | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) district?: string | null;
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsInt() @Min(10) @Max(5000) geofenceRadiusM?: number;
  /** Verilmezse kaynak şubenin saat dilimi. */
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(COPY_PARTS, { each: true }) parts?: CopyPart[];
  @IsOptional() @IsArray() @ArrayMaxSize(COPY_MEMBERS_MAX) @IsUUID('all', { each: true }) memberIds?: string[];
}
