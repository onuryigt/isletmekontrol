import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsEnum, IsIn, IsOptional, IsString, IsUUID, Length, Matches, ValidateIf, ValidateNested } from 'class-validator';
import { MembershipStatus } from '@prisma/client';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lower = (value: unknown) => (typeof value === 'string' ? value.toLowerCase() : value);
/** Denetim karakteri (NUL, satır sonu) kasada ve fişte bozuk görünür; NUL veritabanına yazılamaz. */
const PLAIN_NAME = /^[^\u0000-\u001f\u007f]*$/;

export class UnitDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class UpdateMemberDto {
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => UnitDto)
  units?: UnitDto[];
  @IsOptional() @IsEnum(MembershipStatus) status?: MembershipStatus;
  /** Yalnız kasa personelinde: panel üyesi adını kendi hesabından değiştirir. */
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) @Matches(PLAIN_NAME, { message: 'Ad geçersiz karakter içeriyor.' }) fullName?: string;
  /** Formun açıldığı kişinin `version` değeri; kişi o günden beri değiştiyse 409 MEMBER_CHANGED. */
  @IsOptional() @IsString() @Length(1, 100) expectedVersion?: string;
}

export const BULK_MAX = 100;

export class BulkMemberDto {
  @Transform(({ value }) => lower(value)) @IsUUID() id: string;
  /** Kişinin listede görülen `version` değeri; toplu işlemde zorunludur. */
  @IsString() @Length(1, 100) expectedVersion: string;
}

/** Seçilen kişilere aynı rolü verme hepsini pasife alma ya da yeniden etkinleştirme. */
export class BulkMembersDto {
  @IsIn(['ROLE', 'DISABLE', 'ENABLE']) action: 'ROLE' | 'DISABLE' | 'ENABLE';
  @ValidateIf((o: BulkMembersDto) => o.action === 'ROLE') @Transform(({ value }) => lower(value)) @IsUUID() roleId?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(BULK_MAX) @ArrayUnique((m: BulkMemberDto) => m?.id) @ValidateNested({ each: true }) @Type(() => BulkMemberDto)
  members: BulkMemberDto[];
}

/** Kasa personeli ekleme. `id` form açılınca üretilir ve üyeliğin kimliği olur. */
export class CreateTillStaffDto {
  @Transform(({ value }) => lower(value)) @IsUUID() id: string;
  @Transform(trim) @IsString() @Length(2, 120) @Matches(PLAIN_NAME, { message: 'Ad geçersiz karakter içeriyor.' }) fullName: string;
  @Transform(({ value }) => lower(value)) @IsUUID() roleId: string;
  @Transform(({ value }) => (Array.isArray(value) ? value.map(lower) : value))
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ArrayUnique() @IsUUID(undefined, { each: true })
  branchIds: string[];
  /** Verilmezse sistem 6 haneli PIN üretir. */
  @IsOptional() @IsString() @Matches(/^\d{4,6}$/, { message: 'PIN 4 ile 6 arasında rakamdan oluşmalı.' }) pin?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) hiredOn?: string;
  @IsOptional() @IsBoolean() shiftEnabled?: boolean;
  /** Özlük dosyasına cep telefonu olarak yazılır; girişte kullanılmaz. */
  @IsOptional() @Transform(trim) @Matches(/^\+?[0-9 ()-]{7,20}$/, { message: 'Telefon numarası geçersiz.' }) phone?: string;
  /** Seçilen şubelerin kurye listesine eklenir. */
  @IsOptional() @IsBoolean() courier?: boolean;
}

export class CreateInvitationDto {
  /** Kurulum yardımcısı için ek kısıt, yeni bir yetki tanımaz. */
  @IsOptional() @IsBoolean() onboardingStaffOnly?: boolean;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  email: string;
  @IsUUID() roleId: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => UnitDto)
  units: UnitDto[];
  /** D1b: isteğe bağlı satış ekranı PIN'i (4-6 rakam); kabul edilince kişinin PIN'i olur. */
  @IsOptional() @Matches(/^\d{4,6}$/, { message: 'PIN 4 ile 6 arasında rakamdan oluşmalı.' }) posPin?: string;
}

/** Personel kartı ve kişi listesi özeti için ay (YYYY-AA); verilmezse bu ay. */
export class MemberMonthQueryDto {
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Ay YYYY-AA biçiminde olmalı.' }) month?: string;
}
