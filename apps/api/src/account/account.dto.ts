import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsString, Length, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value);
const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export class UpdateProfileDto {
  @Transform(trim) @IsString() @Length(2, 120, { message: 'Ad soyad 2 ile 120 karakter arasında olmalı.' }) fullName: string;
}

export class MarketingEmailsDto {
  @IsBoolean() enabled: boolean;
}

export class ChangePasswordDto {
  @IsString() @MaxLength(200) currentPassword: string;
  @IsString() @MinLength(8, { message: 'Yeni parola en az 8 karakter olmalı.' }) @MaxLength(200) newPassword: string;
}

export class EmailChangeDto {
  @Transform(lower) @IsEmail({}, { message: 'Geçerli bir e-posta adresi yazın.' }) @MaxLength(254) newEmail: string;
  @IsString() @MaxLength(200) currentPassword: string;
}

export class EmailChangeConfirmDto {
  @IsString() @MaxLength(200) token: string;
}
