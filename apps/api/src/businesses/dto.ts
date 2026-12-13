import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Boş metin alanı temizler (null). */
const trimOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

/** Şirket türü (54. aşama): şahıs, limited, anonim, adi ortaklık, kooperatif. */
export const COMPANY_TYPES = ['SOLE', 'LIMITED', 'JOINT_STOCK', 'ORDINARY_PARTNERSHIP', 'COOPERATIVE'] as const;

/** İşletme iletişim ve adres bilgileri (54. aşama). Boş gönderilen alan temizlenir. */
class BusinessContactFields {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(COMPANY_TYPES, { message: 'Şirket türü geçersiz.' }) companyType?: string | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(300) address?: string | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) city?: string | null;
  @IsOptional() @Transform(trimOrNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) district?: string | null;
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

export class CreateBusinessDto extends BusinessContactFields {
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(20) taxNumber?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) taxOffice?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsOptional() @IsString() @Length(3, 3) currency?: string;
}

export class UpdateBusinessDto extends BusinessContactFields {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(20) taxNumber?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) taxOffice?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) sector?: string;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsOptional() @IsString() @Length(3, 3) currency?: string;
}

export class CreateBranchDto {
  @IsUUID() businessId: string;
  @Transform(trim) @IsString() @Length(2, 120) name: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsInt() @Min(10) @Max(5000) geofenceRadiusM?: number;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
}

export class UpdateBranchDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsInt() @Min(10) @Max(5000) geofenceRadiusM?: number;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
}
